import { Router } from "express";
import multer from "multer";
import { auth, isLeadership, requireRole, requireFeature } from "../middleware/auth.js";
import {
  allocateJoinCode,
  getSchoolProfile,
  invalidateSchoolProfileCache,
  parseAcademicYearSettingsPatch,
  parseLogoFile,
  parseSchoolIdentityPatch,
  publicSchool as serializeSchool,
  LOGO_MAX_BYTES,
} from "../lib/school.js";
import { prisma } from "../lib/prisma.js";
import { requireSchoolTenant } from "../lib/tenant.js";
import { deleteBlob, getBlob, putBlob } from "../lib/blobStore.js";
import { ensureBlobStorageColumns } from "../lib/ensureSchema.js";
import {
  DEFAULT_DISTINCTION_MIN,
  DEFAULT_EXAM_WEIGHTS,
  DEFAULT_GRADE_BANDS,
  DEFAULT_PASS_PERCENT,
  parseGradingPatch,
  publicGradingConfig,
} from "../lib/gradingConfig.js";
import { parseWorkingDays, publicWorkingDays } from "../lib/workingDays.js";
import { parseOptionalModulesPatch, studentScriptUploadEnabled } from "../lib/roleFeatures.js";
import {
  DEFAULT_ASSESSMENT_POLICY,
  parseAssessmentPolicyPatch,
} from "../lib/assessmentPolicy.js";
import { ensurePrivacySettingsColumn } from "../lib/ensureSchema.js";
import { parsePrivacyPatch } from "../lib/pupilPrivacy.js";

export const schoolRouter = Router();
schoolRouter.use(auth);
schoolRouter.use(requireSchoolTenant);

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LOGO_MAX_BYTES },
});

function publicSchool(profile, { includeJoinCode = false } = {}) {
  return serializeSchool(profile, {
    workingDays: publicWorkingDays(profile),
    grading: publicGradingConfig(profile),
    includeJoinCode,
  });
}

function receiveLogo(req, res, next) {
  logoUpload.single("logo")(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    err.status = 400;
    err.message = tooBig ? "Logo must be 1 MB or smaller" : err.message || "Could not upload logo";
    next(err);
  });
}

function schoolJson(req, profile) {
  return publicSchool(profile, { includeJoinCode: isLeadership(req.user.role) });
}

schoolRouter.get("/", async (req, res) => {
  const profile = await getSchoolProfile();
  res.json(schoolJson(req, profile));
});

