import { AUDIT_SENTINEL, auditValueFor, parseMarkInput } from "./markCodes.js";
import { isLockedMarkStatus, mutateBlockFromAccess } from "./markAccess.js";
import { studentTakesSubject } from "./electiveEnrollment.js";
import { groupBy } from "./stats.js";
import { subjectHasPractical } from "./subjectMarks.js";

/**
 * Deduplicate register cells (last write wins) and drop incomplete rows.
 */
export function normalizeMarkEntries(entries) {
  const byKey = new Map();
  for (const entry of entries || []) {
    if (!entry?.studentId || !entry?.subjectId) continue;
    byKey.set(`${entry.studentId}:${entry.subjectId}`, entry);
  }
  return [...byKey.values()];
}

/**
 * Read one cell: the theory mark or code, plus the practical mark on split papers.
 * A part that is not sent (undefined) keeps its saved value, so a caller that only knows about
 * one part cannot wipe the other. AB / EX / WH apply to the whole paper.
 */
export function parseMarkEntry(subject, existing, { marksObtained, practicalMarks }) {
  const theory =
    marksObtained === undefined && existing
      ? { outcome: existing.outcome || "SCORED", marksObtained: existing.marksObtained }
      : parseMarkInput(marksObtained, subject.maxMarks);
  if (theory.empty || theory.error) return theory;
  if (theory.outcome !== "SCORED" || !subjectHasPractical(subject)) {
    return { ...theory, practicalMarks: null };
  }
  if (practicalMarks === undefined) {
    return { ...theory, practicalMarks: existing?.practicalMarks ?? null };
  }
  const practical = parseMarkInput(practicalMarks, subject.practicalMaxMarks);
  if (practical.error) return practical;
  if (!practical.empty && practical.outcome !== "SCORED") {
    return { error: "Practical marks must be a number (use AB/EX/WH on theory only)" };
  }
  return { ...theory, practicalMarks: practical.empty ? null : practical.marksObtained };
}

/**
 * Plan mark mutations from prefetched maps — no DB I/O.
 * @param {object} args
 * @param {Array} args.entries normalized entries
 * @param {Map} args.studentMap id -> student
 * @param {Map} args.subjectMap id -> subject
 * @param {Map} args.markMap `${studentId}:${subjectId}` -> existing mark
 * @param {Set|null} args.writableKeys `${classSectionId}:${subjectId}` for teachers; null = all writable
 * @param {Map|null} args.accessByRegister `${classSectionId}:${subjectId}` -> entry access for teachers
 * @param {Set|null} args.enrollmentKeys elective `${studentId}:${subjectId}` pairs
 */
export function planMarkMutations({
  entries,
  studentMap,
  subjectMap,
  markMap,
  writableKeys = null,
  accessByRegister = null,
  enrollmentKeys = null,
}) {
  const plans = [];
  const keys = enrollmentKeys instanceof Set ? enrollmentKeys : new Set();

  for (const entry of entries) {
    const { studentId, subjectId, marksObtained, practicalMarks } = entry;
    const student = studentMap.get(studentId);
    const subject = subjectMap.get(subjectId);
    if (!student || !subject) {
      plans.push({
        type: "error",
        studentId,
        subjectId,
        error: "Student or subject not found",
      });
      continue;
    }

    if (subject.isElective && !studentTakesSubject(subject, studentId, keys)) {
      plans.push({
        type: "error",
        studentId,
        subjectId,
        error: "Student not enrolled in elective",
      });
      continue;
    }

    if (writableKeys) {
      const key = `${student.classSectionId}:${subjectId}`;
      if (!writableKeys.has(key)) {
        plans.push({ type: "error", studentId, subjectId, error: "Not assigned" });
        continue;
      }
    }

    const existing = markMap.get(`${studentId}:${subjectId}`) || null;

    // Leadership saves skip the teacher access map. Locked cells still go through Moderate.
    if (!accessByRegister && isLockedMarkStatus(existing?.status)) {
      plans.push({
        type: "error",
        studentId,
        subjectId,
        error: "Submitted or approved marks can only change through Moderate, with a reason.",
      });
      continue;
    }

    if (accessByRegister) {
      const access = accessByRegister.get(`${student.classSectionId}:${subjectId}`);
      const blocked = mutateBlockFromAccess(access, existing?.status);
      if (blocked) {
        plans.push({ type: "error", studentId, subjectId, error: blocked });
        continue;
      }
    }

    const parsed = parseMarkEntry(subject, existing, { marksObtained, practicalMarks });
    if (parsed.empty) {
      if (!existing) {
        plans.push({ type: "noop", studentId, subjectId, deleted: true });
        continue;
      }
      plans.push({
        type: "delete",
        studentId,
        subjectId,
        existing,
      });
      continue;
    }
    if (parsed.error) {
      plans.push({ type: "error", studentId, subjectId, error: parsed.error });
      continue;
    }

    const sameScore =
      existing &&
      existing.outcome === parsed.outcome &&
      existing.marksObtained === parsed.marksObtained &&
      (existing.practicalMarks ?? null) === parsed.practicalMarks;
    if (sameScore) {
      plans.push({ type: "unchanged", studentId, subjectId, mark: existing });
      continue;
    }

    plans.push(writePlan(studentId, subjectId, existing, parsed));
  }

  return plans;
}

