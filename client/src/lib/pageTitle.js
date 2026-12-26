const PRODUCT_SHORT_NAME = "TermLens";

const TITLES = [
  [/^\/$/, "Home"],
  [/^\/login$/, "Sign in"],
  [/^\/forgot-password$/, "Reset password"],
  [/^\/reset-password$/, "Choose a new password"],
  [/^\/privacy$/, "Privacy"],
  [/^\/request-pilot$/, "Request a pilot"],
  [/^\/register-school$/, "Register a school"],
  [/^\/signup$/, "Request an account"],
  [/^\/portal$/, "Parent and student portal"],
  [/^\/script-portal$/, "Answer script portal"],
  [/^\/pending$/, "Account pending"],
  [/^\/marks$/, "Mark register"],
  [/^\/upload$/, "Bulk upload"],
  [/^\/users$/, "Staff"],
  [/^\/manage$/, "Records"],
  [/^\/exams$/, "Exams"],
  [/^\/answer-scripts$/, "Answer scripts"],
  [/^\/audit$/, "Audit log"],
  [/^\/analysis$/, "Marks analysis"],
  [/^\/analysis\/school$/, "School overview"],
  [/^\/analysis\/classes\/group\//, "Class group"],
  [/^\/analysis\/classes\/[^/]+$/, "Class analysis"],
  [/^\/analysis\/classes$/, "Class analysis"],
  [/^\/analysis\/subjects\/name\//, "Subject analysis"],
  [/^\/analysis\/subjects\/[^/]+$/, "Subject analysis"],
  [/^\/analysis\/subjects$/, "Subject analysis"],
  [/^\/analysis\/teachers\/[^/]+$/, "Teacher analysis"],
  [/^\/analysis\/teachers$/, "Teacher analysis"],
  [/^\/analysis\/compare$/, "Comparisons"],
  [/^\/analysis\/deep$/, "Deep insights"],
  [/^\/analysis\/students\/[^/]+$/, "Student analysis"],
  [/^\/analysis\/students$/, "Student analysis"],
  [/^\/consolidated$/, "Consolidated lists"],
  [/^\/hall-tickets$/, "Hall tickets"],
  [/^\/student-photos$/, "Student photos"],
  [/^\/exam-queue$/, "Exam queue"],
  [/^\/pending-uploads$/, "Mark progress"],
  [/^\/class-inbox$/, "Class inbox"],
  [/^\/approvals$/, "Approvals"],
  [/^\/late-entry$/, "Late entry"],
  [/^\/access-requests$/, "Access requests"],
  [/^\/timetables\/teachers\/[^/]+$/, "Teacher timetable"],
  [/^\/timetables$/, "Timetables"],
  [/^\/profile$/, "Profile"],
  [/^\/help$/, "User manuals"],
  [/^\/school$/, "School profile"],
  [/^\/board$/, "Board console"],
  [/^\/cpd$/, "CPD"],
  [/^\/platform\/schools\/new$/, "Add school"],
  [/^\/platform\/schools\/[^/]+$/, "School"],
  [/^\/platform\/schools$/, "Schools"],
  [/^\/platform\/pilot-requests$/, "School pilots"],
  [/^\/platform$/, "Platform"],
  [/^\/students\/[^/]+$/, "Student"],
  [/^\/classes\/[^/]+$/, "Class"],
];

export function titleForPath(pathname) {
  const path = String(pathname || "/").split("?")[0] || "/";
  const match = TITLES.find(([pattern]) => pattern.test(path));
  if (!match) return `Page not found · ${PRODUCT_SHORT_NAME}`;
  return `${match[1]} · ${PRODUCT_SHORT_NAME}`;
}

/** Paths the static host should serve as the app shell. Unknown paths stay 404. */
export function isAppShellPath(pathname) {
  const path = String(pathname || "/").split("?")[0] || "/";
  if (path === "/") return true;
  return TITLES.some(([pattern]) => pattern.test(path));
}
