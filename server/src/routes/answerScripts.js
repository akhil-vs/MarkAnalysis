import { Router } from "express";
import multer from "multer";
import ExcelJS from "exceljs";
import { prisma } from "../lib/prisma.js";
import { auth, requireFeature } from "../middleware/auth.js";
import { rateLimit } from "../lib/rateLimit.js";
import { requireSchoolTenant, requireTenantId } from "../lib/tenant.js";
import { ensureAnswerScriptsSchema } from "../lib/ensureSchema.js";
import { hashPortalToken, mintPortalToken } from "../lib/portalToken.js";
import { deleteBlob, putBlob } from "../lib/blobStore.js";
import { logActivity } from "../lib/activityAudit.js";
import { parseMarkEntry, writeMarkPlans, writePlan } from "../lib/markSave.js";
import { auditValueFor } from "../lib/markCodes.js";
import { contentDispositionAttachment } from "../lib/downloadName.js";
import { studentTakesSubject } from "../lib/electiveEnrollment.js";
import {
  MAX_IMAGE_BYTES,
  MAX_QUESTION_PAPER_FILES,
  assignedTeacherNames,
  batchByteError,
  canMarkPaper,
  examTimetableBounds,
  hasSecondIdentifier,
  normalizeAwards,
  normalizeQuestions,
  parsePaperWindowInput,
  timetableStatusForClasses,
  planRegisterCopy,
  questionPaperFileError,
  schemeIsLocked,
  validationLabel,
  windowState,
} from "../lib/answerScripts.js";
import { readQuestionPaper, sanitizeAiError, QuestionPaperReadError } from "../lib/questionPaperAi.js";
import { getSchoolProfile } from "../lib/school.js";
import { STUDENT_SCRIPT_UPLOAD_OFF, studentScriptUploadEnabled } from "../lib/roleFeatures.js";
import { parsePrivacySettings } from "../lib/pupilPrivacy.js";
import {
  ensurePaperRecord,
  loadAnswerScriptExam,
  markingPointsOf,
  paperSummary,
  publicWindow,
  readStoredBlob,
  studentsForSubject,
  visibleStudents,
  canOpenAnswerScriptPage,
} from "../lib/answerScriptExam.js";

export const answerScriptsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 8 },
});

const scriptWriteLimit = rateLimit({
  name: "answer-script-write",
  windowMs: 15 * 60 * 1000,
  max: 80,
  message: "Too many answer-script writes. Try again in a few minutes.",
});

answerScriptsRouter.use(auth, requireSchoolTenant, requireFeature("answerScripts"), async (_req, _res, next) => {
  try {
    await ensureAnswerScriptsSchema();
    next();
  } catch (error) {
    next(error);
  }
});

function isScheduler(user) {
  return user?.role === "PRINCIPAL" || user?.role === "EXAM_COORDINATOR";
}

async function studentUploadEnabled() {
  const school = await prisma.school.findUnique({
    where: { id: requireTenantId() },
    select: { optionalModules: true },
  });
  return studentScriptUploadEnabled(school?.optionalModules);
}

async function refuseStudentUpload(res) {
  if (await studentUploadEnabled()) return false;
  res.status(403).json({ error: STUDENT_SCRIPT_UPLOAD_OFF });
  return true;
}

function denyScheduler(res) {
  return res.status(403).json({
    error: "Only the exam co-ordinator can change the upload window or the question paper.",
  });
}

async function bundleOr404(examId, res) {
  if (!examId) {
    res.status(400).json({ error: "Choose an exam." });
    return null;
  }
  const bundle = await loadAnswerScriptExam(String(examId));
  if (!bundle) {
    res.status(404).json({ error: "Exam not found." });
    return null;
  }
  return bundle;
}

function subjectsFor(bundle, user) {
  if (isScheduler(user)) return bundle.subjects;
  return bundle.subjects.filter((subject) => visibleStudents(bundle, subject, user).length > 0);
}

function windowPayload(row, token) {
  const state = windowState(row);
  return {
    id: row?.id || null,
    opensAt: row?.opensAt || null,
    closesAt: row?.closesAt || null,
    revokedAt: row?.revokedAt || null,
    state: state.state,
    stateLabel: state.label,
    stateError: state.error,
    token: token || null,
    portalPath: token ? `/script-portal#t=${encodeURIComponent(token)}` : null,
  };
}

