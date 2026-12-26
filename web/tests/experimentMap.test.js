import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildExperimentMap } from '../src/engine/experimentMap.js';
import { designReplicatesNotApplicable } from '../src/engine/conditions.js';
import { decisionTriage } from '../src/engine/decisionTriage.js';
import { measurementStatus } from '../src/engine/measurementStatus.js';
import { buildStudyDocument } from '../src/engine/studydoc.js';
import { BASE_TEMPLATE, NAMING_CONFIG } from '../src/engine/namingConfig.js';
import { renderMarkdown } from '../src/engine/render/markdown.js';
import { renderMermaid } from '../src/engine/render/mermaid.js';
import { deriveWorkflowProgress } from '../src/engine/workflowProgress.js';
import { createDefaultStudy } from '../src/core/defaultStudy.js';
import { emptyExperiment } from '../src/core/schema.js';

function orient(study, values = {}) {
  study.researchQuestion = values.question ?? 'How does water availability affect root architecture?';
  study.studyContext = {
    system: values.system ?? 'tomato seedlings in soil',
    experimentalUnit: values.experimentalUnit ?? 'one independently grown seedling',
    comparisonMode: values.comparisonMode ?? 'groups',
  };
  return study;
}

function defineMeasurement(assay, values = {}) {
  assay.label = values.label ?? 'Root architecture';
  assay.readout = values.readout ?? 'root-architecture';
  assay.readoutText = values.readoutText ?? 'Root architecture';
  assay.specimen = {
    ...assay.specimen,
    organism: values.organism ?? 'tomato seedlings',
    sampleType: values.sampleType ?? '',
  };
  assay.design = {
    ...assay.design,
    groups: { levels: values.assayGroups ?? ['well-watered', 'drought'] },
    biologicalReplicates: Object.hasOwn(values, 'biologicalReplicates') ? values.biologicalReplicates : 4,
    technicalReplicates: Object.hasOwn(values, 'technicalReplicates') ? values.technicalReplicates : 1,
  };
  assay.acquisition = { ...assay.acquisition, modality: values.modality ?? 'root imaging' };
  return assay;
}

function decisionIds(map) {
  return map.decisions.map((item) => item.id);
}

const ROUTE_IDS = new Set(['home', 'describe', 'study', 'design', 'panel', 'naming', 'overview', 'guide']);

function assertRealRoutes(map) {
  assert.ok(map.decisions.every((item) => ROUTE_IDS.has(item.routeId)));
}

test('empty v5 study produces the fixed first-run decision order and no mutation', () => {
  const study = emptyExperiment();
  const before = structuredClone(study);
  const map = buildExperimentMap(study);

  assert.deepEqual(map.question, { value: '', state: 'missing' });
  assert.deepEqual(map.system, { value: '', state: 'missing' });
  assert.deepEqual(map.comparison, { mode: 'not-decided', groups: [], state: 'missing' });
  assert.deepEqual(map.experimentalUnit, { value: '', state: 'missing' });
  assert.equal(map.measurements.length, 1);
  assert.equal(map.measurements[0].state, 'missing');
  assert.deepEqual(map.orientation, { answered: 0, total: 5, state: 'missing' });
  assert.deepEqual(decisionIds(map), [
    'research-question',
    'system',
    'comparison-mode',
    `measurement-definition:${study.assays[0].id}`,
    'experimental-unit',
    `biological-replicates:${study.assays[0].id}`,
    `modality:${study.assays[0].id}`,
  ]);
  assert.equal(map.nextDecision.id, 'research-question');
  assert.ok(map.decisions.every((item) => item.source === undefined));
  assertRealRoutes(map);
  assert.deepEqual(study, before);
});

test('the seeded oregano example projects a fully oriented measurement map', () => {
  const study = createDefaultStudy();
  const map = buildExperimentMap(study);

  assert.equal(map.orientation.state, 'answered');
  assert.deepEqual(map.orientation, { answered: 5, total: 5, state: 'answered' });
  assert.equal(map.comparison.state, 'answered');
  assert.deepEqual(map.measurements.map((measurement) => measurement.label), [
    'Bacterial viability',
    'Macrophage cytoskeleton',
    'Intracellular ROS',
    'Scratch / migration',
  ]);
  assert.ok(map.measurements.every((measurement) => measurement.state === 'answered'));
  assert.ok(map.measurements.every((measurement) => measurement.specimenSummary));
  assertRealRoutes(map);
});

