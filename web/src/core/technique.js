// The ONE place that knows which imaging technique belongs to which family
// ('kind'). A code constant rather than a kb JSON pack, so core/, engine/ and
// ui/ can all ask with no knowledge pack in hand. Stored modality strings are
// matched by web/kb/advisor.json and web/kb/stages.json: do not rename the
// labels already in saved studies.
//
// Pure module: no DOM, no store, no imports.

const TECHNIQUE_KIND_TABLE = [
  { id: 'fluorescence', label: 'Fluorescence light microscopy' },
  { id: 'light-label-free', label: 'Label-free light microscopy' },
  { id: 'electron', label: 'Electron microscopy' },
  { id: 'probe', label: 'Scanning probe microscopy' },
  { id: 'spectroscopy', label: 'Spectroscopy / chemical imaging' },
  { id: 'other', label: 'Other' },
];

const TECHNIQUE_TABLE = [
  { label: 'confocal', kind: 'fluorescence' },
  { label: 'widefield', kind: 'fluorescence' },
  { label: 'spinning-disk confocal', kind: 'fluorescence' },
  { label: 'two-photon', kind: 'fluorescence' },
  { label: 'TIRF', kind: 'fluorescence' },
  { label: 'STED', kind: 'fluorescence' },
  { label: 'light-sheet', kind: 'fluorescence' },
  { label: 'structured illumination (SIM)', kind: 'fluorescence' },
  { label: 'single-molecule localization (PALM/STORM)', kind: 'fluorescence' },
  { label: 'brightfield', kind: 'light-label-free' },
  { label: 'phase contrast', kind: 'light-label-free', aliases: ['live-cell phase contrast', 'phase'] },
  { label: 'DIC', kind: 'light-label-free' },
  { label: 'darkfield', kind: 'light-label-free' },
  { label: 'polarized light', kind: 'light-label-free' },
  { label: 'SEM', kind: 'electron' },
  { label: 'TEM', kind: 'electron' },
  { label: 'cryo-EM', kind: 'electron' },
  { label: 'FIB-SEM', kind: 'electron' },
  { label: 'STEM', kind: 'electron' },
  { label: 'AFM', kind: 'probe', aliases: ['atomic force microscopy'] },
  { label: 'STM', kind: 'probe' },
  { label: 'Raman', kind: 'spectroscopy' },
  { label: 'FTIR imaging', kind: 'spectroscopy' },
];

// Comparison form for anything a user typed: trimmed, inner whitespace
// collapsed, lower-cased. Non-strings count as blank.
function techniqueMatchKey(text) {
  return typeof text === 'string' ? text.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function isTechniqueViewObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Every family as {id, label}, in display order. */
export function techniqueKinds() {
  return TECHNIQUE_KIND_TABLE.map((k) => ({ id: k.id, label: k.label }));
}

/** The family's display label, or '' for an unknown id. */
export function techniqueKindLabel(id) {
  const found = TECHNIQUE_KIND_TABLE.find((k) => k.id === id);
  return found ? found.label : '';
}

/** [{label: <family label>, options: [<technique labels>]}], families with no listed technique omitted. */
export function techniqueOptionGroups() {
  return TECHNIQUE_KIND_TABLE.map((k) => ({
    label: k.label,
    options: TECHNIQUE_TABLE.filter((t) => t.kind === k.id).map((t) => t.label),
  })).filter((g) => g.options.length > 0);
}

/** The listed technique `text` names (by label or alias), or null. */
export function findTechnique(text) {
  const key = techniqueMatchKey(text);
  if (!key) return null;
  const found = TECHNIQUE_TABLE.find((t) =>
    [t.label, ...(t.aliases || [])].some((name) => techniqueMatchKey(name) === key),
  );
  return found ? { label: found.label, kind: found.kind, aliases: [...(found.aliases || [])] } : null;
}

/**
 * {kind, listed, label} for an assay's acquisition block. A listed technique
 * decides its own family; an unlisted one takes acquisition.techniqueKind
 * (family id or label) and falls back to 'other'. kind is null while no
 * modality is chosen. TOTAL: never throws.
 */
export function resolveTechnique(acquisition) {
  const source = isTechniqueViewObject(acquisition) ? acquisition : {};
  const label = typeof source.modality === 'string' ? source.modality.trim() : '';
  if (!label) return { kind: null, listed: false, label: '' };

  const technique = findTechnique(label);
  if (technique) return { kind: technique.kind, listed: true, label };

  const chosen = techniqueMatchKey(source.techniqueKind);
  const kind = TECHNIQUE_KIND_TABLE.find(
    (k) => techniqueMatchKey(k.id) === chosen || techniqueMatchKey(k.label) === chosen,
  );
  return { kind: kind ? kind.id : 'other', listed: false, label };
}

/**
 * A shallow copy of `view` whose acquisition.modality is the listed
 * technique's own spelling, so rules that compare the text exactly also match
 * 'Confocal' or an alias. An unlisted or blank modality, or a non-object,
 * comes back unchanged. Never mutates.
 */
export function withCanonicalModality(view) {
  if (!isTechniqueViewObject(view) || !isTechniqueViewObject(view.acquisition)) return view;
  const technique = findTechnique(view.acquisition.modality);
  if (!technique) return view;
  return { ...view, acquisition: { ...view.acquisition, modality: technique.label } };
}

/** A shallow copy of `view` with `technique: {kind, listed}` added; non-objects come back unchanged. */
export function withTechniqueFacts(view) {
  if (!isTechniqueViewObject(view)) return view;
  const { kind, listed } = resolveTechnique(view.acquisition);
  return { ...view, technique: { kind, listed } };
}

function hasPanelChannels(view) {
  const channels = view && view.panel && view.panel.channels;
  return Array.isArray(channels) && channels.length > 0;
}

/**
 * Whether fluorescence-only logic applies to this view. With no technique
 * chosen yet, existing channels or markers still count, so a study saved
 * before modality was asked first keeps its spillover check.
 */
export function usesFluorescencePanel(view) {
  const { kind } = resolveTechnique(view && view.acquisition);
  if (kind !== null) return kind === 'fluorescence';
  const markers = view && view.naming && view.naming.fields && view.naming.fields.markers;
  return hasPanelChannels(view) || (typeof markers === 'string' && markers.trim() !== '');
}

/** Saved channels exist but the chosen technique does not use them. */
export function hasDormantPanelData(view) {
  const { kind } = resolveTechnique(view && view.acquisition);
  return kind !== null && kind !== 'fluorescence' && hasPanelChannels(view);
}

// The families whose Acquisition page asks for an objective (the `objective`
// question in web/kb/questions.json gates on exactly these -- a test keeps the
// two in step). engine/plan.js uses this so an objective saved while a
// measurement was, say, confocal does not put a magnification token into the
// filename after the modality is changed to AFM or SEM.
const TECHNIQUE_OBJECTIVE_KINDS = ['fluorescence', 'light-label-free', 'spectroscopy'];

export function techniqueObjectiveKinds() {
  return [...TECHNIQUE_OBJECTIVE_KINDS];
}

export function techniqueUsesObjective(acquisition) {
  return TECHNIQUE_OBJECTIVE_KINDS.includes(resolveTechnique(acquisition).kind);
}
