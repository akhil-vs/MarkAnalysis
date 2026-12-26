import { prisma } from "./prisma.js";
import { pickExam } from "./stats.js";
import { invalidateInsightsCache } from "./insightsCache.js";
import { CacheKeys, cachedTenantLoad, invalidateCurrentTenantCache } from "./tenantCache.js";

/** Cached exam list (no consolidation include) for analytics / consolidated helpers. */
export async function listExamsBasic() {
  return cachedTenantLoad(CacheKeys.EXAMS_BASIC, () =>
    prisma.exam.findMany({ orderBy: { date: "asc" } })
  );
}

/** The exam list, read again when another server instance added the wanted exam since it was cached. */
export async function listExamsWith(examId) {
  const exams = await listExamsBasic();
  if (!examId || exams.some((e) => e.id === examId)) return exams;
  invalidateCurrentTenantCache(CacheKeys.EXAMS_BASIC);
  return listExamsBasic();
}

export async function loadExams(examId) {
  const exams = await listExamsWith(examId);
  return { exams, exam: pickExam(exams, examId) };
}

export function invalidateExamCatalog() {
  invalidateCurrentTenantCache(CacheKeys.EXAMS_BASIC);
  invalidateInsightsCache();
}
