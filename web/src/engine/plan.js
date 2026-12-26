// The planned-filename list: the ONE place a design + naming fields become
// the concrete set of filenames. Pure module: no DOM, no store.
//
// Why this exists as its own module rather than living in either UI step:
// the Design step and the Name builder both have to answer "what will these
// files be called", and two independent implementations of that question is
// exactly the defect class this repo has already shipped once (a display
// column and an embedded filename token disagreeing about the SAME value --
// see docs/cma-lessons.md lesson 49). Both steps import from here.
//
// `config` is passed IN rather than imported so this module stays in the
// engine layer: engine must never import from ui/.

import {
  buildGroupLabel,
  buildSampleId,
  conditionIdentityLabel,
  conditionUnitKey,
  expandConditions,
  formatReplicateToken,
  normalizeUnitIds,
} from './conditions.js';
import {
  finalizeFields,
  normalizeFields,
  normalizeMagnificationToken,
  renderName,
  sanitizationLossIssue,
  sanitizationLossIssues,
} from './naming.js';
import { namingConfigForView } from './namingConfig.js';
import { techniqueUsesObjective } from '../core/technique.js';
import { assayView } from '../core/assay.js';

// The extension every planned name inherits. The planner names files that do
// not exist yet (this app plans, it does not rename -- Micronaut Classic owns
// renaming), so there is no source file to take a suffix from; '.tif' is the
// default finalizeFields would land on anyway for a name with no extension.
const PLAN_SOURCE_NAME = 'experiment.tif';

// The one chosen objective, or '' when there are none or several. Studies
// saved before objectives became a list hold a single string.
function soleObjective(stored) {
  const chosen = (Array.isArray(stored) ? stored : [stored]).filter(
    (item) => typeof item === 'string' && item.trim() !== '',
  );
  return chosen.length === 1 ? chosen[0] : '';
}

/**
 * The naming fields to actually render with, after filling gaps from the
 * rest of the experiment.
 *
 * The interview collects modality as `acquisition.modality`, but the filename
 * template's {modality} token reads `naming.fields.modality` -- different
 * paths, so answering the modality question would otherwise leave the
 * filename showing 'UNKNOWN' for something the user has already stated.
 *
 * This is a READ-time fallback, never a write: an explicit naming field
 * always wins, and nothing is copied into the store, so the provenance gate
 * (core/provenance.js) is neither consulted nor bypassed. A user who
 * deliberately types a different modality into the Name builder keeps it.
 *
 * Magnification works the same way: a blank box takes the chosen objective
 * ('63x/1.4 oil' -> 'X63') when exactly one is chosen, and a typed value that can be normalised
 * ('20000x') is rendered in its filename form. Anything else stays as typed,
 * so validation still reports it.
 */
export function effectiveNamingFields(experiment) {
  const naming = (experiment && experiment.naming) || {};
  const fields = { ...(naming.fields || {}) };
  const acquisition = (experiment && experiment.acquisition) || {};
  if (!fields.modality && acquisition.modality) {
    fields.modality = acquisition.modality;
  }
  // The objective names the file only for a technique that asks for one;
  // a value left over from an earlier modality is ignored (never deleted).
  const objective = techniqueUsesObjective(acquisition) ? soleObjective(acquisition.objective) : '';
  const magnification = normalizeMagnificationToken(fields.magnification || objective);
  if (magnification) {
    fields.magnification = magnification;
  }
  return fields;
}

// Two rows of one measurement with the same finished filename overwrite each
// other. One issue per such filename, attached to every row that has it.
// Rows typed identically are left to conditions.js's conditionIssues.
function attachFilenameCollisions(entries) {
  const byFilename = new Map();
  for (const entry of entries) {
    if (!entry.filename) continue;
    if (!byFilename.has(entry.filename)) byFilename.set(entry.filename, []);
    byFilename.get(entry.filename).push(entry);
  }
  const typed = ({ row }) => JSON.stringify([conditionIdentityLabel(row), row.bioRep, row.techRep]);
  const label = ({ row }) => conditionIdentityLabel(row) || '(no condition)';
  for (const [filename, sharing] of byFilename) {
    const first = sharing[0];
    const other = sharing.find((entry) => typed(entry) !== typed(first));
    if (!other) continue;
    const issue = {
      field: 'factors',
      severity: 'error',
      section: 'design',
      message: `Rows "${label(first)}" and "${label(other)}" would both be saved as ${filename}. Rename one so the filenames differ.`,
    };
    for (const entry of sharing) entry.issues.push(issue);
  }
  return entries;
}

