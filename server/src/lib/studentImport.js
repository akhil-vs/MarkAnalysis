/**
 * Decide what each row of a student import does before anything is written.
 *
 * A section and roll number only identify a pupil within one academic year:
 * after promotion the old record keeps both, and next year's pupil reuses them.
 */

const normalizeName = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
const normalizeAdmission = (value) => String(value || "").trim().toLowerCase();

export function samePupil(existing, item) {
  const a = normalizeAdmission(existing.admissionNo);
  const b = normalizeAdmission(item.admissionNo);
  if (a && b) return a === b;
  return normalizeName(existing.name) === normalizeName(item.name);
}

function admissionConflict(existing, item) {
  const a = normalizeAdmission(existing.admissionNo);
  const b = normalizeAdmission(item.admissionNo);
  return Boolean(a && b && a !== b);
}

const HELD_STATUS = { PROMOTED: "promoted", TRANSFERRED: "transferred", LEFT: "left" };

/**
 * @param {Array<object>} items parsed rows: { row, name, rollNo, admissionNo, classSectionId, classLabel }
 * @param {Array<object>} existing students already in those sections, any year or status
 * @param {string} academicYear year the import is for
 */
export function planStudentImport(items, existing, academicYear) {
  const bySeat = new Map();
  for (const student of existing) {
    const key = `${student.classSectionId}:${student.rollNo}`;
    if (!bySeat.has(key)) bySeat.set(key, []);
    bySeat.get(key).push(student);
  }

  const creates = [];
  const updates = [];
  const renames = [];
  const errors = [];

  for (const item of items) {
    const seat = bySeat.get(`${item.classSectionId}:${item.rollNo}`) || [];
    const fail = (error) => errors.push({ row: item.row, roll: item.rollNo, error });
    const active = seat.filter((s) => s.status === "ACTIVE");
    const current = active.find((s) => s.academicYear === academicYear) || active[0];

    if (current) {
      if (samePupil(current, item)) {
        updates.push({ item, student: current });
      } else if (current.academicYear !== academicYear) {
        fail(
          `${item.classLabel} roll ${item.rollNo} is still held by ${current.name} (${current.academicYear}). Promote or transfer that pupil first.`
        );
      } else if (admissionConflict(current, item)) {
        fail(
          `${item.classLabel} roll ${item.rollNo} belongs to ${current.name}, admission no ${current.admissionNo}. Use a different roll number.`
        );
      } else {
        updates.push({ item, student: current });
        renames.push({
          row: item.row,
          roll: item.rollNo,
          classLabel: item.classLabel,
          from: current.name,
          to: item.name,
        });
      }
      continue;
    }

    const past = seat.find((s) => s.academicYear === academicYear);
    if (past) {
      fail(
        `${item.classLabel} roll ${item.rollNo} was used in ${academicYear} by ${past.name}, who has ${HELD_STATUS[past.status] || "left"}. Choose the new academic year or a different roll number.`
      );
      continue;
    }
    creates.push(item);
  }

  return { creates, updates, renames, errors };
}

/** Blank cells mean "not supplied", so they never erase details already on record. */
export function importUpdateData(item) {
  const data = { name: item.name };
  for (const key of ["admissionNo", "dob", "guardianName", "guardianPhone"]) {
    if (item[key]) data[key] = item[key];
  }
  return data;
}
