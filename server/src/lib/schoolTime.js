const CLOCK_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isTimeZone(value) {
  if (!value || typeof value !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The zone the school's clock times are written in. Schools that have not chosen one go by region. */
export function schoolTimeZone(school) {
  if (isTimeZone(school?.timeZone)) return school.timeZone;
  return school?.assessmentPolicy?.region === "GULF" ? "Asia/Dubai" : "Asia/Kolkata";
}

export function parseTimeZonePatch(value) {
  if (value === undefined) return {};
  const text = String(value ?? "").trim();
  if (!text) return { value: null };
  return isTimeZone(text) ? { value: text } : { error: "Choose a valid time zone" };
}

/** How far the zone's wall clock is ahead of UTC at this instant, in ms. */
function offsetAt(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)])
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant;
}

/**
 * The instant when clocks in `timeZone` show this calendar day and HH:MM (midnight without a time).
 * Calendar days are stored as UTC midnight.
 */
export function clockInstant(day, time, timeZone = "UTC") {
  if (!day) return null;
  const date = new Date(day);
  if (Number.isNaN(date.getTime())) return null;
  const match = CLOCK_TIME.exec(String(time || "").trim());
  const wall = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    match ? Number(match[1]) : 0,
    match ? Number(match[2]) : 0
  );
  // The offset can differ on either side of a daylight-saving change, so settle it at the result.
  const guess = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(guess, timeZone);
}
