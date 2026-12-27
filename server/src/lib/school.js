import { PRODUCT_NAME } from "./branding.js";
import { prisma } from "./prisma.js";
import { ensurePendingSchema } from "./ensureSchema.js";
import { newJoinCode, slugifySchoolName } from "./schoolIdentity.js";
import { parseSlug, requireTenantId, runWithoutTenant } from "./tenant.js";
import { invalidateInsightsCache } from "./insightsCache.js";
import { CacheKeys, cachedTenantLoad, invalidateCurrentTenantCache } from "./tenantCache.js";
import { normalizeOptionalModules, studentScriptUploadEnabled } from "./roleFeatures.js";
import {
  parseAcademicYearsPatch,
  parseCurrentAcademicYearPatch,
  publicAcademicYears,
} from "./academicYears.js";
import { publicPrivacySettings } from "./pupilPrivacy.js";
import { parseTimeZonePatch, schoolTimeZone } from "./schoolTime.js";

const OPTIONAL_TEXT_FIELDS = [
  "shortName",
  "motto",
  "board",
  "affiliationNo",
  "udiseCode",
  "recognitionNo",
  "principalName",
  "address",
  "city",
  "district",
  "state",
  "pincode",
  "phone",
  "alternatePhone",
  "email",
  "website",
  "digestEmail",
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
export const LOGO_MAX_BYTES = 1024 * 1024;

async function loadSchoolRow(tenantId, { includeLogo }) {
  const existing = await prisma.school.findUnique({
    where: { id: tenantId },
    ...(includeLogo ? {} : { omit: { logoBytes: true } }),
  });
  if (existing) return existing;
  const err = new Error("School not found");
  err.status = 404;
  throw err;
}

/**
 * School profile is read on nearly every analytics/export/timetable path.
 * Cache the metadata row (no logo bytes) for 60s; logo fetches stay request-memoized only.
 */
export async function getSchoolProfile({ includeLogo = false } = {}) {
  await ensurePendingSchema();
  const tenantId = requireTenantId();
  if (includeLogo) {
    return cachedTenantLoad(
      "school:profile:logo",
      () => loadSchoolRow(tenantId, { includeLogo: true }),
      { skipProcessCache: true }
    );
  }
  return cachedTenantLoad(CacheKeys.SCHOOL_PROFILE, () =>
    loadSchoolRow(tenantId, { includeLogo: false })
  );
}

/** Call after school identity, grading, logo, or join-code mutations. */
export function invalidateSchoolProfileCache() {
  invalidateCurrentTenantCache("school:profile");
  // Grading / weights feed Deep Insight outcomes and weighted annual.
  invalidateInsightsCache();
}

export async function getSchoolLetterhead() {
  const profile = await getSchoolProfile({ includeLogo: true });
  return await buildLetterhead(profile);
}

export function formatSchoolAddress(profile) {
  if (!profile) return "";
  const street = String(profile.address || "").trim();
  const locality = [profile.city, profile.district].map((v) => String(v || "").trim()).filter(Boolean);
  const uniqueLocality = [...new Set(locality)];
  const region = [profile.state, profile.pincode].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
  return [street, uniqueLocality.join(", "), region].filter(Boolean).join(", ");
}

export function schoolHeaderLines(profile) {
  if (!profile) return [PRODUCT_NAME];
  const lines = [profile.name || PRODUCT_NAME];
  if (profile.motto) lines.push(String(profile.motto).trim());
  const meta = [
    profile.board ? `Affiliated to ${profile.board}` : null,
    profile.affiliationNo ? `Affiliation No. ${profile.affiliationNo}` : null,
    profile.udiseCode ? `UDISE ${profile.udiseCode}` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  if (meta) lines.push(meta);
  const address = formatSchoolAddress(profile);
  if (address) lines.push(address);
  const contact = [profile.phone, profile.email, profile.website].filter(Boolean).join("  ·  ");
  if (contact) lines.push(contact);
  return lines;
}

async function resolveLogoBuffer(profile) {
  const { getBlob } = await import("./blobStore.js");
  const buf = await getBlob({
    bytes: profile?.logoBytes,
    storageKey: profile?.logoStorageKey,
  });
  return buf?.length ? buf : null;
}

export async function buildLetterhead(profile) {
  if (!profile) {
    return {
      name: PRODUCT_NAME,
      motto: null,
      affiliationLine: null,
      addressLine: null,
      contactLine: null,
      principalLine: null,
      logo: null,
      logoMime: null,
    };
  }
  const logo = await resolveLogoBuffer(profile);
  return {
    name: profile.name || PRODUCT_NAME,
    motto: profile.motto ? String(profile.motto).trim() : null,
    affiliationLine:
      [
        profile.board ? `Affiliated to ${profile.board}` : null,
        profile.affiliationNo ? `Affiliation No. ${profile.affiliationNo}` : null,
        profile.udiseCode ? `UDISE ${profile.udiseCode}` : null,
        profile.recognitionNo ? `Recognition No. ${profile.recognitionNo}` : null,
      ]
        .filter(Boolean)
        .join("  ·  ") || null,
    addressLine: formatSchoolAddress(profile) || null,
    contactLine:
      [profile.phone, profile.alternatePhone, profile.email, profile.website].filter(Boolean).join("  ·  ") || null,
    principalLine: profile.principalName ? `Principal: ${profile.principalName}` : null,
    logo,
    logoMime: logo ? profile.logoMimeType || null : null,
  };
}

export function normalizeWebsite(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const withProto = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withProto);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (!url.hostname || !url.hostname.includes(".")) return null;
    return withProto;
  } catch {
    return null;
  }
}