answerScriptsRouter.get("/", async (req, res) => {
  const bundle = await bundleOr404(req.query.examId, res);
  if (!bundle) return;
  const subjects = subjectsFor(bundle, req.user);
  res.json({
    exam: {
      id: bundle.exam.id,
      name: bundle.exam.name,
      term: bundle.exam.term,
      academicYear: bundle.exam.academicYear,
    },
    canSchedule: isScheduler(req.user),
    studentUploadEnabled: await studentUploadEnabled(),
    window: windowPayload(bundle.window, null),
    portal: publicWindow(bundle),
    timeZone: bundle.timeZone,
    hasTimetable: bundle.schedules.length > 0,
    timetable: timetableStatusForClasses(
      bundle.schedules,
      bundle.sections.map((section) => section.className)
    ),
    papers: subjects.map((subject) => paperSummary(bundle, subject, req.user)),
    cannotSignIn: isScheduler(req.user)
      ? bundle.students
          .filter((student) => !hasSecondIdentifier(student))
          .map(({ id, name, rollNo, className, section }) => ({ id, name, rollNo, className, section }))
      : [],
    sections: bundle.sections
      .filter((section) =>
        isScheduler(req.user) || section.classTeacherId === req.user.userId
      )
      .map((section) => ({
        id: section.id,
        className: section.className,
        section: section.section,
        classTeacher: bundle.usersById.get(section.classTeacherId)?.name || null,
        mine: section.classTeacherId === req.user.userId,
      })),
  });
});

answerScriptsRouter.post("/windows", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  if (await refuseStudentUpload(res)) return;
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const parsed = examTimetableBounds(bundle.schedules);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const missingIdentity = bundle.students.filter((student) => !hasSecondIdentifier(student));
  if (missingIdentity.length) {
    return res.status(400).json({
      error: `${missingIdentity.length} student${missingIdentity.length === 1 ? "" : "s"} cannot sign in yet. Add an admission number or a date of birth before sharing the link.`,
    });
  }
  let token = null;
  let row = bundle.window;
  if (!row) {
    token = mintPortalToken();
    row = await prisma.answerScriptWindow.create({
      data: {
        examId: bundle.exam.id,
        tokenHash: hashPortalToken(token),
        opensAt: parsed.opensAt,
        closesAt: parsed.closesAt,
        createdById: req.user.userId,
      },
    });
    await logActivity({
      actorId: req.user.userId,
      action: "ANSWER_WINDOW_CREATED",
      summary: `Opened answer-script upload · ${bundle.exam.name}`,
      examId: bundle.exam.id,
    });
  } else {
    row = await prisma.answerScriptWindow.update({
      where: { id: row.id },
      data: { opensAt: parsed.opensAt, closesAt: parsed.closesAt },
    });
    await logActivity({
      actorId: req.user.userId,
      action: "ANSWER_WINDOW_UPDATED",
      summary: `Updated answer-script upload times · ${bundle.exam.name}`,
      examId: bundle.exam.id,
    });
  }
  res.status(token ? 201 : 200).json({
    window: windowPayload(row, token),
    message: token
      ? "Copy the student link now. It is shown only this once. Students can upload only the subject the exam timetable has on at that moment."
      : "The link still works. It follows the exam timetable, so only one subject is open at a time.",
  });
});

answerScriptsRouter.post("/windows/:examId/revoke", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const bundle = await bundleOr404(req.params.examId, res);
  if (!bundle?.window) return res.status(404).json({ error: "This exam has no upload link yet." });
  const revoke = req.body?.revoked !== false;
  if (!revoke && (await refuseStudentUpload(res))) return;
  const row = await prisma.answerScriptWindow.update({
    where: { id: bundle.window.id },
    data: { revokedAt: revoke ? new Date() : null },
  });
  await logActivity({
    actorId: req.user.userId,
    action: revoke ? "ANSWER_WINDOW_REVOKED" : "ANSWER_WINDOW_UPDATED",
    summary: `${revoke ? "Closed" : "Reopened"} the answer-script link · ${bundle.exam.name}`,
    examId: bundle.exam.id,
  });
  res.json({ window: windowPayload(row, null) });
});

answerScriptsRouter.post("/windows/:examId/rotate-link", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  if (await refuseStudentUpload(res)) return;
  const bundle = await bundleOr404(req.params.examId, res);
  if (!bundle?.window) return res.status(404).json({ error: "Save the upload window before generating a link." });
  const token = mintPortalToken();
  const row = await prisma.answerScriptWindow.update({
    where: { id: bundle.window.id },
    data: { tokenHash: hashPortalToken(token) },
  });
  await logActivity({
    actorId: req.user.userId,
    action: "ANSWER_WINDOW_UPDATED",
    summary: `Replaced the answer-script student link · ${bundle.exam.name}`,
    examId: bundle.exam.id,
  });
  res.json({
    window: windowPayload(row, token),
    message: "Copy the new student link now. The previous link no longer works.",
  });
});

answerScriptsRouter.put("/papers/:subjectId/window", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const ensured = await ensurePaperRecord(bundle, req.params.subjectId);
  if (ensured.error) return res.status(ensured.status).json({ error: ensured.error });
  const parsed = parsePaperWindowInput(req.body || {});
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  await prisma.answerScriptPaper.update({
    where: { id: ensured.paper.id },
    data: { opensAt: parsed.opensAt, closesAt: parsed.closesAt },
  });
  res.json({ ok: true, opensAt: parsed.opensAt, closesAt: parsed.closesAt });
});

