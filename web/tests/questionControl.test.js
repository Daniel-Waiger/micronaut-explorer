import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDateInputValue } from '../src/ui/questionControl.js';

test('localDateInputValue formats the local calendar day for a native date picker', () => {
  assert.equal(localDateInputValue(new Date(2026, 7, 24, 9, 5)), '2026-08-24');
  assert.equal(localDateInputValue(new Date(2026, 0, 3, 23, 59)), '2026-01-03');
});

test('localDateInputValue degrades safely for an invalid date', () => {
  assert.equal(localDateInputValue(new Date('invalid')), '');
  assert.equal(localDateInputValue(null), '');
});

import { createDomStub } from './domStub.js';
import { buildQuestionControl, coerceAnswer } from '../src/ui/questionControl.js';
import { renderFieldInterview } from '../src/ui/fieldInterview.js';
import { loadQuestions } from '../src/engine/interview.js';

function cueOf(control) {
  return control.element.querySelectorAll('.field-unsaved-cue')[0];
}

test('a prefilled duration does not show the Unsaved cue on first paint, and zero/negative totals read as unanswered (Copilot review, PR #20)', () => {
  const stub = createDomStub();
  stub.install();
  try {
    const control = buildQuestionControl({ id: 'etaAcquisitionMinutes', control: 'duration', label: 'Acquisition' }, 90);
    assert.equal(cueOf(control).hidden, true, 'prefilled 90 min is not "unsaved"');
    assert.equal(control.getValue(), 90);
    const [hours, minutes] = control.element.querySelectorAll('input');
    minutes.value = '45'; minutes.dispatch('input');
    assert.equal(cueOf(control).hidden, false, 'an edit shows the cue');
    hours.value = '0'; minutes.value = '0'; minutes.dispatch('input');
    assert.equal(control.getValue(), '', 'zero total is unanswered');
    hours.value = ''; minutes.value = ''; minutes.dispatch('input');
    assert.equal(cueOf(control).hidden, true, 'all-empty composite is not "unsaved"');
  } finally { stub.restore(); }
});

test('a prefilled choice with allowOther does not show the Unsaved cue on first paint (Copilot review, PR #20)', () => {
  const stub = createDomStub();
  stub.install();
  try {
    const q = { id: 'modality', control: 'choice', label: 'Modality', options: ['confocal', 'widefield'], allowOther: true };
    const normal = buildQuestionControl(q, 'confocal');
    assert.equal(cueOf(normal).hidden, true);
    const custom = buildQuestionControl(q, 'lattice light-sheet');
    assert.equal(cueOf(custom).hidden, true);
    assert.equal(custom.getValue(), 'lattice light-sheet');
  } finally { stub.restore(); }
});

// R4-13: a brand-new question with allowOther and an EMPTY stored value used
// to preselect 'Other...' (with an empty free-text box beside it), because
// '' is falsy but not undefined/null and fell into the "unknown option ->
// reopen as Other" branch. An untouched field must instead show a neutral,
// disabled placeholder and getValue() must still read as unanswered.
test('a fresh choice+allowOther question with an empty stored value shows a disabled placeholder, not Other', () => {
  const stub = createDomStub();
  stub.install();
  try {
    const q = { id: 'modality', type: 'choice', label: 'Modality', options: ['confocal', 'widefield'], allowOther: true };
    const control = buildQuestionControl(q, '');
    const select = control.element.querySelector('select');
    assert.equal(select.value, '', 'the placeholder option is selected, not __other__');
    const placeholderOption = select.children.find((opt) => opt.value === '');
    assert.equal(placeholderOption.disabled, true, 'the placeholder option cannot be reselected as a real answer');
    assert.equal(control.getValue(), '', 'an untouched field reads as unanswered');
    const otherInput = control.element.querySelector('.question-other-input');
    assert.equal(otherInput.hidden, true, 'the free-text box stays hidden for an untouched field');
  } finally { stub.restore(); }
});

// Same defect, non-allowOther path and the plain 'undefined'/'null' cases:
// the placeholder must be selected and disabled whenever there is truly no
// answer yet, regardless of which of the three "empty" spellings arrives.
test('a fresh plain choice question (no allowOther) also shows the disabled placeholder for every empty spelling', () => {
  const stub = createDomStub();
  stub.install();
  try {
    for (const initial of ['', undefined, null]) {
      const q = { id: 'system', type: 'choice', label: 'System', options: ['confocal', 'widefield'] };
      const control = buildQuestionControl(q, initial);
      const select = control.element.querySelector('select');
      assert.equal(select.value, '');
      assert.equal(control.getValue(), '');
    }
  } finally { stub.restore(); }
});

