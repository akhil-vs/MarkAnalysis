/**
 * Pure rules for timed answer-script upload, question schemes, and marking.
 * Routes persist these results; they do not re-implement the checks.
 */

export const IDENTITY_MISMATCH =
  "Those details do not match a student for this exam. Check them, or ask the exam co-ordinator.";
export const SCRIPT_SUBMITTED =
  "This script is already submitted. Ask the exam co-ordinator to reopen it if you need to change it.";

export const STUDENT_IMAGE_ONLY =
  "Students can upload photos only. Take a picture of each page of the answer script.";

export const HEIC_IMAGE_ERROR =
  "This photo is HEIC, which the portal cannot store. Set the phone camera to Most Compatible, or export the page as JPEG.";

export const IMAGE_TYPE_ERROR = "Upload a JPEG, PNG, or WebP photo of the page.";

export const QUESTION_PAPER_TYPE_ERROR =
  "Upload the question paper as a PDF or as JPEG, PNG, or WebP photos.";

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_UPLOAD_BATCH_BYTES = 4 * 1024 * 1024;
export const MAX_SCRIPT_PAGES = 24;
export const MAX_QUESTION_PAPER_FILES = 12;
export const MAX_QUESTIONS = 80;

const WINDOW_MIN_MS = 15 * 60 * 1000;
const WINDOW_MAX_MS = 31 * 24 * 60 * 60 * 1000;

export function normKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function describeWindowState(state) {
  switch (state) {
    case "open":
      return "Upload is open";
    case "scheduled":
      return "Upload is not open yet";
    case "closed":
      return "The upload window has closed";
    case "revoked":
      return "This upload link was closed by the school";
    default:
      return "Upload is not available";
  }
}

/**
 * @returns {{ state: string, error: string|null, opensAt: string|null, closesAt: string|null, label: string }}
 */
export function windowState(row, now = new Date()) {
  if (!row) {
    return {
      state: "missing",
      error: "The school has not opened answer-script upload for this exam.",
      opensAt: null,
      closesAt: null,
      label: describeWindowState("missing"),
    };
  }
  if (row.revokedAt) {
    return {
      state: "revoked",
      error: "This upload link was closed by the school. Ask the exam co-ordinator for a new one.",
      opensAt: row.opensAt || null,
      closesAt: row.closesAt || null,
      label: describeWindowState("revoked"),
    };
  }
  const opensAt = new Date(row.opensAt);
  const closesAt = new Date(row.closesAt);
  if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime()) || closesAt <= opensAt) {
    return {
      state: "invalid",
      error: "The upload window is not set correctly. The exam co-ordinator needs to set the opening and closing times again.",
      opensAt: row.opensAt || null,
      closesAt: row.closesAt || null,
      label: describeWindowState("invalid"),
    };
  }
  const at = now instanceof Date ? now : new Date(now);
  if (at < opensAt) {
    return {
      state: "scheduled",
      error: "Upload is not open yet.",
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      label: describeWindowState("scheduled"),
    };
  }
  if (at >= closesAt) {
    return {
      state: "closed",
      error: "The upload window has closed.",
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      label: describeWindowState("closed"),
    };
  }
  return {
    state: "open",
    error: null,
    opensAt: opensAt.toISOString(),
    closesAt: closesAt.toISOString(),
    label: describeWindowState("open"),
  };
}

export function resolvePaperBounds(parent, paper) {
  if (paper?.opensAt && paper?.closesAt) {
    return { opensAt: paper.opensAt, closesAt: paper.closesAt, override: true };
  }
  return {
    opensAt: parent?.opensAt || null,
    closesAt: parent?.closesAt || null,
    override: false,
  };
}

export function paperWindowState(parent, paper, now = new Date()) {
  if (!parent) return windowState(null, now);
  const bounds = resolvePaperBounds(parent, paper);
  return windowState(
    {
      opensAt: bounds.opensAt,
      closesAt: bounds.closesAt,
      revokedAt: parent.revokedAt,
    },
    now
  );
}