async function lockedPaper(paperId) {
  const questions = await prisma.answerScriptQuestion.findMany({
    where: { paperId },
    select: { id: true },
  });
  if (!questions.length) return false;
  const count = await prisma.answerScriptMark.count({
    where: { questionId: { in: questions.map((question) => question.id) } },
  });
  return schemeIsLocked(count);
}

answerScriptsRouter.post("/papers/:subjectId/files", scriptWriteLimit, upload.array("files", 8), async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const ensured = await ensurePaperRecord(bundle, req.params.subjectId);
  if (ensured.error) return res.status(ensured.status).json({ error: ensured.error });
  if (await lockedPaper(ensured.paper.id)) {
    return res.status(409).json({
      error: "Marking has started, so the question paper can no longer be replaced.",
    });
  }
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "Choose a PDF or photos of the question paper." });
  const existing = await prisma.answerScriptPaperFile.count({ where: { paperId: ensured.paper.id } });
  if (existing + files.length > MAX_QUESTION_PAPER_FILES) {
    return res.status(400).json({
      error: `A question paper can have at most ${MAX_QUESTION_PAPER_FILES} files.`,
    });
  }
  const tooBig = batchByteError(files.map((file) => file.buffer));
  if (tooBig) return res.status(400).json({ error: tooBig });
  let sort = existing;
  const saved = [];
  for (const file of files) {
    const checked = questionPaperFileError(file.buffer, file.mimetype);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const stored = await putBlob({
      kind: "answer-script",
      tenantId: req.user.tenantId,
      entityId: ensured.paper.id,
      bytes: file.buffer,
      mimeType: checked.mime,
    });
    const row = await prisma.answerScriptPaperFile.create({
      data: {
        paperId: ensured.paper.id,
        sortOrder: sort,
        mimeType: checked.mime,
        byteSize: file.buffer.length,
        bytes: stored.bytes,
        storageKey: stored.storageKey,
        originalName: String(file.originalname || "").slice(0, 180) || null,
      },
      select: { id: true, sortOrder: true, mimeType: true, byteSize: true, originalName: true },
    });
    sort += 1;
    saved.push(row);
  }
  res.status(201).json({ files: saved });
});

answerScriptsRouter.delete("/paper-files/:fileId", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const file = await prisma.answerScriptPaperFile.findUnique({
    where: { id: req.params.fileId },
    select: { id: true, paperId: true, storageKey: true },
  });
  if (!file) return res.status(404).json({ error: "That question-paper file was not found." });
  if (await lockedPaper(file.paperId)) {
    return res.status(409).json({
      error: "Marking has started, so the question paper can no longer be changed.",
    });
  }
  await prisma.answerScriptPaperFile.delete({ where: { id: file.id } });
  await deleteBlob(file.storageKey);
  res.json({ ok: true });
});

answerScriptsRouter.get("/paper-files/:fileId", async (req, res) => {
  const file = await prisma.answerScriptPaperFile.findUnique({ where: { id: req.params.fileId } });
  if (!file) return res.status(404).json({ error: "That question-paper file was not found." });
  const paper = await prisma.answerScriptPaper.findUnique({
    where: { id: file.paperId },
    select: { examId: true, subjectId: true },
  });
  if (!paper) return res.status(404).json({ error: "Question paper not found." });
  const bundle = await loadAnswerScriptExam(paper.examId);
  const subject = bundle?.subjectsById.get(paper.subjectId);
  if (!bundle || !subject || !subjectsFor(bundle, req.user).some((row) => row.id === subject.id)) {
    return res.status(403).json({ error: "You cannot open this question paper." });
  }
  const bytes = await readStoredBlob(file);
  if (!bytes) return res.status(404).json({ error: "The question-paper file is missing. Upload it again." });
  res.setHeader("Content-Type", file.mimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(bytes);
});

answerScriptsRouter.post("/papers/:subjectId/read", scriptWriteLimit, async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const privacy = parsePrivacySettings((await getSchoolProfile())?.privacySettings);
  if (!privacy.questionPaperAi) {
    return res.status(403).json({
      error: "This school has not turned on question-paper reading. Enter the questions yourself, or ask the principal to turn it on.",
    });
  }
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const subject = bundle.subjectsById.get(req.params.subjectId);
  const paper = bundle.papersBySubject.get(req.params.subjectId);
  if (!subject || !paper) {
    return res.status(400).json({ error: "Upload the question paper before reading it." });
  }
  if (schemeIsLocked(bundle.awardCountByPaper.get(paper.id) || 0)) {
    return res.status(409).json({
      error: "Marking has started, so the question list can no longer be replaced.",
    });
  }
  const stored = await prisma.answerScriptPaperFile.findMany({
    where: { paperId: paper.id },
    orderBy: { sortOrder: "asc" },
  });
  const files = [];
  for (const file of stored) {
    const bytes = await readStoredBlob(file);
    if (!bytes) {
      return res.status(422).json({
        error: "One question-paper file could not be loaded. Remove it and upload it again.",
      });
    }
    files.push({ mimeType: file.mimeType, bytes });
  }
  try {
    const guide = await readQuestionPaper({
      files,
      subjectName: `${subject.name} (${subject.className})`,
      subjectMaxMarks: subject.maxMarks,
    });
    await replaceQuestions(paper.id, guide.questions);
    await prisma.answerScriptPaper.update({
      where: { id: paper.id },
      data: {
        schemeStatus: "EXTRACTED",
        aiModel: guide.model,
        aiReadAt: new Date(),
        aiError: null,
        confirmedAt: null,
        confirmedById: null,
      },
    });
    res.json({
      questions: guide.questions,
      warning: guide.warning,
      model: guide.model,
      message: guide.warning
        ? guide.warning
        : "Review the questions, expected answers, and marking points, then confirm the paper.",
    });
  } catch (error) {
    const message =
      error instanceof QuestionPaperReadError
        ? error.message
        : `The question paper could not be read. ${sanitizeAiError(error)}`;
    await prisma.answerScriptPaper.update({
      where: { id: paper.id },
      data: { aiError: message },
    });
    res.status(error.status || 422).json({ error: message });
  }
});

