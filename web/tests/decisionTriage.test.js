import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyConformanceIssue, decisionTriage, DECISION_TIERS, nextDecisionLabel } from '../src/engine/decisionTriage.js';
import { checkConformance } from '../src/engine/conformance.js';
import { buildExperimentMap } from '../src/engine/experimentMap.js';
import { emptyExperiment } from '../src/core/schema.js';
import { NAMING_CONFIG, BASE_TEMPLATE, realKb } from './fixtures.js';

const CANONICAL_ISSUES = [
  ['design', 'groups', 'measurement-design'],
  ['design', 'factors', 'measurement-design'],
  ['design', 'biologicalReplicates', 'measurement-design'],
  ['design', 'technicalReplicates', 'measurement-design'],
  ['design', 'idScheme', 'measurement-design'],
  ['controls', 'controls', 'measurement-design'],
  ['naming', 'exptype', 'before-acquisition'],
  ['naming', 'markers', 'before-acquisition'],
  ['naming', 'magnification', 'before-acquisition'],
  ['naming', 'sample', 'later'],
  ['naming', 'notes', 'later'],
  ['incomplete', 'date', 'later'],
  ['incomplete', 'sample', 'later'],
  ['incomplete', 'modality', 'before-acquisition'],
  ['incomplete', 'exptype', 'before-acquisition'],
  ['incomplete', 'markers', 'before-acquisition'],
  ['incomplete', 'magnification', 'before-acquisition'],
  ['path', 'target_path', 'before-acquisition'],
  ['panel', 'panel', 'before-acquisition'],
  ['cross-assay', 'assays', 'study-shape'],
  ['cross-assay', 'exptype', 'before-acquisition'],
];

test('classifies every current conformance section and field class by canonical identity', () => {
  for (const [section, field, expectedTier] of CANONICAL_ISSUES) {
    const classified = classifyConformanceIssue({ section, field, message: 'same words for every row', severity: 'warning' });
    assert.equal(classified.tier, expectedTier, `${section}.${field}`);
  }

  // The message deliberately suggests a different tier. Classification must
  // stay attached to the stable producer identity, not visible wording.
  assert.equal(
    classifyConformanceIssue({ section: 'naming', field: 'sample', message: 'Panel conflict before acquisition', severity: 'error' }).tier,
    'later'
  );
});

test('combines study-context map decisions with conformance issues in fixed tier and source order', () => {
  const map = {
    decisions: [
      { id: 'research-question', field: 'researchQuestion', label: 'Research question', routeId: 'home' },
      { id: 'studyContext.system', field: 'studyContext.system', label: 'System', routeId: 'home' },
      { id: 'comparison-mode', field: 'comparisonMode', label: 'Comparison', routeId: 'home' },
      { id: 'studyContext.experimentalUnit', field: 'studyContext.experimentalUnit', label: 'Independent unit', routeId: 'home' },
      { id: 'biologicalReplicates', field: 'biologicalReplicates', label: 'Replicates', routeId: 'design', measurementId: 'assay-a' },
      { id: 'acquisition.modality', field: 'modality', label: 'Method', routeId: 'panel', measurementId: 'assay-a' },
      { id: 'naming.fields.date', field: 'date', label: 'Date', routeId: 'naming', measurementId: 'assay-a' },
    ],
  };
  const conformance = {
    assays: [{
      id: 'assay-a',
      issues: [
        { section: 'design', field: 'groups', message: 'groups', severity: 'error' },
        { section: 'panel', field: 'panel', message: 'panel', severity: 'warning' },
        { section: 'incomplete', field: 'sample', message: 'sample', severity: 'warning' },
      ],
    }],
    crossAssayIssues: [{ section: 'cross-assay', field: 'assays', message: 'assays', severity: 'error' }],
  };

  const result = decisionTriage(map, conformance);
  assert.deepEqual(result.groups.map((group) => group.tier), DECISION_TIERS);
  assert.deepEqual(result.counts, {
    'study-shape': 5,
    'measurement-design': 2,
    'before-acquisition': 2,
    later: 2,
    total: 11,
  });
  assert.deepEqual(
    result.groups.map((group) => group.items.map((item) => `${item.source}:${item.field || item.id}`)),
    [
      // Blocking (error) items lead their tier; the rest keep source order.
      ['conformance:assays', 'map:researchQuestion', 'map:studyContext.system', 'map:comparisonMode', 'map:studyContext.experimentalUnit'],
      ['conformance:groups', 'map:biologicalReplicates'],
      ['map:modality', 'conformance:panel'],
      ['map:date', 'conformance:sample'],
    ]
  );
});