const CLOCK_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function scheduleClassName(value) {
  if (value == null || String(value).trim() === "") return null;
  return String(value);
}

/** UTC calendar day of a timetable date, plus an optional HH:MM clock time. */
export function timetableInstant(paperDate, time) {
  if (!paperDate) return null;
  const date = new Date(paperDate);
  if (Number.isNaN(date.getTime())) return null;
  const match = CLOCK_TIME.exec(String(time || "").trim());
  const hours = match ? Number(match[1]) : 0;
  const minutes = match ? Number(match[2]) : 0;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes, 0, 0);
}

/**
 * One slot per subject for a class. A class-specific timetable row wins over a
 * school-wide row for the same subject.
 */
export function slotsForClass(schedules, className) {
  const wanted = String(className ?? "");
  const bySubject = new Map();
  for (const row of schedules || []) {
    if (!row?.subjectId || !row.paperDate) continue;
    const rowClass = scheduleClassName(row.className);
    const subjectClass = scheduleClassName(row.subjectClassName);
    if (rowClass && rowClass !== wanted) continue;
    if (!rowClass && subjectClass && subjectClass !== wanted) continue;
    const specific = rowClass === wanted;
    const existing = bySubject.get(row.subjectId);
    if (existing?.specific && !specific) continue;
    const startsAt = timetableInstant(row.paperDate, row.startTime);
    if (startsAt == null) continue;
    bySubject.set(row.subjectId, {
      subjectId: row.subjectId,
      subjectName: row.subjectName || "Subject",
      className: wanted,
      paperDate: row.paperDate,
      startTime: row.startTime || null,
      endTime: row.endTime || null,
      startsAt,
      specific,
    });
  }
  return [...bySubject.values()].sort(
    (a, b) => a.startsAt - b.startsAt || a.subjectName.localeCompare(b.subjectName)
  );
}

function slotClose(slot) {
  const end = slot.endTime ? timetableInstant(slot.paperDate, slot.endTime) : null;
  if (end != null && end > slot.startsAt) return end;
  return slot.startsAt + DAY_MS;
}

/**
 * The one subject whose answer script can be uploaded now.
 * It stays open from that paper's start until the next paper on the timetable starts.
 * The last paper stays open until its end time, or for 24 hours when no end time is set.
 */
export function activeTimetableSlot(schedules, className, now = new Date()) {
  const slots = slotsForClass(schedules, className);
  if (!slots.length) {
    return {
      state: "missing",
      error: "This exam has no timetable yet, so answer-script upload is not open.",
      slot: null,
      next: null,
      opensAt: null,
      closesAt: null,
    };
  }
  const at = now instanceof Date ? now.getTime() : new Date(now).getTime();
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    const next = slots[index + 1] || null;
    if (at < slot.startsAt) {
      return {
        state: "scheduled",
        error: `Upload for ${slot.subjectName} is not open yet.`,
        slot: null,
        next: slot,
        opensAt: new Date(slot.startsAt).toISOString(),
        closesAt: null,
      };
    }
    const closesAt = next ? next.startsAt : slotClose(slot);
    if (at < closesAt) {
      return {
        state: "open",
        error: null,
        slot,
        next,
        opensAt: new Date(slot.startsAt).toISOString(),
        closesAt: new Date(closesAt).toISOString(),
      };
    }
  }
  return {
    state: "closed",
    error: "The exam timetable has no answer script open now.",
    slot: null,
    next: null,
    opensAt: null,
    closesAt: null,
  };
}

/** Stored link span covering every paper on the exam timetable. */
export function examTimetableBounds(schedules) {
  const instants = [];
  for (const row of schedules || []) {
    const start = timetableInstant(row.paperDate, row.startTime);
    if (start == null) continue;
    const endRaw = row.endTime ? timetableInstant(row.paperDate, row.endTime) : null;
    const end = endRaw != null && endRaw > start ? endRaw : start + DAY_MS;
    instants.push({ start, end });
  }
  if (!instants.length) {
    return { error: "Add papers to the exam timetable before sharing the student link." };
  }
  const opensAt = new Date(Math.min(...instants.map((item) => item.start)));
  let closes = Math.max(...instants.map((item) => item.end));
  if (closes - opensAt.getTime() < WINDOW_MIN_MS) closes = opensAt.getTime() + WINDOW_MIN_MS;
  return { opensAt, closesAt: new Date(closes) };
}

