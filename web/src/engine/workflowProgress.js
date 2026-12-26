// Pure workflow-progress projection. This module owns the small, stable
// vocabulary of progress states used by the shell; it does not own routing or
// decide whether a warning is safe. Conformance is the single source of
// readiness/placeholder severity and is passed in as an already-computed
// report.

import { assayView } from '../core/assay.js';
import { conditionIssues, designReplicatesNotApplicable } from './conditions.js';
import { decisionTriage } from './decisionTriage.js';
import { buildExperimentMap, designConditionCount } from './experimentMap.js';
import { phaseQuestions } from './interview.js';
import { measurementStatus } from './measurementStatus.js';

// Nouns, not steps. The nav used to list seven workspaces in a fixed order,
// which read as a seven-part exam a researcher could be failing at any moment.
// It now names three things a study HAS -- its shape, its measurements, and a
// review of both -- and the per-measurement work (samples & design,
// acquisition, data plan) lives inside whichever measurement you opened.
//
// The `microscopy`, `design` and `naming` workflow ids are retired from the
// visible workflow but remain valid route ids for hash compatibility; see
// core/router.js's ROUTE_ALIASES.
export const PRIMARY_WORKFLOW = Object.freeze([
  Object.freeze({ id: 'home', label: 'Study map' }),
  Object.freeze({ id: 'describe', label: 'Research brief' }),
  Object.freeze({ id: 'study', label: 'Measurements' }),
  Object.freeze({ id: 'measurement', label: 'Measurement' }),
  Object.freeze({ id: 'overview', label: 'Review' }),
]);

// Guide remains reachable but deliberately does not make the progress bar
// look incomplete: it is reference material, not a required workflow stage.
export const OPTIONAL_WORKFLOW = Object.freeze([
  Object.freeze({ id: 'guide', label: 'Guide' }),
]);

// The example walkthrough (engine/guidedExample.js) maps PRIMARY_WORKFLOW
// one-to-one into its steps, so PRIMARY_WORKFLOW.length IS the walkthrough's
// step count. Exporting it here (rather than leaving each consumer to count
// or, worse, hard-code it) keeps copy like guide.js's "n-step walkthrough"
// wording tied to the one place the shape can change (see docs/plans
// app-review-2026-09-11.md R2-01/R5-03: that copy drifted to a stale
// "seven-step" after this list was cut down to five).
export const WALKTHROUGH_STEP_COUNT = PRIMARY_WORKFLOW.length;

const SMALL_NUMBER_WORDS = Object.freeze({
  1: 'one',
  2: 'two',
  3: 'three',
  4: 'four',
  5: 'five',
  6: 'six',
  7: 'seven',
  8: 'eight',
  9: 'nine',
  10: 'ten',
});

/**
 * English "n-step" description of the walkthrough's current length, e.g.
 * 'five-step' for a 5-entry PRIMARY_WORKFLOW. Falls back to the numeral for
 * counts outside the small-number word map so this never throws or renders
 * blank as the workflow shape changes.
 */
export function describeWalkthroughLength() {
  const word = SMALL_NUMBER_WORDS[WALKTHROUGH_STEP_COUNT];
  return `${word || WALKTHROUGH_STEP_COUNT}-step`;
}

function hasValue(value) {
  return value !== null && value !== undefined && (typeof value !== 'string' || value.trim() !== '');
}

// Optional questions (questions.json) never hold a phase back from 'complete'
// and are not counted; a value in one still shows the phase has been started.
function phaseProgress(questions, experiment, phase) {
  const fields = phaseQuestions(Array.isArray(questions) ? questions : [], experiment, phase);
  const required = fields.filter((field) => !field.optional);
  const total = required.length;
  const answered = required.filter((field) => field.confirmed).length;
  // An emptied multi-select stores [], which is not a value.
  const hasDraftValue = fields.some((field) =>
    Array.isArray(field.currentValue) ? field.currentValue.length > 0 : hasValue(field.currentValue),
  );

  if (total > 0 && answered === total) {
    return { state: 'complete', confirmed: answered, total };
  }
  if (answered > 0 || hasDraftValue) {
    return { state: 'in-progress', confirmed: answered, total };
  }
  return { state: 'not-started', confirmed: 0, total };
}

function designProgress(design, report) {
  const issues = conditionIssues(design || {});
  // Filename collisions reach here only through the conformance report.
  const reported = ((report && report.issues) || []).filter((issue) => issue.section === 'design');
  const groups = design && design.groups && Array.isArray(design.groups.levels) ? design.groups.levels : [];
  const factors = design && Array.isArray(design.factors) ? design.factors : [];
  const hasPlan =
    groups.length > 0 ||
    factors.length > 0 ||
    hasValue(design && design.biologicalReplicates) ||
    hasValue(design && design.technicalReplicates) ||
    designReplicatesNotApplicable(design) ||
    hasValue(design && design.idScheme);

  // conditionIssues is the existing design validator. Any issue deserves a
  // visible review state; this module never recasts issue severities.
  const issueCount = Math.max(issues.length, reported.length);
  if (issueCount > 0) return { state: 'needs-attention', issueCount };
  return { state: hasPlan ? 'complete' : 'not-started', issueCount: 0 };
}