test('keeps blocking severity and producer-supplied route even when the ordinary timing tier is later', () => {
  const invalidDate = { section: 'naming', field: 'date', message: 'invalid', severity: 'error', routeId: 'custom-naming-route', assayId: 'producer-assay-id' };
  const invalidPath = { section: 'path', field: 'target_path', message: 'invalid path', severity: 'fatal', route: 'custom-path-route' };
  const result = decisionTriage({}, { assays: [{ id: 'assay-a', issues: [invalidDate, invalidPath] }] });
  const later = result.groups.find((group) => group.tier === 'later').items[0];
  const beforeAcquisition = result.groups.find((group) => group.tier === 'before-acquisition').items[0];

  assert.equal(later.tier, 'later');
  assert.equal(later.severity, 'error');
  assert.equal(later.routeId, 'custom-naming-route');
  assert.equal(later.assayId, 'producer-assay-id');
  assert.equal(beforeAcquisition.tier, 'before-acquisition');
  assert.equal(beforeAcquisition.severity, 'fatal');
  assert.equal(beforeAcquisition.route, 'custom-path-route');
  assert.equal(beforeAcquisition.routeId, 'custom-path-route');
});

test('uses the raw conformance issue once instead of its source-marked map copy', () => {
  const map = {
    decisions: [{
      id: 'conformance:assay-a:naming:sample',
      source: 'conformance',
      tier: 'later',
      field: 'sample',
      message: 'map copy has deliberately different wording',
      severity: 'warning',
      routeId: 'map-route',
      measurementId: 'map-assay-id',
    }],
  };
  const conformance = {
    assays: [{
      id: 'assay-a',
      issues: [{
        section: 'naming',
        field: 'sample',
        message: 'raw conformance issue is the Review entry',
        severity: 'error',
        routeId: 'raw-route',
        assayId: 'raw-assay-id',
      }],
    }],
  };

  const items = decisionTriage(map, conformance).groups.flatMap((group) => group.items);
  assert.equal(items.length, 1, 'source-marked map copy is excluded without message-string deduplication');
  assert.deepEqual(items[0], {
    source: 'conformance',
    section: 'naming',
    field: 'sample',
    message: 'raw conformance issue is the Review entry',
    severity: 'error',
    routeId: 'raw-route',
    assayId: 'raw-assay-id',
    tier: 'later',
  });
});

test('is total, deterministic, and does not mutate map or conformance inputs', () => {
  const map = { decisions: [{ id: 'research-question', field: 'researchQuestion', routeId: 'home' }] };
  const conformance = { assays: [{ id: 'assay-a', issues: [{ section: 'incomplete', field: 'date', severity: 'warning' }] }] };
  const before = structuredClone({ map, conformance });

  const first = decisionTriage(map, conformance);
  const second = decisionTriage(map, conformance);
  assert.deepEqual(first, second);
  assert.deepEqual({ map, conformance }, before);
  assert.deepEqual(decisionTriage(null, { assays: 'not-an-array' }).counts, {
    'study-shape': 0,
    'measurement-design': 0,
    'before-acquisition': 0,
    later: 0,
    total: 0,
  });
});

// R4-04/R4-07 (C2): a duplicate conformance issue -- same measurement, same
// check, same message -- must reach Review as ONE decision row, not two.
// Keyed on the issue's own identity (assayId|section|field|message), not
// list position, since it must survive independently of WHERE the duplicate
// entered (a genuinely repeated per-assay issue, or the same issue counted
// once via assays[] and again via crossAssayIssues).
test('an exact-duplicate conformance issue for the same measurement collapses to one decision row', () => {
  const duplicateIssue = { section: 'panel', field: 'panel', message: 'ALEXA488 and FITC: emission peaks 1 nm apart', severity: 'error', assayId: 'measurement-2' };
  const conformance = {
    assays: [{ id: 'measurement-2', issues: [duplicateIssue, { ...duplicateIssue }] }],
  };
  const items = decisionTriage({}, conformance).groups.flatMap((group) => group.items);
  const matches = items.filter((item) => item.message === duplicateIssue.message);
  assert.equal(matches.length, 1, `expected exactly one row for the duplicated issue; saw ${matches.length}`);
});

