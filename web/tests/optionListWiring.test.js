import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomStub } from './domStub.js';
import { realKb } from './fixtures.js';
import { canonicalListValue, questionOptionGroups, rememberCustomOptions } from '../src/ui/optionListWiring.js';
import { buildQuestionControl } from '../src/ui/questionControl.js';
import { renderFieldInterview } from '../src/ui/fieldInterview.js';
import { createPanelStep } from '../src/ui/steps/panel.js';
import { createDescribeStep } from '../src/ui/steps/describe.js';
import { emptyAssay } from '../src/core/assay.js';
import { createStore } from '../src/core/store.js';
import { emptyExperiment } from '../src/core/schema.js';
import { techniqueKinds } from '../src/core/technique.js';
import { loadQuestions } from '../src/engine/interview.js';

function fakeStore(experiment) {
  const writes = [];
  return { writes, get: () => experiment, setPath: (...args) => { writes.push(args); experiment[args[0]] = args[1]; return true; } };
}
const listQ = (optionList, extra = {}) => ({ id: optionList, optionList, allowOther: true, type: 'choice', ...extra });

test('questionOptionGroups returns the technique-kind groups for modality, and undefined without an optionList', () => {
  const kb = realKb();
  const groups = questionOptionGroups(listQ('modality'), kb, emptyExperiment());
  assert.ok(groups.length > 1);
  assert.ok(groups.every((g) => g.label && g.options.length > 0));
  assert.ok(groups.some((g) => g.options.includes('AFM')));
  assert.equal(questionOptionGroups({ id: 'x', type: 'choice', options: ['a'] }, kb, emptyExperiment()), undefined);
  const withOwn = questionOptionGroups(listQ('objective'), kb, { customOptions: { objective: ['63x/1.4 oil'] } });
  assert.deepEqual(withOwn.at(-1), { label: 'Your items', options: ['63x/1.4 oil'] });
});

test('rememberCustomOptions stores only new values, with at most one write', () => {
  const kb = realKb();
  const store = fakeStore(emptyExperiment());
  rememberCustomOptions(store, listQ('objective'), '63x/1.4 oil', kb);
  assert.equal(store.writes.length, 1);
  assert.deepEqual(store.writes[0], ['customOptions', { objective: ['63x/1.4 oil'] }, 'user']);
  rememberCustomOptions(store, listQ('objective'), '63x/1.4 oil', kb);
  rememberCustomOptions(store, listQ('objective'), '63x', kb);
  rememberCustomOptions(store, listQ('objective'), '', kb);
  rememberCustomOptions(store, listQ('objective', { allowOther: false }), 'brand new', kb);
  rememberCustomOptions(store, { id: 'instrument', type: 'text' }, 'brand new', kb);
  assert.equal(store.writes.length, 1);
  rememberCustomOptions(store, listQ('lightSource', { type: 'multi' }), ['488 nm', '730 nm'], kb);
  assert.equal(store.writes.length, 2);
  assert.deepEqual(store.writes[1][1].lightSource, ['730 nm']);
});

function mountInterview(question) {
  const committed = [];
  const container = document.createElement('div');
  renderFieldInterview(container, { questions: [question], onCommit: (q, raw) => committed.push(raw) });
  const click = () => container.querySelectorAll('.field-commit')[0].click();
  return { container, committed, click };
}
function withStub(fn) {
  const stub = createDomStub();
  stub.install();
  try { fn(stub); } finally { stub.restore(); }
}
const groups = [{ label: '', options: ['10x', '63x'] }];

test("confirming 'Not set' on a list question clears a held value, and is a no-op without one", () => withStub(() => {
  for (const [currentValue, expected] of [['63x', ['']], [undefined, []], ['', []]]) {
    const q = { ...listQ('objective'), currentValue };
    const committed = [];
    const container = document.createElement('div');
    renderFieldInterview(container, { questions: [q], optionGroupsFor: () => groups, onCommit: (_q, raw) => committed.push(raw) });
    const select = container.querySelectorAll('select')[0];
    assert.equal(select.children[0].textContent, 'Not set');
    assert.equal(select.children[0].disabled, false);
    select.value = '';
    select.dispatch('change');
    container.querySelectorAll('.field-commit')[0].click();
    assert.deepEqual(committed, expected, String(currentValue));
  }
}));

