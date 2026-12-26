const LABELS = {
  VIEW: "View",
  ENTER: "Enter marks",
  SUBMIT: "Submit",
  APPROVE: "Approve",
  REQUEST_LATE: "Request late entry",
  REQUEST_EDIT: "Request edit",
};

/** Turn a register action code into the words shown on the marks desk. */
export function registerActionLabel(action) {
  return LABELS[action] || "Open";
}