test('groups require a per-measurement group definition, while observational does not', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0], { assayGroups: [] });

  let map = buildExperimentMap(study);
  assert.deepEqual(decisionIds(map), [`measurement-groups:${study.assays[0].id}`]);

  study.studyContext.comparisonMode = 'observational';
  map = buildExperimentMap(study);
  assert.equal(map.comparison.state, 'answered');
  assert.deepEqual(decisionIds(map), []);
  assertRealRoutes(map);
});

test('skipped and provisional orientation values remain visible decisions rather than blocking navigation', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0]);
  study.studyContext.system = '';
  study.studyContext.experimentalUnit = '';
  study.provenance.skipped = ['system', 'experimental-unit'];
  study.provenance.slots.researchQuestion = { tag: 'llm', detail: 'drafted from prose' };

  const map = buildExperimentMap(study);
  assert.equal(map.question.state, 'provisional');
  assert.equal(map.system.state, 'provisional');
  assert.equal(map.experimentalUnit.state, 'provisional');
  assert.equal(map.orientation.state, 'provisional');
  assert.deepEqual(decisionIds(map).slice(0, 3), ['research-question', 'system', 'experimental-unit']);
  assert.equal(map.nextDecision.routeId, 'home');
  assertRealRoutes(map);
});

test('a provisional comparison mode stays provisional even when group labels exist', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0]);
  study.provenance.slots['studyContext.comparisonMode'] = { tag: 'llm_freetext', detail: 'drafted' };

  const map = buildExperimentMap(study);
  assert.equal(map.comparison.state, 'provisional');
  assert.equal(map.nextDecision.id, 'comparison-mode');
  assertRealRoutes(map);
});

test('multiple measurements preserve their distinct readiness and use stable ids, not array indices', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0], { label: 'Soil respiration', organism: '', sampleType: 'soil cores' });
  const incomplete = structuredClone(study.assays[0]);
  incomplete.id = 'surface-42';
  defineMeasurement(incomplete, {
    label: 'Surface roughness',
    readout: '',
    readoutText: '',
    organism: '',
    sampleType: 'coated metal coupons',
    biologicalReplicates: null,
    modality: '',
  });
  study.assays.push(incomplete);
  study.activeAssayId = incomplete.id;

  const map = buildExperimentMap(study);
  assert.equal(map.measurements[0].state, 'answered');
  assert.equal(map.measurements[1].state, 'missing');
  assert.equal(map.measurements[0].specimenSummary, 'soil cores');
  assert.equal(map.measurements[1].specimenSummary, 'coated metal coupons');
  assert.deepEqual(decisionIds(map), [
    'measurement-definition:surface-42',
    'biological-replicates:surface-42',
    'modality:surface-42',
  ]);
  assert.ok(map.decisions.every((item) => item.measurementId !== '1'));
  assert.deepEqual(
    map.decisions.filter((item) => item.measurementId).map((item) => item.measurementId),
    ['surface-42', 'surface-42', 'surface-42']
  );
  assertRealRoutes(map);
});

test('missing biological replicates and modality follow design then acquisition after orientation', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0], { biologicalReplicates: null, modality: '' });
  const map = buildExperimentMap(study);

  assert.deepEqual(decisionIds(map), [
    `biological-replicates:${study.assays[0].id}`,
    `modality:${study.assays[0].id}`,
  ]);
  assert.deepEqual(map.decisions.map((item) => item.routeId), ['design', 'panel']);
  assertRealRoutes(map);
});