test("'Add your own…' with an empty box does not clear", () => withStub(() => {
  const q = { ...listQ('objective'), currentValue: '63x' };
  const committed = [];
  const container = document.createElement('div');
  renderFieldInterview(container, { questions: [q], optionGroupsFor: () => groups, onCommit: (_q, raw) => committed.push(raw) });
  const select = container.querySelectorAll('select')[0];
  select.value = '__other__';
  select.dispatch('change');
  container.querySelectorAll('.field-commit')[0].click();
  assert.deepEqual(committed, []);
}));

test('a choice without an optionList keeps its disabled placeholder and never commits an empty value', () => withStub(() => {
  const { container, committed, click } = mountInterview({ id: 'c', type: 'choice', options: ['a'], currentValue: 'a' });
  const select = container.querySelectorAll('select')[0];
  assert.equal(select.children[0].textContent, 'Choose…');
  assert.equal(select.children[0].disabled, true);
  select.value = '';
  click();
  assert.deepEqual(committed, []);
}));

test('unticking every box clears a held multi value, and is a no-op without one', () => withStub(() => {
  for (const [currentValue, expected] of [[['10x'], [[]]], [undefined, []], [[], []]]) {
    const q = { ...listQ('detector', { type: 'multi' }), currentValue };
    const committed = [];
    const container = document.createElement('div');
    renderFieldInterview(container, { questions: [q], optionGroupsFor: () => groups, onCommit: (_q, raw) => committed.push(raw) });
    for (const box of container.querySelectorAll('input').filter((i) => i.type === 'checkbox')) box.checked = false;
    container.querySelectorAll('.field-commit')[0].click();
    assert.deepEqual(committed, expected);
  }
}));

test('text left in a multi add box is added when Confirm is pressed', () => withStub(() => {
  const q = { ...listQ('detector', { type: 'multi' }) };
  const committed = [];
  const container = document.createElement('div');
  renderFieldInterview(container, { questions: [q], optionGroupsFor: () => groups, onCommit: (_q, raw) => committed.push(raw) });
  container.querySelectorAll('.multi-add-input')[0].value = 'HyD X';
  container.querySelectorAll('.field-commit')[0].click();
  assert.deepEqual(committed, [['HyD X']]);
}));

test('setValue shows a stored value that is not offered as Add your own with its text', () => withStub(() => {
  const control = buildQuestionControl(listQ('objective'), '10x', { optionGroups: groups });
  control.setValue('my lens');
  assert.equal(control.element.querySelectorAll('select')[0].value, '__other__');
  assert.equal(control.element.querySelectorAll('input')[0].value, 'my lens');
  assert.equal(control.element.querySelectorAll('input')[0].hidden, false);
  assert.equal(control.getValue(), 'my lens');
  assert.equal(control.isDirty(), false);
  control.setValue('');
  assert.equal(control.getValue(), '');
}));

// --- the panel step ---------------------------------------------------
function mountPanel(modality = '') {
  const experiment = emptyExperiment();
  experiment.assays[0].acquisition.modality = modality;
  const kb = realKb();
  const store = createStore(experiment);
  const main = document.createElement('div');
  const step = createPanelStep(kb).render(main, store, { advisor: kb.advisor, embedded: true, onSectionChanged: () => {} });
  const cell = (label) => main.querySelectorAll('.field-row').find((c) => c.querySelectorAll('.field-label')[0].textContent === label);
  const labels = () => main.querySelectorAll('.field-label').map((l) => l.textContent);
  return { store, main, step, cell, labels, kb };
}
const labelOf = (kb, id) => loadQuestions(kb.questions).questions.find((q) => q.id === id).label;

