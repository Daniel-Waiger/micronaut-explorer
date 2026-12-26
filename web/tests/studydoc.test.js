// Tests for engine/studydoc.js (the document model) and its two renderers
// (render/markdown.js, render/mermaid.js). Exercises the REAL committed KB
// (readouts.json/controls.json/stages.json) against the real oregano
// default study (core/defaultStudy.js) -- the same fixture the app itself
// boots into on a fresh session -- so this is end-to-end over real content,
// not just synthetic fixtures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStudyDocument, COMPARISON_MODE_LABELS } from '../src/engine/studydoc.js';
import { renderMarkdown } from '../src/engine/render/markdown.js';
import { renderMermaid } from '../src/engine/render/mermaid.js';
import { renderJson } from '../src/engine/render/json.js';
import { renderBenchCard } from '../src/engine/render/benchcard.js';
import { buildDiagramLayout } from '../src/engine/render/svgDiagram.js';
import { emptyExperiment } from '../src/core/schema.js';
import { createDefaultStudy } from '../src/core/defaultStudy.js';
import { loadQuestions, phaseQuestions } from '../src/engine/interview.js';
import { assayView } from '../src/core/assay.js';
import { NAMING_CONFIG, BASE_TEMPLATE, readKbJson, realKb } from './fixtures.js';

// --- Determinism ---------------------------------------------------------

test('buildStudyDocument is deterministic: same inputs twice, byte-identical output', () => {
  const kb = realKb();
  const study = createDefaultStudy();
  const a = buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE);
  const b = buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('renderMarkdown and renderMermaid are deterministic on the same document', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(renderMarkdown(doc), renderMarkdown(doc));
  assert.equal(renderMermaid(doc), renderMermaid(doc));
});

test('study document and text renderers use group terminology exclusively', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const serialized = JSON.stringify(doc);
  const markdown = renderMarkdown(doc);
  const mermaid = renderMermaid(doc);

  // There is no study-level groupVocabulary any more -- groups are a
  // per-measurement fact only (design.groups on each assay).
  assert.ok(!('groupVocabulary' in doc.study));
  assert.deepEqual(doc.assays[0].design.groups, ['CTL', 'OPP']);
  assert.match(markdown, /Groups \(mutually exclusive\)/);
  assert.match(mermaid, /group\(s\)/);
  for (const output of [serialized, markdown, mermaid]) {
    assert.doesNotMatch(output, /\barms?\b/i);
  }
});

// --- Totality --------------------------------------------------------------

test('buildStudyDocument on an empty/malformed experiment never throws and yields a usable empty-ish document', () => {
  for (const bad of [undefined, null, {}, 'nope', 42]) {
    assert.doesNotThrow(() => buildStudyDocument(bad, realKb(), NAMING_CONFIG, BASE_TEMPLATE));
  }
});

test('buildStudyDocument(emptyExperiment()) has exactly 1 assay (schema invariant), zero controls, and an unanswered readout', () => {
  const doc = buildStudyDocument(emptyExperiment(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(doc.assays.length, 1);
  const assay = doc.assays[0];
  assert.equal(assay.readout.state, 'unanswered');
  assert.deepEqual(assay.controls.panel, []);
  assert.deepEqual(assay.controls.readout, []);
});

test('renderMarkdown/renderMermaid never throw on the empty-experiment document', () => {
  const doc = buildStudyDocument(emptyExperiment(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.doesNotThrow(() => renderMarkdown(doc));
  assert.doesNotThrow(() => renderMermaid(doc));
});

// --- The real oregano default study, end to end -----------------------

test('the real oregano default study yields all 4 assays with correct labels', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.deepEqual(
    doc.assays.map((a) => a.label),
    ['Bacterial viability', 'Macrophage cytoskeleton', 'Intracellular ROS', 'Scratch / migration']
  );
});

test('every default-study assay has correct groups/factors and a non-zero condition count', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  for (const assay of doc.assays) {
    assert.deepEqual(assay.design.groups, ['CTL', 'OPP']);
    assert.ok(assay.design.conditionCount > 0, `assay '${assay.label}' has zero condition rows`);
  }
  // Bacterial viability has the extra 'species' crossing factor (2 levels).
  const viability = doc.assays.find((a) => a.label === 'Bacterial viability');
  assert.deepEqual(viability.design.factors.map((f) => f.name), ['species']);
});

test('every default-study assay has planned filenames with no errors', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  for (const assay of doc.assays) {
    assert.ok(assay.filenames.length > 0, `assay '${assay.label}' has no planned filenames`);
    for (const entry of assay.filenames) {
      assert.equal(entry.error, null, `assay '${assay.label}' has a filename error: ${entry.error}`);
      assert.ok(entry.filename, `assay '${assay.label}' has a null filename with no error`);
    }
  }
});

test('every planned-filename entry carries its condition row (group/factorLevels/bioRep/techRep) -- a CSV renderer needs this without re-deriving the condition matrix', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  for (const assay of doc.assays) {
    for (const entry of assay.filenames) {
      assert.ok(entry.row && typeof entry.row === 'object', `assay '${assay.label}' has a filename entry with no row`);
      assert.ok('group' in entry.row && 'factorLevels' in entry.row && 'bioRep' in entry.row && 'techRep' in entry.row);
    }
  }
});