// Two DIFFERENT measurements with textually IDENTICAL issue text (a common
// case: neither has answered "Imaging modality" yet) are not duplicates of
// each other -- they must both survive, distinguished by assayId.
test('the same message for two different measurements is not deduplicated away', () => {
  const conformance = {
    assays: [
      { id: 'measurement-1', issues: [{ section: 'incomplete', field: 'modality', message: 'modality is not answered yet.', severity: 'warning' }] },
      { id: 'measurement-2', issues: [{ section: 'incomplete', field: 'modality', message: 'modality is not answered yet.', severity: 'warning' }] },
    ],
  };
  const items = decisionTriage({}, conformance).groups.flatMap((group) => group.items);
  const matches = items.filter((item) => item.message === 'modality is not answered yet.');
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((item) => item.assayId).sort(), ['measurement-1', 'measurement-2']);
});

// A cross-assay issue's assayId is explicit `null` (conformance.js); it must
// dedupe against another cross-assay duplicate using that same null identity
// (the A3 red-team handoff: treat null like undefined when grouping), not
// read as an "unscoped" bucket distinct from a per-assay item lacking
// assayId altogether.
test('cross-assay duplicates (assayId: null) dedupe against each other', () => {
  const crossIssue = { section: 'cross-assay', field: 'exptype', message: 'duplicate base name', severity: 'error', assayId: null };
  const conformance = { assays: [], crossAssayIssues: [crossIssue, { ...crossIssue }] };
  const items = decisionTriage({}, conformance).groups.flatMap((group) => group.items);
  const matches = items.filter((item) => item.message === crossIssue.message);
  assert.equal(matches.length, 1);
});

// --- One fact is listed once; blockers lead --------------------------------

const allItems = (triage) => triage.groups.flatMap((group) => group.items);

function triageStudy(study) {
  const conformance = checkConformance(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const map = buildExperimentMap(study, { conformance });
  return { map, conformance, triage: decisionTriage(map, conformance) };
}

test('a measurement with no modality lists exactly one modality item, the map decision', () => {
  const { triage, conformance } = triageStudy(emptyExperiment());
  const modality = allItems(triage).filter((item) => /modality/i.test(`${item.id} ${item.field}`));
  assert.equal(modality.length, 1, JSON.stringify(modality));
  assert.equal(modality[0].source, 'map');
  // The export-check report itself is unchanged.
  assert.ok(conformance.assays[0].issues.some((i) => i.section === 'incomplete' && i.field === 'modality'));
});

test('a map decision only absorbs the placeholder of its own measurement', () => {
  const map = { decisions: [{ id: 'modality:a', measurementId: 'a', tier: 'before-acquisition' }] };
  const issue = { section: 'incomplete', field: 'modality', severity: 'warning', message: 'm' };
  const conformance = { assays: [{ id: 'a', issues: [issue] }, { id: 'b', issues: [issue] }] };
  const left = allItems(decisionTriage(map, conformance)).filter((item) => item.source === 'conformance');
  assert.deepEqual(left.map((item) => item.assayId), ['b']);
});

test('a blocking spillover error is the first item of its tier', () => {
  const study = emptyExperiment();
  study.assays[0].acquisition.modality = 'Confocal';
  study.assays[0].markers = ['ALEXA488', 'FITC'];
  study.assays[0].naming = { fields: { markers: 'ALEXA488-FITC' } };
  const { triage } = triageStudy(study);
  const group = triage.groups.find((entry) => entry.tier === 'before-acquisition');
  assert.equal(group.items[0].section, 'panel', JSON.stringify(group.items));
  assert.equal(group.items[0].severity, 'error');
});

test('the next-decision text for a check names the measurement and the issue', () => {
  const study = emptyExperiment();
  study.assays[0].label = 'Surface roughness';
  const conformance = checkConformance(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const map = buildExperimentMap(study, { conformance });
  const check = map.decisions.find((d) => d.source === 'conformance');
  const text = nextDecisionLabel(map, check);
  assert.ok(text.startsWith('Surface roughness: '), text);
  assert.ok(text.includes(check.reason), text);
  assert.ok(!/planner check/i.test(text), text);
  assert.equal(nextDecisionLabel(map, map.decisions[0]), map.decisions[0].label);
});
