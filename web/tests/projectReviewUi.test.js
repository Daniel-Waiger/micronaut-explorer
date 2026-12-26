// The Research brief suggestion panel, mounted through the describe step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomStub } from './domStub.js';
import { realKb } from './fixtures.js';
import { createDescribeStep } from '../src/ui/steps/describe.js';
import { createProjectReview } from '../src/ui/projectReview.js';
import { createStore } from '../src/core/store.js';
import { emptyExperiment } from '../src/core/schema.js';

const SENTENCE = '3 mice per group, imaged with a 63x objective on 2026-03-02';

function withScan(text, run, { prepare } = {}) {
  const stub = createDomStub();
  stub.install();
  try {
    const experiment = emptyExperiment();
    experiment.narrative = { ...experiment.narrative, text };
    prepare?.(experiment);
    const store = createStore(experiment);
    const main = document.createElement('div');
    createDescribeStep(realKb()).render(main, store, {});
    main.querySelector('.project-review-button').click();
    run({ main, store });
  } finally {
    stub.restore();
  }
}

// What a reader sees: the text of every element that is not inside a hidden one.
function visibleText(element) {
  if (element.hidden) return '';
  return [element._text, ...element.children.map(visibleText)].join(' ');
}

const panelText = (main) => visibleText(main.querySelector('.project-review'));
const fieldNames = (main) => main.querySelectorAll('.project-review-destination-label').map((node) => node.textContent);

function accept(main, name) {
  const group = main.querySelectorAll('.project-review-group')
    .find((node) => node.querySelector('.project-review-destination-label').textContent === name);
  group.querySelector('.project-review-accept').click();
}

test('suggestions are named by field and section, never by path', () => {
  withScan(SENTENCE, ({ main }) => {
    assert.deepEqual(fieldNames(main).sort(), [
      'Biological / independent replicates — Samples & design',
      'Date — Acquisition',
      'Magnification — Data plan',
    ]);
    const text = panelText(main);
    assert.doesNotMatch(text, /(design|naming|acquisition)\.|Destination|Project phase|model/i);
    assert.match(text, /Suggestions from your description/);
    assert.match(text, /Nothing is applied until you accept it\./);
    assert.match(text, /“3 mice per group”/);
    for (const button of main.querySelectorAll('.project-review-accept')) {
      assert.doesNotMatch(button.getAttribute('aria-label'), /(design|naming)\./);
    }
    assert.equal(main.querySelector('.project-review-button').textContent, 'Scan description');
    assert.equal(main.querySelector('.project-review-decisions').hidden, true);
    assert.equal(main.querySelector('.project-review-not-converted').hidden, true);
  });
});

test('accepting a replicate count writes it to the active measurement and retracts "do not apply"', () => {
  withScan(SENTENCE, ({ main, store }) => {
    accept(main, 'Biological / independent replicates — Samples & design');
    const assay = store.get().assays[0];
    assert.equal(assay.design.biologicalReplicates, 3);
    assert.equal(assay.design.replicatesNotApplicable, false);
    assert.equal(store.get().provenance.slots[`assay:${assay.id}.design.biologicalReplicates`].tag, 'user');
    assert.match(panelText(main), /Already confirmed: 3/);
    assert.equal(main.querySelector('.project-review-notice').hidden, true);

    accept(main, 'Magnification — Data plan');
    accept(main, 'Date — Acquisition');
    assert.equal(store.get().assays[0].naming.fields.magnification, 'X63');
    assert.equal(store.get().assays[0].naming.fields.date, '2026-03-02');
  }, { prepare: (experiment) => { experiment.assays[0].design.replicatesNotApplicable = true; } });
});

test('a count that is already set is offered as a replacement', () => {
  withScan(SENTENCE, ({ main }) => {
    assert.match(panelText(main), /Current value: 5/);
    assert.ok(main.querySelectorAll('.project-review-accept').some((b) => b.textContent === 'Replace current value'));
  }, { prepare: (experiment) => { experiment.assays[0].design.biologicalReplicates = 5; } });
});

test('unclear counts are listed for a decision, with their quotes, and suggest nothing', () => {
  withScan('n = 200 cells, in triplicate', ({ main }) => {
    assert.equal(fieldNames(main).length, 0);
    const decisions = main.querySelector('.project-review-decisions');
    assert.equal(decisions.hidden, false);
    assert.equal(decisions.querySelectorAll('li').length, 2);
    assert.match(visibleText(decisions), /“n = 200”/);
    assert.match(visibleText(decisions), /“in triplicate”/);
    assert.doesNotMatch(panelText(main), /model|No additional decisions/i);
  });
});

test('a rejected proposal shows one plain sentence, with the detail only in the title', () => {
  const stub = createDomStub();
  stub.install();
  try {
    const review = createProjectReview({
      state: { status: 'complete', issues: [{ source: 'exact', field: 'design.unknown', message: 'proposal does not target a supplied question' }] },
    });
    const section = review.element.querySelector('.project-review-not-converted');
    assert.equal(section.hidden, false);
    assert.match(visibleText(section), /This could not be matched to a field and was not applied\./);
    assert.doesNotMatch(visibleText(review.element), /design\.unknown|supplied question|model/);
    assert.match(section.querySelector('.project-review-rejected-output').title, /design\.unknown/);
  } finally {
    stub.restore();
  }
});
