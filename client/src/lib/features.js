/** Feature ids toggled by principals under Staff → role access. Must match server catalog. */
export const FEATURE_GROUPS = [
  {
    id: "Exam office",
    items: [
      { id: "marks", label: "Mark register" },
      { id: "upload", label: "Bulk upload" },
      { id: "pendingUploads", label: "Mark progress" },
      { id: "accessRequests", label: "Access requests" },
      { id: "consolidated", label: "Consolidated lists" },
      { id: "hallTickets", label: "Hall tickets" },
      { id: "answerScripts", label: "Answer scripts" },
      { id: "studentPhotos", label: "Student photos" },
      { id: "audit", label: "Audit log" },
    ],
  },
  {
    id: "Insights",
    items: [
      { id: "analysis", label: "Marks analysis" },
      { id: "analysisSchool", label: "School overview" },
      { id: "analysisClasses", label: "Class analysis" },
      { id: "analysisSubjects", label: "Subject analysis" },
      { id: "analysisTeachers", label: "Teacher analysis" },
      { id: "analysisStudents", label: "Student analysis" },
      { id: "analysisCompare", label: "Compare" },
      { id: "analysisDeep", label: "Deep insights" },
    ],
  },
  {
    id: "School setup",
    items: [
      { id: "staff", label: "Staff" },
      { id: "records", label: "School records" },
      { id: "timetables", label: "Timetables" },
      { id: "leaveApproval", label: "Leave approval" },
      { id: "assignSubstitutes", label: "Assign substitutes" },
      { id: "schoolProfile", label: "School profile" },
      { id: "cpd", label: "CPD" },
    ],
  },
];

/** Hidden school-wide until principal enables under School profile → Optional modules. */
export const OPTIONAL_MODULE_IDS = ["boardOps", "cpd"];

/** Kept in the API schema but not offered in product UI (always treated as off). */
export const HIDDEN_OPTIONAL_MODULE_IDS = ["boardOps"];

export const ALWAYS_ON_FEATURES = ["dashboard", "profile", "help", "classInbox"];

export function hasFeature(features, featureId) {
  if (!featureId || ALWAYS_ON_FEATURES.includes(featureId)) return true;
  // null/undefined = session still loading; keep nav visible until /me settles.
  if (features == null) return true;
  if (!Array.isArray(features)) return false;
  return features.includes(featureId);
}

/** True when any listed catalog feature is enabled (or features not loaded yet). */
export function hasAnyFeature(features, featureIds) {
  const ids = (featureIds || []).filter(Boolean);
  if (!ids.length) return true;
  if (features == null) return true;
  if (!Array.isArray(features)) return false;
  return ids.some((id) => hasFeature(features, id));
}

/** Timetables page + leave ops: full grid, leave approval, or substitute assignment. */
export const TIMETABLE_ACCESS_FEATURES = ["timetables", "leaveApproval", "assignSubstitutes"];

export function hasTimetableAccess(features) {
  return hasAnyFeature(features, TIMETABLE_ACCESS_FEATURES);
}

/** Nav item id → feature id (same id for catalog features). */
export function featureForNavId(navId) {
  if (!navId) return null;
  if (ALWAYS_ON_FEATURES.includes(navId)) return navId;
  return navId;
}

export function isOptionalModuleEnabled(optionalModules, featureId) {
  if (!OPTIONAL_MODULE_IDS.includes(featureId)) return true;
  if (HIDDEN_OPTIONAL_MODULE_IDS.includes(featureId)) return false;
  return Boolean(optionalModules?.[featureId]);
}
