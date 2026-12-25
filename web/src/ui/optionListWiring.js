// Joins list-backed questions (`optionList` in kb/questions.json) to the study:
// which items a control offers, and remembering the ones the user typed.
// Shared by every step that renders such questions.

import { addCustomOption, optionGroupsFor } from '../engine/optionLists.js';
import { normalizeCustomOptions } from '../core/customOptions.js';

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
