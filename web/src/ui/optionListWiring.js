// Joins list-backed questions (`optionList` in kb/questions.json) to the study:
// which items a control offers, and remembering the ones the user typed.
// Shared by every step that renders such questions.

import { addCustomOption, optionGroupsFor } from '../engine/optionLists.js';
import { normalizeCustomOptions } from '../core/customOptions.js';
import { findTechnique } from '../core/technique.js';

/** Groups for a list-backed question; undefined otherwise, so question.options stands. */
export function questionOptionGroups(question, kb, experiment) {
  if (!question || !question.optionList) return undefined;
  return optionGroupsFor(question.optionList, kb.optionLists, experiment && experiment.customOptions);
}

/** Add committed values not yet listed to the study's own items, in one write. */
export function rememberCustomOptions(store, question, value, kb) {
  if (!question || !question.optionList || !question.allowOther) return;
  const current = normalizeCustomOptions(store.get().customOptions);
  let next = current;
  for (const item of Array.isArray(value) ? value : [value]) {
    next = addCustomOption(next, question.optionList, item, kb.optionLists);
  }
  if (JSON.stringify(next) !== JSON.stringify(current)) store.setPath('customOptions', next, 'user');
}

// Case and spacing must not decide which item an answer is.
function listMatchKey(text) {
  return typeof text === 'string' ? text.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

/**
 * The value to STORE for a list-backed question: when what the user typed
 * under "Add your own…" is an item the list already offers (ignoring case
 * and spacing), return the list's own spelling instead of a second variant.
 *
 * This matters most for the modality: web/kb/advisor.json and
 * web/kb/stages.json match the stored modality text exactly, so "Confocal"
 * stored verbatim resolved to the right family yet silently lost its advice.
 * A modality typed as a known alias ("atomic force microscopy") is stored as
 * the listed technique ("AFM") for the same reason. Anything not offered is
 * returned unchanged -- it is a genuinely new item. Works per element for a
 * multi answer; questions without an optionList pass through untouched.
 */
export function canonicalListValue(question, value, kb, experiment) {
  if (!question || !question.optionList) return value;
  if (Array.isArray(value)) return value.map((item) => canonicalListValue(question, item, kb, experiment));
  const key = listMatchKey(value);
  if (!key) return value;
  if (question.optionList === 'modality') {
    const technique = findTechnique(value);
    if (technique) return technique.label;
  }
  for (const group of questionOptionGroups(question, kb, experiment) || []) {
    const match = group.options.find((option) => listMatchKey(option) === key);
    if (match !== undefined) return match;
  }
  return value;
}
