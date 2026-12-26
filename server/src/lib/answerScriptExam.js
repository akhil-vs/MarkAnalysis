import { prisma } from "./prisma.js";
import { resolveIncludedClassNames } from "./examIncludedClasses.js";
import { enrollmentKeySet, studentTakesSubject } from "./electiveEnrollment.js";
import { getBlob } from "./blobStore.js";
import { getSchoolProfile } from "./school.js";
import { schoolTimeZone } from "./schoolTime.js";
import {
  assignedTeacherNames,
  canMarkPaper,
  examTimetableBounds,
  paperWindowState,
  sectionVisibleTo,
  windowState,
} from "./answerScripts.js";

export async function loadAnswerScriptExam(examId) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      id: true,
      name: true,
      term: true,
      academicYear: true,
      includedClassNames: true,
      paperSchedules: { select: { className: true } },
    },
  });
  if (!exam) return null;
  const classNames = resolveIncludedClassNames(exam);
  const subjects = await prisma.subject.findMany({
    where: classNames.length ? { className: { in: classNames } } : {},
    select: { id: true, name: true, className: true, maxMarks: true, practicalMaxMarks: true, isElective: true },
    orderBy: [{ className: "asc" }, { name: "asc" }],
  });
  const sections = await prisma.classSection.findMany({
    where: classNames.length ? { className: { in: classNames } } : {},
    select: { id: true, className: true, section: true, classTeacherId: true },
    orderBy: [{ className: "asc" }, { section: "asc" }],
  });
  const sectionIds = sections.map((section) => section.id);
  const students = sectionIds.length
    ? await prisma.student.findMany({
        where: { classSectionId: { in: sectionIds }, status: "ACTIVE" },
        select: { id: true, name: true, rollNo: true, admissionNo: true, dob: true, classSectionId: true },
        orderBy: [{ rollNo: "asc" }, { name: "asc" }],
      })
    : [];
  const enrollments = students.length
    ? await prisma.studentSubjectEnrollment.findMany({
        where: { studentId: { in: students.map((student) => student.id) } },
        select: { studentId: true, subjectId: true },
      })
    : [];
  const assignments = sectionIds.length
    ? await prisma.teacherAssignment.findMany({
        where: { classSectionId: { in: sectionIds } },
        select: { userId: true, classSectionId: true, subjectId: true },
      })
    : [];
  const userIds = [
    ...new Set([
      ...assignments.map((row) => row.userId),
      ...sections.map((section) => section.classTeacherId).filter(Boolean),
    ]),
  ];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const usersById = new Map(users.map((user) => [user.id, user]));
  const scheduleRows = await prisma.examPaperSchedule.findMany({
    where: { examId },
    select: {
      subjectId: true,
      className: true,
      paperDate: true,
      startTime: true,
      endTime: true,
      subject: { select: { name: true, className: true } },
    },
  });
  const timeZone = schoolTimeZone(await getSchoolProfile());
  const schedules = scheduleRows.map((row) => ({
    timeZone,
    subjectId: row.subjectId,
    className: row.className,
    paperDate: row.paperDate,
    startTime: row.startTime,
    endTime: row.endTime,
    subjectName: row.subject?.name || "Subject",
    subjectClassName: row.subject?.className || null,
  }));
  const savedWindow = await prisma.answerScriptWindow.findUnique({ where: { examId } });
  const bounds = examTimetableBounds(schedules);
  // The link always spans the timetable as it is now, not as it was when the link was made.
  const window = savedWindow && !bounds.error ? { ...savedWindow, ...bounds } : savedWindow;
  const papers = await prisma.answerScriptPaper.findMany({
    where: { examId },
    select: {
      id: true,
      examId: true,
      subjectId: true,
      windowId: true,
      opensAt: true,
      closesAt: true,
      schemeStatus: true,
      aiModel: true,
      aiReadAt: true,
      aiError: true,
      confirmedAt: true,
    },
  });
  const paperIds = papers.map((paper) => paper.id);
  const questions = paperIds.length
    ? await prisma.answerScriptQuestion.findMany({
        where: { paperId: { in: paperIds } },
        select: {
          id: true,
          paperId: true,
          label: true,
          prompt: true,
          maxMarks: true,
          expectedAnswer: true,
          markingPoints: true,
          sortOrder: true,
        },
        orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
      })
    : [];
  const questionIds = questions.map((question) => question.id);
  const awards = questionIds.length
    ? await prisma.answerScriptMark.findMany({
        where: { questionId: { in: questionIds } },
        select: {
          id: true,
          scriptId: true,
          questionId: true,
          marksObtained: true,
          validation: true,
          note: true,
        },
      })
    : [];
  const files = paperIds.length
    ? await prisma.answerScriptPaperFile.findMany({
        where: { paperId: { in: paperIds } },
        select: { id: true, paperId: true, sortOrder: true, mimeType: true, byteSize: true, originalName: true },
        orderBy: [{ sortOrder: "asc" }],
      })
    : [];
  const scripts = await prisma.answerScript.findMany({
    where: { examId },
    select: { id: true, studentId: true, subjectId: true, paperId: true, status: true, submittedAt: true },
  });
  const scriptIds = scripts.map((script) => script.id);
  const pages = scriptIds.length
    ? await prisma.answerScriptPage.findMany({
        where: { scriptId: { in: scriptIds } },
        select: { id: true, scriptId: true, sortOrder: true, mimeType: true, byteSize: true },
        orderBy: [{ sortOrder: "asc" }],
      })
    : [];

  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  const subjectsById = new Map(subjects.map((subject) => [subject.id, subject]));
  const papersBySubject = new Map(papers.map((paper) => [paper.subjectId, paper]));
  const questionsByPaper = new Map();
  for (const question of questions) {
    const list = questionsByPaper.get(question.paperId) || [];
    list.push({ ...question, markingPoints: markingPointsOf(question.markingPoints) });
    questionsByPaper.set(question.paperId, list);
  }
  const filesByPaper = new Map();
  for (const file of files) {
    const list = filesByPaper.get(file.paperId) || [];
    list.push(file);
    filesByPaper.set(file.paperId, list);
  }
  const scriptsByStudentSubject = new Map(scripts.map((script) => [`${script.studentId}:${script.subjectId}`, script]));
  const pagesByScript = new Map();
  for (const page of pages) {
    const list = pagesByScript.get(page.scriptId) || [];
    list.push(page);
    pagesByScript.set(page.scriptId, list);
  }
  const awardsByScript = new Map();
  for (const award of awards) {
    const list = awardsByScript.get(award.scriptId) || [];
    list.push(award);
    awardsByScript.set(award.scriptId, list);
  }
  const awardCountByPaper = new Map();
  for (const award of awards) {
    const question = questions.find((row) => row.id === award.questionId);
    if (!question) continue;
    awardCountByPaper.set(question.paperId, (awardCountByPaper.get(question.paperId) || 0) + 1);
  }
  const enrollmentKeys = enrollmentKeySet(enrollments);
  const studentsWithSection = students.map((student) => {
    const section = sectionsById.get(student.classSectionId);
    return {
      ...student,
      className: section?.className || "",
      section: section?.section || "",
      classSection: section || null,
    };
  });

  return {
    exam,
    classNames,
    subjects,
    sections,
    students: studentsWithSection,
    assignments: assignments.map((row) => ({
      ...row,
      teacherName: usersById.get(row.userId)?.name || null,
    })),
    usersById,
    window,
    timeZone,
    papers,
    papersBySubject,
    questionsByPaper,
    filesByPaper,
    scriptsByStudentSubject,
    pagesByScript,
    awardsByScript,
    awardCountByPaper,
    enrollmentKeys,
    subjectsById,
    sectionsById,
    schedules,
  };
}

