// A2c / review findings R4-01, V3-N1, R4-06, R4-10, V4-N3, R2-12, V4-N2.
// Written by the orchestrator after the executor's session was cut off; the
// executor's panel.js landed, its tests did not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomStub } from './domStub.js';
import { realKb } from './fixtures.js';
import { createPanelStep } from '../src/ui/steps/panel.js';
import { createStore } from '../src/core/store.js';
import { emptyExperiment } from '../src/core/schema.js';
import { checkConformance } from '../src/engine/conformance.js';

function seeded() {
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.label = 'Membrane integrity';
  assay.acquisition.modality = 'confocal';
  assay.naming = { fields: { modality: 'CONFOCAL', exptype: 'MEMB', markers: 'PI', magnification: 'X40', sample: 'XYZ02' } };
  assay.panel = {
    targets: [],
    channels: [
      { id: 'c1', target: 'Live cells', fluorophore: 'Alexa Fluor 488', conjugation: 'direct-probe' },
      { id: 'c2', target: 'Membrane', fluorophore: 'FITC', conjugation: 'direct-probe' },
    ],
    spillover: { acknowledged: [] },
  };
  return experiment;
}

function mount() {
  const stub = createDomStub();
  stub.install();
  const kb = realKb();
  const store = createStore(seeded());
  const main = document.createElement('div');
  createPanelStep(kb).render(main, store, { advisor: kb.advisor, embedded: true, onSectionChanged: () => {} });
  return { stub, store, main };
}
const text = (el) => (el ? el.textContent : '');
const all = (main, sel) => main.querySelectorAll(sel);
const findButton = (main, re) => all(main, 'button').find((b) => re.test(b.textContent || '') || re.test(b.getAttribute('aria-label') || ''));

test('(a) the spillover block reads Panel assembly channels: ALEXA488 + FITC is flagged even with a different markers field (R4-01)', () => {
  const { stub, main } = mount();
  try {
    const body = text(main);
    assert.match(body, /Alexa Fluor 488 and FITC: about 50% of the light in the FITC detection band/);
    assert.doesNotMatch(body, /No spectral-proximity/);
    assert.doesNotMatch(body, /No labels entered yet/);
  } finally { stub.restore(); }
});

test('(b) recording an acknowledgement through the real control downgrades the flag and writes sorted entry ids; swapping a dye drops it (V3-N1, A3)', () => {
  const { stub, store, main } = mount();
  try {
    const details = all(main, 'details').find((d) => /Acknowledge this pair/.test(text(d)));
    assert.ok(details, 'an acknowledgement control renders for the error flag');
    const select = details.querySelectorAll('select')[0];
    if (select) { select.value = 'sequential-acquisition'; select.dispatch('change'); }
    findButton(details, /Record acknowledgement/).click();
    const acks = store.get().assays[0].panel.spillover.acknowledged;
    assert.equal(acks.length, 1);
    assert.deepEqual(acks[0].pair, ['ALEXA488', 'FITC']);
    assert.match(text(main), /acknowledged/i);
    assert.ok(findButton(main, /Withdraw/), 'an acknowledged flag offers Withdraw');
    // Swap channel 2's dye: the pair no longer exists, the ack must go.
    const picker = all(main, 'select').find((sel) => sel.getAttribute('aria-label') === 'Fluorophore library' && sel.value === 'FITC');
    assert.ok(picker, 'found the FITC channel picker');
    picker.value = 'ALEXA647';
    picker.dispatch('change');
    assert.deepEqual(store.get().assays[0].panel.spillover.acknowledged, [], 'ack pruned when the dye changed');
  } finally { stub.restore(); }
});

test('(c) moving a channel with the arrow button keeps keyboard focus inside the channel list (R4-06)', () => {
  const { stub, main } = mount();
  try {
    const down = all(main, 'button').find((b) => b.dataset && b.dataset.focusKey === 'c1:1');
    assert.ok(down, 'found the move-down button by its focus key');
    down.focus();
    down.click();
    const active = document.activeElement;
    assert.ok(active && active.dataset && active.dataset.focusKey, `focus stayed on a channel control, got ${active && active.tagName}`);
  } finally { stub.restore(); }
});

test('(d) conjugation select and remove button carry accessible names that include the fluorophore (R4-10, V4-N3); badge label is humanized (R2-12)', () => {
  const { stub, main } = mount();
  try {
    const conj = all(main, 'select').map((s) => s.getAttribute('aria-label')).filter(Boolean);
    assert.ok(conj.some((a) => /Conjugation for Alexa Fluor 488/.test(a)), JSON.stringify(conj));
    const removes = all(main, 'button').map((b) => b.getAttribute('aria-label')).filter(Boolean);
    assert.ok(removes.some((a) => /Remove channel FITC/.test(a)), JSON.stringify(removes));
    assert.match(text(main), /cited source/);
    assert.doesNotMatch(text(main), /source-cited/);
  } finally { stub.restore(); }
});

