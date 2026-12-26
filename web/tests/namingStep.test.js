// The Data plan step's Schedule section and "Download schedule (.ics)" button,
// driven end to end (real design -> physicalSampleCount -> ics.js -> a real
// Blob). Per-sample times are multiplied by physical samples, never by planned
// files, which also count technical replicates.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomStub } from './domStub.js';
import { createNamingStep } from '../src/ui/steps/naming.js';
import { createStore } from '../src/core/store.js';
import { emptyExperiment } from '../src/core/schema.js';
import { physicalSampleCount } from '../src/engine/conditions.js';
import { planFilenames } from '../src/engine/plan.js';
import { NAMING_CONFIG } from '../src/engine/namingConfig.js';

// 2 group levels x 1 (no factors) x 1 biological replicate x 3 technical
// replicates = 6 planned FILES (planFilenames length), but only 2 PHYSICAL
// samples (physicalSampleCount) -- groups x biological replicates, technical
// axis excluded. The two numbers must genuinely differ for this test to be
// able to catch a hardcoded literal or an off-by-one.
// naming.fields is filled in with every default-bearing field
// (NAMING_CONFIG.defaults: modality/exptype/markers/magnification/sample) so
// render()'s "generated placeholder" legend has nothing to list -- that
// legend renders through FakeElement.append(aPlainString) (domStub.js), which
// (unlike a real DOM) only accepts nodes, not strings. Leaving any of those
// fields blank is an unrelated domStub gap this task does not own; filling
// them keeps the test on the naming.js wiring this task DOES own.
function experimentWithTechnicalReplicates() {
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.label = 'Bench assay';
  assay.design = {
    groups: { levels: ['CT', 'NAM'] },
    factors: [],
    biologicalReplicates: 1,
    technicalReplicates: 3,
    idScheme: '',
    conditions: [],
  };
  assay.timing = {
    etaFixationMinutes: null,
    etaMountingMinutes: 12,
    etaAcquisitionMinutes: 8,
    etaAnalysisMinutes: null,
  };
  assay.naming = {
    fields: { modality: 'CONFOCAL', exptype: 'CT', markers: 'GFP', magnification: 'X40', sample: 'S1' },
  };
  return experiment;
}

// A factor present but not yet given any levels -- expandConditions (and so
// planFilenames) yields exactly zero rows for this (see
// web/tests/conditions.test.js's "a factor with zero levels yields zero rows
// AND an issue"), a realistic mid-edit state rather than a contrived one.
// Timing is left at emptyAssay's default (every ETA null/unanswered), so
// buildIcsSchedule has nothing to schedule regardless of either sample count.
function experimentWithZeroPlannedFilenames() {
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.label = 'Bench assay';
  assay.design = {
    groups: { levels: [] },
    factors: [{ name: 'stage', levels: [] }],
    biologicalReplicates: null,
    technicalReplicates: null,
    idScheme: '',
    conditions: [],
  };
  assay.naming = {
    fields: { modality: 'CONFOCAL', exptype: 'CT', markers: 'GFP', magnification: 'X40', sample: 'S1' },
  };
  return experiment;
}

function findDownloadButton(main) {
  return [...main.querySelectorAll('button')].find(
    (button) => button.textContent === 'Download schedule (.ics)'
  );
}

function findDateInput(main) {
  return [...main.querySelectorAll('input')].find((input) => input.type === 'date');
}

