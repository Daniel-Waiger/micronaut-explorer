// The user's own additions to the pick-lists: study.customOptions, shaped
// {listId: string[]}. Stored data can come from a hand-edited or hostile
// backup, so every reader goes through normalizeCustomOptions.
//
// Pure module: no DOM, no store, no imports.

export const CUSTOM_OPTION_MAX_LENGTH = 60;
export const CUSTOM_OPTION_MAX_ITEMS = 40;

const CUSTOM_OPTION_LIST_ID_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const RESERVED_OPTION_LIST_IDS = new Set(['__proto__', 'constructor', 'prototype']);

/** Whether `id` is safe to use as a list id (an object key). */
export function isCustomOptionListId(id) {
  return typeof id === 'string' && CUSTOM_OPTION_LIST_ID_RE.test(id) && !RESERVED_OPTION_LIST_IDS.has(id);
}

/** One item as it is stored: trimmed and cut to length. Non-strings become ''. */
export function cleanCustomOptionText(value) {
  if (typeof value !== 'string') return '';
  // The second replace drops half of a surrogate pair left by the cut.
  return value.trim().slice(0, CUSTOM_OPTION_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '').trim();
}

/** Comparison form of an item: two items differing only in case are the same. */
export function customOptionKey(value) {
  return cleanCustomOptionText(value).toLowerCase();
}

/** A clean {listId: string[]} copy of `raw`; anything else is {}. TOTAL. */
export function normalizeCustomOptions(raw) {
  const result = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const listId of Object.keys(raw)) {
    if (!isCustomOptionListId(listId) || !Array.isArray(raw[listId])) continue;
    const seen = new Set();
    const items = [];
    for (const entry of raw[listId]) {
      if (items.length >= CUSTOM_OPTION_MAX_ITEMS) break;
      const text = cleanCustomOptionText(entry);
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      items.push(text);
    }
    if (items.length > 0) result[listId] = items;
  }
  return result;
}