async function replaceQuestions(paperId, questions) {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.answerScriptQuestion.findMany({
      where: { paperId },
      select: { id: true },
    });
    if (existing.length) {
      await tx.answerScriptMark.deleteMany({
        where: { questionId: { in: existing.map((question) => question.id) } },
      });
      await tx.answerScriptQuestion.deleteMany({ where: { paperId } });
    }
    if (!questions.length) return;
    await tx.answerScriptQuestion.createMany({
      data: questions.map((question) => ({
        paperId,
        label: question.label,
        prompt: question.prompt,
        maxMarks: question.maxMarks,
        expectedAnswer: question.expectedAnswer,
        markingPoints: question.markingPoints,
        sortOrder: question.sortOrder,
      })),
    });
  });
}

answerScriptsRouter.put("/papers/:subjectId/questions", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const ensured = await ensurePaperRecord(bundle, req.params.subjectId);
  if (ensured.error) return res.status(ensured.status).json({ error: ensured.error });
  if (schemeIsLocked(bundle.awardCountByPaper.get(ensured.paper.id) || 0)) {
    return res.status(409).json({
      error: "Marking has started, so the question list can no longer be changed.",
    });
  }
  const normalized = normalizeQuestions(req.body?.questions, ensured.subject.maxMarks, {
    enforceCeiling: false,
  });
  if (normalized.error) return res.status(400).json({ error: normalized.error });
  await replaceQuestions(ensured.paper.id, normalized.questions);
  await prisma.answerScriptPaper.update({
    where: { id: ensured.paper.id },
    data: { schemeStatus: "EXTRACTED", confirmedAt: null, confirmedById: null, aiError: null },
  });
  res.json({ questions: normalized.questions, warning: normalized.warning, schemeStatus: "EXTRACTED" });
});

answerScriptsRouter.post("/papers/:subjectId/confirm", async (req, res) => {
  if (!isScheduler(req.user)) return denyScheduler(res);
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const paper = bundle.papersBySubject.get(req.params.subjectId);
  const subject = bundle.subjectsById.get(req.params.subjectId);
  if (!paper || !subject) return res.status(400).json({ error: "Add the questions before confirming the paper." });
  const questions = bundle.questionsByPaper.get(paper.id) || [];
  const normalized = normalizeQuestions(questions, subject.maxMarks, { enforceCeiling: true });
  if (normalized.error) return res.status(400).json({ error: normalized.error });
  await prisma.answerScriptPaper.update({
    where: { id: paper.id },
    data: {
      schemeStatus: "CONFIRMED",
      confirmedAt: new Date(),
      confirmedById: req.user.userId,
      aiError: null,
    },
  });
  await logActivity({
    actorId: req.user.userId,
    action: "ANSWER_SCHEME_CONFIRMED",
    summary: `Confirmed the question paper · ${subject.name} · class ${subject.className} · ${bundle.exam.name}`,
    examId: bundle.exam.id,
  });
  res.json({ schemeStatus: "CONFIRMED", questionCount: questions.length, schemeTotal: normalized.total });
});

