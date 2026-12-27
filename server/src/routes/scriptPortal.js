import { Router } from "express";
import jwt from "jsonwebtoken";
import multer from "multer";
import { prisma } from "../lib/prisma.js";
import { attemptLimit, rateLimit } from "../lib/rateLimit.js";
import { hashPortalToken } from "../lib/portalToken.js";
import { runWithoutTenant, runWithTenant } from "../lib/tenant.js";
import { schoolSessionBlock } from "../middleware/auth.js";
import { ensureAnswerScriptsSchema } from "../lib/ensureSchema.js";
import { deleteBlob, putBlob } from "../lib/blobStore.js";
import { logActivity } from "../lib/activityAudit.js";
import { studentTakesSubject } from "../lib/electiveEnrollment.js";
import {
  IDENTITY_MISMATCH,
  MAX_IMAGE_BYTES,
  MAX_SCRIPT_PAGES,
  SCRIPT_SUBMITTED,
  batchByteError,
  activeTimetableSlot,
  matchStudentIdentity,
  studentImageError,
} from "../lib/answerScripts.js";
import {
  loadAnswerScriptExam,
  ensurePaperRecord,
  publicWindow,
  readStoredBlob,
  studentsForSubject,
} from "../lib/answerScriptExam.js";
import { STUDENT_SCRIPT_UPLOAD_OFF, studentScriptUploadEnabled } from "../lib/roleFeatures.js";

async function schoolAllowsStudentUpload(tenantId) {
  const school = await prisma.school.findUnique({
    where: { id: tenantId },
    select: { optionalModules: true },
  });
  return studentScriptUploadEnabled(school?.optionalModules);
}

export const scriptPortalRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 6 },
});

const portalLimit = rateLimit({
  name: "script-portal",
  windowMs: 15 * 60 * 1000,
  // A whole year group may upload from one school connection; guesses are limited per pupil below.
  max: 300,
  message: "Too many upload attempts. Wait a few minutes and try again.",
});

/** Wrong details for one pupil, wherever they come from. */
const identityAttempts = attemptLimit({ name: "script-identity", max: 10 });

async function ready() {
  await ensureAnswerScriptsSchema();
}

async function windowByToken(token) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  return runWithoutTenant(() =>
    prisma.answerScriptWindow.findUnique({ where: { tokenHash: hashPortalToken(token) } })
  );
}

function signStudent(session) {
  if (!process.env.JWT_SECRET) {
    const error = new Error("Server is not configured for portal links.");
    error.status = 500;
    error.expose = true;
    throw error;
  }
  return jwt.sign(
    {
      kind: "script-portal",
      tenantId: session.tenantId,
      examId: session.examId,
      studentId: session.studentId,
      windowId: session.windowId,
      tokenHash: session.tokenHash,
    },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "2h" }
  );
}

async function portalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!bearer) return res.status(401).json({ error: "Sign in with your class and roll number again." });
  let payload;
  try {
    payload = jwt.verify(bearer, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "This upload session has expired. Enter your details again." });
  }
  if (payload?.kind !== "script-portal" || !payload.tenantId || !payload.studentId || !payload.examId) {
    return res.status(401).json({ error: "This upload session is not valid. Enter your details again." });
  }
  const blocked = await schoolSessionBlock(payload.tenantId);
  if (blocked) return res.status(blocked.status).json({ error: blocked.error });
  return runWithTenant(payload.tenantId, async () => {
    try {
      await ready();
      const bundle = await loadAnswerScriptExam(payload.examId);
      const student = bundle?.students.find((row) => row.id === payload.studentId);
      if (!bundle?.window || bundle.window.id !== payload.windowId || !student) {
        return res.status(401).json({ error: "This upload session is not valid. Enter your details again." });
      }
      if (!payload.tokenHash || payload.tokenHash !== bundle.window.tokenHash) {
        return res.status(401).json({ error: "This upload session is not valid. Enter your details again." });
      }
      if (!(await schoolAllowsStudentUpload(payload.tenantId))) {
        return res.status(403).json({ error: STUDENT_SCRIPT_UPLOAD_OFF });
      }
      const view = publicWindow(bundle);
      if (view.state !== "open") {
        return res.status(403).json({ error: view.error || "Upload is not open.", portal: view });
      }
      req.scriptPortal = { bundle, student };
      next();
    } catch (error) {
      next(error);
    }
  });
}