export function timetableStatusForClasses(schedules, classNames, now = new Date()) {
  return [...new Set((classNames || []).filter(Boolean))].map((className) => {
    const active = activeTimetableSlot(schedules, className, now);
    return {
      className,
      state: active.state,
      subjectId: active.slot?.subjectId || active.next?.subjectId || null,
      subjectName: active.slot?.subjectName || active.next?.subjectName || null,
      opensAt: active.opensAt,
      closesAt: active.closesAt,
      message: active.error,
    };
  });
}

export function parseWindowInput(body) {
  const opensAt = new Date(body?.opensAt);
  const closesAt = new Date(body?.closesAt);
  if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime())) {
    return { error: "Enter both an opening time and a closing time." };
  }
  if (closesAt.getTime() <= opensAt.getTime()) {
    return { error: "The closing time must be after the opening time." };
  }
  const span = closesAt.getTime() - opensAt.getTime();
  if (span < WINDOW_MIN_MS) {
    return { error: "The upload window must stay open for at least 15 minutes." };
  }
  if (span > WINDOW_MAX_MS) {
    return { error: "The upload window cannot be longer than 31 days." };
  }
  return { opensAt, closesAt };
}

export function parsePaperWindowInput(body) {
  const hasOpen = body?.opensAt != null && String(body.opensAt).trim() !== "";
  const hasClose = body?.closesAt != null && String(body.closesAt).trim() !== "";
  if (!hasOpen && !hasClose) return { opensAt: null, closesAt: null };
  if (!hasOpen || !hasClose) {
    return { error: "Set both an opening time and a closing time for this subject, or clear both to use the exam window." };
  }
  return parseWindowInput(body);
}

const calendarDay = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : "";
};

/** A roll number is not a secret, so upload needs something else the school holds about the pupil. */
export function hasSecondIdentifier(student) {
  return Boolean(normKey(student.admissionNo) || calendarDay(student.dob));
}

/**
 * Match class + section + roll, plus the admission number, or the date of birth for a pupil the
 * school has no admission number for. Every failure uses the same message.
 */
export function matchStudentIdentity(candidates, input) {
  const className = normKey(input?.className);
  const section = normKey(input?.section);
  const rollNo = normKey(input?.rollNo);
  if (!className || !section || !rollNo) return { error: IDENTITY_MISMATCH };
  const matches = (candidates || []).filter(
    (student) =>
      normKey(student.className) === className &&
      normKey(student.section) === section &&
      normKey(student.rollNo) === rollNo
  );
  if (matches.length !== 1 || !hasSecondIdentifier(matches[0])) return { error: IDENTITY_MISMATCH };
  const student = matches[0];
  const proven = normKey(student.admissionNo)
    ? normKey(input?.admissionNo) === normKey(student.admissionNo)
    : calendarDay(input?.dob) === calendarDay(student.dob);
  return proven ? { student } : { error: IDENTITY_MISMATCH };
}