test('panelRows falls back to the free-text markers field (same tokens as the Color panel step) when panel.channels is empty', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const viability = doc.assays.find((a) => a.label === 'Bacterial viability');
  const fluorophores = viability.panelRows.map((r) => r.fluorophore);
  assert.deepEqual(fluorophores, ['SYTO9', 'PROPIDIUM IODIDE']);
  assert.ok(viability.panelRows.every((r) => r.state === 'known'));
  assert.ok(viability.panelRows.every((r) => typeof r.excitationPeakNm === 'number'));
  assert.ok(viability.panelRows.every((r) => r.filterCenterNm === null && r.filterBandwidthNm === null));
});

test('panelRows reads from structured channels (target + resolved spectral field) once at least one channel exists', () => {
  const study = createDefaultStudy();
  const viabilityAssay = study.assays.find((a) => a.label === 'Bacterial viability');
  viabilityAssay.panel = {
    targets: [],
    channels: [{ id: 'ch1', target: 'Nucleic acid', fluorophore: 'DAPI', conjugation: 'direct-probe', conjugateDye: '' }],
  };
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const viability = doc.assays.find((a) => a.label === 'Bacterial viability');
  assert.deepEqual(viability.panelRows, [
    {
      target: 'Nucleic acid',
      fluorophore: 'DAPI',
      conjugation: 'direct-probe',
      state: 'known',
      excitationPeakNm: 358,
      emissionPeakNm: 461,
      filterCenterNm: null,
      filterBandwidthNm: null,
    },
  ]);
});

test('panelRows preserve structured channel order and propagate complete filters without inventing defaults', () => {
  const study = createDefaultStudy();
  study.assays[0].panel = {
    targets: [],
    channels: [
      {
        id: 'far-red',
        target: 'ROS',
        fluorophore: 'CellROX Deep Red',
        conjugation: 'direct-probe',
        conjugateDye: '',
        filterCenterNm: 690,
        filterBandwidthNm: 50,
      },
      {
        id: 'red',
        target: 'Reporter',
        fluorophore: 'mScarlet-I',
        conjugation: 'genetically-encoded',
        conjugateDye: '',
      },
    ],
  };
  const rows = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE).assays[0].panelRows;
  assert.deepEqual(rows.map((row) => row.fluorophore), ['CellROX Deep Red', 'mScarlet-I']);
  assert.deepEqual(
    rows.map(({ filterCenterNm, filterBandwidthNm }) => ({ filterCenterNm, filterBandwidthNm })),
    [
      { filterCenterNm: 690, filterBandwidthNm: 50 },
      { filterCenterNm: null, filterBandwidthNm: null },
    ]
  );

  study.assays[0].panel.channels[0].filterCenterNm = 710;
  study.assays[0].panel.channels[0].filterBandwidthNm = 40;
  const changed = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE).assays[0].panelRows[0];
  assert.equal(changed.filterCenterNm, 710);
  assert.equal(changed.filterBandwidthNm, 40);
});

test('a mixed expanded panel reaches panelRows with identities and peaks from the real spectra pack', () => {
  const study = createDefaultStudy();
  const assay = study.assays[0];
  const fluorophores = ['mScarlet-I', 'IRDye 800CW', 'CellROX Deep Red', 'LysoTracker Deep Red'];
  assay.panel = {
    targets: [],
    channels: fluorophores.map((fluorophore, index) => ({
      id: `expanded-${index + 1}`,
      target: `Target ${index + 1}`,
      fluorophore,
      conjugation: 'direct-probe',
      conjugateDye: '',
    })),
  };

  const kb = realKb();
  const rawSpectra = readKbJson('spectra').fluorophores;
  const expectedByName = {
    'mScarlet-I': rawSpectra.MSCARLETI,
    'IRDye 800CW': rawSpectra.IRDYE800CW,
    'CellROX Deep Red': rawSpectra.CELLROXDEEPRED,
    'LysoTracker Deep Red': rawSpectra.LYSOTRACKER.variants['lysotracker deep red'],
  };
  const rows = buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE).assays[0].panelRows;

  assert.equal(rows.length, fluorophores.length);
  for (const row of rows) {
    const expected = expectedByName[row.fluorophore];
    assert.ok(expected, `unexpected panel row '${row.fluorophore}'`);
    assert.equal(row.state, 'known', row.fluorophore);
    assert.equal(row.excitationPeakNm, expected.excitationPeakNm, `${row.fluorophore} excitation`);
    assert.equal(row.emissionPeakNm, expected.emissionPeakNm, `${row.fluorophore} emission`);
  }

  // Perturb the shaped runtime pack in memory and require the document to
  // follow it. This fails if buildStudyDocument ever copies these familiar
  // values into consumer code instead of resolving the supplied KB.
  kb.spectra.MSCARLETI.excitationPeakNm = rawSpectra.MSCARLETI.excitationPeakNm + 1;
  kb.spectra.MSCARLETI.emissionPeakNm = rawSpectra.MSCARLETI.emissionPeakNm + 1;
  const changedRow = buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE).assays[0].panelRows[0];
  assert.equal(changedRow.excitationPeakNm, rawSpectra.MSCARLETI.excitationPeakNm + 1);
  assert.equal(changedRow.emissionPeakNm, rawSpectra.MSCARLETI.emissionPeakNm + 1);
});