function portalLinkView(bundle) {
  const view = publicWindow(bundle);
  if (view.state !== "open") return view;
  return {
    ...view,
    label: "One exam link. Only the subject on the timetable can be uploaded.",
  };
}

function portalWritable(bundle) {
  const view = publicWindow(bundle);
  if (view.state === "open") return null;
  return { status: 403, error: view.error || "Upload is not open.", portal: view };
}

function closedSubjectView(active) {
  const named = active.next || active.slot;
  return {
    subjectId: named?.subjectId || "timetable",
    name: named?.subjectName || "Answer script",
    state: active.state === "missing" ? "closed" : active.state,
    stateLabel: active.state === "scheduled" ? "Upload is not open yet" : "Upload is not open",
    stateError: active.error,
    opensAt: active.opensAt,
    closesAt: active.closesAt,
    scriptId: null,
    submittedAt: null,
    pageCount: 0,
    marked: false,
    pages: [],
  };
}

function subjectViews(bundle, student, now = new Date()) {
  const active = activeTimetableSlot(bundle.schedules, student.className, now);
  if (active.state !== "open") return [closedSubjectView(active)];
  const subject = bundle.subjectsById.get(active.slot.subjectId);
  if (
    !subject ||
    subject.className !== student.className ||
    !studentTakesSubject(subject, student.id, bundle.enrollmentKeys)
  ) {
    return [
      closedSubjectView({
        ...active,
        state: "closed",
        error: `You are not enrolled for ${active.slot.subjectName}.`,
      }),
    ];
  }
  const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
  const pages = script ? bundle.pagesByScript.get(script.id) || [] : [];
  const marked = (script && (bundle.awardsByScript.get(script.id) || []).length > 0) || false;
  return [
    {
      subjectId: subject.id,
      name: subject.name,
      state: "open",
      stateLabel: "Upload is open",
      stateError: null,
      opensAt: active.opensAt,
      closesAt: active.closesAt,
      scriptId: script?.id || null,
      submittedAt: script?.submittedAt || null,
      pageCount: pages.length,
      marked,
      pages: pages.map((page) => ({ id: page.id, sortOrder: page.sortOrder })),
    },
  ];
}

function timetableAllows(bundle, student, subjectId, now = new Date()) {
  const active = activeTimetableSlot(bundle.schedules, student.className, now);
  if (active.state !== "open" || active.slot?.subjectId !== subjectId) {
    const name = active.slot?.subjectName;
    return {
      error: name ? `Only the ${name} answer script can be uploaded now.` : active.error,
    };
  }
  return { active };
}

scriptPortalRouter.post("/meta", portalLimit, async (req, res) => {
  await ready();
  const row = await windowByToken(req.body?.token);
  if (!row) {
    return res.status(401).json({
      error: "This upload link is not valid. Ask the exam co-ordinator for the current link.",
    });
  }
  const payload = await runWithTenant(row.tenantId, async () => {
    if (!(await schoolAllowsStudentUpload(row.tenantId))) {
      return { blocked: true };
    }
    const bundle = await loadAnswerScriptExam(row.examId);
    if (!bundle) return null;
    const school = await prisma.school.findUnique({
      where: { id: row.tenantId },
      select: { name: true },
    });
    const view = portalLinkView(bundle);
    return {
      ...view,
      schoolName: school?.name || "",
      sections:
        view.state === "open" || view.state === "scheduled"
          ? bundle.sections.map((section) => ({ className: section.className, section: section.section }))
          : [],
    };
  });
  if (payload?.blocked) return res.status(403).json({ error: STUDENT_SCRIPT_UPLOAD_OFF });
  if (!payload) return res.status(404).json({ error: "This exam is no longer available." });
  res.json(payload);
});

