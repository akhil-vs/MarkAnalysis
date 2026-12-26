/** Client-side parsers for forms. Keep messages aligned with the API. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACADEMIC_YEAR_RE = /^\d{4}-\d{2}$/;

export function requiredText(value, label) {
  const text = String(value ?? "").trim();
  if (!text) return { error: `${label} is required` };
  return { value: text };
}

export function parseEmail(value, { required = false, label = "Email" } = {}) {
  const text = String(value ?? "").trim();
  if (!text) {
    return required ? { error: `${label} is required` } : { value: "" };
  }
  if (!EMAIL_RE.test(text)) return { error: `Enter a valid ${label.toLowerCase()}` };
  return { value: text };
}

function productionPasswordUi() {
  return Boolean(import.meta.env?.PROD);
}

/** Local builds accept 10 characters. A production build asks for 12. */
export const PASSWORD_MIN_LENGTH = productionPasswordUi() ? 12 : 10;

export function passwordGuidance() {
  if (productionPasswordUi()) {
    return "At least 12 characters with upper and lower case letters and a number.";
  }
  return "At least 10 characters with a letter and a number.";
}

export function parsePassword(value, { label = "Password", minLength = PASSWORD_MIN_LENGTH } = {}) {
  const text = String(value ?? "");
  if (!text) return { error: `${label} is required` };
  if (text.length < minLength) {
    return { error: `${label} must be at least ${minLength} characters` };
  }
  if (productionPasswordUi() && minLength >= PASSWORD_MIN_LENGTH) {
    if (!/[a-z]/.test(text) || !/[A-Z]/.test(text)) {
      return { error: `${label} must include upper and lower case letters` };
    }
  } else if (!/[A-Za-z]/.test(text)) {
    return { error: `${label} must include at least one letter` };
  }
  if (!/[0-9]/.test(text)) {
    return { error: `${label} must include at least one number` };
  }
  return { value: text };
}

export function parsePositiveInt(value, label = "Value") {
  if (value == null || value === "") {
    return { error: `${label} is required` };
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return { error: `${label} must be a number` };
  }
  if (n < 0) {
    return { error: `${label} cannot be negative` };
  }
  if (!Number.isInteger(n) || n <= 0) {
    return { error: `${label} must be a positive integer` };
  }
  return { value: n };
}

export function parseNonNegativeNumber(value, label = "Value", { max } = {}) {
  if (value == null || value === "") {
    return { error: `${label} is required` };
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return { error: `${label} must be a number` };
  }
  if (n < 0) {
    return { error: `${label} cannot be negative` };
  }
  if (max != null && n > max) {
    return { error: `${label} must be between 0 and ${max}` };
  }
  return { value: n };
}

export function parsePercent(value, label = "Percent") {
  return parseNonNegativeNumber(value, label, { max: 100 });
}

export function parsePhone(value, { required = false, label = "Phone" } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return required ? { error: `${label} is required` } : { value: "" };
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { error: `Enter a valid ${label.toLowerCase()} number` };
  }
  return { value: text };
}

export function parseAcademicYear(value, { required = false, label = "Academic year" } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return required ? { error: `${label} is required` } : { value: "" };
  if (!ACADEMIC_YEAR_RE.test(text)) {
    return { error: `${label} must look like 2025-26` };
  }
  return { value: text };
}

export function parseWebsite(value, { required = false, label = "Website" } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return required ? { error: `${label} is required` } : { value: "" };
  const withProto = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withProto);
    if (!["http:", "https:"].includes(url.protocol)) {
      return { error: `Enter a valid ${label.toLowerCase()}` };
    }
    if (!url.hostname || !url.hostname.includes(".")) {
      return { error: `Enter a valid ${label.toLowerCase()}` };
    }
    return { value: withProto };
  } catch {
    return { error: `Enter a valid ${label.toLowerCase()}` };
  }
}

export function parseOptionalYear(value, { label = "Year", min = 1800, max = new Date().getFullYear() } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return { value: "" };
  const n = Number(text);
  if (!Number.isInteger(n) || n < min || n > max) {
    return { error: `${label} must be between ${min} and ${max}` };
  }
  return { value: n };
}

const RESERVED_SCHOOL_SLUGS = new Set([
  "platform",
  "admin",
  "api",
  "login",
  "signup",
  "portal",
  "school",
  "schools",
  "www",
]);

export function slugifyName(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function parseSlug(raw, { required = true, label = "School code" } = {}) {
  const slug = String(raw || "")
    .trim()
    .toLowerCase();
  if (!slug) {
    return required ? { error: `${label} is required` } : { value: "" };
  }
  if (slug.length < 2 || slug.length > 40) {
    return { error: `${label} must be 2–40 characters` };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { error: `${label} must be lowercase letters, numbers, and hyphens` };
  }
  if (RESERVED_SCHOOL_SLUGS.has(slug)) {
    return { error: `That ${label.toLowerCase()} is reserved` };
  }
  return { value: slug };
}

/** Block typing a minus sign on non-negative numeric fields. */
export function rejectNegativeKey(event) {
  if (event.key === "-" || event.key === "Minus" || event.key === "Subtract") {
    event.preventDefault();
  }
}

/**
 * For controlled number inputs: ignore negative/NaN keystrokes and pastes
 * so the stored value never goes below zero.
 */
export function acceptNonNegativeInput(raw, previous, { integer = false, allowEmpty = true } = {}) {
  if (raw === "" || raw == null) {
    return allowEmpty ? "" : previous;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return previous;
  return integer ? Math.trunc(n) : n;
}

export function parseJoinCode(value, { required = true, label = "Join code" } = {}) {
  const text = String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!text) return required ? { error: `${label} is required` } : { value: "" };
  if (text.length !== 8) return { error: `${label} looks like ABCD-EFGH` };
  return { value: `${text.slice(0, 4)}-${text.slice(4)}` };
}

export function firstError(...results) {
  for (const result of results) {
    if (result?.error) return result.error;
  }
  return null;
}
