import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { inflateSync } from "node:zlib";
import "dotenv/config";
import ExcelJS from "exceljs";
import { prisma } from "../lib/prisma.js";
import { startSchoolFixture } from "./schoolFixture.js";

const hasDb = Boolean(process.env.DATABASE_URL);

/** Text runs of a pdfkit document, in drawing order. */
function pdfText(buffer) {
  const raw = buffer.toString("latin1");
  const runs = [];
  for (const { index, 0: marker } of raw.matchAll(/stream\r?\n/g)) {
    if (raw.slice(index - 3, index) === "end") continue;
    let content;
    try {
      content = inflateSync(buffer.subarray(index + marker.length)).toString("latin1");
    } catch {
      continue;
    }
    for (const [, run] of content.matchAll(/\[(.*?)\] TJ/g)) {
      runs.push([...run.matchAll(/<([0-9a-f]+)>/g)].map(([, hex]) => Buffer.from(hex, "hex").toString("latin1")).join(""));
    }
  }
  return runs;
}

describe("API published results", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let school;
  let bands;
  before(async () => {
    school = await startSchoolFixture();
    bands = (await school.as(school.principal, "/api/school")).json.gradeBands;
  });
  after(async () => {
    await school?.as(school.principal, "/api/school", { method: "PATCH", body: { gradeBands: bands ?? null } });
    await school?.close();
  });
  const download = async (path) => {
    const res = await fetch(`${school.server.baseUrl}${path}`, { headers: { cookie: school.principal.jar.header() } });
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  };

  it("agree on the portal, report card, class summary, and consolidated list", async () => {
    const patched = await school.as(school.principal, "/api/school", {
      method: "PATCH",
      body: { gradeBands: [{ grade: "Gold", min: 75 }, { grade: "Silver", min: 40 }, { grade: "Retake", min: 0 }] },
    });
    assert.equal(patched.status, 200, patched.text);

    const cls = await school.makeClass();
    const physics = await school.makeSubject("Physics", { maxMarks: 70, practicalMaxMarks: 30 });
    const art = await school.makeSubject("Art", { maxMarks: 50 });
    const music = await school.makeSubject("Music", { maxMarks: 50 });
    const exam = await school.makeExam();
    const pupil = await school.makePupil(cls);
    const mark = (subject, data) =>
      school.create("mark", {
        studentId: pupil.id,
        subjectId: subject.id,
        examId: exam.id,
        enteredById: school.principal.json.user.id,
        status: "APPROVED",
        ...data,
      });
    // Theory alone would give 50% and Silver; with the practical it is 65%.
    await mark(physics, { marksObtained: 35, practicalMarks: 30 });
    await mark(art, { marksObtained: 45 });
    await mark(music, { marksObtained: null, outcome: "ABSENT" });

    const list = await school.as(school.principal, `/api/exports/consolidated/${cls.id}?examId=${exam.id}`);
    const official = list.json.students.find((row) => row.studentId === pupil.id);
    assert.deepEqual([official.bySubject[physics.id].percent, official.bySubject[physics.id].grade], [65, "Silver"]);
    assert.deepEqual([official.percent, official.grade], [77.5, "Gold"]);

    const link = await school.as(school.principal, "/api/portal/links", {
      method: "POST",
      body: { studentIds: [pupil.id], examId: exam.id },
    });
    const session = await school.server.request("/api/portal/session", { method: "POST", body: { token: link.json.token } });
    const portal = await school.server.request("/api/portal/marks", {
      headers: { authorization: `Bearer ${session.json.token}` },
    });
    assert.equal(portal.status, 200, portal.text);
    assert.deepEqual([portal.json.overallPercent, portal.json.overallGrade], [official.percent, official.grade]);
    const rows = Object.fromEntries(portal.json.subjects.map((row) => [row.subjectName, row]));
    for (const subject of [physics, art, music]) {
      const { percent, grade } = official.bySubject[subject.id];
      assert.deepEqual([rows[subject.name].percent, rows[subject.name].grade], [percent, grade]);
    }
    assert.deepEqual([rows.Physics.display, rows.Physics.maxMarks], ["35+30", "70+30"]);

    const card = pdfText(await download(`/api/exports/report-card/${pupil.id}?examId=${exam.id}`)).join("|");
    assert.match(card, /Physics\|35\+30\|70\+30\|65\|Silver/);
    assert.match(card, /Music\|AB\|50/);
    assert.match(card, /Overall: 77\.5%  Grade \|?Gold/);
    const summary = pdfText(await download(`/api/exports/class-summary/${cls.id}?examId=${exam.id}`)).join("|");
    assert.match(summary, /45\|AB\|35\+30\|77\.5/);
  });

  describe("practical marks", () => {
    let cls;
    let physics;
    let exam;
    let pupil;
    const saved = () =>
      school.inTenant(() => prisma.mark.findFirst({ where: { studentId: pupil.id, examId: exam.id } }));
    const parts = async () => {
      const mark = await saved();
      return [mark.marksObtained, mark.practicalMarks];
    };
    before(async () => {
      cls = await school.makeClass();
      physics = await school.makeSubject("Physics lab", { maxMarks: 70, practicalMaxMarks: 30 });
      exam = await school.makeExam();
      pupil = await school.makePupil(cls);
      await school.create("mark", {
        studentId: pupil.id,
        subjectId: physics.id,
        examId: exam.id,
        enteredById: school.principal.json.user.id,
        status: "APPROVED",
        marksObtained: 40,
        practicalMarks: 20,
      });
    });

    it("can be moderated, and are kept when only the theory changes", async () => {
      const moderate = (body) =>
        school.as(school.principal, "/api/marks/moderate", {
          method: "POST",
          body: { examId: exam.id, studentId: pupil.id, subjectId: physics.id, reason: "Grace mark", ...body },
        });
      assert.equal((await moderate({ marksObtained: 42 })).status, 200);
      assert.deepEqual(await parts(), [42, 20]);
      assert.equal((await moderate({ marksObtained: 42, practicalMarks: 25 })).status, 200);
      assert.deepEqual(await parts(), [42, 25]);
      assert.equal((await moderate({ marksObtained: 42, practicalMarks: 31 })).status, 400);
    });

    it("have their own column in the marks file", async () => {
      const coordinator = await school.makeStaff({ role: "EXAM_COORDINATOR" });
      const res = await fetch(
        `${school.server.baseUrl}/api/marks/template?classSectionId=${cls.id}&examId=${exam.id}`,
        { headers: { cookie: coordinator.jar.header() } }
      );
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.from(await res.arrayBuffer()));
      const headers = [];
      book.worksheets[0].eachRow((row) => row.eachCell((cell) => headers.push(String(cell.value))));
      assert.ok(headers.includes("Physics lab practical (max 30)"));

      const upload = (csv) => {
        const body = new FormData();
        body.append("classSectionId", cls.id);
        body.append("examId", exam.id);
        body.append("commit", "true");
        body.append("file", new Blob([csv], { type: "text/csv" }), "marks.csv");
        return school.as(coordinator, "/api/marks/upload", { method: "POST", body });
      };
      const locked = await upload(`Roll No,Physics lab (max 70)\n${pupil.rollNo},50\n`);
      assert.equal(locked.status, 409, locked.text);
      assert.deepEqual(await parts(), [42, 25]);
      await school.inTenant(() =>
        prisma.mark.updateMany({
          where: { studentId: pupil.id, examId: exam.id },
          data: { status: "DRAFT" },
        })
      );
      const theoryOnly = await upload(`Roll No,Physics lab (max 70)\n${pupil.rollNo},50\n`);
      assert.equal(theoryOnly.status, 200, theoryOnly.text);
      assert.deepEqual(await parts(), [50, 25]);
      await school.inTenant(() =>
        prisma.mark.updateMany({
          where: { studentId: pupil.id, examId: exam.id },
          data: { status: "DRAFT" },
        })
      );
      await upload(`Roll No,Physics lab (max 70),Physics lab practical (max 30)\n${pupil.rollNo},51,28\n`);
      assert.deepEqual(await parts(), [51, 28]);
      const tooHigh = await upload(`Roll No,Physics lab practical (max 30)\n${pupil.rollNo},31\n`);
      assert.match(tooHigh.json.errors[0].error, /exceed max/);
    });
  });
});