scriptPortalRouter.post("/session", portalLimit, async (req, res) => {
  await ready();
  const row = await windowByToken(req.body?.token);
  if (!row) {
    return res.status(401).json({
      error: "This upload link is not valid. Ask the exam co-ordinator for the current link.",
    });
  }
  const result = await runWithTenant(row.tenantId, async () => {
    if (!(await schoolAllowsStudentUpload(row.tenantId))) {
      return { status: 403, error: STUDENT_SCRIPT_UPLOAD_OFF };
    }
    const bundle = await loadAnswerScriptExam(row.examId);
    if (!bundle) return { status: 404, error: "This exam is no longer available." };
    const view = portalLinkView(bundle);
    if (view.state !== "open") return { status: 403, error: view.error, portal: view };
    const { className, section, rollNo } = req.body || {};
    const claimed = [row.id, className, section, rollNo].map((part) => String(part ?? "").trim().toLowerCase()).join("|");
    if (!(await identityAttempts.take(claimed))) {
      return { status: 429, error: "Too many attempts for this roll number. Wait 15 minutes, or ask the exam co-ordinator." };
    }
    const matched = matchStudentIdentity(bundle.students, req.body || {});
    if (matched.error) return { status: 400, error: IDENTITY_MISMATCH };
    await identityAttempts.clear(claimed);
    const student = bundle.students.find((item) => item.id === matched.student.id);
    const token = signStudent({
      tenantId: row.tenantId,
      examId: row.examId,
      studentId: student.id,
      windowId: row.id,
      tokenHash: row.tokenHash,
    });
    return {
      status: 200,
      body: {
        token,
        student: {
          id: student.id,
          name: student.name,
          rollNo: student.rollNo,
          className: student.className,
          section: student.section,
        },
        portal: view,
        subjects: subjectViews(bundle, student),
      },
    };
  });
  if (result.body) return res.status(result.status).json(result.body);
  return res.status(result.status).json({ error: result.error, portal: result.portal });
});

const portalWriteLimit = rateLimit({
  name: "script-portal-write",
  windowMs: 15 * 60 * 1000,
  max: 180,
  message: "Too many upload attempts. Wait a few minutes and try again.",
});

scriptPortalRouter.get("/me", portalAuth, portalWriteLimit, async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  res.json({
    student: {
      id: student.id,
      name: student.name,
      rollNo: student.rollNo,
      className: student.className,
      section: student.section,
    },
    portal: portalLinkView(bundle),
    subjects: subjectViews(bundle, student),
  });
});

async function subjectForStudent(bundle, student, subjectId) {
  const subject = bundle.subjectsById.get(subjectId);
  if (!subject || subject.className !== student.className) {
    return { status: 404, error: "That subject is not on your exam." };
  }
  if (!studentTakesSubject(subject, student.id, bundle.enrollmentKeys)) {
    return { status: 403, error: "You are not enrolled for this subject." };
  }
  if (!studentsForSubject(bundle, subject).some((row) => row.id === student.id)) {
    return { status: 403, error: "You are not enrolled for this subject." };
  }
  return { subject };
}

async function scriptMarkCount(scriptId) {
  if (!scriptId) return 0;
  return prisma.answerScriptMark.count({ where: { scriptId } });
}