schoolRouter.patch("/privacy", requireRole("PRINCIPAL"), async (req, res) => {
  await ensurePrivacySettingsColumn();
  const profile = await getSchoolProfile();
  const patch = parsePrivacyPatch(req.body || {}, profile.privacySettings);
  if (patch.error) return res.status(400).json({ error: patch.error });
  const updated = await prisma.school.update({
    where: { id: profile.id },
    data: { privacySettings: patch.settings },
    omit: { logoBytes: true },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});

schoolRouter.get("/setup-status", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), async (_req, res) => {
  const { loadSetupStatus } = await import("../lib/setupStatus.js");
  const status = await loadSetupStatus();
  res.json(status);
});

schoolRouter.get("/logo", async (_req, res) => {
  await ensureBlobStorageColumns();
  const profile = await getSchoolProfile({ includeLogo: true });
  const buf = await getBlob({ bytes: profile.logoBytes, storageKey: profile.logoStorageKey });
  if (!buf?.length || !profile.logoMimeType) {
    return res.status(404).json({ error: "No school logo uploaded" });
  }
  res.setHeader("Content-Type", profile.logoMimeType);
  res.setHeader("Cache-Control", "private, no-store");
  return res.send(buf);
});

schoolRouter.patch("/", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), requireFeature("schoolProfile"), async (req, res) => {
  const identity = parseSchoolIdentityPatch(req.body || {});
  if (identity.error) return res.status(400).json({ error: identity.error });

  const gradingPatch = parseGradingPatch(req.body || {});
  if (gradingPatch.error) return res.status(400).json({ error: gradingPatch.error });

  const workingDaysPatch = parseWorkingDays(req.body?.workingDays);
  if (workingDaysPatch.error) return res.status(400).json({ error: workingDaysPatch.error });

  const profile = await getSchoolProfile();

  // Only principals can flip school-wide optional modules (CPD; Board console is not product-facing).
  // Student exam-paper upload is set by the platform admin and must survive a principal save.
  let optionalModulesData = {};
  if (req.body?.optionalModules !== undefined) {
    if (req.user.role !== "PRINCIPAL") {
      return res.status(403).json({ error: "Only the principal can change optional modules" });
    }
    const modulesPatch = parseOptionalModulesPatch(req.body.optionalModules);
    if (modulesPatch.error) return res.status(400).json({ error: modulesPatch.error });
    if (modulesPatch.modules) {
      optionalModulesData = {
        optionalModules: {
          ...modulesPatch.modules,
          answerScripts: studentScriptUploadEnabled(profile.optionalModules),
        },
      };
    }
  }
  const academicYearPatch = parseAcademicYearSettingsPatch(req.body || {}, profile);
  if (academicYearPatch.error) return res.status(400).json({ error: academicYearPatch.error });

  const assessmentPatch = parseAssessmentPolicyPatch(req.body || {}, profile.assessmentPolicy);
  if (assessmentPatch.error) return res.status(400).json({ error: assessmentPatch.error });

  const gradingData = { ...gradingPatch.data };
  if (assessmentPatch.gradingFromScheme) {
    Object.assign(gradingData, assessmentPatch.gradingFromScheme);
  }

  const updated = await prisma.school.update({
    where: { id: profile.id },
    omit: { logoBytes: true },
    data: {
      ...identity.data,
      ...(workingDaysPatch.value !== undefined && { workingDays: workingDaysPatch.value }),
      ...gradingData,
      ...(assessmentPatch.data !== undefined ? { assessmentPolicy: assessmentPatch.data } : {}),
      ...optionalModulesData,
      ...academicYearPatch.data,
    },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});

schoolRouter.post("/join-code", requireRole("PRINCIPAL"), requireFeature("schoolProfile"), async (req, res) => {
  const profile = await getSchoolProfile();
  const joinCode = await allocateJoinCode();
  const updated = await prisma.school.update({
    where: { id: profile.id },
    omit: { logoBytes: true },
    data: { joinCode },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});

schoolRouter.post("/logo", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), requireFeature("schoolProfile"), receiveLogo, async (req, res) => {
  const parsed = parseLogoFile(req.file);
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  await ensureBlobStorageColumns();
  const profile = await getSchoolProfile({ includeLogo: true });
  if (profile.logoStorageKey) await deleteBlob(profile.logoStorageKey);
  const stored = await putBlob({
    kind: "logo",
    tenantId: profile.id,
    entityId: profile.id,
    bytes: parsed.bytes,
    mimeType: parsed.mime,
  });
  const updated = await prisma.school.update({
    where: { id: profile.id },
    omit: { logoBytes: true },
    data: {
      logoBytes: stored.bytes,
      logoMimeType: stored.mimeType,
      logoStorageKey: stored.storageKey,
    },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});

schoolRouter.delete("/logo", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), requireFeature("schoolProfile"), async (req, res) => {
  await ensureBlobStorageColumns();
  const profile = await getSchoolProfile({ includeLogo: true });
  if (profile.logoStorageKey) await deleteBlob(profile.logoStorageKey);
  const updated = await prisma.school.update({
    where: { id: profile.id },
    omit: { logoBytes: true },
    data: { logoBytes: null, logoMimeType: null, logoStorageKey: null },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});

schoolRouter.post("/grading/reset", requireRole("PRINCIPAL", "EXAM_COORDINATOR"), requireFeature("schoolProfile"), async (req, res) => {
  const profile = await getSchoolProfile();
  const updated = await prisma.school.update({
    where: { id: profile.id },
    omit: { logoBytes: true },
    data: {
      passPercent: DEFAULT_PASS_PERCENT,
      distinctionMin: DEFAULT_DISTINCTION_MIN,
      gradeBands: DEFAULT_GRADE_BANDS,
      examWeights: DEFAULT_EXAM_WEIGHTS,
      assessmentPolicy: DEFAULT_ASSESSMENT_POLICY,
    },
  });
  invalidateSchoolProfileCache();
  res.json(schoolJson(req, updated));
});