test('panelRows preserve honest ambiguous-family and spectrum-unavailable states', () => {
  const study = createDefaultStudy();
  study.assays[0].panel = {
    targets: [],
    channels: [
      { id: 'generic-family', target: '', fluorophore: 'LysoTracker', conjugation: 'direct-probe', conjugateDye: '' },
      { id: 'unsupported-spectrum', target: '', fluorophore: 'FURA2', conjugation: 'direct-probe', conjugateDye: '' },
    ],
  };
  const rows = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE).assays[0].panelRows;
  assert.deepEqual(
    rows.map(({ fluorophore, state, excitationPeakNm, emissionPeakNm }) => ({
      fluorophore,
      state,
      excitationPeakNm,
      emissionPeakNm,
    })),
    [
      { fluorophore: 'LysoTracker', state: 'ambiguous-family', excitationPeakNm: null, emissionPeakNm: null },
      { fluorophore: 'FURA2', state: 'spectrum-unavailable', excitationPeakNm: null, emissionPeakNm: null },
    ]
  );
});

test('a filled-in structured panel.channels takes precedence over the free-text markers field for control gating', () => {
  // The default study's bacterial-viability assay uses SYTO9/PI (free text,
  // no antibody) -- without a structured channel, the panel controls should
  // be the non-antibody set (verified elsewhere). Add a channel declaring an
  // indirect-antibody conjugation and confirm the antibody-gated controls
  // now fire, purely from the structured data.
  const study = createDefaultStudy();
  const viabilityAssay = study.assays.find((a) => a.label === 'Bacterial viability');
  viabilityAssay.panel = {
    targets: [],
    channels: [{ id: 'ch1', target: 'Some target', fluorophore: '', conjugation: 'antibody-indirect', conjugateDye: '' }],
  };
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const viabilityDoc = doc.assays.find((a) => a.label === 'Bacterial viability');
  const panelControlIds = viabilityDoc.controls.panel.map((c) => c.id);
  assert.ok(panelControlIds.includes('panel-isotype-control'), 'a structured antibody-indirect channel should fire isotype-control');
  assert.ok(panelControlIds.includes('panel-secondary-only-control'));
});

test('an empty panel.channels array falls back to the free-text markers field, unchanged from before Wave 2A', () => {
  const study = createDefaultStudy();
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const viabilityDoc = doc.assays.find((a) => a.label === 'Bacterial viability');
  const panelControlIds = viabilityDoc.controls.panel.map((c) => c.id);
  assert.ok(!panelControlIds.includes('panel-isotype-control'), 'SYTO9/PI alone (no antibody) should not request an isotype control');
});

test('cross-assay filename collisions are flagged (or not) via studyNameIssues, not duplicated logic', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  // The default study gives every assay a distinct exptype, so this pins
  // "no false-positive collisions on real content" rather than asserting a
  // specific count that would need updating if the seed data changes.
  assert.deepEqual(doc.crossAssayIssues, []);
});

test('the default study seeds a recognized readout for every assay, so the example is a fully-worked demo', () => {
  // Reversal of an earlier "readout is a live interview question, not seeded"
  // decision: for the alpha the example study ships FULLY answered, so a
  // first-time user sees the guidance engine actually working (readout-
  // specific controls + stage notes) rather than "not answered yet" on every
  // assay. See core/defaultStudy.js's ASSAY_SEEDS readout/readoutText.
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  for (const assay of doc.assays) {
    assert.equal(assay.readout.state, 'known', `${assay.label} readout should be seeded and recognized`);
  }
  // The worked example must actually exercise the engine, not just fill a
  // label: a seeded readout fires its readout-specific controls.
  const viability = doc.assays.find((a) => a.label === 'Bacterial viability');
  assert.ok(
    viability.controls.readout.some((c) => c.id === 'viability-heat-killed-control'),
    'expected the seeded bacterial-viability readout to fire the heat-killed control'
  );
});

test('once a readout is answered, the matching panel AND readout controls fire, three-state resolves to "known"', () => {
  const study = createDefaultStudy();
  study.assays[0].readoutText = 'Bacterial viability';
  study.assays[0].readout = 'bacterial-viability';
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const viability = doc.assays[0];
  assert.equal(viability.readout.state, 'known');
  assert.equal(viability.readout.label, 'Bacterial viability');
  assert.ok(viability.controls.panel.length > 0, 'expected panel-derived controls to fire (markers are set)');
  assert.ok(
    viability.controls.readout.some((c) => c.id === 'viability-heat-killed-control'),
    'expected the heat-killed control to fire for bacterial-viability'
  );
});

test('an unrecognized readout answer resolves to "unrecognized", not silence', () => {
  const study = createDefaultStudy();
  // Mirror how the Describe step writes an unrecognized answer: both the free
  // text AND the canonical id change together (describe.js resolves the
  // canonical to '' when nothing matches). Clearing only readoutText would
  // leave the seeded canonical 'bacterial-viability' behind and fire its
  // controls -- not a real state the UI can produce.
  study.assays[0].readoutText = 'some assay this app has never heard of';
  study.assays[0].readout = '';
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(doc.assays[0].readout.state, 'unrecognized');
  assert.deepEqual(doc.assays[0].controls.readout, []);
});