export function markingPointsOf(value) {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    } catch {
      return value.trim() ? [value.trim()] : [];
    }
  }
  return [];
}

export function studentsForSubject(bundle, subject) {
  return bundle.students.filter((student) => {
    if (student.className !== subject.className) return false;
    return studentTakesSubject(subject, student.id, bundle.enrollmentKeys);
  });
}

export function visibleStudents(bundle, subject, user) {
  return studentsForSubject(bundle, subject).filter((student) =>
    sectionVisibleTo({
      role: user.role,
      userId: user.userId,
      section: student.classSection,
      assignments: bundle.assignments,
      subjectId: subject.id,
    })
  );
}

export function paperSummary(bundle, subject, user, now = new Date()) {
  const paper = bundle.papersBySubject.get(subject.id) || null;
  const questions = paper ? bundle.questionsByPaper.get(paper.id) || [] : [];
  const files = paper ? bundle.filesByPaper.get(paper.id) || [] : [];
  const expected = visibleStudents(bundle, subject, user);
  let uploaded = 0;
  let marked = 0;
  let unassigned = 0;
  for (const student of expected) {
    const names = assignedTeacherNames(student.classSectionId, subject.id, bundle.assignments, bundle.usersById);
    if (!names.length) unassigned += 1;
    const script = bundle.scriptsByStudentSubject.get(`${student.id}:${subject.id}`);
    const pageCount = script ? (bundle.pagesByScript.get(script.id) || []).length : 0;
    if (pageCount > 0) uploaded += 1;
    if (script?.status === "MARKED") marked += 1;
  }
  const state = paperWindowState(bundle.window, paper, now);
  const total = questions.reduce((sum, question) => sum + Number(question.maxMarks || 0), 0);
  return {
    id: paper?.id || null,
    subjectId: subject.id,
    subjectName: subject.name,
    className: subject.className,
    maxMarks: subject.maxMarks,
    schemeStatus: paper?.schemeStatus || "EMPTY",
    aiError: paper?.aiError || null,
    aiReadAt: paper?.aiReadAt || null,
    confirmedAt: paper?.confirmedAt || null,
    opensAt: paper?.opensAt || null,
    closesAt: paper?.closesAt || null,
    questionCount: questions.length,
    schemeTotal: Math.round(total * 100) / 100,
    fileCount: files.length,
    locked: paper ? (bundle.awardCountByPaper.get(paper.id) || 0) > 0 : false,
    state: state.state,
    stateLabel: state.label,
    stateError: state.error,
    counts: {
      expected: expected.length,
      uploaded,
      marked,
      missing: Math.max(0, expected.length - uploaded),
      unassigned,
    },
    canMark: expected.some((student) =>
      canMarkPaper({
        role: user.role,
        userId: user.userId,
        section: student.classSection,
        subjectId: subject.id,
        assignments: bundle.assignments,
      })
    ),
  };
}