export function parseSchoolIdentityPatch(body = {}) {
  const data = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return { error: "School name is required" };
    data.name = name;
  }
  for (const key of OPTIONAL_TEXT_FIELDS) {
    if (body[key] === undefined) continue;
    const text = body[key] == null ? "" : String(body[key]).trim();
    data[key] = text || null;
  }
  if (data.email && !EMAIL_RE.test(data.email)) {
    return { error: "Enter a valid email" };
  }
  if (data.digestEmail && !EMAIL_RE.test(data.digestEmail)) {
    return { error: "Enter a valid digest email" };
  }
  const timeZone = parseTimeZonePatch(body.timeZone);
  if (timeZone.error) return timeZone;
  if (timeZone.value !== undefined) data.timeZone = timeZone.value;
  if (body.emailDigestsEnabled !== undefined) {
    data.emailDigestsEnabled = Boolean(body.emailDigestsEnabled);
  }
  if (data.website) {
    const website = normalizeWebsite(data.website);
    if (!website) return { error: "Enter a valid website" };
    data.website = website;
  }
  for (const key of ["phone", "alternatePhone"]) {
    if (!data[key]) continue;
    const digits = data[key].replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      return { error: `Enter a valid ${key === "phone" ? "phone" : "alternate phone"} number` };
    }
  }
  if (data.pincode) {
    const pin = data.pincode.replace(/\s+/g, "");
    if (pin.length < 3 || pin.length > 12) return { error: "Enter a valid PIN / zip code" };
    data.pincode = pin;
  }
  if (body.establishedYear !== undefined) {
    if (body.establishedYear == null || body.establishedYear === "") {
      data.establishedYear = null;
    } else {
      const n = Number(body.establishedYear);
      const max = new Date().getFullYear();
      if (!Number.isInteger(n) || n < 1800 || n > max) {
        return { error: `Established year must be between 1800 and ${max}` };
      }
      data.establishedYear = n;
    }
  }
  return { data };
}

export function parseLogoFile(file) {
  if (!file?.buffer?.length) return { error: "Logo file is required" };
  if (file.buffer.length > LOGO_MAX_BYTES) return { error: "Logo must be 1 MB or smaller" };
  const buf = file.buffer;
  const isPng = buf.length >= 4 && buf.subarray(0, 4).equals(PNG_MAGIC);
  const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (!isPng && !isJpeg) return { error: "Logo must be a PNG or JPEG image" };
  return { bytes: buf, mime: isPng ? "image/png" : "image/jpeg" };
}

