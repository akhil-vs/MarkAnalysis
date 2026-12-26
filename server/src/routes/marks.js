import { pageResult, parsePageQuery } from "../lib/pagination.js";
import { Router } from "express";
import multer from "multer";
import ExcelJS from "exceljs";
import { prisma } from "../lib/prisma.js";
import { auth, getAssignments, isLeadership, requireFeature, requireRole, teacherCanAccess } from "../middleware/auth.js";
import {
  assertTeacherMarkEntryAccess,
  EDIT_LOCKED_BLOCKED,
  getMarkEntryAccessMap,
  isLockedMarkStatus,
  LATE_ENTRY_BLOCKED,
  mutateBlockFromAccess,
} from "../lib/markAccess.js";
import { auditValueFor, describeAuditValue } from "../lib/markCodes.js";
import { formatEnteredMark, subjectHasPractical } from "../lib/subjectMarks.js";
import {
  applyMarkPlans,
  mapInChunks,
  normalizeMarkEntries,
  parseMarkEntry,
  planMarkMutations,
  resultFromPlan,
} from "../lib/markSave.js";
import { studentWhereForExam } from "../lib/studentScope.js";
import { SPREADSHEET_MAX_BYTES } from "../lib/uploadLimits.js";
import { notifyMarksSubmitted } from "../lib/notifications.js";
import {
  AUDIT_LIMIT,
  actorFilterForViewer,
  logActivity,
  logRegisterActivity,
  mapActivityAudit,
  mapMarkAudit,
  mergeAuditFeeds,
} from "../lib/activityAudit.js";
import { ensureActivityAuditSchema } from "../lib/ensureSchema.js";
import { electiveEnrollmentMap, enrollmentKeySet } from "../lib/electiveEnrollment.js";
import { findStudentByRoll, parseSpreadsheet, studentRollIndex } from "../lib/upload.js";
import { getSchoolLetterhead } from "../lib/school.js";
import { writeExcelLetterhead } from "../lib/letterhead.js";
import { requireSchoolTenant } from "../lib/tenant.js";
import { invalidateInsightsCache } from "../lib/insightsCache.js";
import { publicStudent } from "../lib/hallTickets.js";
import { studentListOmit } from "../lib/markSelects.js";
import { contentDispositionAttachment } from "../lib/downloadName.js";
import { MARK_ERROR, markErrorBody } from "../lib/markErrorCodes.js";
import { rateLimit } from "../lib/rateLimit.js";

function blockedMarkResponse(message) {
  if (message === LATE_ENTRY_BLOCKED) {
    return markErrorBody(MARK_ERROR.PAST_DEADLINE, message);
  }
  if (message === EDIT_LOCKED_BLOCKED) {
    return markErrorBody(MARK_ERROR.EDIT_LOCKED, message);
  }
  return markErrorBody(MARK_ERROR.FORBIDDEN, message);
}

const WRITE_CHUNK = 25;

export const marksRouter = Router();
marksRouter.use(auth);
marksRouter.use(requireSchoolTenant);
marksRouter.use(requireFeature("marks", "upload", "pendingUploads", "audit"));

const writeLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: "Too many mark writes. Try again in a few minutes.",
});
const uploadLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many mark uploads. Try again in a few minutes.",
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: SPREADSHEET_MAX_BYTES } });

async function assignedSubjects(user, classSection, assignments = null) {
  const list = assignments || (await getAssignments(user.userId));
  return list
    .filter((a) => a.classSectionId === classSection.id)
    .map((a) => a.subject);
}

async function scopedSubjects(user, classSection, { write = false, assignments = null } = {}) {
  if (user.role !== "TEACHER") {
    return prisma.subject.findMany({
      where: { className: classSection.className },
      orderBy: { name: "asc" },
    });
  }
  const assigned = await assignedSubjects(user, classSection, assignments);
  if (write) return assigned;
  if (classSection.classTeacherId === user.userId) {
    return prisma.subject.findMany({
      where: { className: classSection.className },
      orderBy: { name: "asc" },
    });
  }
  return assigned;
}

