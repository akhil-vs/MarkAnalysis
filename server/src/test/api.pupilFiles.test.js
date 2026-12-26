import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { putBlob } from "../lib/blobStore.js";
import { runWithTenant, runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

describe("API pupil file erasure", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `pf${Date.now().toString(36)}`;
  let server;
  let principal;
  let tenantId;
  let actorId;
  let root;
  let previousMode;
  let previousPath;
  let pupil;
  let photoPath;
  let pagePath;
  let examId;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    previousMode = process.env.BLOB_STORAGE;
    previousPath = process.env.BLOB_STORAGE_PATH;
    root = await mkdtemp(path.join(tmpdir(), "pupil-files-"));
    process.env.BLOB_STORAGE = "filesystem";
    process.env.BLOB_STORAGE_PATH = root;

    server = await startTestServer();
    principal = await loginAs(server, { email: "principal@school.edu" });
    assert.equal(principal.status, 200, principal.text);
    tenantId = principal.json.user.tenantId;
    actorId = principal.json.user.id;

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );

    await runWithTenant(tenantId, async () => {
      const cls = await prisma.classSection.create({
        data: { className: `T${tag}`, section: "A", tenantId },
      });
      const subject = await prisma.subject.create({
        data: { name: `Sub ${tag}`, className: cls.className, maxMarks: 40, tenantId },
      });
      pupil = await prisma.student.create({
        data: {
          name: "File Pupil",
          rollNo: "01",
          classSectionId: cls.id,
          academicYear: "2025-26",
          status: "ACTIVE",
          tenantId,
        },
      });
      const photo = await putBlob({
        kind: "photo",
        tenantId,
        entityId: pupil.id,
        bytes: png,
        mimeType: "image/png",
      });
      await prisma.student.update({
        where: { id: pupil.id },
        data: { photoStorageKey: photo.storageKey, photoMimeType: "image/png", photoBytes: null },
      });
      photoPath = path.join(root, photo.storageKey.slice("fs:v1:".length));

      const exam = await prisma.exam.create({
        data: {
          name: `Exam ${tag}`,
          type: "UNIT_TEST",
          term: "Term 1",
          academicYear: "2025-26",
          date: new Date(),
          tenantId,
        },
      });
      examId = exam.id;
      const window = await prisma.answerScriptWindow.create({
        data: {
          tenantId,
          examId: exam.id,
          tokenHash: `${tag}-window`,
          opensAt: new Date(),
          closesAt: new Date(Date.now() + 3_600_000),
          createdById: actorId,
        },
      });
      const paper = await prisma.answerScriptPaper.create({
        data: { tenantId, windowId: window.id, examId: exam.id, subjectId: subject.id },
      });
      const script = await prisma.answerScript.create({
        data: { tenantId, paperId: paper.id, examId: exam.id, studentId: pupil.id, subjectId: subject.id },
      });
      const page = await putBlob({
        kind: "script",
        tenantId,
        entityId: script.id,
        bytes: png,
        mimeType: "image/png",
      });
      await prisma.answerScriptPage.create({
        data: {
          tenantId,
          scriptId: script.id,
          sortOrder: 0,
          mimeType: "image/png",
          byteSize: png.length,
          storageKey: page.storageKey,
        },
      });
      pagePath = path.join(root, page.storageKey.slice("fs:v1:".length));
    });
  });

  after(async () => {
    await runWithoutTenant(async () => {
      if (examId) await prisma.exam.deleteMany({ where: { id: examId } });
      if (pupil?.id) await prisma.student.deleteMany({ where: { id: pupil.id } });
      await prisma.subject.deleteMany({ where: { name: { startsWith: `Sub ${tag}` } } });
      await prisma.classSection.deleteMany({ where: { className: { startsWith: `T${tag}` } } });
    });
    if (server) await server.close();
    if (root) await rm(root, { recursive: true, force: true });
    if (previousMode === undefined) delete process.env.BLOB_STORAGE;
    else process.env.BLOB_STORAGE = previousMode;
    if (previousPath === undefined) delete process.env.BLOB_STORAGE_PATH;
    else process.env.BLOB_STORAGE_PATH = previousPath;
  });

  it("removes the photo and answer-script files when a pupil is erased", async () => {
    assert.equal(await exists(photoPath), true);
    assert.equal(await exists(pagePath), true);
    const res = await server.request(`/api/students/${pupil.id}`, { method: "DELETE", jar: principal.jar });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.filesRemoved, 2);
    assert.equal(await exists(photoPath), false);
    assert.equal(await exists(pagePath), false);
    const left = await runWithTenant(tenantId, () => prisma.student.findUnique({ where: { id: pupil.id } }));
    assert.equal(left, null);
  });
});