answerScriptsRouter.get("/papers/:subjectId", async (req, res) => {
  const bundle = await bundleOr404(req.query.examId, res);
  if (!bundle) return;
  const subject = bundle.subjectsById.get(req.params.subjectId);
  if (!subject || !subjectsFor(bundle, req.user).some((row) => row.id === subject.id)) {
    return res.status(404).json({ error: "That subject is not on this exam for you." });
  }
  const paper = bundle.papersBySubject.get(subject.id) || null;
  const questions = paper ? bundle.questionsByPaper.get(paper.id) || [] : [];
  const students = visibleStudents(bundle, subject, req.user).map((student) => {
    const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
    const pages = script ? bundle.pagesByScript.get(script.id) || [] : [];
    const awards = script ? bundle.awardsByScript.get(script.id) || [] : [];
    const total = scriptTotal(questions, awards);
    const teachers = assignedTeacherNames(
      student.classSectionId,
      subject.id,
      bundle.assignments,
      bundle.usersById
    );
    return {
      studentId: student.id,
      name: student.name,
      rollNo: student.rollNo,
      classSectionId: student.classSectionId,
      className: student.className,
      section: student.section,
      scriptId: script?.id || null,
      status: pages.length ? script?.status || "UPLOADED" : "MISSING",
      submittedAt: script?.submittedAt || null,
      pageCount: pages.length,
      total,
      teachers,
      unassigned: teachers.length === 0,
      canMark: canMarkPaper({
        role: req.user.role,
        userId: req.user.userId,
        section: student.classSection,
        subjectId: subject.id,
        assignments: bundle.assignments,
      }),
    };
  });
  res.json({
    paper: paperSummary(bundle, subject, req.user),
    questions: questions.map(publicQuestion),
    files: paper ? bundle.filesByPaper.get(paper.id) || [] : [],
    students,
  });
});

function publicQuestion(question) {
  return {
    id: question.id,
    label: question.label,
    prompt: question.prompt,
    maxMarks: question.maxMarks,
    expectedAnswer: question.expectedAnswer,
    markingPoints: markingPointsOf(question.markingPoints),
    sortOrder: question.sortOrder,
  };
}

function scriptTotal(questions, awards) {
  if (!questions.length) return null;
  const byQuestion = new Map(awards.map((award) => [award.questionId, award]));
  let sum = 0;
  for (const question of questions) {
    const award = byQuestion.get(question.id);
    if (award?.marksObtained == null) return null;
    sum += Number(award.marksObtained);
  }
  return Math.round(sum * 100) / 100;
}

answerScriptsRouter.get("/scripts/:scriptId", async (req, res) => {
  const script = await prisma.answerScript.findUnique({
    where: { id: req.params.scriptId },
    select: { id: true, examId: true, studentId: true, subjectId: true, status: true, submittedAt: true, paperId: true },
  });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  const bundle = await loadAnswerScriptExam(script.examId);
  const student = bundle?.students.find((row) => row.id === script.studentId);
  const subject = bundle?.subjectsById.get(script.subjectId);
  if (!bundle || !student || !subject) return res.status(404).json({ error: "Answer script not found." });
  if (!visibleStudents(bundle, subject, req.user).some((row) => row.id === student.id)) {
    return res.status(403).json({ error: "This script belongs to another teacher's class." });
  }
  const questions = (bundle.questionsByPaper.get(script.paperId) || []).map(publicQuestion);
  const awards = bundle.awardsByScript.get(script.id) || [];
  const pages = bundle.pagesByScript.get(script.id) || [];
  const canMark = canMarkPaper({
    role: req.user.role,
    userId: req.user.userId,
    section: student.classSection,
    subjectId: subject.id,
    assignments: bundle.assignments,
  });
  res.json({
    script: {
      id: script.id,
      status: script.status,
      submittedAt: script.submittedAt,
      total: scriptTotal(questions, awards),
      canMark,
      canReopen: isScheduler(req.user) && Boolean(script.submittedAt) && !awards.length,
      schemeStatus: bundle.papersBySubject.get(subject.id)?.schemeStatus || "EMPTY",
    },
    student: {
      id: student.id,
      name: student.name,
      rollNo: student.rollNo,
      className: student.className,
      section: student.section,
    },
    subject: { id: subject.id, name: subject.name, className: subject.className, maxMarks: subject.maxMarks },
    exam: { id: bundle.exam.id, name: bundle.exam.name },
    teachers: assignedTeacherNames(student.classSectionId, subject.id, bundle.assignments, bundle.usersById),
    questions,
    awards,
    pages,
  });
});

answerScriptsRouter.post("/scripts/:scriptId/reopen", async (req, res) => {
  if (!isScheduler(req.user)) {
    return res.status(403).json({ error: "Only the exam co-ordinator can reopen a submitted script." });
  }
  const script = await prisma.answerScript.findUnique({
    where: { id: req.params.scriptId },
    select: { id: true, examId: true, submittedAt: true, student: { select: { name: true } }, subject: { select: { name: true } } },
  });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  if (await prisma.answerScriptMark.count({ where: { scriptId: script.id } })) {
    return res.status(409).json({ error: "Marking has started, so this script cannot be reopened." });
  }
  if (script.submittedAt) {
    await prisma.answerScript.update({ where: { id: script.id }, data: { submittedAt: null } });
    await logActivity({
      actorId: req.user.userId,
      action: "ANSWER_WINDOW_UPDATED",
      summary: `Reopened a submitted answer script · ${script.student.name} · ${script.subject.name}`,
      examId: script.examId,
    });
  }
  res.json({ ok: true });
});

