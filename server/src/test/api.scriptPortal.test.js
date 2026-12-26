import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { hashPortalToken } from "../lib/portalToken.js";
import { startSchoolFixture } from "./schoolFixture.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 86_400_000;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

describe("API pupil answer-script upload", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let school;
  let cls;
  let subject;
  let exam;
  let token;

  before(async () => {
    school = await startSchoolFixture();
    cls = await school.makeClass("A");
    subject = await school.makeSubject("Physics");
    const later = await school.makeSubject("Chemistry");
    exam = await school.makeExam({ includedClassNames: [school.className] });
    // The first paper stays open until the second starts, so it is open now in any time zone.
    for (const [paper, days] of [[subject, -2], [later, 3]]) {
      await school.create("examPaperSchedule", {
        examId: exam.id,
        subjectId: paper.id,
        className: school.className,
        paperDate: new Date(Date.now() + days * DAY),
      });
    }
    token = randomBytes(16).toString("hex");
    await school.create("answerScriptWindow", {
      examId: exam.id,
      tokenHash: hashPortalToken(token),
      opensAt: new Date(Date.now() - 2 * DAY),
      closesAt: new Date(Date.now() + 4 * DAY),
      createdById: school.principal.json.user.id,
    });
  });
  after(() => school?.close());

  const signIn = (pupil, extra = {}) =>
    school.server.request("/api/script-portal/session", {
      method: "POST",
      body: { token, className: cls.className, section: cls.section, rollNo: pupil.rollNo, ...extra },
    });
  const pupilApi = (session, path, { method = "GET", body } = {}) =>
    school.server.request(`/api/script-portal${path}`, {
      method,
      body,
      headers: { authorization: `Bearer ${session}` },
    });
  const addPhoto = (session) => {
    const body = new FormData();
    body.append("subjectId", subject.id);
    body.append("files", new Blob([PNG], { type: "image/png" }), "page.png");
    return pupilApi(session, "/pages", { method: "POST", body });
  };

  it("refuses a roll number alone, even when the school has nothing else on record", async () => {
    const bare = await school.makePupil(cls);
    const withDob = await school.makePupil(cls, { dob: new Date("2011-04-09") });
    const withAdmission = await school.makePupil(cls, { admissionNo: `${school.tag}-1` });
    for (const pupil of [bare, withDob, withAdmission]) assert.equal((await signIn(pupil)).status, 400);
    assert.equal((await signIn(bare, { admissionNo: "guess", dob: "2011-04-09" })).status, 400);
    assert.equal((await signIn(withDob, { dob: "2011-04-09" })).status, 200);
    assert.equal((await signIn(withAdmission, { admissionNo: `${school.tag}-1` })).status, 200);

    const overview = await school.as(school.principal, `/api/answer-scripts?examId=${exam.id}`);
    assert.deepEqual(overview.json.cannotSignIn.map((row) => row.id), [bare.id]);
  });

  it("stops guessing a pupil's details", async () => {
    const pupil = await school.makePupil(cls, { dob: new Date("2011-04-09") });
    for (let day = 10; day < 20; day += 1) {
      assert.equal((await signIn(pupil, { dob: `2011-04-${day}` })).status, 400);
    }
    assert.equal((await signIn(pupil, { dob: "2011-04-09" })).status, 429);
  });

  it("opens a paper at the school's local time, even for a link made before", async () => {
    const setZone = (timeZone) =>
      school.as(school.principal, "/api/school", { method: "PATCH", body: { timeZone } });
    const original = (await school.as(school.principal, "/api/school")).json.timeZone;
    const opensAt = async () =>
      (await school.as(school.principal, `/api/answer-scripts?examId=${exam.id}`)).json.window.opensAt;
    try {
      assert.equal((await setZone("Mars/Olympus")).status, 400);
      const starts = {};
      for (const zone of ["UTC", "Asia/Kolkata", "Asia/Dubai"]) {
        assert.equal((await setZone(zone)).status, 200);
        starts[zone] = Date.parse(await opensAt());
      }
      assert.equal(starts.UTC - starts["Asia/Kolkata"], 5.5 * 3_600_000);
      assert.equal(starts.UTC - starts["Asia/Dubai"], 4 * 3_600_000);
    } finally {
      await setZone(original);
    }
  });

  it("locks the pages once submitted, until staff reopen them", async () => {
    const admissionNo = `${school.tag}-2`;
    const pupil = await school.makePupil(cls, { admissionNo });
    const session = (await signIn(pupil, { admissionNo })).json.token;
    const first = await addPhoto(session);
    assert.equal(first.status, 201, first.text);
    await addPhoto(session);
    const pageId = first.json.pages[0].id;
    const submit = () => pupilApi(session, "/submit", { method: "POST", body: { subjectId: subject.id } });
    assert.equal((await submit()).status, 200);

    assert.equal((await pupilApi(session, `/pages/${pageId}`, { method: "DELETE" })).status, 409);
    assert.equal((await pupilApi(session, `/pages/${pageId}/move`, { method: "POST", body: { direction: "down" } })).status, 409);
    assert.equal((await addPhoto(session)).status, 409);
    assert.equal((await submit()).status, 409);
    const { scriptId } = first.json;
    const pages = () => school.inTenant(() => prisma.answerScriptPage.count({ where: { scriptId } }));
    assert.equal(await pages(), 2);

    const teacher = await school.makeStaff({ teaches: [[cls, subject]] });
    const reopen = (person) =>
      school.as(person, `/api/answer-scripts/scripts/${scriptId}/reopen`, { method: "POST", body: {} });
    assert.equal((await reopen(teacher)).status, 403);
    assert.equal((await reopen(school.principal)).status, 200);
    assert.equal((await pupilApi(session, `/pages/${pageId}`, { method: "DELETE" })).status, 200);
    assert.equal(await pages(), 1);
  });

  it("stops a closed, revoked, or replaced link, including a session that is already open", async () => {
    const admissionNo = `${school.tag}-3`;
    const pupil = await school.makePupil(cls, { admissionNo });
    const session = (await signIn(pupil, { admissionNo })).json.token;
    assert.equal((await addPhoto(session)).status, 201);

    await school.inTenant(() =>
      prisma.examPaperSchedule.updateMany({
        where: { examId: exam.id },
        data: { paperDate: new Date(Date.now() - 5 * DAY) },
      })
    );
    const meta = await school.server.request("/api/script-portal/meta", { method: "POST", body: { token } });
    assert.equal(meta.json.state, "closed");
    assert.equal((await signIn(pupil, { admissionNo })).status, 403);
    assert.equal((await pupilApi(session, "/me")).status, 403);
    assert.equal((await addPhoto(session)).status, 403);

    await school.inTenant(() =>
      prisma.examPaperSchedule.updateMany({
        where: { examId: exam.id, subjectId: subject.id },
        data: { paperDate: new Date(Date.now() - 2 * DAY) },
      })
    );
    await school.inTenant(() =>
      prisma.examPaperSchedule.updateMany({
        where: { examId: exam.id, subjectId: { not: subject.id } },
        data: { paperDate: new Date(Date.now() + 3 * DAY) },
      })
    );
    const fresh = (await signIn(pupil, { admissionNo })).json.token;
    assert.equal((await school.as(school.principal, `/api/answer-scripts/windows/${exam.id}/revoke`, { method: "POST", body: {} })).status, 200);
    assert.equal((await pupilApi(fresh, "/me")).status, 403);
    assert.equal((await addPhoto(fresh)).status, 403);

    await school.as(school.principal, `/api/answer-scripts/windows/${exam.id}/revoke`, {
      method: "POST",
      body: { revoked: false },
    });
    const beforeRotate = (await signIn(pupil, { admissionNo })).json.token;
    const rotated = await school.as(school.principal, `/api/answer-scripts/windows/${exam.id}/rotate-link`, {
      method: "POST",
      body: {},
    });
    assert.equal(rotated.status, 200, rotated.text);
    assert.equal((await pupilApi(beforeRotate, "/me")).status, 401);
  });

  it("keeps a platform admin out of a school's answer scripts", async () => {
    const { loginAs } = await import("./httpHarness.js");
    const admin = await loginAs(school.server, { email: "admin@platform.edu" });
    assert.equal(admin.status, 200, admin.text);
    const res = await school.server.request(`/api/answer-scripts?examId=${exam.id}`, { jar: admin.jar });
    assert.equal(res.status, 403);
  });
});