marksRouter.get("/", requireFeature("marks", "pendingUploads"), async (req, res) => {
  const { classSectionId, examId, subjectId } = req.query;
  if (!classSectionId || !examId) {
    return res.status(400).json({ error: "classSectionId and examId are required" });
  }

  const [classSection, exam] = await Promise.all([
    prisma.classSection.findUnique({ where: { id: classSectionId } }),
    prisma.exam.findUnique({ where: { id: examId } }),
  ]);
  if (!classSection) return res.status(404).json({ error: "Class not found" });
  if (!exam) return res.status(404).json({ error: "Exam not found" });

  if (req.user.role === "TEACHER") {
    const ok = await teacherCanAccess(req.user, { classSectionId });
    if (!ok) return res.status(403).json({ error: "Not assigned to this class" });
  }

  const teacherAssignments =
    req.user.role === "TEACHER" ? await getAssignments(req.user.userId) : null;

  let subjects = await scopedSubjects(req.user, classSection, { assignments: teacherAssignments });
  if (subjectId && subjects.some((s) => s.id === subjectId)) {
    subjects = subjects.filter((s) => s.id === subjectId);
  }

  const students = await prisma.student.findMany({
    where: await studentWhereForExam(classSectionId, exam),
    orderBy: { rollNo: "asc" },
    omit: studentListOmit,
  });

  const studentIds = students.map((s) => s.id);
  const subjectIds = subjects.map((s) => s.id);
  const electiveSubjectIds = subjects.filter((s) => s.isElective).map((s) => s.id);
  const writable =
    req.user.role === "TEACHER"
      ? (await assignedSubjects(req.user, classSection, teacherAssignments)).map((s) => s.id)
      : subjects.map((s) => s.id);

  const [marks, electiveRows, entryAccess] = await Promise.all([
    studentIds.length && subjectIds.length
      ? prisma.mark.findMany({
          where: {
            examId,
            studentId: { in: studentIds },
            subjectId: { in: subjectIds },
          },
          include: { enteredBy: { select: { id: true, name: true } } },
        })
      : Promise.resolve([]),
    electiveSubjectIds.length && studentIds.length
      ? prisma.studentSubjectEnrollment.findMany({
          where: {
            subjectId: { in: electiveSubjectIds },
            studentId: { in: studentIds },
          },
          select: { studentId: true, subjectId: true },
        })
      : Promise.resolve([]),
    getMarkEntryAccessMap(req.user, examId, classSectionId, subjectIds, {
      writableSubjectIds: writable,
      exam,
    }),
  ]);

  res.json({
    classSection,
    subjects,
    students: students.map(publicStudent),
    marks,
    entryAccess,
    electiveEnrollments: electiveEnrollmentMap(subjects, electiveRows),
    classTeacherView: req.user.role === "TEACHER" && classSection.classTeacherId === req.user.userId,
  });
});