answerScriptsRouter.get("/pages/:pageId", async (req, res) => {
  const page = await prisma.answerScriptPage.findUnique({ where: { id: req.params.pageId } });
  if (!page) return res.status(404).json({ error: "That page was not found." });
  const script = await prisma.answerScript.findUnique({
    where: { id: page.scriptId },
    select: { examId: true, studentId: true, subjectId: true },
  });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  if (!(await canOpenAnswerScriptPage(req.user, script))) {
    return res.status(403).json({ error: "You cannot open this page." });
  }
  const bytes = await readStoredBlob(page);
  if (!bytes) return res.status(404).json({ error: "This page file is missing." });
  res.setHeader("Content-Type", page.mimeType || "image/jpeg");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", "inline");
  res.send(bytes);
});

answerScriptsRouter.put("/scripts/:scriptId/marks", scriptWriteLimit, async (req, res) => {
  const script = await prisma.answerScript.findUnique({ where: { id: req.params.scriptId } });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  const bundle = await loadAnswerScriptExam(script.examId);
  const student = bundle?.students.find((row) => row.id === script.studentId);
  const subject = bundle?.subjectsById.get(script.subjectId);
  const paper = bundle?.papersBySubject.get(script.subjectId);
  if (!bundle || !student || !subject || !paper) {
    return res.status(404).json({ error: "Answer script not found." });
  }
  if (paper.schemeStatus !== "CONFIRMED") {
    return res.status(409).json({
      error: "The exam co-ordinator has not confirmed the question paper yet.",
    });
  }
  if (
    !canMarkPaper({
      role: req.user.role,
      userId: req.user.userId,
      section: student.classSection,
      subjectId: subject.id,
      assignments: bundle.assignments,
    })
  ) {
    return res.status(403).json({ error: "Only the subject teacher for this student can enter these marks." });
  }
  const questions = bundle.questionsByPaper.get(paper.id) || [];
  const parsed = normalizeAwards(questions, req.body?.awards);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  await prisma.$transaction(async (tx) => {
    for (const award of parsed.awards) {
      const existing = await tx.answerScriptMark.findFirst({
        where: { scriptId: script.id, questionId: award.questionId },
        select: { id: true },
      });
      if (existing) {
        await tx.answerScriptMark.update({
          where: { id: existing.id },
          data: {
            marksObtained: award.marksObtained,
            validation: award.validation,
            note: award.note,
            markedById: req.user.userId,
          },
        });
      } else if (award.marksObtained != null || award.validation || award.note) {
        await tx.answerScriptMark.create({
          data: {
            scriptId: script.id,
            questionId: award.questionId,
            marksObtained: award.marksObtained,
            validation: award.validation,
            note: award.note,
            markedById: req.user.userId,
          },
        });
      }
    }
    await tx.answerScript.update({
      where: { id: script.id },
      data: { status: parsed.complete ? "MARKED" : "UPLOADED" },
    });
  });
  await logActivity({
    actorId: req.user.userId,
    action: "ANSWER_MARKS_SAVED",
    summary: `Saved answer-script marks · ${student.name} · ${subject.name} · ${bundle.exam.name}`,
    examId: bundle.exam.id,
    meta: { studentId: student.id, subjectId: subject.id, total: parsed.total },
  });
  res.json({ status: parsed.complete ? "MARKED" : "UPLOADED", total: parsed.total });
});

async function copyScriptToRegister(bundle, script, student, subject, userId) {
  const questions = bundle.questionsByPaper.get(script.paperId) || [];
  const awards = await prisma.answerScriptMark.findMany({
    where: { scriptId: script.id },
    select: { questionId: true, marksObtained: true },
  });
  const total = scriptTotal(questions, awards);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.mark.findFirst({
      where: { studentId: student.id, subjectId: subject.id, examId: bundle.exam.id },
    });
    const planned = planRegisterCopy({
      total,
      subjectMax: subject.maxMarks,
      existingStatus: existing?.status || null,
    });
    if (planned.error) return { name: student.name, error: planned.error };
    const changed = existing?.marksObtained !== planned.marksObtained || existing?.outcome !== "SCORED";
    if (changed) {
      const parsed = parseMarkEntry(subject, existing, { marksObtained: planned.marksObtained });
      if (parsed.error) return { name: student.name, error: parsed.error };
      if (existing) {
        const written = await tx.mark.updateMany({
          where: { id: existing.id, status: { in: ["DRAFT"] } },
          data: {
            marksObtained: parsed.marksObtained,
            practicalMarks: parsed.practicalMarks ?? null,
            outcome: parsed.outcome,
            status: "DRAFT",
          },
        });
        if (written.count !== 1) {
          return {
            name: student.name,
            error: "This mark is already submitted or approved on the register, so it was not overwritten.",
          };
        }
        await tx.markAudit.create({
          data: {
            markId: existing.id,
            studentId: student.id,
            subjectId: subject.id,
            examId: bundle.exam.id,
            changedById: userId,
            oldValue: auditValueFor(existing.outcome, existing.marksObtained),
            oldPractical: existing.practicalMarks ?? null,
            newValue: auditValueFor(parsed.outcome, parsed.marksObtained),
            newPractical: parsed.practicalMarks ?? null,
            reason: "Copied from the marked answer script",
          },
        });
      } else {
        await writeMarkPlans(tx, {
          examId: bundle.exam.id,
          userId,
          plans: [writePlan(student.id, subject.id, null, parsed)],
          status: "DRAFT",
          reason: "Copied from the marked answer script",
          keepAuthor: true,
        });
      }
    }
    return { name: student.name, marksObtained: planned.marksObtained };
  });
}

