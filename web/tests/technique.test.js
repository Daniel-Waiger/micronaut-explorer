// Tests for core/technique.js -- the one place that knows which technique
// belongs to which family, plus the two additive assay defaults it reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyAssay } from '../src/core/assay.js';
import {
  findTechnique,
  hasDormantPanelData,
  resolveTechnique,
  techniqueKindLabel,
  techniqueKinds,
  techniqueObjectiveKinds,
  techniqueOptionGroups,
  techniqueUsesObjective,
  usesFluorescencePanel,
  withTechniqueFacts,
} from '../src/core/technique.js';

const view = (modality, { channels = [], markers = '' } = {}) => ({
  acquisition: { modality },
  panel: { channels },
  naming: { fields: { markers } },
});

test('techniqueKinds lists the six families in order', () => {
  assert.deepEqual(techniqueKinds(), [
    { id: 'fluorescence', label: 'Fluorescence light microscopy' },
    { id: 'light-label-free', label: 'Label-free light microscopy' },
    { id: 'electron', label: 'Electron microscopy' },
    { id: 'probe', label: 'Scanning probe microscopy' },
    { id: 'spectroscopy', label: 'Spectroscopy / chemical imaging' },
    { id: 'other', label: 'Other' },
  ]);
  assert.equal(techniqueKindLabel('probe'), 'Scanning probe microscopy');
  assert.equal(techniqueKindLabel('nope'), '');
  assert.equal(techniqueKindLabel(undefined), '');
});

test('the ten legacy modality labels resolve to their families, listed', () => {
  const legacy = {
    confocal: 'fluorescence',
    widefield: 'fluorescence',
    'spinning-disk confocal': 'fluorescence',
    'two-photon': 'fluorescence',
    TIRF: 'fluorescence',
    STED: 'fluorescence',
    'light-sheet': 'fluorescence',
    SEM: 'electron',
    TEM: 'electron',
    Raman: 'spectroscopy',
  };
  for (const [modality, kind] of Object.entries(legacy)) {
    assert.deepEqual(resolveTechnique({ modality }), { kind, listed: true, label: modality });
    assert.equal(findTechnique(modality).label, modality);
  }
});

test('case and whitespace variants resolve like the canonical label', () => {
  for (const text of ['confocal ', 'CONFOCAL', 'spinning-disk   confocal']) {
    assert.equal(resolveTechnique({ modality: text }).kind, 'fluorescence', text);
    assert.equal(resolveTechnique({ modality: text }).listed, true, text);
  }
  assert.equal(findTechnique('spinning-disk \t confocal').label, 'spinning-disk confocal');
  assert.equal(resolveTechnique({ modality: ' CONFOCAL ' }).label, 'CONFOCAL');
});

test('aliases and new techniques resolve to their families', () => {
  const cases = {
    'live-cell phase contrast': 'light-label-free',
    phase: 'light-label-free',
    DIC: 'light-label-free',
    AFM: 'probe',
    'atomic force microscopy': 'probe',
    STM: 'probe',
    'cryo-EM': 'electron',
    'FTIR imaging': 'spectroscopy',
    'single-molecule localization (PALM/STORM)': 'fluorescence',
  };
  for (const [modality, kind] of Object.entries(cases)) {
    assert.deepEqual(resolveTechnique({ modality }), { kind, listed: true, label: modality });
  }
  assert.equal(findTechnique('live-cell phase contrast').label, 'phase contrast');
  assert.equal(findTechnique('atomic force microscopy').label, 'AFM');
});

test('blank or missing modality has no family; garbage never throws', () => {
  const none = { kind: null, listed: false, label: '' };
  for (const acquisition of [{ modality: '' }, { modality: '   ' }, {}, undefined, null, 7, 'x', [], { modality: 5 }]) {
    assert.deepEqual(resolveTechnique(acquisition), none);
  }
  for (const text of ['', undefined, null, 3, {}]) assert.equal(findTechnique(text), null);
  for (const bad of [undefined, null, 4, 'x', [], {}, { panel: null, naming: null }]) {
    assert.equal(usesFluorescencePanel(bad), false);
    assert.equal(hasDormantPanelData(bad), false);
  }
});

