// Settings: the "Your list items" section, where a user removes the items they
// added to the built-in pick-lists (study.customOptions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsStep } from '../src/ui/steps/settings.js';
import { createStore } from '../src/core/store.js';
import { emptyExperiment } from '../src/core/schema.js';
import { parseAndMigrateExperiment, serializeExperiment } from '../src/core/persist.js';
import { createDomStub } from './domStub.js';

const HELPER = 'Items you added to the built-in lists. Removing one takes it out of the list; answers that already use it keep their text.';
const EMPTY = 'No items added yet. Lists on the measurement pages have an “Add your own…” entry.';
const LISTS = { objective: { label: 'Objective', items: ['20x/0.8'] } };

function withSettings(customOptions, callback) {
  const { document: fakeDocument, install, restore } = createDomStub();
  install();
  try {
    const study = emptyExperiment();
    if (customOptions === undefined) delete study.customOptions;
    else study.customOptions = customOptions;
    const store = createStore(study);
    const main = fakeDocument.createElement('main');
    settingsStep.render(main, store, { optionLists: LISTS });
    callback({ main, store, document: fakeDocument });
  } finally {
    restore();
  }
}

const removeButtons = (main) => main.querySelectorAll('button').filter((b) => b.textContent === 'Remove');
const removeButton = (main, label) => removeButtons(main).find((b) => b.getAttribute('aria-label') === label);
const headings = (main) => main.querySelectorAll('h3').map((h) => h.textContent);
const rowTexts = (main) => main.querySelectorAll('li').map((li) => li.querySelector('span').textContent);

const TWO = () => ({ objective: ['63x/1.4 oil'], modality: ['lattice light-sheet'] });

test('Settings lists each custom item under its list label', () => {
  withSettings(TWO(), ({ main }) => {
    assert.deepEqual(main.querySelectorAll('h2').map((h) => h.textContent), ['Your list items']);
    assert.ok(main.textContent.includes(HELPER));
    assert.deepEqual(headings(main), ['Objective', 'Modality']);
    assert.deepEqual(rowTexts(main), ['63x/1.4 oil', 'lattice light-sheet']);
    assert.ok(removeButton(main, 'Remove 63x/1.4 oil from Objective'));
    assert.ok(removeButton(main, 'Remove lattice light-sheet from Modality'));
    assert.ok(!main.textContent.includes(EMPTY));
  });
});

test('Remove writes exactly the remaining items, repaints and keeps focus in the section', () => {
  withSettings(TWO(), ({ main, store, document }) => {
    removeButton(main, 'Remove 63x/1.4 oil from Objective').click();
    assert.deepEqual(store.get().customOptions, { modality: ['lattice light-sheet'] });
    assert.deepEqual(headings(main), ['Modality']);
    assert.deepEqual(rowTexts(main), ['lattice light-sheet']);
    assert.equal(document.activeElement, removeButton(main, 'Remove lattice light-sheet from Modality'));

    removeButton(main, 'Remove lattice light-sheet from Modality').click();
    assert.deepEqual(store.get().customOptions, {});
    assert.equal(removeButtons(main).length, 0);
    assert.ok(main.textContent.includes(EMPTY));
    assert.equal(document.activeElement.textContent, 'Your list items');
  });
});

test('Settings shows the empty-state sentence when nothing was added, including an old save', () => {
  for (const customOptions of [{}, undefined]) {
    withSettings(customOptions, ({ main }) => {
      assert.ok(main.textContent.includes(EMPTY));
      assert.equal(removeButtons(main).length, 0);
    });
  }
});

test('a custom item that looks like markup renders as text', () => {
  const hostile = '<img src=x onerror=1>';
  withSettings({ objective: [hostile] }, ({ main }) => {
    assert.deepEqual(rowTexts(main), [hostile]);
    assert.equal(main.querySelectorAll('img').length, 0);
  });
});

test('a study exported after removals re-imports with zero issues', () => {
  withSettings(TWO(), ({ main, store }) => {
    for (const label of ['Remove 63x/1.4 oil from Objective', 'Remove lattice light-sheet from Modality']) {
      removeButton(main, label).click();
      const { experiment, issues } = parseAndMigrateExperiment(serializeExperiment(store.get()));
      assert.deepEqual(issues, []);
      assert.deepEqual(experiment.customOptions, store.get().customOptions);
    }
  });
});