function readinessState(readiness) {
  if (readiness === 'ready') return 'complete';
  if (readiness === 'needs-review' || readiness === 'blocked') return 'needs-attention';
  return 'not-started';
}

function orientationProgress(map) {
  const orientation = map && typeof map.orientation === 'object' ? map.orientation : {};
  const answered = Number.isInteger(orientation.answered) ? orientation.answered : 0;
  const total = Number.isInteger(orientation.total) ? orientation.total : 0;

  if (orientation.state === 'needs-attention') return 'needs-attention';
  if (orientation.state === 'answered' || (total > 0 && answered >= total)) return 'complete';
  // A skipped/provisional map answer is still an intentional orientation
  // action. Likewise, some (but not all) answered map facts make the map
  // in-progress even though its aggregate map state remains `missing`.
  if (orientation.state === 'provisional' || answered > 0) return 'in-progress';
  return 'not-started';
}

function hasAssayContent(assay) {
  if (!assay || typeof assay !== 'object') return false;
  // An assay id is schema bookkeeping, not progress. Every newly created
  // study has one empty, identified assay, so it must not turn Study into
  // "complete" before the user has entered any actual assay information.
  return Object.entries(assay).some(([key, value]) => key !== 'id' && hasContent(value));
}

function hasContent(value, seen = new WeakSet()) {
  if (value && typeof value === 'object') {
    if (seen.has(value)) return false;
    seen.add(value);
    return Object.values(value).some((child) => hasContent(child, seen));
  }
  // An unset flag (design.replicatesNotApplicable: false on every new assay)
  // is not something the user entered.
  return value !== false && hasValue(value);
}

function anyAssayHasGroups(assays) {
  return assays.some((assay) => {
    const levels = assay && assay.design && assay.design.groups && assay.design.groups.levels;
    return Array.isArray(levels) && levels.some(hasValue);
  });
}

function studyProgress(experiment, conformance, assays) {
  const hasResearchQuestion = hasValue(experiment && experiment.researchQuestion);
  const hasGroups = anyAssayHasGroups(assays);
  // An explicit observational choice makes an empty group axis intentional
  // (see core/schema.js's STUDY_COMPARISON_MODES comment), so only require
  // group levels when the study has NOT explicitly opted out of them. The
  // 'not-decided' default is deliberately left requiring groups, exactly as
  // before this gate existed.
  const comparisonMode = experiment && experiment.studyContext && experiment.studyContext.comparisonMode;
  // A study that compares groups needs a measurement with at least two
  // conditions -- group levels or factor levels -- exactly as the plan
  // decisions require (engine/experimentMap.js designConditionCount).
  const hasComparison = assays.some((assay) => designConditionCount(assay && assay.design) >= 2);
  const groupsSatisfied =
    comparisonMode === 'observational' ? true : comparisonMode === 'groups' ? hasComparison : hasGroups;
  const allAssaysHaveContent = assays.length > 0 && assays.every(hasAssayContent);
  const crossAssayIssues = Array.isArray(conformance && conformance.crossAssayIssues)
    ? conformance.crossAssayIssues
    : [];

  // Cross-assay validation belongs to conformance (and the Study screen),
  // so consume its existing output rather than rerunning studyNameIssues or
  // trying to reinterpret severities here.
  if (crossAssayIssues.length > 0) return 'needs-attention';
  if (hasResearchQuestion && groupsSatisfied && allAssaysHaveContent) return 'complete';
  if (hasResearchQuestion || hasGroups || assays.some(hasAssayContent)) return 'in-progress';
  return 'not-started';
}

function namingProgress(view, report) {
  const namingIssues = Array.isArray(report && report.issues)
    ? report.issues.filter((issue) => ['naming', 'incomplete', 'path'].includes(issue.section))
    : [];
  // 'deferrable' is conformance's own mark: the fact can be assigned later.
  const relevantIssues = namingIssues.filter((issue) => !issue.deferrable);
  if (relevantIssues.length > 0) {
    // The conformance report has already classified the issue. Its presence
    // is enough to route the user here without another severity/placeholder
    // implementation in the progress layer.
    return { state: 'needs-attention', issueCount: relevantIssues.length };
  }
  const fields = view && view.naming && view.naming.fields;
  const onlyLaterLeft = namingIssues.length > 0;
  return {
    state: onlyLaterLeft || (fields && Object.values(fields).some(hasValue)) ? 'complete' : 'not-started',
    issueCount: 0,
  };
}