test('(e) Enter in the markers interview box commits the value (V4-N2)', () => {
  const { stub, store, main } = mount();
  try {
    const input = all(main, 'input').find((i) => i.id === 'field-interview-markers' || (i.placeholder || '') === 'e.g. DAPI-GFP, or NONE');
    assert.ok(input, 'markers interview box present');
    input.focus();
    input.value = 'GFP';
    input.dispatch('input');
    input.dispatch('keydown', { key: 'Enter' });
    assert.equal(store.get().assays[0].naming.fields.markers, 'GFP');
  } finally { stub.restore(); }
});

// --- fluorescence sections follow the technique --------------------------

const sectionTitles = (main) => all(main, '.microscopy-section-summary').map((s) => s.textContent);
const FLUORESCENCE_TITLES = ['Fluorophores and spillover', 'Spectral view', 'Panel assembly'];

function mountWith(modality, edit = () => {}) {
  const stub = createDomStub();
  stub.install();
  const experiment = seeded();
  experiment.assays[0].acquisition.modality = modality;
  edit(experiment.assays[0]);
  const kb = realKb();
  const store = createStore(experiment);
  const main = document.createElement('div');
  const handle = createPanelStep(kb).render(main, store, { advisor: kb.advisor, embedded: true, onSectionChanged: () => {} });
  return { stub, store, main, handle };
}
const setModality = (store, value) => store.setPath('assays.0.acquisition.modality', value, 'user');

test('the fluorescence sections appear and disappear on refresh, and saved channels are kept', () => {
  const { stub, store, main, handle } = mountWith('SEM');
  try {
    assert.deepEqual(sectionTitles(main), ['Acquisition', 'Guidance']);
    assert.match(text(main), /This measurement has 2 saved fluorescence channel\(s\)\. They are kept, and are not used while the modality is SEM\./);
    setModality(store, 'confocal');
    handle.refresh();
    assert.deepEqual(sectionTitles(main), ['Acquisition', ...FLUORESCENCE_TITLES, 'Guidance']);
    assert.doesNotMatch(text(main), /saved fluorescence channel/);
    setModality(store, 'AFM');
    handle.refresh();
    assert.deepEqual(sectionTitles(main), ['Acquisition', 'Guidance']);
    assert.match(text(main), /modality is AFM/);
    assert.equal(store.get().assays[0].panel.channels.length, 2);
  } finally { stub.restore(); }
});

test('no technique and nothing fluorescence-related: only a prompt to choose a modality', () => {
  const { stub, main } = mountWith('', (assay) => { assay.panel.channels = []; assay.naming.fields.markers = ''; });
  try {
    assert.deepEqual(sectionTitles(main), ['Acquisition', 'Guidance']);
    assert.match(text(main), /Choose a modality above to see the settings and checks that apply to it\./);
  } finally { stub.restore(); }
});

// --- spillover verdicts and the shared detection band ---------------------

const channel = (id, fluorophore) => ({ id, target: '', fluorophore, conjugation: 'direct-probe' });
const derived = (main) => main.querySelector('.panel-fluorophores-derived');
const filterInputs = (main, index) => all(main, '.panel-filter-row')[index].querySelectorAll('input');
function enterFilter(main, index, center, width) {
  const [c, w] = filterInputs(main, index);
  c.value = String(center);
  c.dispatch('input');
  w.value = String(width);
  w.dispatch('input');
}
const withChannels = (...names) => (assay) => {
  assay.panel.channels = names.map((name, i) => channel(`c${i + 1}`, name));
  assay.naming.fields.markers = '';
};
const conformanceFor = (store) => checkConformance(store.get(), realKb());
const spilloverIssues = (store) => JSON.stringify(conformanceFor(store));