test('an unlisted modality is "other" unless techniqueKind names a family', () => {
  const modality = 'lattice light-sheet';
  assert.deepEqual(resolveTechnique({ modality }), { kind: 'other', listed: false, label: modality });
  for (const techniqueKind of ['fluorescence', 'Fluorescence light microscopy', 'FLUORESCENCE LIGHT MICROSCOPY']) {
    assert.deepEqual(resolveTechnique({ modality, techniqueKind }), {
      kind: 'fluorescence',
      listed: false,
      label: modality,
    });
  }
  assert.equal(resolveTechnique({ modality, techniqueKind: 'bogus' }).kind, 'other');
  assert.equal(resolveTechnique({ modality, techniqueKind: '' }).kind, 'other');
});

test('a listed technique ignores a contradicting techniqueKind', () => {
  assert.equal(resolveTechnique({ modality: 'SEM', techniqueKind: 'fluorescence' }).kind, 'electron');
});

test('withTechniqueFacts adds the facts without mutating; non-objects pass through', () => {
  const input = view('SEM');
  const snapshot = structuredClone(input);
  const out = withTechniqueFacts(input);
  assert.notEqual(out, input);
  assert.deepEqual(out.technique, { kind: 'electron', listed: true });
  assert.equal(out.panel, input.panel);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(withTechniqueFacts({}).technique, { kind: null, listed: false });
  const array = [1];
  for (const bad of [undefined, null, 3, 'x', array]) assert.equal(withTechniqueFacts(bad), bad);
});

test('usesFluorescencePanel truth table', () => {
  assert.equal(usesFluorescencePanel(view('confocal')), true);
  assert.equal(usesFluorescencePanel(view('SEM', { channels: [{}], markers: 'DAPI' })), false);
  assert.equal(usesFluorescencePanel(view('', { markers: 'DAPI' })), true);
  assert.equal(usesFluorescencePanel(view('', { markers: '   ' })), false);
  assert.equal(usesFluorescencePanel(view('')), false);
  assert.equal(usesFluorescencePanel(view('', { channels: [{}] })), true);
  assert.equal(usesFluorescencePanel(view('my own thing', { markers: 'DAPI' })), false);
});

test('hasDormantPanelData truth table', () => {
  assert.equal(hasDormantPanelData(view('SEM', { channels: [{}] })), true);
  assert.equal(hasDormantPanelData(view('my own thing', { channels: [{}] })), true);
  assert.equal(hasDormantPanelData(view('SEM')), false);
  assert.equal(hasDormantPanelData(view('SEM', { markers: 'DAPI' })), false);
  assert.equal(hasDormantPanelData(view('confocal', { channels: [{}] })), false);
  assert.equal(hasDormantPanelData(view('', { channels: [{}] })), false);
});

test('techniqueOptionGroups lists every technique once, under one family', () => {
  const groups = techniqueOptionGroups();
  assert.deepEqual(
    groups.map((g) => g.label),
    techniqueKinds().filter((k) => k.id !== 'other').map((k) => k.label),
  );
  const all = groups.flatMap((g) => g.options);
  assert.equal(all.length, 23);
  assert.equal(new Set(all.map((o) => o.toLowerCase())).size, all.length);
  for (const group of groups) {
    for (const option of group.options) {
      assert.equal(techniqueKindLabel(resolveTechnique({ modality: option }).kind), group.label, option);
    }
  }
});

test('a new assay carries the additive technique and replicate defaults', () => {
  const assay = emptyAssay('x');
  assert.equal(assay.acquisition.techniqueKind, '');
  assert.equal(assay.design.replicatesNotApplicable, false);
});

test('techniqueUsesObjective matches the families the objective question is asked for', () => {
  assert.equal(techniqueUsesObjective({ modality: 'confocal' }), true);
  assert.equal(techniqueUsesObjective({ modality: 'DIC' }), true);
  assert.equal(techniqueUsesObjective({ modality: 'Raman' }), true);
  assert.equal(techniqueUsesObjective({ modality: 'AFM' }), false);
  assert.equal(techniqueUsesObjective({ modality: 'SEM' }), false);
  assert.equal(techniqueUsesObjective({ modality: '' }), false);
  assert.equal(techniqueUsesObjective(null), false);

  // One fact, two places: the question bank decides where the objective is
  // ASKED, this module decides where it is USED. Keep them identical.
  const bank = JSON.parse(readFileSync(new URL('../kb/questions.json', import.meta.url), 'utf8'));
  const objective = bank.find((q) => q.id === 'objective');
  assert.deepEqual(objective.askWhen, { in: ['technique.kind', techniqueObjectiveKinds()] });
});
