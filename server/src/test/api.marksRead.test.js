import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API marks read payload", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let server;
  let principal;
  let classSectionId;
  let examId;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
    principal = await loginAs(server, { email: "principal@school.edu" });
    assert.equal(principal.status, 200, principal.text);
    const classes = await server.request("/api/classes", { jar: principal.jar });
    const exams = await server.request("/api/exams", { jar: principal.jar });
    const classList = Array.isArray(classes.json) ? classes.json : classes.json?.items || [];
    const examList = Array.isArray(exams.json) ? exams.json : exams.json?.items || [];
    classSectionId = classList[0]?.id;
    examId = examList[0]?.id;
    assert.ok(classSectionId && examId, "seed needs a class and an exam");
  });

  after(async () => {
    if (server) await server.close();
  });

  it("returns the mark grid without guardian details or unused mark columns", async () => {
    const res = await server.request(
      `/api/marks?classSectionId=${classSectionId}&examId=${examId}`,
      { jar: principal.jar }
    );
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.students.length > 0);
    assert.equal(res.json.students[0].guardianEmail, undefined);
    assert.equal(res.json.students[0].dob, undefined);
    assert.ok(res.json.students[0].rollNo);
    if (res.json.marks.length) {
      assert.equal(res.json.marks[0].tenantId, undefined);
      assert.equal(res.json.marks[0].updatedAt, undefined);
      assert.ok(res.json.marks[0].enteredBy?.name);
    }
  });

  it("pages the class when a page is requested", async () => {
    const res = await server.request(
      `/api/marks?classSectionId=${classSectionId}&examId=${examId}&page=1&pageSize=10`,
      { jar: principal.jar }
    );
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.page, 1);
    assert.equal(res.json.pageSize, 10);
    assert.ok(res.json.students.length <= 10);
    assert.ok(res.json.total >= res.json.students.length);
    const ids = new Set(res.json.students.map((row) => row.id));
    for (const mark of res.json.marks) assert.equal(ids.has(mark.studentId), true);
  });
});