/** Authorize a page from the script row, without loading the whole exam. */
export async function canOpenAnswerScriptPage(user, script) {
  if (!user || !script?.studentId || !script?.subjectId) return false;
  const [student, subject] = await Promise.all([
    prisma.student.findUnique({
      where: { id: script.studentId },
      select: {
        id: true,
        classSection: { select: { id: true, className: true, classTeacherId: true } },
      },
    }),
    prisma.subject.findUnique({
      where: { id: script.subjectId },
      select: { id: true, className: true, isElective: true },
    }),
  ]);
  if (!student?.classSection || !subject || student.classSection.className !== subject.className) return false;
  if (subject.isElective) {
    const enrolled = await prisma.studentSubjectEnrollment.findFirst({
      where: { studentId: student.id, subjectId: subject.id },
      select: { studentId: true },
    });
    if (!enrolled) return false;
  }
  const assignments = await prisma.teacherAssignment.findMany({
    where: { classSectionId: student.classSection.id },
    select: { userId: true, classSectionId: true, subjectId: true },
  });
  return sectionVisibleTo({
    role: user.role,
    userId: user.userId,
    section: student.classSection,
    assignments,
    subjectId: script.subjectId,
  });
}

export function publicWindow(bundle, now = new Date()) {
  const state = windowState(bundle.window, now);
  return {
    state: state.state,
    label: state.label,
    error: state.error,
    opensAt: state.opensAt,
    closesAt: state.closesAt,
    examName: bundle.exam.name,
    term: bundle.exam.term,
    academicYear: bundle.exam.academicYear,
  };
}

export async function ensurePaperRecord(bundle, subjectId) {
  const subject = bundle.subjectsById.get(subjectId);
  if (!subject) return { status: 400, error: "That subject is not part of this exam." };
  if (!bundle.window) {
    return { status: 400, error: "The school has not opened answer-script upload for this exam." };
  }
  const existing = bundle.papersBySubject.get(subjectId);
  if (existing) return { paper: existing, subject };
  const paper = await prisma.answerScriptPaper.create({
    data: {
      windowId: bundle.window.id,
      examId: bundle.exam.id,
      subjectId,
    },
  });
  bundle.papersBySubject.set(subjectId, paper);
  return { paper, subject };
}

export async function readStoredBlob(row) {
  if (!row) return null;
  const bytes = await getBlob({ bytes: row.bytes, storageKey: row.storageKey });
  if (!bytes?.length) return null;
  return Buffer.from(bytes);
}