scriptPortalRouter.post("/pages", portalAuth, portalWriteLimit, upload.array("files", 6), async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  const closed = portalWritable(bundle);
  if (closed) return res.status(closed.status).json({ error: closed.error, portal: closed.portal });
  const checked = await subjectForStudent(bundle, student, String(req.body?.subjectId || ""));
  if (checked.error) return res.status(checked.status).json({ error: checked.error });
  const gate = timetableAllows(bundle, student, checked.subject.id);
  if (gate.error) return res.status(403).json({ error: gate.error });
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "Choose at least one photo." });
  const tooBig = batchByteError(files.map((file) => file.buffer));
  if (tooBig) return res.status(400).json({ error: tooBig });
  const ensured = await ensurePaperRecord(bundle, checked.subject.id);
  if (ensured.error) return res.status(ensured.status).json({ error: ensured.error });
  let script = bundle.scriptsByStudentSubject.get(`${student.id}:${checked.subject.id}`);
  if (!script) {
    script = await prisma.answerScript.create({
      data: {
        examId: bundle.exam.id,
        paperId: ensured.paper.id,
        studentId: student.id,
        subjectId: checked.subject.id,
        status: "UPLOADED",
      },
      select: { id: true, studentId: true, subjectId: true, paperId: true, status: true, submittedAt: true },
    });
  }
  if (script.submittedAt) return res.status(409).json({ error: SCRIPT_SUBMITTED });
  if ((await scriptMarkCount(script.id)) > 0) {
    return res.status(409).json({
      error: "Your teacher has already started marking this script. Ask the exam co-ordinator if you need to replace it.",
    });
  }
  const prepared = [];
  for (const file of files) {
    const image = studentImageError(file.buffer, file.mimetype);
    if (image.error) return res.status(400).json({ error: image.error });
    prepared.push({ file, mime: image.mime });
  }
  let saved;
  try {
    saved = await prisma.$transaction(async (tx) => {
    const existingCount = await tx.answerScriptPage.count({ where: { scriptId: script.id } });
    if (existingCount + prepared.length > MAX_SCRIPT_PAGES) {
      const error = new Error(
        `A script can have at most ${MAX_SCRIPT_PAGES} photos. Remove a page before adding another.`
      );
      error.status = 400;
      throw error;
    }
    const pages = [];
    let sort = existingCount;
    for (const item of prepared) {
      const stored = await putBlob({
        kind: "answer-script",
        tenantId: bundle.window.tenantId,
        entityId: script.id,
        bytes: item.file.buffer,
        mimeType: item.mime,
      });
      const page = await tx.answerScriptPage.create({
        data: {
          scriptId: script.id,
          sortOrder: sort,
          mimeType: item.mime,
          byteSize: item.file.buffer.length,
          bytes: stored.bytes,
          storageKey: stored.storageKey,
        },
        select: { id: true, sortOrder: true, mimeType: true },
      });
      sort += 1;
      pages.push(page);
    }
    return pages;
    });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ error: error.message });
    throw error;
  }
  res.status(201).json({ scriptId: script.id, pages: saved });
});

scriptPortalRouter.delete("/pages/:pageId", portalAuth, portalWriteLimit, async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  const closed = portalWritable(bundle);
  if (closed) return res.status(closed.status).json({ error: closed.error, portal: closed.portal });
  const page = await prisma.answerScriptPage.findUnique({ where: { id: req.params.pageId } });
  if (!page) return res.status(404).json({ error: "That page was not found." });
  const script = await prisma.answerScript.findUnique({ where: { id: page.scriptId } });
  if (!script || script.studentId !== student.id || script.examId !== bundle.exam.id) {
    return res.status(403).json({ error: "You can only remove photos from your own script." });
  }
  const subject = bundle.subjectsById.get(script.subjectId);
  const gate = timetableAllows(bundle, student, script.subjectId);
  if (gate.error) return res.status(403).json({ error: gate.error });
  if (script.submittedAt) return res.status(409).json({ error: SCRIPT_SUBMITTED });
  if ((await scriptMarkCount(script.id)) > 0) {
    return res.status(409).json({
      error: "Your teacher has already started marking this script. Ask the exam co-ordinator if you need to replace it.",
    });
  }
  await prisma.answerScriptPage.delete({ where: { id: page.id } });
  await deleteBlob(page.storageKey);
  const left = await prisma.answerScriptPage.count({ where: { scriptId: script.id } });
  if (!left) {
    await prisma.answerScript.update({ where: { id: script.id }, data: { submittedAt: null, status: "UPLOADED" } });
  }
  res.json({ ok: true, pageCount: left, subjectName: subject?.name || "" });
});