test('the .ics schedule scales mounting and acquisition by physical samples, not by planned files', async () => {
  const dom = createDomStub();
  dom.install();
  try {
    const experiment = experimentWithTechnicalReplicates();
    const assay = experiment.assays[0];

    // Ground truth, computed the same way naming.js's click handler now
    // must: physicalSampleCount ignores the technical axis, planFilenames
    // includes it. Asserted up front so this test fails loudly (rather than
    // vacuously agreeing with whatever the handler happens to compute) if
    // the fixture itself stops producing two different numbers.
    const expectedSampleCount = physicalSampleCount(assay.design);
    const view = { ...assay, naming: { fields: {} } };
    const expectedAcquisitionRunCount = planFilenames(view, NAMING_CONFIG).length;
    assert.equal(expectedSampleCount, 2);
    assert.equal(expectedAcquisitionRunCount, 6);
    assert.notEqual(expectedSampleCount, expectedAcquisitionRunCount);

    const store = createStore(experiment);
    const main = dom.document.createElement('div');
    const step = createNamingStep({ questions: [] });
    step.render(main, store, { advisor: [], experience: 'expert', embedded: false, showToast: () => {} });

    const button = findDownloadButton(main);
    assert.ok(button, 'expected to find the Download schedule (.ics) button');

    let capturedBlob = null;
    const originalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      capturedBlob = blob;
      return originalCreateObjectURL(blob);
    };
    try {
      button.click();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
    }

    assert.ok(capturedBlob, 'expected the schedule click to build and download a Blob');
    const icsText = await capturedBlob.text();

    // Both per-sample stages scale by physicalSampleCount (2), not the file
    // count (6).
    assert.match(icsText, /SUMMARY:Bench assay: Mounting \(2 samples\)/);
    assert.match(icsText, /DESCRIPTION:12 min per sample x 2 samples = 24 min/);
    assert.match(icsText, /SUMMARY:Bench assay: Acquisition \(2 samples\)/);
    assert.match(icsText, /DESCRIPTION:8 min per sample x 2 samples = 16 min/);
    assert.doesNotMatch(icsText, /\(6 (samples|runs)\)/);
    assert.ok(icsText.includes(`UID:micronaut-mounting-${experiment.meta.id}-${assay.id}@planner`));
  } finally {
    dom.restore();
  }
});

test('the Schedule section shows the multiplication and the start line, and follows the date box', () => {
  const dom = createDomStub();
  dom.install();
  try {
    const experiment = experimentWithTechnicalReplicates();
    experiment.assays[0].naming.fields.date = '2099-03-14';
    const store = createStore(experiment);
    const main = dom.document.createElement('div');
    createNamingStep({ questions: [] }).render(main, store, { advisor: [], experience: 'expert' });

    const rows = () => main.querySelector('.schedule-table').querySelectorAll('tr')
      .map((row) => row.children.map((cell) => cell.textContent));
    assert.deepEqual(rows(), [
      ['Stage', 'Per unit', 'Count', 'Total'],
      ['Mounting', '12 min per sample', '2 samples', '24 min'],
      ['Acquisition', '8 min per sample', '2 samples', '16 min'],
    ]);
    assert.equal(
      main.querySelector('.schedule-starts').textContent,
      'Starts 2099-03-14; about 1 working day of 8 h; weekends are not skipped.'
    );

    const dateInput = findDateInput(main);
    dateInput.value = '2099-04-02';
    dateInput.dispatch('input');
    assert.match(main.querySelector('.schedule-starts').textContent, /^Starts 2099-04-02;/);
  } finally {
    dom.restore();
  }
});

// R4-20: the Data plan DATE control is a native <input type=date>, which
// renders in the browser's LOCALE order (e.g. '03/14/2026') while every
// other date-shaped surface in the app is ISO. The picker itself is kept
// (researchers already know it), but the ISO value the filename will
// actually use is now shown beside it, and it must track every edit.
test('the DATE field shows an ISO helper text beside the native picker, updated on input', () => {
  const dom = createDomStub();
  dom.install();
  try {
    const experiment = experimentWithTechnicalReplicates();
    experiment.assays[0].naming.fields.date = '2026-03-14';
    const store = createStore(experiment);
    const main = dom.document.createElement('div');
    const step = createNamingStep({ questions: [] });
    step.render(main, store, { advisor: [], experience: 'expert', embedded: false, showToast: () => {} });

    const dateInput = findDateInput(main);
    assert.ok(dateInput, 'expected to find the native date input');
    assert.equal(dateInput.value, '2026-03-14');

    const helper = main.querySelector('.naming-date-iso');
    assert.ok(helper, 'expected an ISO helper text element beside the date field');
    assert.equal(helper.textContent, 'Used in filenames as 2026-03-14');

    dateInput.value = '2027-01-05';
    dateInput.dispatch('input');
    assert.equal(helper.textContent, 'Used in filenames as 2027-01-05');
  } finally {
    dom.restore();
  }
});

