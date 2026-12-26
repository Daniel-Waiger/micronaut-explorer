// The bench card: a compact, print-oriented SINGLE-ASSAY summary -- the
// thing that goes next to the microscope, as opposed to render/markdown.js's
// whole-study walkthrough. Deliberately deferred out of the original
// Exports pass (docs/plans/planner-web-exports.md) because it needed real
// UX/content design, not just another renderer over the existing model;
// this is that design, done minimally: modality/specimen/readout, the
// channel table (target/fluorophore/ex-em/detection filter, from
// studydoc.js's panelRows --
// see its header for why that array exists), the recommended controls with
// their reasons (never a bare checklist -- see controls.json's own
// discipline: "a control the user does not understand is a control they
// will delete"), the condition count, and two worked filename examples.
//
// Markdown output, same format family as render/markdown.js, so it opens
// and prints cleanly from any editor/browser with zero new dependencies.
//
// Pure function: no DOM. Takes ONE assay from a studydoc (engine/
// studydoc.js's buildStudyDocument), not the whole document -- see this
// module's own name. TOTAL: a missing/malformed assay renders a one-line
// explanatory string, never throws.

// Prefixed `cardX` rather than the bare `heading`/`controlsSection`
// render/markdown.js already uses: the single-file build concatenates every
// module into ONE scope, so two top-level symbols of the same name across
// web/src is a hard build error (tools/build_single_file.py). These are
// deliberately NOT shared with markdown.js -- that renderer's own
// controlsSection produces a different, whole-study shape; only the names
// collided, not the behavior.
function cardHeading(level, text) {
  return `${'#'.repeat(level)} ${text}`;
}

function channelsTable(panelRows) {
  const rows = Array.isArray(panelRows) ? panelRows : [];
  if (rows.length === 0) {
    return '_No channels declared yet -- fill in the Labels / contrast field or Panel assembly in the Acquisition section of the measurement._';
  }
  const lines = [
    '| Target | Fluorophore | Ex/Em (nm) | Detection filter (center/bandwidth nm) |',
    '| --- | --- | --- | --- |',
  ];
  for (const row of rows) {
    const target = row.target && row.target.trim() ? row.target.trim() : '--';
    const fluorophore = row.fluorophore && row.fluorophore.trim() ? row.fluorophore.trim() : '_(not named)_';
    const exEm = row.excitationPeakNm != null && row.emissionPeakNm != null ? `${row.excitationPeakNm}/${row.emissionPeakNm}` : '_(unresolved)_';
    const hasFilter =
      typeof row.filterCenterNm === 'number' &&
      Number.isFinite(row.filterCenterNm) &&
      typeof row.filterBandwidthNm === 'number' &&
      Number.isFinite(row.filterBandwidthNm) &&
      row.filterBandwidthNm > 0;
    const detectionFilter = hasFilter ? `${row.filterCenterNm}/${row.filterBandwidthNm}` : '_(not set)_';
    lines.push(`| ${target} | ${fluorophore} | ${exEm} | ${detectionFilter} |`);
  }
  return lines.join('\n');
}

function cardAcquisitionLines(acquisition) {
  if (!acquisition) return [];
  const settings = Array.isArray(acquisition.settings) ? acquisition.settings : [];
  return [
    ...(acquisition.familyLabel ? [`**Family:** ${acquisition.familyLabel}`] : []),
    ...(settings.length > 0 ? ['**Acquisition settings:**', ...settings.map((s) => `- ${s.label}: ${s.value}`)] : []),
  ];
}

function cardControlsSection(controls) {
  const bullet = (c) => `- **${c.title}** -- ${c.why}`;
  const antibodyMessage = controls && controls.antibodyMessage;
  // The antibody note sits after the panel controls, before the readout ones.
  const lines = [
    ...((controls && controls.panel) || []).map(bullet),
    ...(antibodyMessage ? [antibodyMessage] : []),
    ...((controls && controls.readout) || []).map(bullet),
  ];
  const suggested = lines.length - (antibodyMessage ? 1 : 0);
  const panelMessage = controls && controls.panelMessage;
  const own = (controls && controls.own) || [];
  const planned = own.length > 0 ? `\n\n**Planned by you**\n${own.map((text) => `- ${text}`).join('\n')}` : '';
  if (panelMessage) {
    if (suggested === 0) return `_No controls recommended yet._\n\n${panelMessage}${planned}`;
    return [panelMessage, '', ...lines].join('\n') + planned;
  }
  if (suggested === 0) {
    if (antibodyMessage) return `_No controls recommended yet._\n\n${antibodyMessage}${planned}`;
    return `_No controls recommended yet -- answer the readout and Labels / contrast fields to see them._${planned}`;
  }
  return lines.join('\n') + planned;
}

/**
 * `assay` is ONE entry from `studydoc.assays` (buildStudyDocument's output),
 * not the whole document -- callers pass `doc.assays.find(a => a.id ===
 * assayId)`. Returns a one-line explanatory string (never throws) if
 * `assay` is missing or malformed.
 */
export function renderBenchCard(assay) {
  if (!assay || typeof assay !== 'object') {
    return '_No such measurement -- nothing to show on a bench card._';
  }

  const specimenBits = [
    assay.specimen && assay.specimen.organism,
    assay.specimen && assay.specimen.sampleType,
    assay.specimen && assay.specimen.preparation,
  ].filter(Boolean);

  // A chosen non-fluorescence technique has no channel table at all.
  const channelsNotUsed = Boolean(assay.modality && assay.controls && assay.controls.panelMessage);

  const lines = [
    cardHeading(1, `Measurement bench card -- ${assay.label || 'Untitled measurement'}`),
    '',
    `**Readout:** ${(assay.readout && assay.readout.text) || 'not answered yet'}`,
    `**Modality:** ${assay.modality || 'not answered yet'}`,
    ...cardAcquisitionLines(assay.acquisition),
    ...(assay.acquisition && assay.acquisition.settings && assay.acquisition.settings.length > 0 ? [''] : []),
    `**Specimen:** ${specimenBits.length > 0 ? specimenBits.join(', ') : 'not answered yet'}`,
    `**Conditions:** ${(assay.design && assay.design.conditionCount) || 0} planned row(s)`,
    '',
    ...(channelsNotUsed ? [] : [cardHeading(2, 'Channels'), channelsTable(assay.panelRows), '']),
    cardHeading(2, 'Controls'),
    cardControlsSection(assay.controls),
    '',
    cardHeading(2, 'Filename pattern'),
  ];

  const examples = (Array.isArray(assay.filenames) ? assay.filenames : []).filter((f) => f.filename).slice(0, 2);
  if (examples.length === 0) {
    lines.push('_No planned filenames yet -- see the issues on the Samples & design step._');
  } else {
    for (const entry of examples) lines.push(`\`${entry.filename}\``);
  }

  return lines.join('\n') + '\n';
}