export function sniffImage(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function sniffQuestionPaper(bytes) {
  const image = sniffImage(bytes);
  if (image) return image;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (buf.length >= 5 && buf.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

export function studentImageError(bytes, reportedMime) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buf.length) return { error: "That file is empty." };
  if (buf.length > MAX_IMAGE_BYTES) {
    return { error: "That photo is too large. Each page must be 4 MB or smaller." };
  }
  const mime = sniffImage(buf);
  if (mime) return { mime };
  const reported = String(reportedMime || "").toLowerCase();
  if (reported.includes("heic") || reported.includes("heif")) return { error: HEIC_IMAGE_ERROR };
  if (buf.length >= 5 && buf.toString("ascii", 0, 5) === "%PDF-") return { error: STUDENT_IMAGE_ONLY };
  return { error: IMAGE_TYPE_ERROR };
}

export function questionPaperFileError(bytes, reportedMime) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buf.length) return { error: "That file is empty." };
  if (buf.length > MAX_IMAGE_BYTES) {
    return { error: "That file is too large. Each question-paper file must be 4 MB or smaller." };
  }
  const mime = sniffQuestionPaper(buf);
  if (mime) return { mime };
  const reported = String(reportedMime || "").toLowerCase();
  if (reported.includes("heic") || reported.includes("heif")) return { error: HEIC_IMAGE_ERROR };
  return { error: QUESTION_PAPER_TYPE_ERROR };
}

export function batchByteError(files) {
  const list = files || [];
  const total = list.reduce((sum, file) => sum + (file?.length || file?.byteSize || 0), 0);
  if (total > MAX_UPLOAD_BATCH_BYTES) {
    return "These files are too large together. Upload fewer pages at a time (4 MB per request).";
  }
  return null;
}

function cleanText(value, max) {
  const text = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  return text.slice(0, max);
}

function cleanPoints(raw) {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/\n+/)
      : [];
  const points = [];
  for (const item of list) {
    const text = cleanText(item, 400);
    if (!text) continue;
    points.push(text);
    if (points.length >= 12) break;
  }
  return points;
}

/**
 * Turn coordinator or AI question rows into a scheme.
 * Ceiling is enforced on confirm. A draft read may exceed it so the co-ordinator can edit.
 */
export function normalizeQuestions(raw, subjectMaxMarks, { enforceCeiling = true } = {}) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: "Add at least one question." };
  }
  if (raw.length > MAX_QUESTIONS) {
    return { error: `A paper cannot have more than ${MAX_QUESTIONS} questions.` };
  }
  const questions = [];
  const labels = new Set();
  let total = 0;
  for (const row of raw) {
    const label = cleanText(row?.label, 20);
    if (!label) return { error: "Every question needs a label, such as 1 or 1a." };
    const key = normKey(label);
    if (labels.has(key)) return { error: `Question ${label} is listed twice.` };
    labels.add(key);
    const maxMarks = Number(row?.maxMarks);
    if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
      return { error: `Question ${label} needs a maximum above 0.` };
    }
    if (maxMarks > 1000) return { error: `Question ${label} maximum is too large.` };
    if (Math.abs(maxMarks * 100 - Math.round(maxMarks * 100)) > 1e-6) {
      return { error: `Question ${label} can have at most two decimal places.` };
    }
    const rounded = Math.round(maxMarks * 100) / 100;
    const prompt = cleanText(row?.prompt, 4000);
    if (prompt.length < 3) return { error: `Question ${label} needs the question text.` };
    const expectedAnswer = cleanText(row?.expectedAnswer, 4000);
    const markingPoints = cleanPoints(row?.markingPoints);
    questions.push({
      label,
      prompt,
      maxMarks: rounded,
      expectedAnswer: expectedAnswer || null,
      markingPoints,
      sortOrder: questions.length,
    });
    total += rounded;
  }
  const ceiling = Number(subjectMaxMarks);
  const warning =
    Number.isFinite(ceiling) && total > ceiling + 1e-6
      ? `Question maxima add up to ${trimNumber(total)}, which is above the subject maximum of ${ceiling}. Lower the question maxima before confirming.`
      : null;
  if (enforceCeiling && warning) return { error: warning };
  return { questions, total: trimNumber(total), warning };
}

function trimNumber(value) {
  return Math.round(value * 100) / 100;
}

export function schemeIsLocked(markCount) {
  return Number(markCount) > 0;
}

const VALIDATIONS = new Set(["MATCH", "PARTIAL", "DOES_NOT_MATCH", "NOT_ATTEMPTED"]);