test('zero planned filenames takes the no-events branch and never downloads', () => {
  const dom = createDomStub();
  dom.install();
  try {
    const experiment = experimentWithZeroPlannedFilenames();
    const assay = experiment.assays[0];
    const view = { ...assay, naming: { fields: {} } };
    assert.equal(planFilenames(view, NAMING_CONFIG).length, 0);

    const store = createStore(experiment);
    const main = dom.document.createElement('div');
    const step = createNamingStep({ questions: [] });

    let alerted = false;
    dom.window.alert = () => {
      alerted = true;
    };

    step.render(main, store, { advisor: [], experience: 'expert', embedded: false, showToast: () => {} });

    const button = findDownloadButton(main);
    assert.ok(button, 'expected to find the Download schedule (.ics) button');

    let downloadCalled = false;
    const originalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      downloadCalled = true;
      return originalCreateObjectURL(blob);
    };
    try {
      button.click();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
    }

    assert.equal(downloadCalled, false, 'expected no download when there is nothing to schedule');
    assert.equal(alerted, true, 'expected the no-events guard to alert instead of downloading');
  } finally {
    dom.restore();
  }
});

function renderNaming(experiment) {
  const dom = createDomStub();
  dom.install();
  const store = createStore(experiment);
  const main = dom.document.createElement('div');
  const handle = createNamingStep({ questions: [] }).render(main, store, { advisor: [], experience: 'expert' });
  const box = (label) => {
    const rows = main.querySelector('.naming-grid').children.filter((row) => row.children[0].textContent === label);
    const editable = rows.find((row) => row.querySelector('input'));
    const readonly = rows.find((row) => row.querySelector('.field-readonly-value'));
    return { editable, readonly, text: readonly.querySelector('.field-readonly-value').textContent };
  };
  return { dom, store, main, handle, box };
}

test('a replicate count set by the design makes that replicate # box read-only, and clearing it restores the box', () => {
  const experiment = experimentWithTechnicalReplicates();
  experiment.assays[0].design.biologicalReplicates = 3;
  experiment.assays[0].design.technicalReplicates = null;
  const { dom, store, handle, box } = renderNaming(experiment);
  try {
    let bio = box('Biological replicate #');
    assert.equal(bio.editable.hidden, true);
    assert.equal(bio.readonly.hidden, false);
    assert.equal(bio.text, 'Set by Samples & design (3 replicates); each file gets its own number.');
    assert.equal(box('Technical replicate #').editable.hidden, false);
    assert.equal(box('Technical replicate #').readonly.hidden, true);

    store.setPath('assays[0].design.biologicalReplicates', null, 'user');
    store.setPath('assays[0].design.technicalReplicates', 1, 'user');
    handle.refresh();
    bio = box('Biological replicate #');
    assert.equal(bio.editable.hidden, false);
    assert.equal(bio.readonly.hidden, true);
    assert.equal(box('Technical replicate #').editable.hidden, true);
    assert.equal(box('Technical replicate #').text, 'Set by Samples & design (1 replicate); each file gets its own number.');
  } finally {
    dom.restore();
  }
});

test('a field with no example text gets no placeholder', () => {
  const { dom, main } = renderNaming(experimentWithTechnicalReplicates());
  try {
    assert.equal(Object.hasOwn(findDateInput(main), 'placeholder'), false);
  } finally {
    dom.restore();
  }
});