// --- List-backed choice and checkbox multi-select (T3) ---------------------

const GROUPS = [
  { label: 'Fluorescence', options: ['confocal', 'widefield'] },
  { label: '', options: ['SEM'] },
  { label: 'Your items', options: ['lattice'] },
];

function withStub(run) {
  const stub = createDomStub();
  stub.install();
  try {
    run(stub);
  } finally {
    stub.restore();
  }
}

const boxesOf = (control) => control.element.querySelectorAll('input').filter((i) => i.type === 'checkbox');
const checkedOf = (control) => boxesOf(control).filter((b) => b.checked).map((b) => b.value);

test('choice with optionGroups renders optgroups in order and plain options for an unlabelled group', () => {
  withStub(() => {
    const q = { id: 'm', type: 'choice', label: 'M', options: ['ignored'] };
    const select = buildQuestionControl(q, 'SEM', { optionGroups: GROUPS }).element.querySelector('select');
    const shape = select.children.slice(1).map((c) =>
      c.localName === 'optgroup' ? [c.label, c.children.map((o) => o.value)] : c.value);
    assert.deepEqual(shape, [['Fluorescence', ['confocal', 'widefield']], 'SEM', ['Your items', ['lattice']]]);
    assert.equal(select.value, 'SEM');
  });
});

test('the sentinel reads "Add your own…" only when the question names an optionList', () => {
  withStub(() => {
    const base = { id: 'm', type: 'choice', label: 'M', allowOther: true };
    const sentinel = (control) => control.element.querySelector('select').children.at(-1).textContent;
    assert.equal(sentinel(buildQuestionControl({ ...base, optionList: 'modality' }, '', { optionGroups: GROUPS })), 'Add your own…');
    assert.equal(sentinel(buildQuestionControl(base, '', { optionGroups: GROUPS })), 'Other...');
  });
});

test('a legacy choice+allowOther question (no optionList, no optionGroups) renders exactly as before', () => {
  withStub(() => {
    const q = { id: 'm', type: 'choice', label: 'M', options: ['a', 'b'], allowOther: true };
    const select = buildQuestionControl(q, '').element.querySelector('select');
    assert.deepEqual(select.children.map((o) => [o.localName, o.value, o.textContent]), [
      ['option', '', 'Choose…'], ['option', 'a', 'a'], ['option', 'b', 'b'], ['option', '__other__', 'Other...'],
    ]);
  });
});

test('a stored value found in no group re-opens as the sentinel with the text prefilled; a grouped one selects', () => {
  withStub(() => {
    const q = { id: 'm', type: 'choice', label: 'M', optionList: 'modality', allowOther: true };
    const custom = buildQuestionControl(q, 'my rig', { optionGroups: GROUPS });
    assert.equal(custom.element.querySelector('select').value, '__other__');
    assert.equal(custom.element.querySelector('.question-other-input').value, 'my rig');
    assert.equal(custom.getValue(), 'my rig');
    const listed = buildQuestionControl(q, 'lattice', { optionGroups: GROUPS });
    assert.equal(listed.element.querySelector('select').value, 'lattice');
    assert.equal(listed.element.querySelector('.question-other-input').hidden, true);
  });
});

test('multi renders one labelled checkbox per option, getValue returns checked values in display order, unlisted stored values appear checked', () => {
  withStub(() => {
    const q = { id: 'd', type: 'multi', label: 'Detectors' };
    const control = buildQuestionControl(q, ['lattice', 'my <b>detector</b>', 'confocal'], { optionGroups: GROUPS });
    assert.equal(control.element.querySelector('fieldset').querySelector('legend').textContent, 'Detectors');
    assert.deepEqual(boxesOf(control).map((b) => b.value), ['confocal', 'widefield', 'SEM', 'lattice', 'my <b>detector</b>']);
    for (const box of boxesOf(control)) assert.equal(box.parentNode.localName, 'label');
    assert.deepEqual(control.getValue(), ['confocal', 'lattice', 'my <b>detector</b>']);
    assert.deepEqual(control.element.querySelectorAll('.multi-group-label').map((n) => n.textContent), ['Fluorescence', 'Your items']);
    assert.equal(cueOf(control).hidden, true, 'prefilled is not unsaved');
    assert.deepEqual(buildQuestionControl(q, undefined, { optionGroups: GROUPS }).getValue(), []);
  });
});

test('multi falls back to question.options and accepts a single stored string', () => {
  withStub(() => {
    const control = buildQuestionControl({ id: 'd', type: 'multi', label: 'D', options: ['a', 'b'] }, 'b');
    assert.deepEqual(control.getValue(), ['b']);
    assert.equal(boxesOf(control).length, 2);
  });
});

