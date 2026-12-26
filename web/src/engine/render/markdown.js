// Renders a study document (engine/studydoc.js) to a Markdown string,
// embedding the mermaid diagram (render/mermaid.js) as a fenced code block.
// This is the deterministic, no-LLM textual walkthrough: idea -> pilot ->
// validate controls -> fix acquisition settings -> advanced modality, per
// assay, built entirely from the SAME model the in-app HTML view renders --
// see studydoc.js's header for why that matters.
//
// Every sentence in the output either restates a parameter the user entered
// (modality, readout, design axes) or an authored KB string (a control's
// `why`, a stage's `body`/`note`) -- nothing here is generated text.
//
// Pure module: no DOM. Takes the studydoc model plus the mermaid renderer.

import { renderMermaid } from './mermaid.js';

function heading(level, text) {
  return `${'#'.repeat(level)} ${text}`;
}

/**
 * Free text the user typed (title, research question, study context, own
 * controls): reads as
 * typed, but cannot open a heading, table, code fence or HTML block.
 * Leading indentation is dropped (four spaces would start a code block).
 */
function markdownPlainText(value) {
  return value
    .split(/\r\n|\r|\n/)
    .map((line) =>
      line
        .trimStart()
        // '#' headings and code fences, also behind quote or list markers.
        .replace(/^((?:(?:>|[*+-]\s|\d+[.)]\s)\s*)*)(#|```|~~~)/, '$1\\$2')
        // A line of only '=' or '-' turns the line above into a heading.
        .replace(/^((?:[>*+]\s*)*)([=-][=\s-]*)$/, '$1\\$2')
        // Table cells and HTML tags. Doubling keeps the user's own backslashes.
        .replace(/(\\*)(\||<(?=[A-Za-z!/?]))/g, '$1$1\\$2')
    )
    .join('\n');
}

/** The study-level context block; nothing at all for fields left empty. */
function studyContextSections(study) {
  const sections = [];
  for (const [label, value] of [
    ['System or material', study.system],
    ['Experimental unit', study.experimentalUnit],
    ['Comparison', study.comparisonLabel],
  ]) {
    if (value) sections.push(`**${label}:** ${markdownPlainText(value).replace(/\n+/g, ' ')}`);
  }
  if (study.narrative) sections.push(heading(2, 'Research brief'), markdownPlainText(study.narrative));
  return sections;
}

function bulletList(items) {
  return items.map((item) => `- ${item}`).join('\n');
}

function readoutSection(readout) {
  if (readout.state === 'known') return `**Readout:** ${readout.label}`;
  if (readout.state === 'unrecognized') return `**Readout:** ${readout.text}`;
  return '**Readout:** not answered yet.';
}

/** Family and settings blocks for one measurement; none when there is nothing to show. */
function acquisitionSections(acquisition) {
  const sections = [];
  if (!acquisition) return sections;
  if (acquisition.familyLabel) sections.push(`**Family:** ${acquisition.familyLabel}`);
  if (acquisition.settings.length > 0) {
    const bullets = bulletList(acquisition.settings.map((s) => `${s.label}: ${s.value}`));
    sections.push(`**Acquisition settings:**\n${bullets}`);
  }
  return sections;
}

function designSection(design) {
  const lines = [];
  lines.push(`**Samples & design:** ${design.conditionCount} planned condition row(s).`);
  if (design.groups.length > 0) lines.push(`- Groups (mutually exclusive): ${design.groups.join(', ')}`);
  for (const factor of design.factors) {
    lines.push(`- Crossing factor "${factor.name}": ${factor.levels.join(', ')}`);
  }
  if (design.biologicalReplicates) lines.push(`- Biological replicates: ${design.biologicalReplicates}`);
  if (design.technicalReplicates) lines.push(`- Technical replicates: ${design.technicalReplicates}`);
  if (design.replicatesNotApplicable) lines.push('- Replicates: not applicable');
  if (design.issues.length > 0) {
    lines.push('- **Samples & design issues:**');
    for (const issue of design.issues) lines.push(`  - (${issue.severity}) ${issue.field}: ${issue.message}`);
  }
  return lines.join('\n');
}

/**
 * Controls section: the three(-plus-one)-state rendering is mandatory
 * (Decision 5, docs/plans/planner-web-assay-tier.md) -- an empty list must
 * never render as silence, since silence reads as "this assay needs no
 * controls," the most dangerous false negative a controls advisor can
 * produce. `controls.readoutMessage` is the SINGLE resolved string for
 * whichever state applies (studydoc.js's readoutMessageFor) -- read here
 * verbatim rather than re-derived, so this can never disagree with
 * ui/steps/overview.js's rendering of the identical fact (an adversarial
 * pass on an earlier version of this commit found exactly that divergence).
 */
function controlsSection(controls) {
  const lines = ['**Controls:**'];
  if (controls.panel.length > 0) {
    lines.push('- Panel-derived:');
    for (const c of controls.panel) lines.push(`  - **${c.title}** -- ${c.why}`);
  } else if (controls.panelMessage) {
    lines.push(`- Panel-derived: ${controls.panelMessage}`);
  }
  if (controls.antibodyMessage) lines.push(`- ${controls.antibodyMessage}`);
  lines.push('- Readout-specific:');
  if (controls.readout.length > 0) {
    for (const c of controls.readout) lines.push(`  - **${c.title}** -- ${c.why}`);
  } else {
    lines.push(`  - ${controls.readoutMessage}`);
  }
  if (controls.own && controls.own.length > 0) {
    lines.push('- Planned by you:');
    for (const text of controls.own) lines.push(`  - ${markdownPlainText(text)}`);
  }
  return lines.join('\n');
}

/** The fixed 5-stage backbone, rendered ONCE for the whole study -- see studydoc.js's stageNotes comment for why. */
function presentationLadderText(value) {
  // `doc.ladder` retains the authored KB text verbatim for the document
  // contract.  Markdown is a human-facing output, where the orientation
  // vocabulary calls this unit of work a measurement.
  return typeof value === 'string' ? value.replace(/\bassay\b/gi, 'measurement') : '';
}

function ladderSection(ladder) {
  const lines = [];
  for (const stage of ladder) {
    lines.push(heading(3, presentationLadderText(stage.title)));
    lines.push(presentationLadderText(stage.body));
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/** Per-assay STUDY-SPECIFIC notes only -- omitted entirely when an assay has none, per studydoc.js's stageNotes. */
function stageNotesSection(stageNotes) {
  if (stageNotes.length === 0) return null;
  const lines = ['**Notes for this measurement:**'];
  for (const stage of stageNotes) {
    lines.push(`- ${stage.stageTitle}:`);
    for (const note of stage.notes) lines.push(`  - ${note}`);
  }
  return lines.join('\n');
}

function filenamesSection(filenames) {
  if (filenames.length === 0) return '_No planned filenames yet -- fill in the filename fields on the Data plan step._';
  return '```\n' + filenames.map((f) => f.filename || `(${f.error})`).join('\n') + '\n```';
}

/** Render `doc` (buildStudyDocument's output) to a Markdown string. TOTAL: never throws on a well-formed doc. */
export function renderMarkdown(doc) {
  const sections = [];

  sections.push(heading(1, markdownPlainText(doc.study.title || 'Study overview').replace(/\n+/g, ' ')));
  sections.push(`_${doc.generatedFrom}_`);
  if (doc.study.researchQuestion) {
    sections.push(heading(2, 'Research question'));
    sections.push(markdownPlainText(doc.study.researchQuestion));
  }
  sections.push(...studyContextSections(doc.study));
  sections.push(heading(2, 'Study diagram'));
  sections.push('```mermaid\n' + renderMermaid(doc) + '\n```');

  if (doc.crossAssayIssues.length > 0) {
    sections.push(heading(2, 'Cross-measurement issues'));
    sections.push(bulletList(doc.crossAssayIssues.map((i) => `(${i.severity}) ${i.field}: ${i.message}`)));
  }

  // Rendered ONCE for the whole study, not per assay -- see studydoc.js's
  // stageNotes comment. Assay-specific extras follow inside each assay's
  // own section below.
  sections.push(heading(2, 'Before the full study: a general checklist'));
  sections.push(ladderSection(doc.ladder));

  for (const assay of doc.assays) {
    sections.push(heading(2, `Measurement ${assay.index}: ${assay.label}`));
    sections.push(readoutSection(assay.readout));
    sections.push(`**Modality:** ${assay.modality || 'not answered yet'}`);
    sections.push(...acquisitionSections(assay.acquisition));
    const specimenBits = [assay.specimen.organism, assay.specimen.sampleType, assay.specimen.preparation].filter(Boolean);
    if (specimenBits.length > 0) sections.push(`**Specimen:** ${specimenBits.join(', ')}`);

    sections.push(designSection(assay.design));
    sections.push(controlsSection(assay.controls));

    const notes = stageNotesSection(assay.stageNotes);
    if (notes) sections.push(notes);

    sections.push(heading(3, 'Planned filenames'));
    sections.push(filenamesSection(assay.filenames));
  }

  return sections.join('\n\n') + '\n';
}