test('conformance issues are appended in fixed tier order and stale measurement reports are ignored', () => {
  const study = orient(emptyExperiment());
  defineMeasurement(study.assays[0]);
  const map = buildExperimentMap(study, {
    conformance: {
      assays: [
        {
          id: 'deleted-assay',
          issues: [{ section: 'panel', field: 'channels', message: 'A stale report must not route to a deleted measurement.' }],
        },
        {
          id: study.assays[0].id,
          issues: [
            { section: 'incomplete', field: 'date', message: 'Date is still a placeholder.' },
            { section: 'design', field: 'biologicalReplicates', message: 'Replicates need review.' },
            { section: 'path', field: 'target', message: 'Target path is invalid.' },
          ],
        },
      ],
      crossAssayIssues: [{ section: 'naming', field: 'sample', message: 'Study names collide.' }],
    },
  });

  assert.deepEqual(map.decisions.map((item) => [item.tier, item.routeId, item.measurementId ?? null]), [
    ['measurement-design', 'design', study.assays[0].id],
    ['before-acquisition', 'naming', study.assays[0].id],
    ['later', 'naming', study.assays[0].id],
    ['later', 'naming', null],
  ]);
  assert.ok(map.decisions.every((item) => item.source === 'conformance'));
  assert.ok(!map.decisions.some((item) => item.measurementId === 'deleted-assay'));
  assert.ok(!map.decisions.some((item) => item.id.includes('conformance:study:0:0')), 'a stale report cannot turn into a routeable study-level decision');
  assertRealRoutes(map);
});

test('TOTAL: malformed study and optional inputs never throw, are deterministic, and do not mutate input', () => {
  const malformed = {
    studyContext: { system: 7, comparisonMode: 'not-a-mode' },
    groupVocabulary: { levels: [' ', 42] },
    assays: [{ id: 'dup', label: 4 }, { id: 'dup', label: 'duplicate' }, null],
    activeAssayId: 'missing',
    provenance: { slots: null, skipped: 'not-an-array' },
  };
  const before = structuredClone(malformed);
  assert.doesNotThrow(() => buildExperimentMap(malformed, { conformance: { assays: 'bad' }, workflow: null }));
  assert.deepEqual(buildExperimentMap(malformed), buildExperimentMap(malformed));
  assert.deepEqual(malformed, before);
  const map = buildExperimentMap(malformed);
  assert.equal(map.measurements.length, 1);
  assert.ok(map.decisions.every((item) => item.measurementId !== 'missing'));
  assertRealRoutes(map);
});

// --- 'Replicates do not apply' as a recorded answer (T7) --------------------

function semStudy(design = {}) {
  const study = orient(createDefaultStudy());
  const assay = study.assays[0];
  defineMeasurement(assay, { modality: 'SEM', biologicalReplicates: null, technicalReplicates: null });
  Object.assign(assay.design, design);
  study.activeAssayId = assay.id;
  return study;
}

function replicateDecision(study) {
  const id = study.assays[0].id;
  return buildExperimentMap(study).decisions.find((item) => item.id === `biological-replicates:${id}`);
}

function planStatus(study) {
  const map = buildExperimentMap(study);
  return measurementStatus(map.measurements[0], { decisions: decisionTriage(map) }).plan;
}

test('flag true with blank replicates answers the decision; false or missing does not', () => {
  const flagged = semStudy({ replicatesNotApplicable: true });
  const unflagged = semStudy({ replicatesNotApplicable: false });
  const oldSave = semStudy();
  delete oldSave.assays[0].design.replicatesNotApplicable;

  assert.equal(replicateDecision(flagged), undefined);
  assert.notEqual(planStatus(flagged), 'needs-decision');
  for (const study of [unflagged, oldSave]) {
    assert.equal(replicateDecision(study).state, 'missing');
    assert.equal(planStatus(study), 'needs-decision');
  }
});

test('flag true clears a "Decide later" provisional decision too', () => {
  const study = semStudy({ replicatesNotApplicable: true });
  study.provenance.skipped = [`biological-replicates:${study.assays[0].id}`];
  assert.equal(replicateDecision(study), undefined);
});

test('a typed replicate count wins over the flag', () => {
  for (const counts of [{ biologicalReplicates: 3 }, { technicalReplicates: 2 }]) {
    const flagged = buildExperimentMap(semStudy({ replicatesNotApplicable: true, ...counts }));
    const plain = buildExperimentMap(semStudy({ replicatesNotApplicable: false, ...counts }));
    assert.deepEqual(flagged.decisions.map((d) => [d.id.split(':')[0], d.state]), plain.decisions.map((d) => [d.id.split(':')[0], d.state]));
    assert.equal(flagged.measurements[0].replicatesNotApplicable, undefined);
  }
});

