/**
 * Unsaved marks for this browser tab, so they survive a page change or signing in again.
 *
 * Each value is stored with the saved mark it was typed over. If that saved mark has changed since,
 * the typed value is stale and is reported instead of being put back.
 * Session storage keeps pupil marks off shared computers once the tab closes.
 */
const PREFIX = "marks-draft:";

const storageKey = ({ userId, examId, classSectionId }) => `${PREFIX}${userId}:${examId}:${classSectionId}`;

function read(key, storage) {
  try {
    return JSON.parse(storage.getItem(key)) || {};
  } catch {
    return {};
  }
}

/** `visible` is every cell on screen; cells outside it (another subject) keep what is stored. */
export function storeMarkDraft(register, { draft, saved, visible, dirty }, storage = sessionStorage) {
  const key = storageKey(register);
  const cells = read(key, storage);
  for (const cell of visible) {
    if (dirty.has(cell)) cells[cell] = { value: String(draft[cell] ?? ""), base: saved[cell] ?? "" };
    else delete cells[cell];
  }
  try {
    if (Object.keys(cells).length) storage.setItem(key, JSON.stringify(cells));
    else storage.removeItem(key);
  } catch {
    // Storage full or blocked: the page still holds the marks and warns before leaving.
  }
}

/** Put unsaved values back over freshly loaded marks. */
export function restoreMarkDraft(register, { saved, visible }, storage = sessionStorage) {
  const cells = read(storageKey(register), storage);
  const restored = {};
  let stale = 0;
  for (const cell of visible) {
    const kept = cells[cell];
    if (!kept) continue;
    const current = saved[cell] ?? "";
    if (kept.value === current) continue;
    if (kept.base === current) restored[cell] = kept.value;
    else stale += 1;
  }
  return { restored, stale };
}

/** Drop cells that have now been saved. */
export function forgetMarkDraft(register, cells, storage = sessionStorage) {
  storeMarkDraft(register, { draft: {}, saved: {}, visible: cells, dirty: new Set() }, storage);
}

function keysFor(userId, storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key?.startsWith(`${PREFIX}${userId}:`)) keys.push(key);
  }
  return keys;
}

export function countMarkDrafts(userId, storage = sessionStorage) {
  return keysFor(userId, storage).reduce((total, key) => total + Object.keys(read(key, storage)).length, 0);
}

export function clearMarkDrafts(userId, storage = sessionStorage) {
  for (const key of keysFor(userId, storage)) storage.removeItem(key);
}