scriptPortalRouter.post("/pages/:pageId/move", portalAuth, portalWriteLimit, async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  const closed = portalWritable(bundle);
  if (closed) return res.status(closed.status).json({ error: closed.error, portal: closed.portal });
  const page = await prisma.answerScriptPage.findUnique({ where: { id: req.params.pageId } });
  if (!page) return res.status(404).json({ error: "That page was not found." });
  const script = await prisma.answerScript.findUnique({ where: { id: page.scriptId } });
  if (!script || script.studentId !== student.id) {
    return res.status(403).json({ error: "You can only reorder photos on your own script." });
  }
  const gate = timetableAllows(bundle, student, script.subjectId);
  if (gate.error) return res.status(403).json({ error: gate.error });
  if (script.submittedAt) return res.status(409).json({ error: SCRIPT_SUBMITTED });
  const pages = await prisma.answerScriptPage.findMany({
    where: { scriptId: script.id },
    select: { id: true },
    orderBy: { sortOrder: "asc" },
  });
  const index = pages.findIndex((row) => row.id === page.id);
  const direction = req.body?.direction === "up" ? -1 : 1;
  const next = index + direction;
  if (index < 0 || next < 0 || next >= pages.length) return res.json({ ok: true });
  const order = pages.map((row) => row.id);
  const [moved] = order.splice(index, 1);
  order.splice(next, 0, moved);
  await prisma.$transaction(
    order.map((id, sortOrder) => prisma.answerScriptPage.update({ where: { id }, data: { sortOrder } }))
  );
  res.json({ ok: true, pageIds: order });
});

scriptPortalRouter.post("/submit", portalAuth, portalWriteLimit, async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  const closed = portalWritable(bundle);
  if (closed) return res.status(closed.status).json({ error: closed.error, portal: closed.portal });
  const checked = await subjectForStudent(bundle, student, String(req.body?.subjectId || ""));
  if (checked.error) return res.status(checked.status).json({ error: checked.error });
  const gate = timetableAllows(bundle, student, checked.subject.id);
  if (gate.error) return res.status(403).json({ error: gate.error });
  const script = await prisma.answerScript.findFirst({
    where: { studentId: student.id, subjectId: checked.subject.id, examId: bundle.exam.id },
    select: { id: true, submittedAt: true },
  });
  if (!script) return res.status(400).json({ error: "Add at least one photo before submitting." });
  if (script.submittedAt) return res.status(409).json({ error: SCRIPT_SUBMITTED });
  const pages = await prisma.answerScriptPage.count({ where: { scriptId: script.id } });
  if (!pages) return res.status(400).json({ error: "Add at least one photo before submitting." });
  if ((await scriptMarkCount(script.id)) > 0) {
    return res.status(409).json({
      error: "Your teacher has already started marking this script, so it cannot be submitted again.",
    });
  }
  const updated = await prisma.answerScript.update({
    where: { id: script.id },
    data: { submittedAt: new Date(), status: "UPLOADED" },
    select: { submittedAt: true },
  });
  await logActivity({
    actorId: bundle.window.createdById,
    action: "ANSWER_SCRIPT_SUBMITTED",
    summary: `Student submitted an answer script · ${student.name} · ${checked.subject.name} · ${bundle.exam.name}`,
    examId: bundle.exam.id,
    meta: { studentId: student.id, subjectId: checked.subject.id, pageCount: pages },
  });
  res.json({
    ok: true,
    submittedAt: updated.submittedAt,
    message: `${checked.subject.name} submitted with ${pages} photo${pages === 1 ? "" : "s"}.`,
  });
});

scriptPortalRouter.get("/pages/:pageId", portalAuth, portalWriteLimit, async (req, res) => {
  const { bundle, student } = req.scriptPortal;
  const page = await prisma.answerScriptPage.findUnique({ where: { id: req.params.pageId } });
  if (!page) return res.status(404).json({ error: "That page was not found." });
  const script = await prisma.answerScript.findUnique({
    where: { id: page.scriptId },
    select: { studentId: true, examId: true },
  });
  if (!script || script.studentId !== student.id || script.examId !== bundle.exam.id) {
    return res.status(403).json({ error: "You can only open your own photos." });
  }
  const bytes = await readStoredBlob(page);
  if (!bytes) return res.status(404).json({ error: "This photo is missing. Upload it again." });
  res.setHeader("Content-Type", page.mimeType || "image/jpeg");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(bytes);
});
