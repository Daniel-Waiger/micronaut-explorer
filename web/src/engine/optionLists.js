// The extendable pick-lists: predetermined items from web/kb/optionLists.json
// plus the study's own additions (core/customOptions.js).
//
// Pure module: no DOM, no store. Never mutates its arguments.

import { techniqueKinds, techniqueOptionGroups } from '../core/technique.js';
import {
  cleanCustomOptionText,
  customOptionKey,
  isCustomOptionListId,
  normalizeCustomOptions,
} from '../core/customOptions.js';

const DEFAULT_OPTION_LISTS_REVIEW_STATUS = 'claude-drafted';
const USER_OPTION_GROUP_LABEL = 'Your items';

function optionListIssue(field, message) {
  return { field, message, severity: 'error' };
}

function isOptionPackObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validate a raw option-list pack into {lists, reviewStatus, note, issues},
 * where lists is {listId: {label, items}}. TOTAL: never throws.
 */
export function loadOptionLists(raw) {
  const issues = [];
  const lists = {};
  const reviewStatus =
    isOptionPackObject(raw) && typeof raw.reviewStatus === 'string'
      ? raw.reviewStatus
      : DEFAULT_OPTION_LISTS_REVIEW_STATUS;
  const note = isOptionPackObject(raw) && typeof raw.note === 'string' ? raw.note : undefined;

  if (!isOptionPackObject(raw)) {
    issues.push(optionListIssue('optionLists', 'option lists pack is missing or is not an object'));
    return { lists, reviewStatus, note, issues };
  }
  if (raw.version !== 1) {
    issues.push(
      optionListIssue('optionLists', `option lists pack version is ${JSON.stringify(raw.version ?? null)}, expected 1`),
    );
  }
  if (!isOptionPackObject(raw.lists)) {
    issues.push(optionListIssue('optionLists', "option lists pack must have a 'lists' object"));
    return { lists, reviewStatus, note, issues };
  }

  for (const [listId, entry] of Object.entries(raw.lists)) {
    if (!isCustomOptionListId(listId)) {
      issues.push(optionListIssue(listId, `option list id '${listId}' is not allowed`));
      continue;
    }
    const label = isOptionPackObject(entry) && typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!label || !Array.isArray(entry.items)) {
      issues.push(optionListIssue(listId, `option list '${listId}' needs a non-empty label and an items array`));
      continue;
    }
    const seen = new Set();
    const items = [];
    for (const item of entry.items) {
      const text = typeof item === 'string' ? item.trim() : '';
      if (!text) {
        issues.push(optionListIssue(listId, `option list '${listId}' has a blank or non-text item`));
        continue;
      }
      // A repeated item is silently collapsed: nothing is lost.
      if (seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      items.push(text);
    }
    lists[listId] = { label, items };
  }

  return { lists, reviewStatus, note, issues };
}

function predeterminedOptionGroups(listId, lists) {
  if (listId === 'modality') return techniqueOptionGroups();
  if (listId === 'techniqueKind') return [{ label: '', options: techniqueKinds().map((k) => k.label) }];
  if (!isOptionPackObject(lists) || !Object.prototype.hasOwnProperty.call(lists, listId)) return [];
  const items = lists[listId] && lists[listId].items;
  return Array.isArray(items) ? [{ label: '', options: [...items] }] : [];
}

function ownCustomItems(customOptions, listId) {
  const clean = normalizeCustomOptions(customOptions);
  return Object.prototype.hasOwnProperty.call(clean, listId) ? clean[listId] : [];
}

/** [{label, options}] for a dropdown or checkbox list; the user's own items come last. */
export function optionGroupsFor(listId, lists, customOptions) {
  const groups = predeterminedOptionGroups(listId, lists);
  if (listId === 'techniqueKind') return groups;
  const listed = new Set(groups.flatMap((g) => g.options).map(customOptionKey));
  const extra = ownCustomItems(customOptions, listId).filter((item) => !listed.has(customOptionKey(item)));
  return extra.length > 0 ? [...groups, { label: USER_OPTION_GROUP_LABEL, options: extra }] : groups;
}

/** Whether `value` is offered by this list, predetermined or the user's own (ignoring case). */
export function isListedOption(listId, value, lists, customOptions) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const needle = value.trim().toLowerCase();
  return optionGroupsFor(listId, lists, customOptions).some((g) =>
    g.options.some((option) => option.toLowerCase() === needle),
  );
}

/**
 * A new normalised customOptions with `value` added to `listId`. Unchanged
 * (but still a new object) when the value is blank or already offered, the
 * list is full, or listId is 'techniqueKind' (a closed set).
 */
export function addCustomOption(customOptions, listId, value, lists) {
  const clean = normalizeCustomOptions(customOptions);
  const text = cleanCustomOptionText(value);
  if (!text || listId === 'techniqueKind' || !isCustomOptionListId(listId)) return clean;
  if (isListedOption(listId, text, lists, clean)) return clean;
  return normalizeCustomOptions({ ...clean, [listId]: [...ownCustomItems(clean, listId), text] });
}

/** A new normalised customOptions without `value` (ignoring case) in `listId`. */
export function removeCustomOption(customOptions, listId, value) {
  const clean = normalizeCustomOptions(customOptions);
  if (!Object.prototype.hasOwnProperty.call(clean, listId)) return clean;
  const needle = customOptionKey(value);
  return normalizeCustomOptions({
    ...clean,
    [listId]: clean[listId].filter((item) => customOptionKey(item) !== needle),
  });
}