test('the panel offers grouped lists, remembers a custom item, and clears it again', () => withStub(() => {
  const { store, cell, kb } = mountPanel('confocal');
  const objective = () => cell(labelOf(kb, 'objective'));
  let select = objective().querySelectorAll('select')[0];
  select.value = '__other__';
  select.dispatch('change');
  objective().querySelectorAll('input')[0].value = '63x/1.4 oil';
  objective().querySelectorAll('.field-commit')[0].click();
  assert.equal(store.get().assays[0].acquisition.objective, '63x/1.4 oil');
  assert.deepEqual(store.get().customOptions.objective, ['63x/1.4 oil']);
  select = objective().querySelectorAll('select')[0];
  assert.ok(select.querySelectorAll('optgroup').some((g) => g.label === 'Your items'));
  select.value = '';
  select.dispatch('change');
  objective().querySelectorAll('.field-commit')[0].click();
  assert.equal(store.get().assays[0].acquisition.objective, '');
  assert.equal(store.get().provenance.slots[`assay:${store.get().assays[0].id}.acquisition.objective`].tag, 'default');
  assert.equal(objective().querySelectorAll('.field-confirmation-state')[0].textContent, 'Unconfirmed');
}));

test('a custom modality brings up the family question, and choosing a family shows its lists', () => withStub(() => {
  const { cell, labels, kb } = mountPanel();
  assert.ok(!labels().includes(labelOf(kb, 'objective')));
  const modality = () => cell(labelOf(kb, 'modality'));
  const select = modality().querySelectorAll('select')[0];
  select.value = '__other__';
  select.dispatch('change');
  modality().querySelectorAll('input')[0].value = 'lattice light-sheet';
  modality().querySelectorAll('.field-commit')[0].click();
  const family = cell(labelOf(kb, 'techniqueKind'));
  assert.ok(family);
  family.querySelectorAll('select')[0].value = techniqueKinds()[0].label;
  family.querySelectorAll('.field-commit')[0].click();
  assert.ok(labels().includes(labelOf(kb, 'objective')));
}));

test('a typed value that matches a listed item is stored in the listed spelling', () => withStub(() => {
  // Found in review: typing "Confocal" under Add your own was stored verbatim.
  // The family resolved, but the advice and checklist rules match the stored
  // text exactly, so they silently stopped applying.
  const { store, cell, kb } = mountPanel();
  const modality = () => cell(labelOf(kb, 'modality'));
  const type = (text) => {
    const select = modality().querySelectorAll('select')[0];
    select.value = '__other__';
    select.dispatch('change');
    modality().querySelectorAll('input')[0].value = text;
    modality().querySelectorAll('.field-commit')[0].click();
  };
  type('  Confocal ');
  assert.equal(store.get().assays[0].acquisition.modality, 'confocal');
  assert.equal(store.get().customOptions.modality, undefined);
  type('atomic force microscopy');
  assert.equal(store.get().assays[0].acquisition.modality, 'AFM');
  assert.equal(store.get().customOptions.modality, undefined);
}));

test('canonicalListValue leaves new items, multi values and plain questions alone', () => {
  const kb = realKb();
  const experiment = { customOptions: { objective: ['63x/1.4 Oil'] } };
  const objective = listQ('objective');
  assert.equal(canonicalListValue(objective, '63X', kb, experiment), '63x');
  assert.equal(canonicalListValue(objective, '63x/1.4 oil', kb, experiment), '63x/1.4 Oil');
  assert.equal(canonicalListValue(objective, '150x', kb, experiment), '150x');
  assert.equal(canonicalListValue(objective, '', kb, experiment), '');
  assert.deepEqual(canonicalListValue(listQ('lightSource', { type: 'multi' }), ['488 NM', 'x'], kb, experiment), ['488 nm', 'x']);
  assert.equal(canonicalListValue({ id: 'notes', type: 'text' }, 'Confocal', kb, experiment), 'Confocal');
});

