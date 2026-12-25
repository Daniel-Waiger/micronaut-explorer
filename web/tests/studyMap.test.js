// The Study map's readout inputs edit the same `readoutText` as the Research
// brief, so they offer the same list, remember new items the same way, and
// keep the canonical `readout` id in step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomStub } from './domStub.js';
import { NAMING_CONFIG, BASE_TEMPLATE, realKb } from './fixtures.js';
import { createStudyMap } from '../src/ui/studyMap.js';
import { homeStep } from '../src/ui/steps/home.js';
import { createStore } from '../src/core/store.js';
import { createDefaultStudy } from '../src/core/defaultStudy.js';
import { emptyExperiment } from '../src/core/schema.js';
import { buildStudyDocument } from '../src/engine/studydoc.js';

const kb = realKb();
const GENERIC = kb.optionLists.readout.items;
const LIST_ID = 'study-map-readout-options';

function answeredStudy(study = createDefaultStudy()) {
  study.researchQuestion = 'q';
  study.studyContext = { ...study.studyContext, system: 's', comparisonMode: 'observational', experimentalUnit: 'u' };
  return study;
}

// A study whose one measurement is described, so the summary cards render.
function plainStudy() {
  const study = emptyExperiment();
  study.assays[0].label = 'Viability';
  study.assays[0].readoutText = 'Cell viability';
  return answeredStudy(study);
}

function withMap(study, run) {
  const dom = createDomStub();
  dom.install();
  try {
    const store = createStore(study);
    const map = createStudyMap({
      store,
      router: { navigate: () => {} },
      optionLists: kb.optionLists,
      readouts: kb.readouts,
    });
    run({ store, map, find: (selector) => map.element.querySelector(selector) });
  } finally {
    dom.restore();
  }
}

const cardInput = (find, store) => find(`#study-map-measurement-${store.get().assays[0].id}-readout`);
const offered = (find) => find(`#${LIST_ID}`).querySelectorAll('option').map((option) => option.value);
const mine = (store) => store.get().customOptions?.readout || [];
const readoutControls = (store) =>
  buildStudyDocument(store.get(), kb, NAMING_CONFIG, BASE_TEMPLATE).assays[0].controls.readout.map((c) => c.id);

function type(input, text) {
  for (let end = 1; end <= text.length; end += 1) {
    input.value = text.slice(0, end);
    input.dispatch('input');
  }
}

function commit(input, text) {
  type(input, text);
  input.dispatch('change');
}

test('a measurement card offers the generic readouts and the study\'s own', () => {
  const study = answeredStudy();
  study.customOptions = { readout: ['My assay'] };
  withMap(study, ({ store, find }) => {
    assert.equal(cardInput(find, store).getAttribute('list'), LIST_ID);
    assert.equal(GENERIC.length, 9);
    assert.deepEqual(offered(find), [...GENERIC, 'My assay']);
    assert.equal(find('#study-map-add-measurement-readout').getAttribute('list'), LIST_ID);
  });
});

test('committing a listed readout in other casing stores the list\'s spelling and adds nothing', () => {
  withMap(plainStudy(), ({ store, find }) => {
    const input = cardInput(find, store);
    commit(input, 'size  / shape');
    assert.equal(store.get().assays[0].readoutText, 'Size / shape');
    assert.equal(input.value, 'Size / shape');
    assert.deepEqual(mine(store), []);
  });
});

test('a new readout is remembered once, on commit only', () => {
  withMap(plainStudy(), ({ store, find }) => {
    const input = cardInput(find, store);
    type(input, 'Fibre diameter');
    assert.equal(store.get().assays[0].readoutText, 'Fibre diameter');
    assert.deepEqual(mine(store), [], 'typing alone adds no items');
    input.dispatch('change');
    input.dispatch('change');
    assert.deepEqual(mine(store), ['Fibre diameter']);
    assert.ok(offered(find).includes('Fibre diameter'));
  });
});

test('changing a readout on the map retires the old canonical id and its controls', () => {
  withMap(answeredStudy(), ({ store, find }) => {
    assert.equal(store.get().assays[0].readout, 'bacterial-viability');
    const before = readoutControls(store);
    assert.ok(before.length > 0);
    commit(cardInput(find, store), 'Fibre diameter');
    assert.equal(store.get().assays[0].readout, '');
    assert.deepEqual(readoutControls(store), []);
    commit(cardInput(find, store), 'bacterial viability');
    assert.equal(store.get().assays[0].readout, 'bacterial-viability');
    assert.deepEqual(readoutControls(store), before);
  });
});

test('the add-measurement form stores the list\'s spelling, remembers new items and sets the id', () => {
  withMap(plainStudy(), ({ store, find }) => {
    const add = (name, readout) => {
      find('#study-map-add-measurement-name').value = name;
      type(find('#study-map-add-measurement-readout'), readout);
      assert.equal(mine(store).includes(readout), false, 'nothing is added before submit');
      find('.add-factor-button').click();
      return store.get().assays.at(-1);
    };
    assert.equal(add('A', 'size / shape').readoutText, 'Size / shape');
    assert.deepEqual(mine(store), []);
    assert.equal(add('B', 'Fibre diameter').readoutText, 'Fibre diameter');
    assert.deepEqual(mine(store), ['Fibre diameter']);
    assert.ok(offered(find).includes('Fibre diameter'));
    assert.equal(add('C', 'phalloidin').readout, 'macrophage-cytoskeleton');
  });
});

test('the intake measurement question behaves like the cards', () => {
  const study = emptyExperiment();
  study.researchQuestion = 'q';
  study.studyContext = { ...study.studyContext, system: 's', comparisonMode: 'observational' };
  withMap(study, ({ store, find }) => {
    const input = find('#study-map-measurement-observation');
    assert.ok(input, 'expected the measurement intake question');
    assert.equal(input.getAttribute('list'), LIST_ID);
    commit(input, 'live/dead');
    assert.equal(store.get().assays[0].readout, 'bacterial-viability');
    commit(input, 'Fibre diameter');
    assert.equal(store.get().assays[0].readout, '');
    assert.deepEqual(mine(store), ['live/dead', 'Fibre diameter']);
  });
});

test('the Study map step passes the option lists through to the map', () => {
  const dom = createDomStub();
  dom.install();
  try {
    const main = dom.document.createElement('main');
    homeStep.render(main, createStore(answeredStudy()), {
      router: { navigate: () => {} },
      optionLists: kb.optionLists,
      readouts: kb.readouts,
    });
    const list = main.querySelector(`#${LIST_ID}`);
    assert.ok(list.querySelectorAll('option').length >= GENERIC.length);
  } finally {
    dom.restore();
  }
});