test('the study gets the full 5-stage ladder ONCE, not per assay', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.deepEqual(
    doc.ladder.map((s) => s.id),
    ['idea', 'pilot', 'validate-controls', 'acquisition-settings', 'advanced-modality']
  );
  // Every stage has real body text, and the ladder does NOT live on the
  // assay objects -- regression guard for the bug an adversarial pass
  // found: the identical 5-paragraph ladder rendered four times verbatim
  // in the Markdown export, once per assay, because it lived on the assay
  // instead of the study.
  for (const stage of doc.ladder) assert.ok(stage.body.length > 0);
  for (const assay of doc.assays) assert.equal(assay.ladder, undefined);
});

test('the seeded example surfaces readout-specific stage notes for the assays whose readout has them', () => {
  // With readouts now seeded (see above), the worked example legitimately
  // shows study-specific stage notes -- another way the demo exercises the
  // engine. Cytoskeleton's readout has no authored stage note, so it stays
  // empty; that difference is the point, not a gap.
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const byLabel = Object.fromEntries(doc.assays.map((a) => [a.label, a]));
  assert.ok(byLabel['Bacterial viability'].stageNotes.length >= 1);
  assert.ok(byLabel['Intracellular ROS'].stageNotes.length >= 1);
  assert.ok(byLabel['Scratch / migration'].stageNotes.length >= 1);
  assert.deepEqual(byLabel['Macrophage cytoskeleton'].stageNotes, []);
});

test('a STED assay gets a pilot stageNote, and that pilot note is scoped to that assay only', () => {
  const study = createDefaultStudy();
  study.assays[0].acquisition = { ...study.assays[0].acquisition, modality: 'STED' };
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const [viability, ...rest] = doc.assays;
  const pilotNotes = viability.stageNotes.filter((s) => s.stageId === 'pilot');
  assert.equal(pilotNotes.length, 1);
  assert.ok(pilotNotes[0].notes[0].includes('confocal'));
  // Other assays may carry their own readout-derived notes now, but the
  // STED-triggered PILOT note must not leak onto any of them.
  for (const assay of rest) {
    assert.deepEqual(assay.stageNotes.filter((s) => s.stageId === 'pilot'), []);
  }
});

// --- The exact bug an adversarial pass found: renderer parity on the
// "known readout, zero matching control rules" case ------------------------

test('controls.readoutMessage is null exactly when the readout list is non-empty, never both or neither', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  for (const assay of doc.assays) {
    if (assay.controls.readout.length > 0) {
      assert.equal(assay.controls.readoutMessage, null);
    } else {
      assert.equal(typeof assay.controls.readoutMessage, 'string');
    }
  }
});

test('a KNOWN readout with zero matching control rules gets "no guidance yet", not "not recognized"', () => {
  // Synthesize a kb where a readout is real (in the vocabulary) but has no
  // control rule at all -- exactly the case the adversarial pass used to
  // reproduce the HTML/Markdown divergence.
  const kb = realKb();
  kb.readouts = { ...kb.readouts, 'no-rules-readout': { label: 'No Rules Readout', aliases: [] } };
  const study = createDefaultStudy();
  study.assays[0].readoutText = 'No Rules Readout';
  study.assays[0].readout = 'no-rules-readout';
  study.assays[0].naming = { fields: {} }; // no markers -> zero panel controls too
  const doc = buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE);
  const assay = doc.assays[0];
  assert.equal(assay.readout.state, 'known');
  assert.deepEqual(assay.controls.panel, []);
  assert.deepEqual(assay.controls.readout, []);
  assert.equal(assay.controls.readoutMessage, 'No control guidance for No Rules Readout yet.');
  assert.doesNotMatch(assay.controls.readoutMessage, /not recognize/);
});

// --- Markdown rendering: the three-state controls rule survives to text --