test('committing one field keeps the uncommitted edits in its siblings (lesson 46)', () => withStub(() => {
  const { store, cell, kb } = mountPanel('confocal');
  const instrument = () => cell(labelOf(kb, 'instrument')).querySelectorAll('input')[0];
  instrument().value = 'half typed';
  const lights = () => cell(labelOf(kb, 'lightSources'));
  const boxes = () => lights().querySelectorAll('input').filter((i) => i.type === 'checkbox');
  boxes()[0].checked = true;
  const ticked = boxes()[0].value;
  lights().querySelectorAll('.multi-add-input')[0].value = 'pending line';
  const objective = cell(labelOf(kb, 'objective'));
  objective.querySelectorAll('select')[0].value = '10x';
  if (!objective.querySelectorAll('option').some((o) => o.value === '10x')) {
    objective.querySelectorAll('select')[0].value = objective.querySelectorAll('option')[1].value;
  }
  objective.querySelectorAll('.field-commit')[0].click();
  assert.ok(store.get().assays[0].acquisition.objective);
  assert.equal(instrument().value, 'half typed');
  assert.equal(boxes().find((b) => b.value === ticked).checked, true);
  assert.equal(lights().querySelectorAll('.multi-add-input')[0].value, 'pending line');
}));

test('a sibling refresh shows a stored custom value as Add your own, not a blank select', () => withStub(() => {
  const { store, cell, step, kb } = mountPanel('confocal');
  const assayId = store.get().assays[0].id;
  store.setPath('assays[0].acquisition.objective', 'house lens', 'user', { slotKey: `assay:${assayId}.acquisition.objective` });
  step.refresh();
  const objective = cell(labelOf(kb, 'objective'));
  assert.equal(objective.querySelectorAll('select')[0].value, '__other__');
  assert.equal(objective.querySelectorAll('input')[0].value, 'house lens');
}));

function mountDescribe(experiment = emptyExperiment()) {
  const kb = realKb();
  const store = createStore(experiment);
  const main = document.createElement('div');
  createDescribeStep(kb).render(main, store, {});
  const cell = () => main.querySelectorAll('.field-row').find((c) => c.querySelectorAll('.field-label')[0].textContent === 'Readout');
  const select = () => cell().querySelectorAll('select')[0];
  const confirm = () => cell().querySelectorAll('.field-commit')[0].click();
  return { store, cell, select, confirm };
}

test('Research brief offers the generic readouts, remembers an added one for every measurement, and clears it', () => withStub(() => {
  const experiment = emptyExperiment();
  experiment.assays.push({ ...emptyAssay('second-measurement') });
  const { store, cell, select, confirm } = mountDescribe(experiment);
  const offered = select().querySelectorAll('option').map((o) => o.value);
  assert.ok(offered.includes('Surface topography / roughness'));
  assert.ok(!offered.includes('Bacterial viability'));

  select().value = '__other__';
  select().dispatch('change');
  cell().querySelectorAll('input')[0].value = 'Fibre diameter';
  confirm();
  assert.equal(store.get().assays[0].readoutText, 'Fibre diameter');
  assert.deepEqual(store.get().customOptions.readout, ['Fibre diameter']);

  store.setPath('activeAssayId', 'second-measurement', 'user');
  const second = mountDescribe(store.get());
  const yours = second.select().querySelectorAll('optgroup').find((g) => g.label === 'Your items');
  assert.deepEqual(yours.querySelectorAll('option').map((o) => o.value), ['Fibre diameter']);
}));

test("Research brief writes a cleared readout through the store, canonical id included", () => withStub(() => {
  const experiment = emptyExperiment();
  experiment.assays[0].readoutText = 'Bacterial viability';
  experiment.assays[0].readout = 'bacterial-viability';
  const { store, select, confirm } = mountDescribe(experiment);
  select().value = '';
  select().dispatch('change');
  confirm();
  assert.equal(store.get().assays[0].readoutText, '');
  assert.equal(store.get().assays[0].readout, '');
}));