function aggregate(states) {
  if (states.length === 0) return 'not-started';
  if (states.every((state) => state === 'complete')) return 'complete';
  if (states.includes('needs-attention')) return 'needs-attention';
  if (states.includes('in-progress')) return 'in-progress';
  return 'not-started';
}

function reportForAssay(conformance, assayId) {
  const reports = conformance && Array.isArray(conformance.assays) ? conformance.assays : [];
  return reports.find((report) => report && report.id === assayId) || null;
}

/**
 * Derive study and assay progress from the current experiment, an existing
 * conformance report, and the already-loaded question bank.
 *
 * The return value is deterministic and intentionally UI-neutral:
 * `{ map, primary, optional, assays, summary }`. `map` is the one Study-map
 * snapshot built for this progress projection; consumers must use its
 * decisions and nextDecision rather than recreate their ordering. `primary`
 * follows the ordered five-stage workflow; `optional` is Guide and must not
 * contribute to the summary. Per-assay `overview` consumes conformance's
 * `readiness` verbatim, and the study Overview mirrors the whole-study
 * readiness verbatim.
 *
 * This is also the one place each measurement's scoped status record is
 * computed: `decisionTriage(map, conformance)` runs exactly once here, and
 * each per-assay entry's `status` field is `measurementStatus(...)` for that
 * assay's `map.measurements` entry, given that shared triage and the same
 * conformance report. Consumers (the switcher pill, the Measurements
 * registry, the Measurement header) must read `assays[i].status` rather than
 * re-running `checkConformance` or `decisionTriage` per render.
 */
export function deriveWorkflowProgress(experiment, conformance, questions = []) {
  const exp = experiment && typeof experiment === 'object' ? experiment : {};
  const map = buildExperimentMap(exp, { conformance });
  const triage = decisionTriage(map, conformance);
  const measurementsById = new Map(
    (Array.isArray(map.measurements) ? map.measurements : []).map((measurement) => [measurement.id, measurement])
  );
  const assays = Array.isArray(exp.assays) ? exp.assays : [];
  const perAssay = assays.map((assay, index) => {
    const view = assayView(exp, assay && assay.id);
    const report = reportForAssay(conformance, assay && assay.id);
    const project = phaseProgress(questions, view, 'project');
    const microscopy = phaseProgress(questions, view, 'microscopy');
    const design = designProgress(view.design, report);
    const naming = namingProgress(view, report);
    const overview = { state: readinessState(report && report.readiness), readiness: report && report.readiness };

    // `measurement` is the composed page's own state: the three per-measurement
    // workspaces are sections of one route now, so their states aggregate into
    // one. design/microscopy/naming stay individually addressable because the
    // guided walkthrough and the per-assay tree still speak about them by name.
    const measurement = { state: aggregate([design.state, microscopy.state, naming.state]) };

    // `status` is the scoped { definition, plan, conformance } record for
    // this assay's own map measurement. An assay id absent from the map (it
    // should always be present, but this module is total) still gets
    // measurementStatus's all-lowest fallback record rather than throwing.
    const status = measurementStatus(measurementsById.get(assay && assay.id), { decisions: triage, conformance });

    return {
      id: assay && assay.id,
      label: (assay && assay.label) || `Measurement ${index + 1}`,
      readiness: report && report.readiness,
      steps: { project, design, microscopy, naming, measurement, overview },
      state: aggregate([project.state, design.state, microscopy.state, naming.state, overview.state]),
      status,
    };
  });

  const byStep = (step) => perAssay.map((assay) => assay.steps[step].state);
  const primary = [
    { ...PRIMARY_WORKFLOW[0], state: orientationProgress(map) },
    { ...PRIMARY_WORKFLOW[1], state: aggregate(byStep('project')) },
    { ...PRIMARY_WORKFLOW[2], state: studyProgress(exp, conformance, assays) },
    { ...PRIMARY_WORKFLOW[3], state: aggregate(byStep('measurement')) },
    { ...PRIMARY_WORKFLOW[4], state: readinessState(conformance && conformance.readiness), readiness: conformance && conformance.readiness },
  ];
  // A written brief is work started, whether or not any question is answered.
  if (primary[1].state === 'not-started' && hasValue(exp.narrative && exp.narrative.text)) {
    primary[1].state = 'in-progress';
  }
  const complete = primary.filter((step) => step.state === 'complete').length;

  return {
    map,
    primary,
    optional: OPTIONAL_WORKFLOW.map((step) => ({ ...step })),
    assays: perAssay,
    summary: { complete, total: primary.length, state: aggregate(primary.map((step) => step.state)) },
  };
}