/**
 * Expand an experiment into its full ordered list of planned filenames.
 *
 * Returns one entry per condition row:
 *   { row, groupLabel, filename, issues }            on success
 *   { row, groupLabel: '', filename: null, error }  if the id scheme is broken
 *
 * `issues` is that row's sanitization-loss issues (naming.js's
 * sanitizationLossIssues, computed against the SAME raw fields -- including
 * this row's own group/factor label -- that produced `filename`) -- e.g. a
 * group level written in a non-Latin script, which would otherwise vanish
 * into `filename`'s 'UNSPECIFIED' placeholder with no visible explanation
 * anywhere (V4-N1). This is the one place group/factor levels ever reach
 * naming.js, so it is also the one place that can attach a named issue for
 * them; ui/steps/design.js renders `issues` per row and
 * engine/conformance.js folds them into the study report. `issues` also
 * carries the row's filename collision, if any (marked section: 'design').
 *
 * A unit with an ID in design.unitIds uses it as its {sample} token; every
 * other row uses the measurement's own sample ID.
 *
 * A design axis OVERRIDES the corresponding manually-typed naming field, but
 * only where the design actually has an opinion. That asymmetry is the whole
 * point: with a design, the group/replicate columns come from the design and
 * vary per row; with NO design (zero groups, zero factors, no replicates),
 * expandConditions still yields exactly one row and every token falls through
 * to whatever the Name builder's own boxes hold. So the same function serves
 * both the full workflow and the standalone one-off name, with no separate
 * code path to keep in sync.
 */
export function planFilenames(experiment, config) {
  const design = (experiment && experiment.design) || {};
  const namingFields = effectiveNamingFields(experiment);
  const unitIds = normalizeUnitIds(design.unitIds);

  const entries = expandConditions(design).map((row) => {
    let groupLabel;
    try {
      groupLabel = design.idScheme
        ? buildSampleId(row, design.idScheme)
        : buildGroupLabel(row, design);
    } catch (err) {
      // A malformed id scheme is already reported by conditionIssues; surface
      // it per-row too rather than throwing, so one bad scheme cannot blank
      // the entire table.
      return { row, groupLabel: '', filename: null, error: err.message };
    }

    const raw = { ...namingFields };
    const unitKey = conditionUnitKey(row);
    const unitId = Object.hasOwn(unitIds, unitKey) ? unitIds[unitKey] : '';
    if (unitId) raw.sample = unitId;
    if (groupLabel) raw.group = groupLabel;
    if (row.bioRep !== null && row.bioRep !== undefined) {
      raw.biorep = formatReplicateToken('B', row.bioRep);
    }
    if (row.techRep !== null && row.techRep !== undefined) {
      raw.techrep = formatReplicateToken('T', row.techRep);
    }

    const finalized = finalizeFields(PLAN_SOURCE_NAME, raw, config);

    // Sanitization-loss issues (V4-N1): checked against `namingFields`
    // directly for every axis EXCEPT group/factor levels. Those must be
    // checked against the RAW per-axis values (row.group, each
    // row.factorLevels entry) instead of raw.group/groupLabel -- by the time
    // groupLabel exists, conditions.js's buildGroupLabel has already run
    // each segment through its OWN sanitizeToken call and joined them, so
    // the very information a loss issue needs to name (e.g. '对照组') is
    // already gone. This is the exact producer->consumer gap V4-N1 names:
    // finalizeFields never sees a group/factor level's true raw text unless
    // it is checked here, before buildGroupLabel/buildSampleId run.
    //
    // Every axis that feeds the single 'group' filename token is uppercased
    // together with it (config.uppercaseFields includes 'group'), so each
    // axis is checked AS IF it carried that casing rule too -- while keeping
    // its own field name (e.g. 'genotype', not 'group') so the rendered
    // issue can say which value is the problem.
    const lossFields = { ...namingFields };
    if (unitId) lossFields.sample = unitId;
    const axisIssues = [];
    if (groupLabel) {
      delete lossFields.group;
      const groupUppercase = (config.uppercaseFields || []).includes('group');
      const axisEntries = [];
      if (row.group !== null && row.group !== undefined) axisEntries.push(['group', row.group]);
      for (const [factorName, level] of Object.entries(row.factorLevels || {})) {
        axisEntries.push([factorName, level]);
      }
      for (const [axisField, axisValue] of axisEntries) {
        const axisConfig =
          groupUppercase && !(config.uppercaseFields || []).includes(axisField)
            ? { ...config, uppercaseFields: [...config.uppercaseFields, axisField] }
            : config;
        // Without an id scheme, buildGroupLabel drops a level's spaces.
        axisIssues.push(
          ...sanitizationLossIssue(axisField, axisValue, axisConfig, { joinSpaces: !design.idScheme })
        );
      }
    }

    return {
      row,
      // Displayed through the SAME casing authority the filename goes
      // through, so a row's group column can never disagree with the token
      // embedded in its own filename (lesson 49).
      groupLabel: groupLabel ? normalizeFields({ group: groupLabel }, config).group : '',
      filename: renderName(finalized, config),
      issues: [...sanitizationLossIssues(lossFields, config), ...axisIssues],
    };
  });
  return attachFilenameCollisions(entries);
}