answerScriptsRouter.post("/scripts/:scriptId/copy-to-register", scriptWriteLimit, async (req, res) => {
  const script = await prisma.answerScript.findUnique({ where: { id: req.params.scriptId } });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  const bundle = await loadAnswerScriptExam(script.examId);
  const student = bundle?.students.find((row) => row.id === script.studentId);
  const subject = bundle?.subjectsById.get(script.subjectId);
  if (!bundle || !student || !subject) return res.status(404).json({ error: "Answer script not found." });
  if (
    !canMarkPaper({
      role: req.user.role,
      userId: req.user.userId,
      section: student.classSection,
      subjectId: subject.id,
      assignments: bundle.assignments,
    })
  ) {
    return res.status(403).json({ error: "Only the subject teacher for this student can send this total to the register." });
  }
  const result = await copyScriptToRegister(bundle, script, student, subject, req.user.userId);
  if (result.error) return res.status(409).json({ error: result.error });
  res.json({ ok: true, marksObtained: result.marksObtained });
});

answerScriptsRouter.post("/papers/:subjectId/copy-to-register", scriptWriteLimit, async (req, res) => {
  const bundle = await bundleOr404(req.body?.examId, res);
  if (!bundle) return;
  const subject = bundle.subjectsById.get(req.params.subjectId);
  if (!subject) return res.status(404).json({ error: "Subject not found on this exam." });
  const copied = [];
  const skipped = [];
  for (const student of visibleStudents(bundle, subject, req.user)) {
    if (
      !canMarkPaper({
        role: req.user.role,
        userId: req.user.userId,
        section: student.classSection,
        subjectId: subject.id,
        assignments: bundle.assignments,
      })
    ) {
      continue;
    }
    const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
    if (!script) {
      skipped.push({ name: student.name, error: "No answer script has been uploaded." });
      continue;
    }
    const result = await copyScriptToRegister(bundle, script, student, subject, req.user.userId);
    if (result.error) skipped.push(result);
    else copied.push(result);
  }
  res.json({ copied: copied.length, skipped });
});

answerScriptsRouter.post("/scripts/:scriptId/reopen", async (req, res) => {
  if (req.user.role !== "EXAM_COORDINATOR" && req.user.role !== "PRINCIPAL") {
    return res.status(403).json({ error: "Only the exam co-ordinator can reopen a script for a new upload." });
  }
  const script = await prisma.answerScript.findUnique({
    where: { id: req.params.scriptId },
    select: { id: true, examId: true },
  });
  if (!script) return res.status(404).json({ error: "Answer script not found." });
  await prisma.answerScriptMark.deleteMany({ where: { scriptId: script.id } });
  await prisma.answerScript.update({
    where: { id: script.id },
    data: { status: "UPLOADED" },
  });
  res.json({
    ok: true,
    message: "Marks on this script were cleared. The student can replace the photos until the window closes.",
  });
});