marksRouter.put("/", writeLimit, requireFeature("marks"), async (req, res) => {
  if (req.user.role === "PRINCIPAL") {
    return res.status(403).json({
      error: "Principals do not enter marks. Approve submitted registers or use Moderate with a reason.",
    });
  }

  const { examId, entries } = req.body || {};
  if (!examId || !Array.isArray(entries)) {
    return res.status(400).json({ error: "examId and entries are required" });
  }

  const uniqueEntries = normalizeMarkEntries(entries);
  if (!uniqueEntries.length) return res.json({ results: [] });

  const studentIds = [...new Set(uniqueEntries.map((e) => e.studentId))];
  const subjectIds = [...new Set(uniqueEntries.map((e) => e.subjectId))];

  const [students, subjects, existingMarks] = await Promise.all([
    prisma.student.findMany({
      where: { id: { in: studentIds } },
      omit: studentListOmit,
    }),
    prisma.subject.findMany({ where: { id: { in: subjectIds } } }),
    prisma.mark.findMany({
      where: {
        examId,
        studentId: { in: studentIds },
        subjectId: { in: subjectIds },
      },
    }),
  ]);

  const studentMap = new Map(students.map((s) => [s.id, s]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const markMap = new Map(existingMarks.map((m) => [`${m.studentId}:${m.subjectId}`, m]));

  const electiveSubjectIds = subjects.filter((s) => s.isElective).map((s) => s.id);
  const enrollmentKeys = electiveSubjectIds.length
    ? enrollmentKeySet(
        await prisma.studentSubjectEnrollment.findMany({
          where: {
            subjectId: { in: electiveSubjectIds },
            studentId: { in: studentIds },
          },
          select: { studentId: true, subjectId: true },
        })
      )
    : new Set();

  let writableKeys = null;
  let accessByRegister = null;
  if (req.user.role === "TEACHER") {
    const assignments = await getAssignments(req.user.userId);
    writableKeys = new Set(assignments.map((a) => `${a.classSectionId}:${a.subjectId}`));

    // Deadlines and edit grants belong to one class and subject, so never share them between classes.
    const classSectionIds = [
      ...new Set(students.map((s) => s.classSectionId).filter(Boolean)),
    ];
    accessByRegister = new Map();
    await Promise.all(
      classSectionIds.map(async (classSectionId) => {
        const access = await getMarkEntryAccessMap(req.user, examId, classSectionId, subjectIds, {
          writableSubjectIds: assignments
            .filter((a) => a.classSectionId === classSectionId)
            .map((a) => a.subjectId),
        });
        for (const [subjectId, row] of Object.entries(access.bySubject)) {
          accessByRegister.set(`${classSectionId}:${subjectId}`, row);
        }
      })
    );
  }

  const plans = planMarkMutations({
    entries: uniqueEntries,
    studentMap,
    subjectMap,
    markMap,
    writableKeys,
    accessByRegister,
    enrollmentKeys,
  });

  const results = await applyMarkPlans(prisma, {
    examId,
    userId: req.user.userId,
    plans,
    chunkSize: WRITE_CHUNK,
  });

  if (results.some((r) => r.ok)) invalidateInsightsCache();
  res.json({ results });
});

marksRouter.get("/audit", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), requireFeature("audit"), async (req, res) => {
  await ensureActivityAuditSchema();
  const { examId, classSectionId, actorId, role: actorRole } = req.query;
  const actorWhere = actorFilterForViewer(req.user.role, actorRole, actorId);
  const paging = parsePageQuery(req.query, { defaultSize: 50, maxSize: AUDIT_LIMIT });

  const markWhere = {};
  if (examId || classSectionId) {
    markWhere.mark = {
      ...(examId && { examId }),
      ...(classSectionId && { student: { classSectionId } }),
    };
  }
  if (actorWhere) markWhere.changedBy = actorWhere;

  const activityWhere = {};
  if (examId) activityWhere.examId = examId;
  if (actorWhere) activityWhere.actor = actorWhere;

  const [markAudits, activityAudits] = await Promise.all([
    prisma.markAudit.findMany({
      where: markWhere,
      orderBy: { timestamp: "desc" },
      take: AUDIT_LIMIT,
      include: {
        changedBy: { select: { id: true, name: true, role: true } },
        mark: {
          include: {
            student: { select: { name: true, rollNo: true } },
            subject: { select: { name: true } },
            exam: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.activityAudit.findMany({
      where: activityWhere,
      orderBy: { timestamp: "desc" },
      take: AUDIT_LIMIT,
      include: {
        actor: { select: { id: true, name: true, role: true } },
      },
    }),
  ]);

  let rows = mergeAuditFeeds(
    markAudits.filter((row) => row.mark).map(mapMarkAudit),
    activityAudits.map(mapActivityAudit)
  );

  if (paging.q) {
    const needle = paging.q.toLowerCase();
    rows = rows.filter((r) => {
      const hay = [
        r.actor?.name,
        r.actor?.role,
        r.actionLabel,
        r.summary,
        r.student?.name,
        r.student?.rollNo,
        r.subject?.name,
        r.exam?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }

  const scope = req.user.role === "PRINCIPAL" ? "all-users" : "teachers";
  if (!paging.paged) {
    return res.json({ scope, rows });
  }

  const total = rows.length;
  const items = rows.slice(paging.skip, paging.skip + paging.take);
  return res.json({
    scope,
    rows: items,
    ...pageResult({ items, total, page: paging.page, pageSize: paging.pageSize }),
  });
});


marksRouter.get("/template", requireFeature("marks", "upload"), async (req, res) => {
  const { classSectionId, examId } = req.query;
  if (!classSectionId || !examId) {
    return res.status(400).json({ error: "classSectionId and examId are required" });
  }
  const [classSection, exam] = await Promise.all([
    prisma.classSection.findUnique({ where: { id: classSectionId } }),
    prisma.exam.findUnique({ where: { id: examId } }),
  ]);
  if (!classSection || !exam) return res.status(404).json({ error: "Not found" });

  if (req.user.role === "TEACHER") {
    const ok = await teacherCanAccess(req.user, { classSectionId });
    if (!ok) return res.status(403).json({ error: "Not assigned to this class" });
  }

  const subjects = await scopedSubjects(req.user, classSection, { write: true });
  const students = await prisma.student.findMany({
    where: await studentWhereForExam(classSectionId, exam),
    orderBy: { rollNo: "asc" },
    select: { id: true, name: true, rollNo: true },
  });

  const workbook = new ExcelJS.Workbook();
  const letterhead = await getSchoolLetterhead();
  workbook.creator = letterhead.name;
  const sheet = workbook.addWorksheet("Marks");
  const markColumns = subjects.flatMap((s) => [
    `${s.name} (max ${s.maxMarks})`,
    ...(subjectHasPractical(s) ? [`${s.name} practical (max ${s.practicalMaxMarks})`] : []),
  ]);
  const headers = ["Roll No", "Name", ...markColumns];
  writeExcelLetterhead(workbook, sheet, letterhead, headers.length);
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  sheet.pageSetup.printTitlesRow = `1:${headerRow.number}`;
  // Keep roll numbers as text so Excel does not strip leading zeros (01 → 1).
  sheet.getColumn(1).numFmt = "@";
  for (const student of students) {
    const row = sheet.addRow([String(student.rollNo), student.name, ...markColumns.map(() => "")]);
    row.getCell(1).numFmt = "@";
  }
  sheet.columns.forEach((col) => {
    col.width = 22;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = `${classSection.className}${classSection.section}-${exam.name}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", contentDispositionAttachment(filename));
  res.send(Buffer.from(buffer));
});

function subjectFromHeader(header, subjects) {
  const clean = String(header).replace(/\s*\(max\s*\d+\)\s*$/i, "").trim();
  const named = (name) => subjects.find((s) => s.name.toLowerCase() === name.toLowerCase());
  const whole = named(clean);
  if (whole) return { subject: whole, part: "marksObtained" };
  const practical = clean.match(/^(.+?)\s+practical$/i);
  const split = practical && named(practical[1]);
  return split && subjectHasPractical(split) ? { subject: split, part: "practicalMarks" } : null;
}

function markSampleRows(valid) {
  return valid.slice(0, 8).map((item) => ({
    rollNo: item.student.rollNo,
    name: item.student.name,
    subject: item.subject.name,
    value: formatEnteredMark(item),
  }));
}

marksRouter.post("/upload", uploadLimit, requireFeature("upload"), upload.single("file"), async (req, res) => {
  if (req.user.role === "PRINCIPAL") {
    return res.status(403).json({
      error: "Principals do not bulk-upload marks. Teachers and exam coordinators enter marks.",
    });
  }

  const { classSectionId, examId, commit } = req.body || {};
  if (!classSectionId || !examId) {
    return res.status(400).json({ error: "classSectionId and examId are required" });
  }
  if (!req.file) return res.status(400).json({ error: "File is required" });

  const classSection = await prisma.classSection.findUnique({
    where: { id: classSectionId },
  });
  if (!classSection) return res.status(404).json({ error: "Class not found" });

  if (req.user.role === "TEACHER") {
    const ok = await teacherCanAccess(req.user, { classSectionId, write: true });
    if (!ok) return res.status(403).json({ error: "Not assigned to this class" });
  }

  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  const subjects = await scopedSubjects(req.user, classSection, { write: true });
  const students = await prisma.student.findMany({
    where: await studentWhereForExam(classSectionId, exam),
    orderBy: { rollNo: "asc" },
    select: { id: true, name: true, rollNo: true },
  });
  const byRoll = studentRollIndex(students);

  let rows;
  try {
    rows = await parseSpreadsheet(req.file.buffer, req.file.originalname);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message || "Could not parse file" });
  }

  const existingMarks = await prisma.mark.findMany({
    where: {
      examId,
      studentId: { in: students.map((s) => s.id) },
      subjectId: { in: subjects.map((s) => s.id) },
    },
  });
  const existingByKey = new Map(existingMarks.map((m) => [`${m.studentId}:${m.subjectId}`, m]));

  const errors = [];
  const valid = [];
  const seen = new Set();
  const presentRolls = new Set();

  rows.forEach((row, index) => {
    const roll = String(row["Roll No"] ?? row.rollNo ?? row.Roll ?? "").trim();
    if (!roll) {
      errors.push({ row: index + 2, error: "Missing roll number" });
      return;
    }
    const student = findStudentByRoll(byRoll, roll);
    if (!student) {
      errors.push({ row: index + 2, roll, error: "Unknown roll number" });
      return;
    }
    const canonicalRoll = String(student.rollNo).trim();
    if (seen.has(canonicalRoll)) {
      errors.push({ row: index + 2, roll: canonicalRoll, error: "Duplicate row in file" });
      return;
    }
    seen.add(canonicalRoll);
    presentRolls.add(canonicalRoll);

    const cells = new Map();
    for (const [header, raw] of Object.entries(row)) {
      if (["Roll No", "rollNo", "Roll", "Name", "name"].includes(header)) continue;
      const column = subjectFromHeader(header, subjects);
      if (!column || raw == null || String(raw).trim() === "") continue;
      cells.set(column.subject, { ...cells.get(column.subject), [column.part]: raw });
    }
    for (const [subject, cell] of cells) {
      const parsed = parseMarkEntry(subject, existingByKey.get(`${student.id}:${subject.id}`), cell);
      const error = parsed.empty ? "Enter the theory mark as well as the practical mark" : parsed.error;
      if (error) {
        errors.push({ row: index + 2, roll: canonicalRoll, subject: subject.name, error });
        continue;
      }
      valid.push({ student, subject, ...parsed });
    }
  });

  const missingStudents = students
    .filter((s) => !presentRolls.has(String(s.rollNo).trim()))
    .map((s) => ({ rollNo: s.rollNo, name: s.name }));

  if (commit !== "true" && commit !== true) {
    return res.json({
      preview: true,
      validCount: valid.length,
      errors,
      missingStudents,
      sample: markSampleRows(valid),
    });
  }

  const validSubjectIds = [...new Set(valid.map((v) => v.subject.id))];

  if (req.user.role === "TEACHER") {
    const entryAccess = await getMarkEntryAccessMap(req.user, examId, classSectionId, validSubjectIds, {
      writableSubjectIds: subjects.map((s) => s.id),
    });
    for (const subjectId of validSubjectIds) {
      const blocked = mutateBlockFromAccess(entryAccess.bySubject?.[subjectId], null);
      if (blocked) {
        return res.status(403).json(blockedMarkResponse(blocked));
      }
    }
    for (const item of valid) {
      const existing = existingByKey.get(`${item.student.id}:${item.subject.id}`);
      if (isLockedMarkStatus(existing?.status)) {
        const editBlocked = mutateBlockFromAccess(
          entryAccess.bySubject?.[item.subject.id],
          existing.status
        );
        if (editBlocked) {
          return res.status(403).json(blockedMarkResponse(editBlocked));
        }
      }
    }
  }

  // Leadership bulk upload publishes immediately so totals/ranks/averages appear
  // on mark lists and analytics. Teachers still commit drafts and submit later.
  const markStatus = isLeadership(req.user.role) ? "APPROVED" : "DRAFT";

  const saved = await mapInChunks(valid, WRITE_CHUNK, async (item) => {
    const key = `${item.student.id}:${item.subject.id}`;
    const existing = existingByKey.get(key);
    const mark = await prisma.mark.upsert({
      where: {
        studentId_subjectId_examId: {
          studentId: item.student.id,
          subjectId: item.subject.id,
          examId,
        },
      },
      create: {
        studentId: item.student.id,
        subjectId: item.subject.id,
        examId,
        marksObtained: item.marksObtained,
        practicalMarks: item.practicalMarks,
        outcome: item.outcome,
        enteredById: req.user.userId,
        status: markStatus,
      },
      update: {
        marksObtained: item.marksObtained,
        practicalMarks: item.practicalMarks,
        outcome: item.outcome,
        enteredById: req.user.userId,
        status: markStatus,
      },
    });
    await prisma.markAudit.create({
      data: {
        markId: mark.id,
        changedById: req.user.userId,
        oldValue: existing ? auditValueFor(existing.outcome, existing.marksObtained) : null,
        newValue: auditValueFor(item.outcome, item.marksObtained),
      },
    });
    return mark;
  });

  invalidateInsightsCache();
  res.json({
    preview: false,
    saved: saved.length,
    status: markStatus,
    errors,
    missingStudents,
  });
});


marksRouter.post("/submit", writeLimit, requireFeature("marks"), async (req, res) => {
  if (req.user.role === "PRINCIPAL") {
    return res.status(403).json({
      error: "Principals do not submit mark registers. Approve submitted marks from teachers instead.",
    });
  }

  const { examId, classSectionId, subjectId } = req.body || {};
  if (!examId || !classSectionId || !subjectId) {
    return res.status(400).json({ error: "examId, classSectionId, and subjectId are required" });
  }

  if (req.user.role === "TEACHER") {
    const ok = await teacherCanAccess(req.user, { classSectionId, subjectId, write: true });
    if (!ok) return res.status(403).json({ error: "Not assigned to this register" });
    const blocked = await assertTeacherMarkEntryAccess(req.user, {
      examId,
      classSectionId,
      subjectId,
    });
    if (blocked) return res.status(403).json(blockedMarkResponse(blocked));
  } else if (!isLeadership(req.user.role)) {
    return res.status(403).json(markErrorBody(MARK_ERROR.FORBIDDEN, "Forbidden"));
  }

  const examRecord = await prisma.exam.findUnique({ where: { id: examId } });
  const students = await prisma.student.findMany({
    where: await studentWhereForExam(classSectionId, examRecord),
    select: { id: true },
  });
  const studentIds = students.map((s) => s.id);
  if (!studentIds.length) {
    return res.status(400).json({ error: "No students in this class" });
  }

  const teacherId = req.user.role === "TEACHER" ? req.user.userId : req.body.teacherId;
  if (!teacherId) {
    return res.status(400).json({ error: "teacherId is required when leadership submits for a teacher" });
  }

  const drafts = await prisma.mark.findMany({
    where: {
      examId,
      subjectId,
      studentId: { in: studentIds },
      enteredById: teacherId,
      status: "DRAFT",
    },
    select: { id: true },
  });
  if (!drafts.length) {
    return res.status(400).json(
      markErrorBody(MARK_ERROR.NO_DRAFTS, "No draft marks to submit for this register")
    );
  }

  const result = await prisma.mark.updateMany({
    where: { id: { in: drafts.map((d) => d.id) } },
    data: { status: "SUBMITTED" },
  });

  // Clear edit grant after resubmit so marks lock again.
  await prisma.markEntryAccessRequest.deleteMany({
    where: {
      examId,
      teacherId,
      classSectionId,
      subjectId,
      kind: "EDIT",
      status: "APPROVED",
    },
  });

  try {
    const [exam, subject, classSection, teacher] = await Promise.all([
      prisma.exam.findUnique({ where: { id: examId }, select: { name: true } }),
      prisma.subject.findUnique({ where: { id: subjectId }, select: { name: true } }),
      prisma.classSection.findUnique({
        where: { id: classSectionId },
        select: { className: true, section: true },
      }),
      prisma.user.findUnique({ where: { id: teacherId }, select: { name: true } }),
    ]);
    await notifyMarksSubmitted({
      examId,
      examName: exam?.name,
      classSectionId,
      classLabel: classSection ? `${classSection.className}-${classSection.section}` : classSectionId,
      subjectId,
      subjectName: subject?.name,
      teacherId,
      teacherName: teacher?.name,
      submittedCount: result.count,
    });
  } catch (err) {
    console.error("Failed to notify leadership of mark submit", err);
  }

  await logRegisterActivity({
    actorId: req.user.userId,
    action: "MARK_SUBMITTED",
    examId,
    classSectionId,
    subjectId,
    teacherId,
    count: result.count,
  });

  invalidateInsightsCache();
  res.json({ submitted: result.count, teacherId });
});

marksRouter.post("/approve", writeLimit, requireRole("PRINCIPAL", "EXAM_COORDINATOR"), async (req, res) => {
  const { examId, classSectionId, subjectId, teacherId } = req.body || {};
  if (!examId) return res.status(400).json({ error: "examId is required" });
  if (!teacherId) {
    return res.status(400).json({ error: "teacherId is required — approve submitted marks one teacher at a time" });
  }

  const studentFilter = classSectionId ? { classSectionId } : undefined;
  const students = studentFilter
    ? await prisma.student.findMany({ where: studentFilter, select: { id: true } })
    : null;

  const result = await prisma.mark.updateMany({
    where: {
      examId,
      status: "SUBMITTED",
      enteredById: teacherId,
      ...(subjectId && { subjectId }),
      ...(students && { studentId: { in: students.map((s) => s.id) } }),
    },
    data: { status: "APPROVED" },
  });
  if (result.count) {
    await logRegisterActivity({
      actorId: req.user.userId,
      action: "MARK_APPROVED",
      examId,
      classSectionId,
      subjectId,
      teacherId,
      count: result.count,
    });
    invalidateInsightsCache();
  }
  res.json({ approved: result.count, teacherId });
});

marksRouter.post("/unapprove", writeLimit, requireRole("PRINCIPAL", "EXAM_COORDINATOR"), async (req, res) => {
  const { examId, classSectionId, subjectId, teacherId } = req.body || {};
  if (!examId) return res.status(400).json({ error: "examId is required" });
  if (!teacherId) {
    return res.status(400).json({ error: "teacherId is required — unapprove submitted marks one teacher at a time" });
  }

  const studentFilter = classSectionId ? { classSectionId } : undefined;
  const students = studentFilter
    ? await prisma.student.findMany({ where: studentFilter, select: { id: true } })
    : null;

  const result = await prisma.mark.updateMany({
    where: {
      examId,
      status: "APPROVED",
      enteredById: teacherId,
      ...(subjectId && { subjectId }),
      ...(students && { studentId: { in: students.map((s) => s.id) } }),
    },
    data: { status: "SUBMITTED" },
  });
  if (result.count) {
    await logRegisterActivity({
      actorId: req.user.userId,
      action: "MARK_UNAPPROVED",
      examId,
      classSectionId,
      subjectId,
      teacherId,
      count: result.count,
    });
    invalidateInsightsCache();
  }
  res.json({ reverted: result.count, teacherId });
});

/**
 * Leadership grace / moderation adjustment for a single mark cell.
 * Requires a reason; keeps the mark APPROVED when it already was.
 */
marksRouter.post("/moderate", writeLimit, requireRole("PRINCIPAL", "EXAM_COORDINATOR"), async (req, res) => {
  await ensureActivityAuditSchema();
  const { examId, studentId, subjectId, marksObtained, practicalMarks, reason } = req.body || {};
  if (!examId || !studentId || !subjectId) {
    return res.status(400).json({ error: "examId, studentId, and subjectId are required" });
  }
  const note = String(reason || "").trim();
  if (note.length < 3) {
    return res.status(400).json({ error: "A moderation reason of at least 3 characters is required" });
  }

  const [student, subject, exam, existing] = await Promise.all([
    prisma.student.findUnique({ where: { id: studentId }, include: { classSection: true } }),
    prisma.subject.findUnique({ where: { id: subjectId } }),
    prisma.exam.findUnique({ where: { id: examId } }),
    prisma.mark.findUnique({
      where: { studentId_subjectId_examId: { studentId, subjectId, examId } },
    }),
  ]);
  if (!student || !subject || !exam) {
    return res.status(404).json({ error: "Student, subject, or exam not found" });
  }

  const parsed = parseMarkEntry(subject, existing, { marksObtained, practicalMarks });
  if (parsed.empty) {
    return res.status(400).json({ error: "Enter a mark or AB, EX, or WH" });
  }
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  const oldAudit = existing
    ? auditValueFor(existing.outcome, existing.marksObtained)
    : null;
  const newAudit = auditValueFor(parsed.outcome, parsed.marksObtained);
  // Moderation keeps approved registers approved; drafts / submitted promote to approved.
  const nextStatus =
    existing?.status === "APPROVED" || existing?.status === "SUBMITTED"
      ? "APPROVED"
      : existing?.status === "DRAFT"
        ? "APPROVED"
        : "APPROVED";

  const mark = existing
    ? await prisma.mark.update({
        where: { id: existing.id },
        data: {
          marksObtained: parsed.marksObtained,
          practicalMarks: parsed.practicalMarks,
          outcome: parsed.outcome,
          status: nextStatus,
          enteredById: existing.enteredById || req.user.userId,
        },
      })
    : await prisma.mark.create({
        data: {
          studentId,
          subjectId,
          examId,
          marksObtained: parsed.marksObtained,
          practicalMarks: parsed.practicalMarks,
          outcome: parsed.outcome,
          status: "APPROVED",
          enteredById: req.user.userId,
        },
      });

  await prisma.markAudit.create({
    data: {
      markId: mark.id,
      changedById: req.user.userId,
      oldValue: oldAudit,
      newValue: newAudit,
      reason: note,
    },
  });

  await logActivity({
    actorId: req.user.userId,
    action: "MARK_MODERATED",
    summary: `Moderated ${subject.name} for ${student.rollNo} ${student.name}: ${describeAuditValue(oldAudit) ?? "—"} → ${describeAuditValue(newAudit)} (${note})`,
    examId,
    meta: {
      studentId,
      subjectId,
      classSectionId: student.classSectionId,
      reason: note,
      oldValue: oldAudit,
      newValue: newAudit,
    },
  });

  invalidateInsightsCache();
  res.json({
    mark,
    reason: note,
    message: "Mark moderated",
  });
});