// A fat-fingered "Add assay" click cannot hang the browser building an
// unbounded switcher/list -- mirrors conditions.js's MAX_CONDITION_ROWS
// discipline. Not a realistic ceiling; a real study has single-digit to
// low-tens of assays.
export const MAX_STUDY_ROWS = 50;

/**
 * Detect filename collisions ACROSS assays: two assays whose base name
 * (date/modality/exptype/markers/magnification) renders identically would
 * silently overwrite each other's files on disk, even though conditionIssues
 * (which only ever sees ONE assay, via assayView) structurally cannot catch
 * this -- see docs/plans/planner-web-assay-tier.md, Decision 4.
 *
 * Takes the RAW experiment (not an assayView), since cross-assay comparison
 * is the one thing that view deliberately cannot do -- and `baseTemplate`
 * as a parameter for the same reason `config` already is (see this file's
 * header): BASE_TEMPLATE lives in ui/steps/naming.js, and engine/ must never
 * import from ui/.
 *
 * This also organically covers "exptype is required once assays.length > 1"
 * (also Decision 4) without a separate rule: two assays that both leave
 * exptype blank both render the SAME 'UNKNOWN' base name and collide exactly
 * like two assays that typed the same value would.
 *
 * Never throws; a malformed experiment degrades to "as many issues as can be
 * determined," matching conditions.js's conditionIssues discipline.
 */
export function studyNameIssues(experiment, config, baseTemplate) {
  const assays = experiment && Array.isArray(experiment.assays) ? experiment.assays : [];
  const issues = [];

  if (assays.length > MAX_STUDY_ROWS) {
    issues.push({
      field: 'assays',
      message: `Study has ${assays.length} assays, exceeding the cap of ${MAX_STUDY_ROWS}.`,
      severity: 'error',
    });
  }

  // A collision needs at least two assays to compare; with zero or one,
  // there is nothing to collide WITH.
  if (assays.length <= 1) return issues;

  const baseConfig = { ...config, template: baseTemplate };
  const byBaseName = new Map(); // base name -> [assay labels]
  assays.forEach((assay, index) => {
    const view = assayView(experiment, assay.id);
    const viewConfig = namingConfigForView(view, config);
    const finalized = finalizeFields(PLAN_SOURCE_NAME, effectiveNamingFields(view), viewConfig);
    const base = renderName(finalized, baseConfig);
    // Same fallback every other assay-list surface uses (ui/shell.js's
    // switcher, ui/steps/study.js's list): a raw shortId would be
    // technically correct but unreadable in an issue message meant for a
    // person, not a debugger.
    const label = (assay && assay.label) || `Measurement ${index + 1}`;
    if (!byBaseName.has(base)) byBaseName.set(base, []);
    byBaseName.get(base).push(label);
  });

  for (const [base, labels] of byBaseName) {
    if (labels.length > 1) {
      issues.push({
        field: 'exptype',
        message: `Measurements ${labels.join(', ')} all produce the identical base name '${base}' -- give them different experiment types, or every file in one will overwrite the other.`,
        severity: 'error',
      });
    }
  }

  return issues;
}
