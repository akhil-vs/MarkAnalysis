/**
 * Whole-number percent for files uploaded one after another.
 * `loaded` is the current file's sent bytes, scaled to that file's size.
 */
export function uploadProgressPercent({ completedBytes = 0, loaded = 0, totalBytes = 0 } = {}) {
  const total = Number(totalBytes);
  const sent = Math.max(0, Number(completedBytes) || 0) + Math.max(0, Number(loaded) || 0);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.round((Math.min(sent, total) / total) * 100));
}