export function validationLabel(value) {
  switch (value) {
    case "MATCH":
      return "Matches";
    case "PARTIAL":
      return "Partial";
    case "DOES_NOT_MATCH":
      return "Does not match";
    case "NOT_ATTEMPTED":
      return "Not attempted";
    default:
      return "";
  }
}

export function normalizeAwards(questions, raw) {
  const byId = new Map((questions || []).map((question) => [question.id, question]));
  if (!Array.isArray(raw)) return { error: "Send a mark for each question." };
  const awards = [];
  const seen = new Set();
  for (const row of raw) {
    const question = byId.get(row?.questionId);
    if (!question) return { error: "One of the questions is no longer on this paper. Reload and try again." };
    if (seen.has(question.id)) return { error: `Question ${question.label} was sent twice.` };
    seen.add(question.id);
    let marks = null;
    if (row?.marks !== "" && row?.marks != null) {
      const value = Number(row.marks);
      if (!Number.isFinite(value) || value < 0) {
        return { error: `Question ${question.label} must be 0 or more.` };
      }
      if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
        return { error: `Question ${question.label} can have at most two decimal places.` };
      }
      const rounded = Math.round(value * 100) / 100;
      if (rounded > question.maxMarks + 1e-9) {
        return { error: `Question ${question.label} cannot be above ${question.maxMarks}.` };
      }
      marks = rounded;
    }
    let validation = row?.validation ? String(row.validation) : null;
    if (validation && !VALIDATIONS.has(validation)) {
      return { error: `Question ${question.label} has an unknown validation.` };
    }
    if (validation === "NOT_ATTEMPTED") {
      if (marks != null && marks !== 0) {
        return { error: `Question ${question.label} is marked as not attempted, so the mark must be 0.` };
      }
      marks = 0;
    }
    const note = cleanText(row?.note, 500);
    awards.push({
      questionId: question.id,
      marksObtained: marks,
      validation,
      note: note || null,
    });
  }
  if (seen.size !== byId.size) {
    return { error: "Enter a mark, or leave it blank, for every question on this paper." };
  }
  const complete = awards.every((award) => award.marksObtained != null);
  const total = complete
    ? trimNumber(awards.reduce((sum, award) => sum + award.marksObtained, 0))
    : null;
  return { awards, complete, total };
}

export function planRegisterCopy({ total, subjectMax, existingStatus }) {
  if (total == null || !Number.isFinite(Number(total))) {
    return { error: "Enter a mark for every question before sending the total to the register." };
  }
  const marksObtained = trimNumber(Number(total));
  const ceiling = Number(subjectMax);
  if (Number.isFinite(ceiling) && marksObtained > ceiling + 1e-9) {
    return {
      error: `The total ${marksObtained} is above the subject maximum of ${ceiling}, so it was not written to the register.`,
    };
  }
  if (existingStatus === "SUBMITTED" || existingStatus === "APPROVED") {
    return {
      error: "This mark is already submitted or approved on the register, so it was not overwritten.",
    };
  }
  return { ok: true, marksObtained };
}

export function sectionVisibleTo({ role, userId, section, assignments, subjectId }) {
  if (role === "PRINCIPAL" || role === "EXAM_COORDINATOR") return true;
  if (section?.classTeacherId && section.classTeacherId === userId) return true;
  return (assignments || []).some(
    (row) => row.userId === userId && row.classSectionId === section?.id && (!subjectId || row.subjectId === subjectId)
  );
}

export function canMarkPaper({ role, userId, section, subjectId, assignments }) {
  if (role === "EXAM_COORDINATOR") return true;
  if (role === "PRINCIPAL") return false;
  return (assignments || []).some(
    (row) => row.userId === userId && row.classSectionId === section?.id && row.subjectId === subjectId
  );
}

export function assignedTeacherNames(sectionId, subjectId, assignments, usersById) {
  const names = [];
  for (const row of assignments || []) {
    if (row.classSectionId !== sectionId || row.subjectId !== subjectId) continue;
    const name = usersById?.get?.(row.userId)?.name || row.teacherName;
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}