test('the unsaved cue compares multi values by value', () => {
  withStub(() => {
    const control = buildQuestionControl({ id: 'd', type: 'multi', label: 'D', options: ['a', 'b'] }, ['a']);
    const [a, b] = boxesOf(control);
    b.checked = true; b.dispatch('change');
    assert.equal(cueOf(control).hidden, false);
    b.checked = false; b.dispatch('change');
    assert.equal(cueOf(control).hidden, true, 'back to the stored value');
    a.checked = false; a.dispatch('change');
    assert.equal(cueOf(control).hidden, true, 'nothing checked cannot be committed, so no cue');
  });
});

test('adding through the add box yields a checked item without committing, by button and by Enter', () => {
  withStub(() => {
    let commits = 0;
    const host = document.createElement('div');
    renderFieldInterview(host, {
      questions: [{ id: 'd', field: 'acquisition.d', type: 'multi', label: 'D', options: ['a'], allowOther: true }],
      onCommit: () => { commits += 1; },
    });
    const element = host.querySelector('.question-control-wrapper');
    const input = element.querySelector('.multi-add-input');
    const button = element.querySelector('.multi-add-button');
    assert.equal(button.type, 'button');
    input.value = '  x ';
    button.click();
    assert.deepEqual(checkedOf({ element }), ['x']);
    assert.equal(input.value, '');
    input.value = 'y';
    const event = input.dispatch('keydown', { key: 'Enter' });
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(checkedOf({ element }), ['x', 'y']);
    input.value = 'A';
    button.click();
    assert.deepEqual(checkedOf({ element }), ['a', 'x', 'y'], 'an existing option is ticked, not duplicated');
    assert.equal(boxesOf({ element }).length, 3);
    input.value = '   ';
    button.click();
    assert.equal(boxesOf({ element }).length, 3);
    assert.equal(commits, 0);
    assert.equal(element.querySelector('.field-unsaved-cue').hidden, false);
    boxesOf({ element })[1].dispatch('keydown', { key: 'Enter' });
    assert.equal(commits, 1, 'Enter on a checkbox commits');
  });
});

test('renderFieldInterview passes optionGroupsFor to the control, commits an array, and ignores an empty one', () => {
  withStub(() => {
    const commits = [];
    const asked = [];
    const host = document.createElement('div');
    renderFieldInterview(host, {
      questions: [{ id: 'd', field: 'acquisition.d', type: 'multi', label: 'D', optionList: 'detector' }],
      optionGroupsFor: (q) => { asked.push(q.id); return [{ label: '', options: ['PMT', 'HyD'] }]; },
      onCommit: (q, raw) => commits.push(raw),
    });
    assert.deepEqual(asked, ['d']);
    const confirm = host.querySelector('.field-commit');
    confirm.click();
    assert.deepEqual(commits, []);
    const boxes = boxesOf({ element: host });
    assert.equal(boxes.length, 2);
    boxes[1].checked = true;
    confirm.click();
    assert.deepEqual(commits, [['HyD']]);
    assert.equal(host.querySelector('.field-label').htmlFor, undefined, 'the question label must not point at one checkbox');
  });
});

test('coerceAnswer returns trimmed, case-insensitively unique strings for multi', () => {
  const q = { type: 'multi' };
  assert.deepEqual(coerceAnswer(q, [' A ', 'a', '', '  ', 'b', 7]), ['A', 'b']);
  assert.deepEqual(coerceAnswer(q, ' A '), ['A']);
  assert.deepEqual(coerceAnswer(q, undefined), []);
  assert.equal(coerceAnswer({ type: 'choice' }, ' A '), ' A ');
});

test('loadQuestions accepts a list-backed choice without options and carries optionList/optional', () => {
  const { questions, issues } = loadQuestions([
    { id: 'm', field: 'a.m', type: 'choice', optionList: 'modality', optional: true },
    { id: 'n', field: 'a.n', type: 'multi', optionList: 'detector', options: [], optional: 'yes' },
    { id: 'o', field: 'a.o', type: 'choice' },
    { id: 'p', field: 'a.p', type: 'choice', optionList: '  ' },
    { id: 'r', field: 'a.r', type: 'text' },
  ]);
  assert.deepEqual(issues.map((i) => i.field), ['o', 'p']);
  assert.match(issues[0].message, /requires a non-empty 'options' array/);
  const [m, n, r] = questions;
  assert.equal(m.optionList, 'modality');
  assert.equal(m.optional, true);
  assert.equal(n.optionList, 'detector');
  assert.equal('optional' in n, false);
  assert.equal('optionList' in r, false);
  assert.equal('optional' in r, false);
});