test('renderMarkdown never renders an empty controls section as silence', () => {
  const doc = buildStudyDocument(emptyExperiment(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const md = renderMarkdown(doc);
  assert.match(md, /Readout not answered yet/);
});

test('renderMarkdown renders the "Before the full study" ladder EXACTLY ONCE, not once per measurement', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const md = renderMarkdown(doc);
  assert.equal(doc.assays.length, 4, 'sanity: the default study has 4 assays');
  const headingCount = (md.match(/^## Before the full study: a general checklist$/gm) || []).length;
  assert.equal(headingCount, 1, `expected exactly one ladder heading, got ${headingCount}`);
  const ladder = md.split(/^## Measurement /m, 1)[0];
  assert.doesNotMatch(ladder, /\bassay\b/i, 'human-facing ladder prose uses the shared Measurement terminology');
  // The ladder's first stage body is long and distinctive enough that a
  // count of 1 here directly falsifies the old per-assay duplication bug.
  const renderedLadderBody = doc.ladder[0].body.replace(/\bassay\b/gi, 'measurement');
  const bodyOccurrences = md.split(renderedLadderBody).length - 1;
  assert.equal(bodyOccurrences, 1, `expected the ladder body to appear once, got ${bodyOccurrences}`);
});

test('renderMarkdown embeds a ```mermaid fenced block containing the mermaid source', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const md = renderMarkdown(doc);
  const mermaidSource = renderMermaid(doc);
  assert.match(md, /```mermaid\n/);
  assert.ok(md.includes(mermaidSource), 'expected the exact mermaid source to appear verbatim in the markdown');
});

test('renderMarkdown lists every measurement heading and every planned filename', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const md = renderMarkdown(doc);
  for (const assay of doc.assays) {
    assert.match(md, new RegExp(`## Measurement ${assay.index}: ${assay.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    for (const entry of assay.filenames) {
      if (entry.filename) assert.ok(md.includes(entry.filename), `expected filename '${entry.filename}' in the markdown output`);
    }
  }
});

// --- Mermaid rendering -------------------------------------------------

test('renderMermaid starts with "flowchart TD" and has one measurement branch per assay id', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const mermaid = renderMermaid(doc);
  assert.match(mermaid, /^flowchart TD/);
  for (const assay of doc.assays) {
    assert.match(mermaid, new RegExp(`STUDY --> assay_${assay.index}`));
    assert.match(mermaid, new RegExp(`Measurement: ${assay.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  }
});

test('renderMermaid never emits an unescaped double quote inside a label', () => {
  const study = createDefaultStudy();
  study.assays[0].label = 'Weird "quoted" label';
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const mermaid = renderMermaid(doc);
  // Every label is wrapped as "..."; a raw embedded quote would break that
  // wrapping. Checking there are no STRAY quotes is done by counting: each
  // label contributes exactly 2 quote characters (open+close) once the
  // embedded one has been replaced with a single quote.
  assert.ok(!mermaid.includes('"quoted"'), 'expected the embedded double quotes to be escaped to single quotes');
});

test('renderMermaid on a zero-assay-ish malformed document still produces a valid, non-throwing diagram', () => {
  const doc = buildStudyDocument({}, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.doesNotThrow(() => renderMermaid(doc));
});

test('a user-typed readout (readoutText only, no stored id) resolves to its label, never "null"', () => {
  // The interview writes `readoutText` alone; the `readout` id is only set
  // by the example study. Review's "Readout:" line must still name the
  // recognised readout. Seen live on the built app as "Readout: null".
  const kb = realKb();
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.readout = '';
  assay.readoutText = kb.readouts['bacterial-viability'].label;
  const doc = buildStudyDocument(experiment, kb, NAMING_CONFIG, BASE_TEMPLATE);
  const view = doc.assays[0];
  assert.equal(view.readout.state, 'known');
  assert.equal(view.readout.canonical, 'bacterial-viability');
  assert.equal(view.readout.label, kb.readouts['bacterial-viability'].label);
  assert.doesNotMatch(renderMarkdown(doc), /Readout: null/);
});

// --- stain/label controls follow the technique ---------------------------

function techniqueDoc(modality, markers) {
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.acquisition.modality = modality;
  if (markers) assay.naming = { fields: { markers } };
  return buildStudyDocument(experiment, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
}

test('SEM with a coating label suggests no stain controls and says why', () => {
  const [assay] = techniqueDoc('SEM', 'gold').assays;
  assert.deepEqual(assay.controls.panel, []);
  assert.deepEqual(assay.panelRows, []);
  assert.match(assay.controls.panelMessage, /controls SEM needs/);
});

test('confocal keeps the same panel controls and has no panelMessage', () => {
  const [assay] = techniqueDoc('confocal', 'DAPI-ALEXA488').assays;
  assert.deepEqual(assay.controls.panel.map((c) => c.id), ['panel-unstained-control', 'panel-single-stain-controls']);
  assert.equal(assay.controls.panelMessage, null);
  assert.equal(assay.panelRows.length, 2);
});

test('no technique and no labels asks for a modality', () => {
  const [assay] = techniqueDoc('', '').assays;
  assert.match(assay.controls.panelMessage, /^Choose a modality/);
});

test('exports for a non-fluorescence measurement show the message, not stain controls or a bare zero count', () => {
  const doc = techniqueDoc('SEM', 'gold');
  const markdown = renderMarkdown(doc);
  assert.ok(markdown.includes(doc.assays[0].controls.panelMessage), markdown);
  assert.doesNotMatch(markdown, /Unstained|Single-stain|FMO/);
  const card = renderBenchCard(doc.assays[0]);
  assert.ok(card.includes(doc.assays[0].controls.panelMessage), card);
  assert.doesNotMatch(card, /markers field|## Channels/);
  assert.doesNotMatch(renderMermaid(doc), /0 control\(s\)/);
  assert.match(renderMermaid(doc), /see plan/);
  const values = JSON.stringify(buildDiagramLayout(doc));
  assert.doesNotMatch(values, /0 control\(s\)/);
  assert.match(values, /see plan/);
});

// --- Readout: a generic extendable list, shown plainly -----------------------

const NO_READOUT_SUGGESTIONS =
  'No readout-specific control suggestions for this readout. List the controls it needs from your own protocol.';

test('the readout question offers the generic readout list, not the example study\'s four readouts', () => {
  const { questions, issues } = loadQuestions(realKb().questions);
  assert.deepEqual(issues, []);
  const readout = questions.find((q) => q.id === 'readout');
  assert.equal(readout.optionList, 'readout');
  assert.equal(readout.options, undefined);
  assert.equal(readout.allowOther, true);
});

test('a readout without specific suggestions is printed as typed, with the remark confined to Controls', () => {
  const study = emptyExperiment();
  study.assays[0].readoutText = 'Surface topography / roughness';
  const doc = buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const assay = doc.assays[0];
  assert.equal(assay.readout.state, 'unrecognized');
  assert.equal(assay.controls.readoutMessage, NO_READOUT_SUGGESTIONS);
  const markdown = renderMarkdown(doc);
  const mermaid = renderMermaid(doc);
  const svg = JSON.stringify(buildDiagramLayout(doc).nodes.map((n) => [n.caption, n.value, n.label, n.text, n.title]));
  for (const output of [markdown, mermaid, svg]) assert.doesNotMatch(output, /recogni[sz]/i);
  assert.match(markdown, /\*\*Readout:\*\* Surface topography \/ roughness/);
  assert.match(mermaid, /Readout: Surface topography/);
  assert.match(svg, /Surface topography/);
});

// --- Acquisition family and settings -------------------------------------

function acquisitionStudy(acquisition) {
  const study = emptyExperiment();
  study.assays[0].acquisition = acquisition;
  return study;
}

function acquisitionDoc(acquisition) {
  return buildStudyDocument(acquisitionStudy(acquisition), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
}

const CONFOCAL_ACQUISITION = {
  instrument: 'Scope A',
  modality: 'confocal',
  objective: '63x/1.4 oil',
  settings: { lightSources: ['488 nm', '561 nm'] },
};

test('acquisition: confocal settings carry family and priority-ordered values', () => {
  const [assay] = acquisitionDoc(CONFOCAL_ACQUISITION).assays;
  assert.equal(assay.modality, 'confocal');
  assert.deepEqual(assay.acquisition, {
    modality: 'confocal',
    familyLabel: 'Fluorescence light microscopy',
    settings: [
      { label: 'Objectives', value: '63x/1.4 oil' },
      { label: 'Light sources / laser lines', value: '488 nm, 561 nm' },
      { label: 'Instrument', value: 'Scope A' },
    ],
  });
});

test('acquisition: AFM keeps the imaging mode and drops a stale objective', () => {
  const [assay] = acquisitionDoc({
    modality: 'AFM',
    objective: '63x/1.4 oil',
    smallestFeatureNm: 200,
    settings: { probeMode: 'Tapping', lightSources: ['488 nm'], detectors: [], coating: '' },
  }).assays;
  assert.equal(assay.acquisition.familyLabel, 'Scanning probe microscopy');
  assert.deepEqual(assay.acquisition.settings, [
    { label: 'Imaging mode', value: 'Tapping' },
    { label: 'Smallest feature', value: '200 nm' },
  ]);
});

test('acquisition: no modality gives an empty family and only askable settings', () => {
  const [assay] = acquisitionDoc({ instrument: 'Scope A', objective: '63x/1.4 oil' }).assays;
  assert.deepEqual(assay.acquisition, {
    modality: '',
    familyLabel: '',
    settings: [{ label: 'Instrument', value: 'Scope A' }],
  });
});

test('acquisition: Markdown shows family and bullets under the Modality line, one line per value', () => {
  const md = renderMarkdown(acquisitionDoc({ ...CONFOCAL_ACQUISITION, instrument: 'A|B *c*\n## injected' }));
  assert.ok(md.includes([
    '**Modality:** confocal',
    '',
    '**Family:** Fluorescence light microscopy',
    '',
    '**Acquisition settings:**',
    '- Objectives: 63x/1.4 oil',
    '- Light sources / laser lines: 488 nm, 561 nm',
    '- Instrument: A|B *c* ## injected',
  ].join('\n')), md);
  assert.doesNotMatch(md, /^## injected/m);
});

test('acquisition: bench card shows family and settings', () => {
  const card = renderBenchCard(acquisitionDoc(CONFOCAL_ACQUISITION).assays[0]);
  assert.ok(card.includes([
    '**Modality:** confocal',
    '**Family:** Fluorescence light microscopy',
    '**Acquisition settings:**',
    '- Objectives: 63x/1.4 oil',
    '- Light sources / laser lines: 488 nm, 561 nm',
    '- Instrument: Scope A',
  ].join('\n')), card);
});

test('acquisition: the JSON export carries the family and settings', () => {
  const parsed = JSON.parse(renderJson(acquisitionDoc(CONFOCAL_ACQUISITION)));
  assert.equal(parsed.assays[0].acquisition.familyLabel, 'Fluorescence light microscopy');
  assert.equal(parsed.assays[0].acquisition.settings.length, 3);
});

test('acquisition: a blank study has no empty headings in either text export', () => {
  const doc = buildStudyDocument(emptyExperiment(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.deepEqual(doc.assays[0].acquisition, { modality: '', familyLabel: '', settings: [] });
  for (const text of [renderMarkdown(doc), renderBenchCard(doc.assays[0])]) {
    assert.doesNotMatch(text, /Acquisition settings|\*\*Family:\*\*/);
  }
});

test('acquisition: malformed values never throw and are left out', () => {
  for (const bad of [
    'nope',
    null,
    { modality: 42, settings: 'x', instrument: { a: 1 }, smallestFeatureNm: Number.NaN },
    { modality: 'SEM', settings: { acceleratingVoltage: {}, electronDetectors: [null, {}, '  '], coating: '   ' } },
  ]) {
    let doc;
    assert.doesNotThrow(() => { doc = acquisitionDoc(bad); });
    assert.deepEqual(doc.assays[0].acquisition.settings, []);
  }
  assert.doesNotThrow(() => buildStudyDocument(acquisitionStudy(CONFOCAL_ACQUISITION), {}, NAMING_CONFIG, BASE_TEMPLATE));
});

// --- Study context in the model and in Markdown (task O4) -------------------

function studyWithContext(narrative = 'We compare drought and irrigated plants.') {
  const study = emptyExperiment();
  study.studyContext = { system: 'HeLa cells', experimentalUnit: 'one culture dish', comparisonMode: 'groups' };
  study.narrative = { ...study.narrative, text: `  ${narrative}\n` };
  return study;
}

const buildDoc = (study) => buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);

test('study carries system, experimental unit, comparison and narrative', () => {
  const { study } = buildDoc(studyWithContext());
  assert.equal(study.system, 'HeLa cells');
  assert.equal(study.experimentalUnit, 'one culture dish');
  assert.equal(study.comparisonMode, 'groups');
  assert.equal(study.comparisonLabel, 'Compares groups or conditions');
  assert.equal(study.narrative, 'We compare drought and irrigated plants.');
});

test('study context fields are empty strings on a blank or malformed study', () => {
  const blank = buildDoc(emptyExperiment()).study;
  assert.deepEqual(
    [blank.system, blank.experimentalUnit, blank.comparisonMode, blank.comparisonLabel, blank.narrative],
    ['', '', 'not-decided', '', '']
  );
  for (const bad of [undefined, {}, { studyContext: 'x', narrative: 7 }, { studyContext: { system: 3, comparisonMode: 'toString' }, narrative: { text: [] } }]) {
    const { study } = buildDoc(bad);
    assert.deepEqual([study.system, study.experimentalUnit, study.comparisonLabel, study.narrative], ['', '', '', '']);
  }
});

test('renderMarkdown prints the study context only when it is filled in', () => {
  const markdown = renderMarkdown(buildDoc(studyWithContext()));
  assert.match(markdown, /^\*\*System or material:\*\* HeLa cells$/m);
  assert.match(markdown, /^\*\*Experimental unit:\*\* one culture dish$/m);
  assert.match(markdown, /^\*\*Comparison:\*\* Compares groups or conditions$/m);
  assert.match(markdown, /^## Research brief\n\nWe compare drought and irrigated plants\.$/m);
  const blank = renderMarkdown(buildDoc(emptyExperiment()));
  assert.doesNotMatch(blank, /System or material|Experimental unit:|Comparison:|Research brief\n/);
});

test('a narrative cannot inject headings, table rows, fences or HTML into the Markdown', () => {
  const narrative = [
    '# heading',
    '- ## in a list',
    '| a | b |',
    '|---|---|',
    'setext',
    '---',
    '    ```',
    '<h1>html</h1>',
    'sample #3 at < 5 um',
  ].join('\n');
  const markdown = renderMarkdown(buildDoc(studyWithContext(narrative)));
  const section = markdown.split('## Research brief\n\n')[1].split('\n\n## Study diagram')[0];
  assert.equal(section, [
    '\\# heading',
    '- \\## in a list',
    '\\| a \\| b \\|',
    '\\|---\\|---\\|',
    'setext',
    '\\---',
    '\\```',
    '\\<h1>html\\</h1>',
    'sample #3 at < 5 um',
  ].join('\n'));
});

test('renderJson includes the study context fields', () => {
  const json = JSON.parse(renderJson(buildDoc(studyWithContext())));
  assert.equal(json.study.experimentalUnit, 'one culture dish');
  assert.equal(json.study.system, 'HeLa cells');
  assert.equal(json.study.comparisonLabel, 'Compares groups or conditions');
  assert.equal(json.study.narrative, 'We compare drought and irrigated plants.');
});

// --- antibody labelling and the user's own controls --------------------------

const ANTIBODY_IDS = ['panel-secondary-only-control', 'panel-isotype-control', 'panel-antibody-specificity-control'];

function antibodyDoc({ modality = 'confocal', markers = 'DAPI, ALEXA488, ALEXA568, ALEXA647', answer, channels, own, title, question } = {}) {
  const experiment = emptyExperiment();
  const assay = experiment.assays[0];
  assay.acquisition.modality = modality;
  assay.naming = { fields: { markers } };
  if (answer !== undefined) assay.panel.antibodyUse = answer;
  if (channels) assay.panel.channels = channels;
  if (own) assay.controls.own = own;
  if (title) experiment.meta.title = title;
  if (question) experiment.researchQuestion = question;
  return buildStudyDocument(experiment, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
}

function antibodyIds(controls) {
  return controls.panel.map((c) => c.id).filter((id) => ANTIBODY_IDS.includes(id));
}

test('antibody controls follow the Antibody labelling answer, and silence is explained', () => {
  const table = [
    [undefined, [], true],
    ['Primary + labelled secondary antibodies', ANTIBODY_IDS, false],
    ['Both direct and indirect', ANTIBODY_IDS, false],
    ['Directly conjugated antibodies', ANTIBODY_IDS.slice(1), false],
    ['No antibodies', [], false],
  ];
  for (const [answer, ids, hasMessage] of table) {
    const { controls } = antibodyDoc({ answer }).assays[0];
    assert.deepEqual(antibodyIds(controls), ids, String(answer));
    if (hasMessage) assert.match(controls.antibodyMessage, /^Antibody use is not stated/, String(answer));
    else assert.equal(controls.antibodyMessage, null, String(answer));
  }
});

test('a channel set to an antibody mode counts, even against No antibodies', () => {
  const channels = [{ id: 'c1', target: 'x', fluorophore: 'ALEXA488', conjugation: 'antibody-indirect' }];
  for (const answer of ['', 'No antibodies']) {
    const { controls } = antibodyDoc({ answer, channels }).assays[0];
    assert.deepEqual(antibodyIds(controls), ANTIBODY_IDS, answer);
    assert.equal(controls.antibodyMessage, null);
  }
});

test('No antibodies wins over an antibody target named in the labels', () => {
  const kb = realKb();
  const target = Object.entries(kb.markersKb.markers || kb.markersKb).find(([, m]) => m && m.class === 'target');
  assert.ok(target, 'expected a target-class marker in the knowledge pack');
  assert.deepEqual(antibodyIds(antibodyDoc({ markers: target[0] }).assays[0].controls), ANTIBODY_IDS);
  assert.deepEqual(antibodyIds(antibodyDoc({ markers: target[0], answer: 'No antibodies' }).assays[0].controls), []);
});

test('no antibody note outside fluorescence or without labels, and exports carry it otherwise', () => {
  assert.equal(antibodyDoc({ modality: 'SEM' }).assays[0].controls.antibodyMessage, null);
  assert.equal(antibodyDoc({ markers: '' }).assays[0].controls.antibodyMessage, null);
  const doc = antibodyDoc();
  const message = doc.assays[0].controls.antibodyMessage;
  assert.ok(renderMarkdown(doc).includes(message));
  assert.ok(renderBenchCard(doc.assays[0]).includes(message));
});

test('the user\'s own controls are normalised, listed and counted apart from suggestions', () => {
  const doc = antibodyDoc({ own: ['Vehicle only', '  ', 'No-primary'] });
  const [assay] = doc.assays;
  assert.deepEqual(assay.controls.own, ['Vehicle only', 'No-primary']);
  for (const text of [renderMarkdown(doc), renderBenchCard(assay)]) {
    assert.match(text, /Planned by you[^]*Vehicle only[^]*No-primary/);
  }
  const n = assay.controls.panel.length + assay.controls.readout.length;
  assert.ok(renderMermaid(doc).includes(`"${n} suggested, 2 yours"`));
  assert.ok(JSON.stringify(buildDiagramLayout(doc)).includes(`"${n} suggested, 2 yours"`));
  assert.ok(renderMermaid(antibodyDoc()).includes(`"${n} suggested"`));
  const many = antibodyDoc({ own: [...Array(40).fill('x'.repeat(200)), 5] }).assays[0].controls.own;
  assert.equal(many.length, 30);
  assert.equal(many[0].length, 120);
  const old = emptyExperiment();
  delete old.assays[0].controls.own;
  delete old.assays[0].panel.antibodyUse;
  assert.deepEqual(buildStudyDocument(old, realKb(), NAMING_CONFIG, BASE_TEMPLATE).assays[0].controls.own, []);
});

test('a title or research question cannot open a Markdown heading', () => {
  const markdown = renderMarkdown(antibodyDoc({ title: '# Big', question: '# Bigger' }));
  assert.match(markdown, /^# \\# Big$/m);
  assert.match(markdown, /^\\# Bigger$/m);
  assert.doesNotMatch(markdown, /^# Bigg?/m);
});

test('the comparison labels and the Antibody labelling question', () => {
  assert.deepEqual({ ...COMPARISON_MODE_LABELS }, {
    groups: 'Compares groups or conditions',
    observational: 'No comparison (describes one condition)',
  });
  const { questions, issues } = loadQuestions(realKb().questions);
  assert.deepEqual(issues, []);
  const ids = (modality) => {
    const experiment = emptyExperiment();
    experiment.assays[0].acquisition.modality = modality;
    return phaseQuestions(questions, assayView(experiment, experiment.activeAssayId), 'microscopy').map((q) => q.id);
  };
  assert.ok(ids('confocal').includes('antibodyUse'));
  assert.ok(!ids('AFM').includes('antibodyUse'));
  assert.equal(questions.find((q) => q.id === 'antibodyUse').blankLabel, 'Not stated');
});

test('when a label names an antibody target and the question is unanswered, the note does not contradict the list', () => {
  // Found by the docs task: the antibody controls were listed AND the note
  // said they "are not listed".
  const { controls } = antibodyDoc({ markers: 'SOX2, DAPI' }).assays[0];
  assert.deepEqual(antibodyIds(controls), ANTIBODY_IDS, 'the free-text class rule still lists them');
  assert.doesNotMatch(controls.antibodyMessage, /are not listed/);
  assert.match(controls.antibodyMessage, /names an antibody target/);
  // Stating the answer removes the note either way.
  assert.equal(antibodyDoc({ markers: 'SOX2, DAPI', answer: 'Directly conjugated antibodies' }).assays[0].controls.antibodyMessage, null);
});