test('unsetting the flag re-opens the decision (lesson 37)', () => {
  const study = semStudy({ replicatesNotApplicable: true });
  assert.equal(replicateDecision(study), undefined);
  study.assays[0].design.replicatesNotApplicable = false;
  assert.equal(replicateDecision(study).state, 'missing');
});

test('designReplicatesNotApplicable requires the flag and both counts blank', () => {
  const yes = (design) => designReplicatesNotApplicable(design);
  assert.equal(yes({ replicatesNotApplicable: true }), true);
  assert.equal(yes({ replicatesNotApplicable: true, biologicalReplicates: null, technicalReplicates: '' }), true);
  assert.equal(yes({ replicatesNotApplicable: true, biologicalReplicates: 0 }), false);
  assert.equal(yes({ replicatesNotApplicable: true, technicalReplicates: 2 }), false);
  assert.equal(yes({ replicatesNotApplicable: 'true' }), false);
  assert.equal(yes({}), false);
  assert.equal(yes(undefined), false);
});

test('the map measurement, study document, exports and design progress agree on "not applicable"', () => {
  const flagged = semStudy({ replicatesNotApplicable: true });
  const plain = semStudy({ replicatesNotApplicable: false });
  assert.equal(buildExperimentMap(flagged).measurements[0].replicatesNotApplicable, true);

  const flaggedDoc = buildStudyDocument(flagged, {}, NAMING_CONFIG, BASE_TEMPLATE);
  const plainDoc = buildStudyDocument(plain, {}, NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(flaggedDoc.assays[0].design.replicatesNotApplicable, true);
  assert.equal('replicatesNotApplicable' in plainDoc.assays[0].design, false);
  for (const render of [renderMarkdown, renderMermaid]) {
    assert.match(render(flaggedDoc), /replicates(:\*\*)?:? not applicable/i);
    assert.doesNotMatch(render(plainDoc), /not applicable/i);
  }

  const bare = emptyExperiment();
  const designStepState = (study) => deriveWorkflowProgress(study).assays[0].steps.design.state;
  assert.equal(designStepState(bare), 'not-started');
  bare.assays[0].design.replicatesNotApplicable = true;
  assert.equal(designStepState(bare), 'complete');
});

// --- A comparison needs two conditions; a replicate count must be valid (L2) ---

function designMap(design = {}, mode = 'groups', skipped = []) {
  const study = orient(emptyExperiment(), { comparisonMode: mode });
  defineMeasurement(study.assays[0], { assayGroups: [], biologicalReplicates: 3 });
  Object.assign(study.assays[0].design, { factors: [] }, design);
  const id = study.assays[0].id;
  study.provenance.skipped = skipped.map((prefix) => `${prefix}:${id}`);
  const map = buildExperimentMap(study);
  return {
    study,
    map,
    groups: map.decisions.find((item) => item.id === `measurement-groups:${id}`),
    bio: map.decisions.find((item) => item.id === `biological-replicates:${id}`),
  };
}

test('groups mode: one condition asks for a second level, two conditions are enough', () => {
  const one = designMap({ groups: { levels: ['control'] } });
  assert.equal(one.groups.label, 'Add a second group or factor level for Root architecture');
  assert.equal(one.groups.reason, 'A comparison needs at least two conditions.');
  assert.equal(one.groups.state, 'missing');
  assert.equal(measurementStatus(one.map.measurements[0], { decisions: decisionTriage(one.map) }).plan, 'needs-decision');
  assert.equal(designMap({ groups: { levels: ['control', 'drug'] } }).groups, undefined);
});

test('groups mode: factor levels count towards the conditions', () => {
  assert.equal(designMap({ factors: [{ name: 'dose', levels: ['low', 'high'] }] }).groups, undefined);
  assert.equal(
    designMap({ factors: [{ name: 'dose', levels: ['low', 'high'] }, { name: 'time', levels: [] }] }).groups,
    undefined
  );
  assert.equal(designMap({ groups: { levels: ['ct'] }, factors: [{ name: 'time', levels: [1, 24] }] }).groups, undefined);
  const single = designMap({ factors: [{ name: 'dose', levels: ['low'] }] });
  assert.equal(single.groups.label, 'Add a second group or factor level for Root architecture');
});

test('nothing entered keeps the old wording; observational and not-decided are unchanged', () => {
  const none = designMap({ factors: [{ name: 'dose', levels: [] }] });
  assert.equal(none.groups.label, 'Define groups or factors for Root architecture');
  assert.equal(none.groups.reason, 'This measurement needs its own design definition.');
  for (const mode of ['observational', 'not-decided']) {
    assert.equal(designMap({}, mode).groups, undefined);
    assert.equal(designMap({ groups: { levels: ['ct'] } }, mode).groups, undefined);
  }
});

test('"Decide later" on the groups decision stays provisional', () => {
  assert.equal(designMap({}, 'groups', ['measurement-groups']).groups.state, 'provisional');
  assert.equal(designMap({ groups: { levels: ['ct'] } }, 'groups', ['measurement-groups']).groups.state, 'provisional');
});

test('drafted factor levels leave the groups decision provisional', () => {
  const { study } = designMap({ factors: [{ name: 'dose', levels: ['low', 'high'] }] });
  const id = study.assays[0].id;
  study.provenance.slots[`assay:${id}.design.factors`] = { tag: 'llm_freetext', detail: 'drafted' };
  const decision = buildExperimentMap(study).decisions.find((item) => item.id === `measurement-groups:${id}`);
  assert.equal(decision.state, 'provisional');
});

test('an invalid replicate count keeps the decision open as a fix', () => {
  const groups = { levels: ['ct', 'drug'] };
  for (const biologicalReplicates of [0, -1, 2.5, 'three', 100]) {
    for (const skipped of [[], ['biological-replicates']]) {
      const { bio } = designMap({ groups, biologicalReplicates }, 'groups', skipped);
      assert.equal(bio.label, 'Fix the biological replicate count for Root architecture', String(biologicalReplicates));
      assert.equal(bio.reason, 'Enter a whole number of independent replicates, or mark replicates as not applicable.');
      assert.equal(bio.state, 'missing');
    }
  }
  assert.equal(designMap({ groups, biologicalReplicates: 3 }).bio, undefined);
  assert.equal(
    designMap({ groups, biologicalReplicates: null, technicalReplicates: null, replicatesNotApplicable: true }).bio,
    undefined
  );
});

test('the comparison-mode decision asks about groups or one condition', () => {
  const map = buildExperimentMap(emptyExperiment());
  assert.equal(
    map.decisions.find((item) => item.id === 'comparison-mode').reason,
    'Say whether this study compares groups or describes one condition.'
  );
});

test('an item that can be assigned later is never the next decision', () => {
  // Found in review: with every decision made and the export checks passing,
  // the header still read "Next decision: … date is not answered yet".
  const later = (field) => ({ field, section: 'incomplete', severity: 'warning', deferrable: true, message: `${field} is not answered yet` });
  const study = {
    researchQuestion: 'Q',
    studyContext: { system: 'S', experimentalUnit: 'one dish', comparisonMode: 'observational' },
    assays: [{ id: 'a1', label: 'M', readoutText: 'Size / shape', design: { biologicalReplicates: 3 }, acquisition: { modality: 'AFM' } }],
    provenance: { slots: {}, skipped: [] },
  };
  const onlyLater = buildExperimentMap(study, { conformance: { assays: [{ id: 'a1', issues: [later('date'), later('sample')] }] } });
  assert.equal(onlyLater.nextDecision, null);
  assert.equal(onlyLater.decisions.length, 2, 'the two items are still listed');

  const withOpen = buildExperimentMap(study, {
    conformance: { assays: [{ id: 'a1', issues: [later('date'), { field: 'exptype', section: 'incomplete', severity: 'warning', message: 'exptype is not answered yet' }] }] },
  });
  assert.match(withOpen.nextDecision.reason || withOpen.nextDecision.label, /exptype/);
});