test('GFP + YFP: one error with acknowledgement controls offering Spectral unmixing', () => {
  const { stub, store, main } = mountWith('confocal', withChannels('GFP', 'YFP'));
  try {
    assert.equal(derived(main).querySelectorAll('.issue-error').length, 1);
    const values = derived(main).querySelectorAll('option').map((o) => o.value);
    assert.deepEqual(values, ['sequential-acquisition', 'filter-separated', 'spectral-unmixing', 'other']);
    assert.match(text(derived(main)), /Spectral unmixing/);
    assert.match(text(derived(main)), /Sequential acquisition \(one channel at a time\)/);
    assert.match(spilloverIssues(store), /GFP and YFP/);
    const select = derived(main).querySelectorAll('select')[0];
    select.value = 'spectral-unmixing';
    findButton(derived(main), /Record acknowledgement/).click();
    assert.equal(store.get().assays[0].panel.spillover.acknowledged[0].reason, 'spectral-unmixing');
    assert.equal(derived(main).querySelectorAll('.issue-error').length, 0);
    assert.equal(derived(main).querySelectorAll('.issue-warning').length, 1);
    assert.match(text(derived(main)), /acknowledged: spectral unmixing/);
  } finally { stub.restore(); }
});

test('entering separating filters removes the error, shows the no-pair sentence and moves the plotted bands', () => {
  const { stub, main } = mountWith('confocal', withChannels('GFP', 'YFP'));
  try {
    enterFilter(main, 0, 495, 20);
    enterFilter(main, 1, 545, 20);
    assert.equal(derived(main).querySelectorAll('.issue').length, 0);
    assert.match(
      text(derived(main)),
      /No pair is above the overlap estimate’s threshold among 2 recognized fluorophore\(s\) \(from Panel assembly\)\. This does not clear the panel -- check it against real spectra and your filter set\./
    );
    assert.match(text(main.querySelector('.spectral-view-host')), /495\/20 nm/);
    assert.match(text(main.querySelector('.spectral-view-host')), /545\/20 nm/);
  } finally { stub.restore(); }
});

test('the explainer and filter hints describe the band estimate', () => {
  const { stub, main } = mountWith('confocal', withChannels('GFP', 'YFP'));
  try {
    assert.match(
      text(main),
      /An estimate of how much of each detection band’s light could come from another dye, from schematic emission curves and the detection filters shown below\. It is a planning aid, not a measurement: real spectra, brightness and your detector are not modelled\./
    );
    assert.match(text(main), /changes the spillover estimate/);
    assert.doesNotMatch(text(main), /peak proximity/);
  } finally { stub.restore(); }
});

test('Pacific Orange + AF555 is a note under its own sub-heading, with no acknowledgement control and no block', () => {
  const { stub, store, main } = mountWith('confocal', withChannels('PACIFIC ORANGE', 'AF555'));
  try {
    assert.match(text(derived(main)), /Separable by acquiring one channel at a time/);
    assert.equal(derived(main).querySelectorAll('.issue-info').length, 1);
    assert.equal(derived(main).querySelectorAll('.issue-error').length, 0);
    assert.equal(derived(main).querySelectorAll('select').length, 0);
    assert.doesNotMatch(text(derived(main)), /No pair is above/);
    assert.doesNotMatch(spilloverIssues(store), /PACIFIC ORANGE/i);
  } finally { stub.restore(); }
});

test('removing or re-picking a channel dye re-states the spillover verdict at once', () => {
  const { stub, main } = mountWith('confocal', withChannels('GFP', 'YFP'));
  try {
    findButton(main, /Remove channel YFP/).click();
    assert.equal(derived(main).querySelectorAll('.issue-error').length, 0);
    assert.match(text(derived(main)), /No pair is above the overlap estimate’s threshold among 1 recognized/);
  } finally { stub.restore(); }
});

test('channels naming no dye: the plot draws the bands of the labels the rule judges, plus any entered filter', () => {
  const { stub, main } = mountWith('confocal', (assay) => {
    assay.panel.channels = [{ ...channel('c1', ''), filterCenterNm: 700, filterBandwidthNm: 40 }];
    assay.naming.fields.markers = 'GFP-YFP';
  });
  try {
    const plot = text(main.querySelector('.spectral-view-host'));
    assert.match(plot, /GFP filter/);
    assert.match(plot, /YFP filter/);
    assert.match(plot, /700\/40 nm/);
  } finally { stub.restore(); }
});

test('a default band is drawn exactly where the rule integrates it, unrounded peak included', () => {
  const stub = createDomStub();
  stub.install();
  try {
    const kb = realKb();
    kb.spectra = { ...kb.spectra, GFP: { ...kb.spectra.GFP, emissionPeakNm: 507.4 } };
    const experiment = seeded();
    withChannels('GFP')(experiment.assays[0]);
    const main = document.createElement('div');
    createPanelStep(kb).render(main, createStore(experiment), { advisor: [], embedded: true, onSectionChanged: () => {} });
    assert.match(text(main.querySelector('.spectral-view-host')), /507\.4\/30 nm/);
  } finally { stub.restore(); }
});