export function publicSchool(profile, { grading, workingDays, includeJoinCode = false } = {}) {
  if (!profile) return profile;
  const {
    logoBytes,
    logoStorageKey,
    joinCode,
    optionalModules,
    academicYears,
    currentAcademicYear,
    privacySettings,
    ...rest
  } = profile;
  const hasLogo =
    Boolean(rest.logoMimeType) &&
    (Boolean(logoStorageKey) || logoBytes == null || logoBytes.length > 0);
  const years = publicAcademicYears({ academicYears, currentAcademicYear });
  return {
    ...rest,
    timeZone: schoolTimeZone(profile),
    hasLogo,
    logoUrl: hasLogo ? "/api/school/logo" : null,
    optionalModules: normalizeOptionalModules(optionalModules),
    studentScriptUpload: studentScriptUploadEnabled(optionalModules),
    workingDays,
    grading,
    academicYears: years.academicYears,
    currentAcademicYear: years.currentAcademicYear,
    privacy: publicPrivacySettings(privacySettings),
    ...(includeJoinCode ? { joinCode } : {}),
  };
}

/**
 * Parse academicYears + currentAcademicYear from a school PATCH body.
 * Resolves current against the post-patch years list (body years when provided, else existing).
 */
export function parseAcademicYearSettingsPatch(body = {}, existing = {}) {
  const yearsPatch = parseAcademicYearsPatch(body.academicYears);
  if (yearsPatch.error) return { error: yearsPatch.error };

  const nextYears =
    yearsPatch.value !== undefined
      ? yearsPatch.value
      : publicAcademicYears(existing).academicYears;

  const currentPatch = parseCurrentAcademicYearPatch(body.currentAcademicYear, nextYears);
  if (currentPatch.error) return { error: currentPatch.error };

  const data = {};
  if (yearsPatch.value !== undefined) data.academicYears = yearsPatch.value;
  if (currentPatch.value !== undefined) {
    data.currentAcademicYear = currentPatch.value;
  } else if (yearsPatch.value !== undefined) {
    // Drop current if it is no longer in the saved list.
    const existingCurrent = existing?.currentAcademicYear
      ? String(existing.currentAcademicYear).trim()
      : null;
    if (existingCurrent && !yearsPatch.value.includes(existingCurrent)) {
      data.currentAcademicYear = yearsPatch.value[0] || null;
    }
  }
  return { data };
}

export async function allocateSchoolSlug(name) {
  const base = slugifySchoolName(name);
  return runWithoutTenant(async () => {
    for (let i = 0; i < 50; i += 1) {
      const slug = i === 0 ? base : `${base.slice(0, 40)}-${i + 1}`;
      const exists = await prisma.school.findUnique({ where: { slug } });
      if (!exists) return slug;
    }
    return `${base}-${Date.now().toString(36)}`;
  });
}

export async function allocateJoinCode() {
  return runWithoutTenant(async () => {
    for (let i = 0; i < 24; i += 1) {
      const joinCode = newJoinCode();
      const exists = await prisma.school.findUnique({ where: { joinCode } });
      if (!exists) return joinCode;
    }
    const err = new Error("Could not allocate a school join code");
    err.status = 500;
    throw err;
  });
}

export async function findSchoolByJoinCode(joinCode) {
  if (!joinCode) return null;
  return runWithoutTenant(() =>
    prisma.school.findUnique({
      where: { joinCode },
      select: { id: true, name: true, slug: true, status: true, joinCode: true },
    })
  );
}

export async function findActiveSchoolBySlug(slug) {
  const parsed = parseSlug(slug);
  if (parsed.error) return { error: parsed.error };
  const school = await runWithoutTenant(() => prisma.school.findUnique({ where: { slug: parsed.value } }));
  if (!school || school.status !== "ACTIVE") {
    return { error: "School not found" };
  }
  return { school };
}

export async function assertSchoolActiveById(tenantId) {
  if (!tenantId) return { error: "No school assigned to this account" };
  const school = await runWithoutTenant(() =>
    prisma.school.findUnique({
      where: { id: tenantId },
      select: { id: true, status: true, name: true, slug: true },
    })
  );
  if (!school) return { error: "School not found" };
  if (school.status === "SUSPENDED") {
    return { error: "This school is suspended. Contact the platform administrator." };
  }
  return { school };
}
