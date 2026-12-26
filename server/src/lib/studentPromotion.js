/**
 * Work out a promotion before anything is written.
 *
 * `holders` are pupils in the destination class who are active or already in the destination year.
 * Every problem is reported at once so the office can correct the whole list in one go.
 */
export function planPromotion({ source, rows, holders, toYear, toClassLabel }) {
  const requestedRoll = new Map(rows.map((row) => [row.studentId, String(row.rollNo ?? "").trim()]));
  const holderByRoll = new Map(holders.map((pupil) => [pupil.rollNo, pupil]));
  const claimed = new Map();
  const problems = [];
  const moves = [];

  for (const pupil of source) {
    const rollNo = requestedRoll.get(pupil.id) || pupil.rollNo;
    const label = `${pupil.name} (roll ${pupil.rollNo})`;
    if (pupil.academicYear >= toYear) {
      problems.push(`${label} is already in ${pupil.academicYear}`);
      continue;
    }
    const holder = holderByRoll.get(rollNo);
    if (holder) {
      problems.push(
        `${label}: roll ${rollNo} in ${toClassLabel} belongs to ${holder.name} (${holder.academicYear})` +
          (holder.academicYear < toYear ? `. Promote ${toClassLabel} first` : "")
      );
      continue;
    }
    const other = claimed.get(rollNo);
    if (other) {
      problems.push(`${label}: roll ${rollNo} is also given to ${other}`);
      continue;
    }
    claimed.set(rollNo, pupil.name);
    moves.push({ pupil, rollNo });
  }
  return { moves, problems };
}

const LISTED_PROBLEMS = 5;

export function promotionProblemMessage(problems) {
  const rest = problems.length - LISTED_PROBLEMS;
  return (
    `No students were promoted. ${problems.slice(0, LISTED_PROBLEMS).join("; ")}` +
    (rest > 0 ? `; and ${rest} more` : "")
  );
}