export function resultFromPlan(plan, mark) {
  if (plan.type === "error") {
    return { studentId: plan.studentId, subjectId: plan.subjectId, error: plan.error };
  }
  if (plan.type === "noop" || plan.type === "delete") {
    return { studentId: plan.studentId, subjectId: plan.subjectId, deleted: true };
  }
  if (plan.type === "unchanged") {
    return { studentId: plan.studentId, subjectId: plan.subjectId, mark: plan.mark, unchanged: true };
  }
  return { studentId: plan.studentId, subjectId: plan.subjectId, mark };
}

/** Plan to write one parsed cell over what is saved now. */
export function writePlan(studentId, subjectId, existing, parsed) {
  return { type: "upsert", studentId, subjectId, existing: existing || null, parsed };
}

const cellKey = (row) => `${row.studentId}:${row.subjectId}`;

/** `writeMarkPlans` in its own transaction, so a failure leaves neither the marks nor the audit. */
export async function applyMarkPlans(prismaClient, options) {
  if (!options.plans.some((plan) => plan.type === "delete" || plan.type === "upsert")) {
    return options.plans.map((plan) => resultFromPlan(plan));
  }
  return prismaClient.$transaction((tx) => writeMarkPlans(tx, options));
}

/**
 * Write planned marks and one audit row for each. Every change to a mark goes through here.
 *
 * @param tx a transaction client
 * @param {object} options
 * @param {string} [options.status] status of the written marks
 * @param {string|null} [options.reason] kept on every audit row
 * @param {boolean} [options.keepAuthor] leave an existing mark under the teacher who entered it
 */
export async function writeMarkPlans(
  tx,
  { examId, userId, plans, status = "DRAFT", reason = null, keepAuthor = false }
) {
  const removed = plans.filter((plan) => plan.type === "delete");
  const written = plans.filter((plan) => plan.type === "upsert");
  const valuesOf = ({ parsed }) => ({
    marksObtained: parsed.marksObtained,
    practicalMarks: parsed.practicalMarks ?? null,
    outcome: parsed.outcome,
    status,
  });
  const auditOf = (plan, mark) => ({
    markId: mark?.id ?? null,
    studentId: plan.studentId,
    subjectId: plan.subjectId,
    examId,
    changedById: userId,
    oldValue: plan.existing ? auditValueFor(plan.existing.outcome, plan.existing.marksObtained) : null,
    oldPractical: plan.existing?.practicalMarks ?? null,
    newValue: mark ? auditValueFor(plan.parsed.outcome, plan.parsed.marksObtained) : AUDIT_SENTINEL.DELETED,
    newPractical: mark ? (plan.parsed.practicalMarks ?? null) : null,
    reason,
  });

  if (removed.length) {
    await tx.mark.deleteMany({ where: { id: { in: removed.map((plan) => plan.existing.id) } } });
  }
  const added = written.filter((plan) => !plan.existing);
  if (added.length) {
    await tx.mark.createMany({
      data: added.map((plan) => ({
        studentId: plan.studentId,
        subjectId: plan.subjectId,
        examId,
        enteredById: userId,
        ...valuesOf(plan),
      })),
    });
  }
  // Many pupils share a score, so one statement per distinct value keeps a full register quick.
  const byValue = groupBy(written.filter((plan) => plan.existing), (plan) => JSON.stringify(valuesOf(plan)));
  for (const group of byValue.values()) {
    await tx.mark.updateMany({
      where: { id: { in: group.map((plan) => plan.existing.id) } },
      data: { ...valuesOf(group[0]), ...(keepAuthor ? {} : { enteredById: userId }) },
    });
  }
  const saved = written.length
    ? await tx.mark.findMany({
        where: {
          examId,
          studentId: { in: [...new Set(written.map((plan) => plan.studentId))] },
          subjectId: { in: [...new Set(written.map((plan) => plan.subjectId))] },
        },
      })
    : [];
  const byCell = new Map(saved.map((mark) => [cellKey(mark), mark]));
  await tx.markAudit.createMany({
    data: [...removed, ...written].map((plan) => auditOf(plan, byCell.get(cellKey(plan)))),
  });

  return plans.map((plan) => resultFromPlan(plan, byCell.get(cellKey(plan))));
}