answerScriptsRouter.get("/exports/subject", async (req, res) => {
  const bundle = await bundleOr404(req.query.examId, res);
  if (!bundle) return;
  const subject = bundle.subjectsById.get(String(req.query.subjectId || ""));
  if (!subject || !subjectsFor(bundle, req.user).some((row) => row.id === subject.id)) {
    return res.status(404).json({ error: "That subject is not on this exam for you." });
  }
  const students = visibleStudents(bundle, subject, req.user);
  const questions = bundle.questionsByPaper.get(bundle.papersBySubject.get(subject.id)?.id) || [];
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Subject mark list");
  sheet.addRow([bundle.exam.name, subject.name, `Class ${subject.className}`]);
  sheet.addRow([]);
  sheet.addRow([
    "Roll no",
    "Name",
    "Section",
    "Subject teacher",
    ...questions.map((question) => question.label),
    "Total",
    "Maximum",
    "Status",
  ]);
  for (const student of students) {
    const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
    const pages = script ? bundle.pagesByScript.get(script.id) || [] : [];
    const awards = script ? bundle.awardsByScript.get(script.id) || [] : [];
    const byQuestion = new Map(awards.map((award) => [award.questionId, award]));
    const teachers = assignedTeacherNames(student.classSectionId, subject.id, bundle.assignments, bundle.usersById);
    sheet.addRow([
      student.rollNo,
      student.name,
      student.section,
      teachers.join(", "),
      ...questions.map((question) => {
        const marks = byQuestion.get(question.id)?.marksObtained;
        return marks == null ? "" : marks;
      }),
      scriptTotal(questions, awards) ?? "",
      questions.reduce((sum, question) => sum + Number(question.maxMarks), 0) || subject.maxMarks,
      pages.length ? (script?.status === "MARKED" ? "Marked" : "Uploaded") : "Not submitted",
    ]);
  }
  const detail = workbook.addWorksheet("Validation");
  detail.addRow(["Roll no", "Name", "Question", "Maximum", "Marks", "Validation", "Note", "Expected answer"]);
  for (const student of students) {
    const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
    const awards = script ? bundle.awardsByScript.get(script.id) || [] : [];
    const byQuestion = new Map(awards.map((award) => [award.questionId, award]));
    for (const question of questions) {
      const award = byQuestion.get(question.id);
      detail.addRow([
        student.rollNo,
        student.name,
        question.label,
        question.maxMarks,
        award?.marksObtained ?? "",
        validationLabel(award?.validation),
        award?.note || "",
        question.expectedAnswer || "",
      ]);
    }
  }
  await sendWorkbook(res, workbook, `${bundle.exam.name}-${subject.className}-${subject.name}-mark-list`);
});

answerScriptsRouter.get("/exports/class", async (req, res) => {
  const bundle = await bundleOr404(req.query.examId, res);
  if (!bundle) return;
  const section = bundle.sections.find((row) => row.id === String(req.query.classSectionId || ""));
  if (!section) return res.status(404).json({ error: "Class section not found on this exam." });
  const allowed =
    isScheduler(req.user) || section.classTeacherId === req.user.userId;
  if (!allowed) {
    return res.status(403).json({ error: "You can download the mark list for your own class." });
  }
  const subjects = bundle.subjects.filter((subject) => subject.className === section.className);
  const students = bundle.students.filter((student) => student.classSectionId === section.id);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Class mark list");
  const teacher = bundle.usersById.get(section.classTeacherId)?.name || "";
  sheet.addRow([bundle.exam.name, `Class ${section.className} ${section.section}`, teacher ? `Class teacher: ${teacher}` : ""]);
  sheet.addRow([]);
  sheet.addRow(["Roll no", "Name", ...subjects.map((subject) => subject.name), "Total"]);
  for (const student of students) {
    let grand = 0;
    let any = false;
    const cells = subjects.map((subject) => {
      if (!studentTakesSubject(subject, student.id, bundle.enrollmentKeys)) return "";
      const paper = bundle.papersBySubject.get(subject.id);
      const questions = paper ? bundle.questionsByPaper.get(paper.id) || [] : [];
      const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
      const awards = script ? bundle.awardsByScript.get(script.id) || [] : [];
      const total = scriptTotal(questions, awards);
      if (total == null) return "";
      grand += total;
      any = true;
      return total;
    });
    sheet.addRow([student.rollNo, student.name, ...cells, any ? Math.round(grand * 100) / 100 : ""]);
  }
  const detail = workbook.addWorksheet("By question");
  detail.addRow(["Roll no", "Name", "Subject", "Question", "Maximum", "Marks", "Validation"]);
  for (const student of students) {
    for (const subject of subjects) {
      if (!studentTakesSubject(subject, student.id, bundle.enrollmentKeys)) continue;
      const paper = bundle.papersBySubject.get(subject.id);
      const questions = paper ? bundle.questionsByPaper.get(paper.id) || [] : [];
      const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
      const awards = script ? bundle.awardsByScript.get(script.id) || [] : [];
      const byQuestion = new Map(awards.map((award) => [award.questionId, award]));
      for (const question of questions) {
        const award = byQuestion.get(question.id);
        detail.addRow([
          student.rollNo,
          student.name,
          subject.name,
          question.label,
          question.maxMarks,
          award?.marksObtained ?? "",
          validationLabel(award?.validation),
        ]);
      }
    }
  }
  await sendWorkbook(
    res,
    workbook,
    `${bundle.exam.name}-${section.className}${section.section}-class-mark-list`
  );
});

async function sendWorkbook(res, workbook, stem) {
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", contentDispositionAttachment(`${stem}.xlsx`, "mark-list.xlsx"));
  res.send(Buffer.from(buffer));
}
