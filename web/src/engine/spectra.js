// The color panel (qualitative spectral-spillover advisor): a loader for
// web/kb/spectra.json, a five-state resolver from a free-text markers field
// to spectral data, and a pairwise spillover estimate.
//
// Mirrors engine/controls.js's loader discipline deliberately: an explicit
// whitelist per entry, never a spread of the raw JSON, so a new/misspelled
// property is silently DROPPED here until it is added to this list by name
// -- see advisor.js's own header for why (this project has shipped the
// opposite failure once already).
//
// AN ESTIMATE, NOT A MEASUREMENT: the pairwise check below integrates the
// same SCHEMATIC bell curves the Spectral view draws (engine/spectralView.js)
// over each channel's detection band, and reads the excitation-peak gap to say
// whether one-channel-at-a-time acquisition would help. Brightness, detector
// and modality are not modelled. The two thresholds live in the KB as data
// rather than as engine constants.
//
// Five-state resolution (Decision 5, same plan doc), never a boolean
// known/unknown -- mirrors controls.js's readoutState never-silent
// discipline one level deeper:
//   'unrecognized'         -- no alias match at all (likely a typo).
//   'ambiguous-family'     -- resolves to an isFamily canonical, but the
//                             matched alias isn't one of its listed variants
//                             (e.g. bare "MitoTracker") -- cannot check
//                             spillover without knowing which color.
//   'no-intrinsic-spectrum'-- resolves to a tag/moiety (HaloTag, phalloidin,
//                             ...) -- spillover depends on the conjugate
//                             dye, not the tag itself.
//   'spectrum-unavailable' -- a real, recognized dye/protein/indicator, just
//                             not yet drafted in spectra.json -- an honest
//                             content gap, not a silent drop.
//   'known'                -- full peaks available; participates in the
//                             pairwise check.
//
// A SIXTH, panel-level state lives outside this list: resolvePanel's
// `panelState` can be 'no-markers-declared' (the field holds one of the
// app's own "nothing here" sentinels -- 'NONE', 'N/A', 'unstained', ...,
// see defaultStudy.js's scratch-migration assay) rather than 'has-entries'.
// That is a deliberate DECLARATION, not a typo, and rendering it through
// 'unrecognized' (as commit 1 of this feature did) told the user their own
// app's sentinel was a misspelling -- exactly the silence/false-alarm
// asymmetry this module otherwise refuses to allow.
//
// Pure module: no DOM, no store. Imports splitMarkers (the ONE existing
// tokenizer for this field, not a second regex) and kbMarker (the one
// existing marker-class/isFamily lookup, already reserved but previously
// uncalled in production).

import { splitMarkers } from './validation.js';
import { kbMarker } from '../core/kb.js';
import { normalizeChannels, channelSpectralField, spilloverPairKey, fluorophoreEntryId } from './panelAssembly.js';
import { spectralViewIntensityAt } from './spectralView.js';

export const SPECTRAL_STATES = [
  'unrecognized',
  'ambiguous-family',
  'no-intrinsic-spectrum',
  'spectrum-unavailable',
  'known',
];

// The app's own "there is nothing to check here" sentinels (see
// defaultStudy.js's scratch-migration assay, which seeds literal 'NONE').
// Matched against the WHOLE field, case-insensitively, with internal
// whitespace collapsed -- so 'NONE', ' none ', 'N/A', and 'label-free' all
// resolve the same declarative way instead of through per-token
// 'unrecognized'. Deliberately does NOT match ambiguous prose containing
// other words (e.g. "none yet, TBD") -- that is likely user note-taking,
// not a sentinel, and still deserves per-token resolution.
const NO_MARKERS_SENTINELS = new Set([
  'none',
  'no markers',
  'no marker',
  'no stain',
  'no staining',
  'unstained',
  'label-free',
  'label free',
  'n/a',
  'na',
  'unknown',
  'tbd',
]);

const DEFAULT_REVIEW_STATUS = 'claude-drafted';
const DEFAULT_BLEED_SHARE_FLAG = 0.2;
const DEFAULT_EXCITATION_SEPARABLE_NM = 50;
const MIN_EXCITATION_SEPARABLE_NM = 1;
const MAX_EXCITATION_SEPARABLE_NM = 300;
const SPECTRAL_VIEW_DEFAULT_EMISSION_FWHM_NM = 50;
const SPECTRAL_VIEW_MIN_FWHM_NM = 5;
const SPECTRAL_VIEW_MAX_FWHM_NM = 300;

// R3-17: the suggested detection-filter bandwidth (engine/panelAssembly.js's
// defaultChannelFilterPair) used to be a private literal there, sourced only
// in a code comment to this pack's own overlapRules note. It now has ONE
// documented home -- overlapRules.filterBandDefaultNm in spectra.json --
// and panelAssembly.js reads the value THIS loader returns rather than its
// own copy, so the two can never drift (lesson 40). Bounds reuse the same
// plausible-FWHM range as schematicEmissionFwhmNm: a detection-filter
// bandwidth outside 5-300 nm is a data-entry error, not a real filter.
const DEFAULT_FILTER_BAND_NM = 30;

// Peak plausibility (Decision: content is hand-drafted and hand-edited, so a
// type check alone lets a transposed digit through clean). The visible
// spectrum plus a safety margin into near-UV/near-IR, where FACSI-relevant
// dyes/FPs/indicators actually live; anything outside it is far more likely
// a typo than a real fluorophore this app should be advising on.
export const MIN_PLAUSIBLE_PEAK_NM = 300;
export const MAX_PLAUSIBLE_PEAK_NM = 900;

/**
 * A Stokes shift is always positive (emission is always redder / lower-
 * energy than excitation) -- `emissionPeakNm <= excitationPeakNm` is
 * physically impossible for real fluorescence and is a strong signal of a
 * transposed excitation/emission pair.
 */
function peaksArePlausible(excitationPeakNm, emissionPeakNm) {
  return (
    excitationPeakNm >= MIN_PLAUSIBLE_PEAK_NM &&
    excitationPeakNm <= MAX_PLAUSIBLE_PEAK_NM &&
    emissionPeakNm >= MIN_PLAUSIBLE_PEAK_NM &&
    emissionPeakNm <= MAX_PLAUSIBLE_PEAK_NM &&
    emissionPeakNm > excitationPeakNm
  );
}

// emissionFwhmNm (color-panel patch, curve-shape fix) is OPTIONAL, unlike the
// two peaks: a fluorophore entry with no width is still a fully usable
// spectral record (every consumer that existed before this field shipped
// worked from peaks alone), so a missing/implausible width is dropped
// silently rather than invalidating the whole entry -- see spectralView.js's
// own fallback to the pack-wide schematicEmissionFwhmNm when a specific
// entry has none. Bounds reuse SPECTRAL_VIEW_MIN_FWHM_NM/MAX_FWHM_NM above --
// the same plausible-width range engine/spectralView.js already enforces on
// user-entered detection filter widths, not a second judgment call.
function fwhmIsPlausible(emissionFwhmNm) {
  return typeof emissionFwhmNm === 'number' && emissionFwhmNm >= SPECTRAL_VIEW_MIN_FWHM_NM && emissionFwhmNm <= SPECTRAL_VIEW_MAX_FWHM_NM;
}

const KNOWN_FLUOROPHORE_KEYS = new Set([
  'excitationPeakNm',
  'emissionPeakNm',
  'emissionFwhmNm',
  'isFamily',
  'variants',
  'reviewStatus',
  'note',
]);
const KNOWN_VARIANT_KEYS = new Set(['excitationPeakNm', 'emissionPeakNm', 'emissionFwhmNm']);

function isValidBleedShare(value) {
  return typeof value === 'number' && value > 0 && value < 1;
}

function isValidExcitationSeparable(value) {
  return typeof value === 'number' && value >= MIN_EXCITATION_SEPARABLE_NM && value <= MAX_EXCITATION_SEPARABLE_NM;
}

function spectraIssue(field, message) {
  return { field, message, severity: 'error' };
}

function normalizeVariantEntry(canonical, variantKey, entry, issues) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    issues.push(spectraIssue(canonical, `variant '${variantKey}' entry is not an object`));
    return null;
  }
  for (const key of Object.keys(entry)) {
    if (!KNOWN_VARIANT_KEYS.has(key)) {
      issues.push(spectraIssue(canonical, `variant '${variantKey}' has an unrecognized property '${key}' -- it will be ignored`));
    }
  }
  const excitationPeakNm = entry.excitationPeakNm;
  const emissionPeakNm = entry.emissionPeakNm;
  if (typeof excitationPeakNm !== 'number' || typeof emissionPeakNm !== 'number') {
    issues.push(spectraIssue(canonical, `variant '${variantKey}' is missing numeric excitationPeakNm/emissionPeakNm`));
    return null;
  }
  if (!peaksArePlausible(excitationPeakNm, emissionPeakNm)) {
    issues.push(
      spectraIssue(
        canonical,
        `variant '${variantKey}' has an implausible excitationPeakNm/emissionPeakNm (${excitationPeakNm}/${emissionPeakNm} nm -- expected ${MIN_PLAUSIBLE_PEAK_NM}-${MAX_PLAUSIBLE_PEAK_NM} nm with emission > excitation) -- likely a data-entry error`
      )
    );
    return null;
  }
  if ('emissionFwhmNm' in entry && !fwhmIsPlausible(entry.emissionFwhmNm)) {
    issues.push(
      spectraIssue(canonical, `variant '${variantKey}' has an implausible emissionFwhmNm (${JSON.stringify(entry.emissionFwhmNm)}) -- dropped, falling back to the pack-wide schematic width`)
    );
  }
  return fwhmIsPlausible(entry.emissionFwhmNm)
    ? { excitationPeakNm, emissionPeakNm, emissionFwhmNm: entry.emissionFwhmNm }
    : { excitationPeakNm, emissionPeakNm };
}

/**
 * Validate and normalize one raw fluorophore entry. Returns `null` (with
 * issues pushed) if the entry cannot be shipped; otherwise a normalized
 * `{isFamily, reviewStatus, excitationPeakNm, emissionPeakNm}` (non-family)
 * or `{isFamily: true, reviewStatus, variants: {variantKey: {excitationPeakNm, emissionPeakNm}}}`.
 *
 * Deliberately independent of markers.json's own `isFamily` flag (Decision 3):
 * this pack's `isFamily` may disagree (e.g. GCaMP is isFamily in markers.json
 * but ONE spectrum here, since its variants differ in kinetics, not color).
 */
function normalizeFluorophoreEntry(canonical, entry, issues) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    issues.push(spectraIssue(canonical, 'fluorophore entry is not an object'));
    return null;
  }
  for (const key of Object.keys(entry)) {
    if (!KNOWN_FLUOROPHORE_KEYS.has(key)) {
      issues.push(spectraIssue(canonical, `fluorophore entry has an unrecognized property '${key}' -- it will be ignored`));
    }
  }

  const reviewStatus =
    typeof entry.reviewStatus === 'string' && entry.reviewStatus.trim() ? entry.reviewStatus.trim() : DEFAULT_REVIEW_STATUS;
  // Free-text curatorial context (e.g. DCFDA's oxidized-product caveat) --
  // absent, not a fabricated empty string, when the entry has none. Kept
  // through both shapes below and threaded by resolveMarkerToken so a
  // consumer (panel.js row title, R3-04) can show it without re-reading
  // spectra.json itself.
  const note = typeof entry.note === 'string' && entry.note.trim() ? entry.note.trim() : undefined;

  if (entry.isFamily === true) {
    const rawVariants = entry.variants;
    const isPlainObject = rawVariants !== null && typeof rawVariants === 'object' && !Array.isArray(rawVariants);
    if (!isPlainObject || Object.keys(rawVariants).length === 0) {
      issues.push(spectraIssue(canonical, "family fluorophore 'variants' must be a non-empty object"));
      return null;
    }
    const variants = {};
    for (const [variantKey, variantEntry] of Object.entries(rawVariants)) {
      const normalized = normalizeVariantEntry(canonical, variantKey, variantEntry, issues);
      if (normalized) variants[variantKey.toLowerCase()] = normalized;
    }
    if (Object.keys(variants).length === 0) return null;
    return { isFamily: true, reviewStatus, ...(note !== undefined ? { note } : {}), variants };
  }

  const excitationPeakNm = entry.excitationPeakNm;
  const emissionPeakNm = entry.emissionPeakNm;
  if (typeof excitationPeakNm !== 'number' || typeof emissionPeakNm !== 'number') {
    issues.push(
      spectraIssue(canonical, "fluorophore entry is missing numeric excitationPeakNm/emissionPeakNm (or isFamily:true with 'variants')")
    );
    return null;
  }
  if (!peaksArePlausible(excitationPeakNm, emissionPeakNm)) {
    issues.push(
      spectraIssue(
        canonical,
        `fluorophore entry has an implausible excitationPeakNm/emissionPeakNm (${excitationPeakNm}/${emissionPeakNm} nm -- expected ${MIN_PLAUSIBLE_PEAK_NM}-${MAX_PLAUSIBLE_PEAK_NM} nm with emission > excitation) -- likely a data-entry error`
      )
    );
    return null;
  }
  if ('emissionFwhmNm' in entry && !fwhmIsPlausible(entry.emissionFwhmNm)) {
    issues.push(
      spectraIssue(canonical, `fluorophore entry has an implausible emissionFwhmNm (${JSON.stringify(entry.emissionFwhmNm)}) -- dropped, falling back to the pack-wide schematic width`)
    );
  }
  return fwhmIsPlausible(entry.emissionFwhmNm)
    ? { isFamily: false, reviewStatus, excitationPeakNm, emissionPeakNm, emissionFwhmNm: entry.emissionFwhmNm, ...(note !== undefined ? { note } : {}) }
    : { isFamily: false, reviewStatus, excitationPeakNm, emissionPeakNm, ...(note !== undefined ? { note } : {}) };
}

/**
 * Validate and normalize a raw spectra pack into
 * `{fluorophores, overlapRules, issues}`. TOTAL: never throws. A malformed
 * entry is dropped and reported rather than aborting the whole pack -- one
 * bad entry must not silence every entry.
 *
 * `raw` is the parsed contents of web/kb/spectra.json: `{version,
 * fluorophores, overlapRules}`.
 */
export function loadSpectraKb(raw) {
  const issues = [];
  const isPlainObject = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  const source = isPlainObject ? raw : {};

  if (!isPlainObject) {
    issues.push(
      spectraIssue(
        'spectra',
        'spectra pack is missing -- web/kb/spectra.json was not found in the build. ' +
          'For dev, serve web/ via tools/serve_dir.py (it generates web/kb.dev.js).',
      ),
    );
  } else if (source.version !== 1) {
    issues.push(spectraIssue('spectra', `spectra pack version is ${JSON.stringify(source.version ?? null)}, expected 1`));
  }

  const rawFluorophores =
    source.fluorophores && typeof source.fluorophores === 'object' && !Array.isArray(source.fluorophores) ? source.fluorophores : {};
  const fluorophores = {};
  for (const [canonical, entry] of Object.entries(rawFluorophores)) {
    const normalized = normalizeFluorophoreEntry(canonical, entry, issues);
    if (normalized) fluorophores[canonical] = normalized;
  }

  const rawOverlapRules =
    source.overlapRules && typeof source.overlapRules === 'object' && !Array.isArray(source.overlapRules) ? source.overlapRules : {};

  // Both thresholds are reported when missing or invalid. Keys from older
  // packs (the two peak-proximity numbers) are simply ignored.
  const validBleedShare = isValidBleedShare(rawOverlapRules.bleedShareFlag);
  const bleedShareFlag = validBleedShare ? rawOverlapRules.bleedShareFlag : DEFAULT_BLEED_SHARE_FLAG;
  if (!validBleedShare) {
    issues.push(spectraIssue('overlapRules', `overlapRules.bleedShareFlag must be a number above 0 and below 1 -- defaulting to ${bleedShareFlag}`));
  }

  const validExcitationSeparable = isValidExcitationSeparable(rawOverlapRules.excitationSeparableNm);
  const excitationSeparableNm = validExcitationSeparable ? rawOverlapRules.excitationSeparableNm : DEFAULT_EXCITATION_SEPARABLE_NM;
  if (!validExcitationSeparable) {
    issues.push(
      spectraIssue(
        'overlapRules',
        `overlapRules.excitationSeparableNm must be ${MIN_EXCITATION_SEPARABLE_NM}-${MAX_EXCITATION_SEPARABLE_NM} nm -- defaulting to ${excitationSeparableNm}`
      )
    );
  }

  const overlapReviewStatus =
    typeof rawOverlapRules.reviewStatus === 'string' && rawOverlapRules.reviewStatus.trim()
      ? rawOverlapRules.reviewStatus.trim()
      : DEFAULT_REVIEW_STATUS;

  const rawSchematicEmissionFwhmNm = rawOverlapRules.schematicEmissionFwhmNm;
  const validSchematicEmissionFwhm =
    typeof rawSchematicEmissionFwhmNm === 'number' &&
    Number.isFinite(rawSchematicEmissionFwhmNm) &&
    rawSchematicEmissionFwhmNm >= SPECTRAL_VIEW_MIN_FWHM_NM &&
    rawSchematicEmissionFwhmNm <= SPECTRAL_VIEW_MAX_FWHM_NM;
  const schematicEmissionFwhmNm = validSchematicEmissionFwhm
    ? rawSchematicEmissionFwhmNm
    : SPECTRAL_VIEW_DEFAULT_EMISSION_FWHM_NM;
  // Optional for old/synthetic packs: absence is a backwards-compatible
  // default. A present but invalid value is reported because silently
  // accepting it would reshape every schematic curve in the UI.
  if (rawSchematicEmissionFwhmNm !== undefined && !validSchematicEmissionFwhm) {
    issues.push(
      spectraIssue(
        'overlapRules',
        `overlapRules.schematicEmissionFwhmNm must be ${SPECTRAL_VIEW_MIN_FWHM_NM}-${SPECTRAL_VIEW_MAX_FWHM_NM} nm -- defaulting to ${schematicEmissionFwhmNm}`
      )
    );
  }

  const rawFilterBandDefaultNm = rawOverlapRules.filterBandDefaultNm;
  const validFilterBandDefaultNm =
    typeof rawFilterBandDefaultNm === 'number' &&
    Number.isFinite(rawFilterBandDefaultNm) &&
    rawFilterBandDefaultNm >= SPECTRAL_VIEW_MIN_FWHM_NM &&
    rawFilterBandDefaultNm <= SPECTRAL_VIEW_MAX_FWHM_NM;
  const filterBandDefaultNm = validFilterBandDefaultNm ? rawFilterBandDefaultNm : DEFAULT_FILTER_BAND_NM;
  // Optional for old/synthetic packs, same posture as schematicEmissionFwhmNm
  // just above: absence is a backwards-compatible default, a present-but-
  // invalid value is reported because silently accepting it would reshape
  // every channel's suggested filter band.
  if (rawFilterBandDefaultNm !== undefined && !validFilterBandDefaultNm) {
    issues.push(
      spectraIssue(
        'overlapRules',
        `overlapRules.filterBandDefaultNm must be ${SPECTRAL_VIEW_MIN_FWHM_NM}-${SPECTRAL_VIEW_MAX_FWHM_NM} nm -- defaulting to ${filterBandDefaultNm}`
      )
    );
  }

  return {
    fluorophores,
    overlapRules: {
      bleedShareFlag,
      excitationSeparableNm,
      schematicEmissionFwhmNm,
      filterBandDefaultNm,
      reviewStatus: overlapReviewStatus,
    },
    issues,
  };
}

/**
 * Resolve ONE already-split token (a canonical-cased or free-typed marker
 * spelling, as produced by engine/validation.js's splitMarkers) to its
 * five-state spectral resolution. TOTAL: never throws, and always returns a
 * `{token, canonical, state, ...}` shape -- `excitationPeakNm`/
 * `emissionPeakNm`/`reviewStatus` are present only when `state === 'known'`.
 *
 * `markerIndex` is core/kb.js's indexKb() output (for alias -> canonical);
 * `markersKb` is core/kb.js's loadKb() `{kb}` (for kbMarker's class/
 * isFamily/variants); `fluorophores` is this module's loadSpectraKb()
 * `fluorophores` map.
 */
export function resolveMarkerToken(token, markerIndex, markersKb, fluorophores) {
  const needle = typeof token === 'string' ? token.trim().toLowerCase() : '';
  const indexedCanonical = markerIndex && markerIndex.aliasToCanonical ? markerIndex.aliasToCanonical.get(needle) : undefined;
  // The spectra pack is itself authoritative for a picker selection. A few
  // spectrum-backed products intentionally have no marker taxonomy/aliases;
  // their exact canonical key must still round-trip as a known fluorophore.
  const directSpectraCanonical = needle
    ? Object.keys(
        fluorophores && typeof fluorophores === 'object' && !Array.isArray(fluorophores) ? fluorophores : {}
      ).find((key) => key.toLowerCase() === needle)
    : undefined;
  const canonical = indexedCanonical || directSpectraCanonical;

  if (!canonical) {
    return { token, canonical: null, state: 'unrecognized' };
  }

  const markerEntry = kbMarker(markersKb, canonical);
  const markerClass = markerEntry ? markerEntry.class : undefined;
  // 'tag' (HaloTag/SNAP/CLIP), 'moiety' (phalloidin/WGA/Annexin V -- a
  // direct-conjugate probe, no antibody), and 'target' (Sox2 and friends --
  // an ANTIBODY target, no antibody-free conjugate) all render identically
  // here: none has a spectrum of its own. They stay three DISTINCT KB
  // classes, not folded into one, because engine/controls.js's isotype/
  // secondary-antibody-control rules need to tell 'target' apart from
  // 'moiety' precisely (an isotype control makes no sense for a
  // phalloidin/WGA/Annexin V panel -- no antibody is involved) -- see
  // derivePanelFacts below and web/kb/markers.json's per-marker `class` field.
  if (markerClass === 'tag' || markerClass === 'moiety' || markerClass === 'target') {
    return { token, canonical, state: 'no-intrinsic-spectrum' };
  }

  const spectraEntry = fluorophores ? fluorophores[canonical] : undefined;
  if (!spectraEntry) {
    return { token, canonical, state: 'spectrum-unavailable' };
  }

  if (spectraEntry.isFamily) {
    // Some branded families have punctuation-only alias variants (for
    // example LIVE-DEAD versus LIVEDEAD) while spectra.json deliberately
    // keeps one semantic variant record. Try the exact spelling first,
    // then the punctuation-collapsed spelling already owned by the same
    // canonical. This preserves one source-backed peak record without
    // degrading an exact branded alias to an ambiguous bare family.
    const collapsedNeedle = needle.replaceAll('-', '');
    const variantKey = spectraEntry.variants[needle] ? needle : collapsedNeedle;
    const variant = spectraEntry.variants[variantKey];
    if (!variant) {
      return { token, canonical, state: 'ambiguous-family' };
    }
    return {
      token,
      canonical,
      // `variantKey` (the specific matched variant, e.g. 'mitotracker deep
      // red') rides along ONLY for a resolved family member -- resolvePanel
      // needs it to dedupe two different colors of the same family as two
      // entries, not one (see its own header). Absent for every other
      // state/non-family entry, so a caller can branch on its presence
      // instead of re-deriving isFamily.
      variantKey,
      state: 'known',
      excitationPeakNm: variant.excitationPeakNm,
      emissionPeakNm: variant.emissionPeakNm,
      // Present only when the variant's own record has one (normalizeVariantEntry
      // already dropped an implausible value) -- absent, not a fabricated
      // number, when spectralView.js should fall back to its pack-wide
      // schematic width instead.
      emissionFwhmNm: variant.emissionFwhmNm,
      reviewStatus: spectraEntry.reviewStatus,
      // The note lives on the whole family entry, not per variant (spectra.json
      // has no per-variant note field) -- so every variant of a noted family
      // carries the same family-level note through.
      ...(spectraEntry.note !== undefined ? { note: spectraEntry.note } : {}),
    };
  }

  return {
    token,
    canonical,
    state: 'known',
    excitationPeakNm: spectraEntry.excitationPeakNm,
    emissionPeakNm: spectraEntry.emissionPeakNm,
    emissionFwhmNm: spectraEntry.emissionFwhmNm,
    reviewStatus: spectraEntry.reviewStatus,
    ...(spectraEntry.note !== undefined ? { note: spectraEntry.note } : {}),
  };
}

// splitMarkers (engine/validation.js) tokenizes on `/[-,;|/]+/` -- correct
// for Classic's filename semantics, where '-' is a field separator, not a
// character inside a marker name. But markers.json deliberately lists
// hyphenated ALIASES for this same field ('calcein-am', 'fura-2',
// 'texas-red', 'halo-tag', ...), so splitMarkers shreds them into
// unreachable fragments ("CALCEIN"/"AM", "FURA"/"2") before this module
// ever sees them.
//
// Rather than forking a second tokenizer (the module header's whole point),
// this is a REJOIN pass over splitMarkers' own output: try gluing 2-3
// consecutive tokens back together with '-' and see if that exact string is
// a known alias. Longest span first, so a genuine 3-token alias is not
// pre-empted by an accidental 2-token match inside it. A false-positive
// rejoin requires an EXACT alias-table hit, so two unrelated tokens
// (e.g. "GFP" then "AM" from "GFP,AM") only collide if some future KB entry
// happens to alias exactly "gfp-am" -- vanishingly unlikely, and a content
// question for spectra.json review, not a code defect.
const MAX_REJOIN_SPAN = 3;

function rejoinHyphenatedAliases(tokens, markerIndex) {
  const aliasToCanonical = markerIndex && markerIndex.aliasToCanonical;
  if (!aliasToCanonical || tokens.length < 2) return tokens;

  const result = [];
  let i = 0;
  while (i < tokens.length) {
    let joined = null;
    for (let span = Math.min(MAX_REJOIN_SPAN, tokens.length - i); span >= 2; span--) {
      const candidate = tokens.slice(i, i + span).join('-');
      if (aliasToCanonical.has(candidate.toLowerCase())) {
        joined = { candidate, span };
        break;
      }
    }
    if (joined) {
      result.push(joined.candidate);
      i += joined.span;
    } else {
      result.push(tokens[i]);
      i += 1;
    }
  }
  return result;
}

/**
 * Resolve the WHOLE markers free-text field (naming.fields.markers, the
 * one source of truth per docs/plans/planner-web-color-panel.md Decision 1)
 * into `{panelState, entries}`. `panelState` is `'unanswered'` (field is
 * empty -- the panel has nothing to check yet, never silently equivalent to
 * "0 conflicts"), `'no-markers-declared'` (the field is one of the app's own
 * "nothing here" sentinels -- 'NONE', 'N/A', 'unstained', ... -- a
 * DECLARATION, not a typo; see NO_MARKERS_SENTINELS above), or
 * `'has-entries'`.
 *
 * Deduplicates by resolved canonical, PLUS `variantKey` when the entry
 * resolved to a specific family member -- so "MitoTracker Green,
 * MitoTracker Deep Red" keeps both colors as distinct entries instead of
 * collapsing to whichever was seen first (a real defect this project
 * shipped once: two colors of the same family sharing ONE canonical, and a
 * dedupe keyed on canonical alone silently dropped the second). An
 * unrecognized token dedupes by its own text instead, since it has no
 * canonical. Keeps the FIRST-seen token spelling for display -- so typing
 * the same marker twice under different casing/spacing doesn't double-count
 * a pair.
 */
export function resolvePanel(markersFieldText, markerIndex, markersKb, fluorophores) {
  const text = typeof markersFieldText === 'string' ? markersFieldText.trim() : '';
  if (!text) return { panelState: 'unanswered', entries: [] };

  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (NO_MARKERS_SENTINELS.has(normalized)) {
    return { panelState: 'no-markers-declared', entries: [] };
  }

  const tokens = rejoinHyphenatedAliases(splitMarkers(text), markerIndex);
  const seen = new Set();
  const entries = [];
  for (const token of tokens) {
    const resolved = resolveMarkerToken(token, markerIndex, markersKb, fluorophores);
    const dedupeKey = resolved.canonical
      ? resolved.canonical + (resolved.variantKey ? `::${resolved.variantKey}` : '')
      : `token:${resolved.token}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    entries.push(resolved);
  }
  return { panelState: 'has-entries', entries };
}

/**
 * Resolve ONE measurement's fluorophores from whichever source is
 * authoritative for it: the structured `panel.channels` (engine/panelAssembly.js)
 * when at least one channel has a spectral field filled in, else the
 * free-text `naming.fields.markers` field via resolvePanel above. This is the
 * SAME choice engine/conformance.js's spillover check made inline (its own
 * producer of the gate); moving it here gives every consumer -- conformance,
 * and later the panel-step UI itself -- one shared answer to "what
 * fluorophores does this measurement actually have" instead of two paths
 * that can silently disagree (docs/cma-lessons.md lesson 49/R4-01).
 *
 * `kb` is the same shape checkConformance receives: `{index, markersKb,
 * spectra}` (`index` is core/kb.js's indexKb() alias table, `spectra` is this
 * module's loadSpectraKb() fluorophores map).
 *
 * Returns `{source: 'channels'|'markers', panelState, entries}`.
 * `source: 'channels'` entries additionally carry `channelId` (the owning
 * channel's stable id) so a UI consumer can attribute a flag back to the row
 * that caused it, plus that channel's saved `filterCenterNm`/
 * `filterBandwidthNm` (both `null` when no filter was entered); `source:
 * 'markers'` entries have neither (the free-text field has no per-entry
 * identity to attribute to).
 */
export function resolveMeasurementFluorophores(view, kb) {
  const markerIndex = kb && kb.index;
  const markersKb = kb && kb.markersKb;
  const fluorophores = kb && kb.spectra;

  const channels = normalizeChannels(view && view.panel && view.panel.channels);
  if (channels.length > 0) {
    const entries = channels
      .map((channel) => ({ channel, spectralField: channelSpectralField(channel).trim() }))
      .filter(({ spectralField }) => Boolean(spectralField))
      .map(({ channel, spectralField }) => ({
        ...resolveMarkerToken(spectralField, markerIndex, markersKb, fluorophores),
        channelId: channel.id,
        // Already normalised by normalizeChannels: a complete pair or two nulls.
        filterCenterNm: channel.filterCenterNm,
        filterBandwidthNm: channel.filterBandwidthNm,
      }));
    // Channels win only when at least one of them names a dye. A structured
    // row whose fluorophore is still blank must not silence a populated
    // Markers field (Copilot review on PR #20).
    if (entries.length > 0) return { source: 'channels', panelState: 'has-entries', entries };
  }

  const markersText = (view && view.naming && view.naming.fields && view.naming.fields.markers) || '';
  return { source: 'markers', ...resolvePanel(markersText, markerIndex, markersKb, fluorophores) };
}

/**
 * The band one resolved entry's channel collects: the entered detection filter
 * (`filterCenterNm` +- half of `filterBandwidthNm`) when the entry carries a
 * complete one, else a band of `overlapRules.filterBandDefaultNm` centred on
 * the dye's emission peak. Returns `{startNm, endNm, source:'entered'|'default'}`.
 * TOTAL: an entry with neither gets NaN edges, which integrate to no light.
 */
export function panelDetectionBand(entry, overlapRules) {
  const center = entry ? entry.filterCenterNm : null;
  const width = entry ? entry.filterBandwidthNm : null;
  if (Number.isFinite(center) && Number.isFinite(width) && width > 0) {
    return { startNm: center - width / 2, endNm: center + width / 2, source: 'entered' };
  }
  const ruleWidth = overlapRules ? overlapRules.filterBandDefaultNm : null;
  const defaultWidth = Number.isFinite(ruleWidth) && ruleWidth > 0 ? ruleWidth : DEFAULT_FILTER_BAND_NM;
  const peak = entry && Number.isFinite(entry.emissionPeakNm) ? entry.emissionPeakNm : NaN;
  return { startNm: peak - defaultWidth / 2, endNm: peak + defaultWidth / 2, source: 'default' };
}

// Area under one entry's schematic emission curve inside a band (midpoint
// rule, steps of at most 1 nm). Curve width is chosen as the Spectral view
// chooses it: the dye's own, else the pack-wide schematic width.
function emissionAreaInBand(entry, band, overlapRules) {
  const packWidth = overlapRules ? overlapRules.schematicEmissionFwhmNm : null;
  const fwhmNm = fwhmIsPlausible(entry.emissionFwhmNm)
    ? entry.emissionFwhmNm
    : fwhmIsPlausible(packWidth)
      ? packWidth
      : SPECTRAL_VIEW_DEFAULT_EMISSION_FWHM_NM;
  const spanNm = band.endNm - band.startNm;
  if (!Number.isFinite(spanNm) || spanNm <= 0) return 0;
  const steps = Math.ceil(spanNm);
  const stepNm = spanNm / steps;
  let area = 0;
  for (let i = 0; i < steps; i++) {
    area += spectralViewIntensityAt(band.startNm + (i + 0.5) * stepNm, entry.emissionPeakNm, fwhmNm) * stepNm;
  }
  return area;
}

// Of the light collected in the acceptor's band, the fraction that would come
// from the donor if both dyes were equally bright. 0 when neither reaches it.
function foreignLightShare(donor, acceptor, band, overlapRules) {
  const fromDonor = emissionAreaInBand(donor, band, overlapRules);
  const own = emissionAreaInBand(acceptor, band, overlapRules);
  return fromDonor + own > 0 ? fromDonor / (fromDonor + own) : 0;
}

/**
 * The pairwise spillover estimate: ONE verdict per unordered pair of 'known'
 * entries. The pair's score is the larger of the two directions of
 * foreign-light share (see foreignLightShare above). Below
 * `bleedShareFlag`: no flag. Otherwise, excitation peaks at least
 * `excitationSeparableNm` apart give severity 'info' (acquiring one channel at
 * a time should separate them); closer than that gives 'error'.
 *
 * Returns `{field, message, severity, pairKey, share, direction:{donor,
 * acceptor}, acknowledged?}` records. Order: errors, acknowledged warnings,
 * info; within a severity by descending share, ties by pairKey.
 *
 * `options.acknowledged` (optional): a normalized panelAssembly.js
 * `normalizeSpilloverAcks()` array. An ERROR whose pairKey matches one of
 * these (via the shared `spilloverPairKey`, order-independent) is downgraded
 * to `severity: 'warning'`, gets ' -- acknowledged: <reason label>' appended
 * to its message, and carries `acknowledged: true` -- the ONLY thing that can
 * turn the flag from a hard export block (conformance.js's
 * BLOCKING_SEVERITIES) into a visible, still-present warning. 'info' records
 * are never matched against acknowledgements.
 */
const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };

// Exported so ui/steps/panel.js renders the same reason label the flag
// message carries (one source; the build forbids a second private copy).
export const SPILLOVER_ACK_REASON_LABELS = Object.freeze({
  'sequential-acquisition': 'sequential acquisition',
  'filter-separated': 'filter-separated',
  'spectral-unmixing': 'spectral unmixing',
  other: 'other',
});

function findSpilloverAck(acknowledged, pairKey) {
  if (!Array.isArray(acknowledged)) return null;
  for (const ack of acknowledged) {
    if (!ack || !Array.isArray(ack.pair) || ack.pair.length !== 2) continue;
    if (spilloverPairKey(ack.pair[0], ack.pair[1]) === pairKey) return ack;
  }
  return null;
}

// Stable a/b order for one pair, never the caller's array order: entry id,
// then token, then band start (two channels carrying the same dye).
function compareSpilloverEntries(x, y, overlapRules) {
  const xId = fluorophoreEntryId(x) || x.token;
  const yId = fluorophoreEntryId(y) || y.token;
  if (xId !== yId) return xId < yId ? -1 : 1;
  if (x.token !== y.token) return x.token < y.token ? -1 : 1;
  return panelDetectionBand(x, overlapRules).startNm - panelDetectionBand(y, overlapRules).startNm;
}

export function flagPanelOverlaps(entries, overlapRules, options) {
  const known = entries.filter((e) => e.state === 'known');
  const rules = overlapRules || {};
  const bleedShareFlag = isValidBleedShare(rules.bleedShareFlag) ? rules.bleedShareFlag : DEFAULT_BLEED_SHARE_FLAG;
  const excitationSeparableNm = isValidExcitationSeparable(rules.excitationSeparableNm)
    ? rules.excitationSeparableNm
    : DEFAULT_EXCITATION_SEPARABLE_NM;
  const acknowledged = options && Array.isArray(options.acknowledged) ? options.acknowledged : [];
  const flags = [];

  for (let i = 0; i < known.length; i++) {
    for (let j = i + 1; j < known.length; j++) {
      const [a, b] = [known[i], known[j]].sort((x, y) => compareSpilloverEntries(x, y, rules));
      // Variant-aware (MITOTRACKER::mitotracker green), shared with the
      // acknowledgement model -- see panelAssembly.js fluorophoreEntryId.
      const pairKey = spilloverPairKey(fluorophoreEntryId(a), fluorophoreEntryId(b));

      const bandA = panelDetectionBand(a, rules);
      const bandB = panelDetectionBand(b, rules);
      const aIntoB = foreignLightShare(a, b, bandB, rules);
      const bIntoA = foreignLightShare(b, a, bandA, rules);
      const share = Math.max(aIntoB, bIntoA);
      const exGapNm = Math.abs(a.excitationPeakNm - b.excitationPeakNm);
      if (!(share >= bleedShareFlag) || !Number.isFinite(exGapNm)) continue;

      const [donor, acceptor, band] = aIntoB >= bIntoA ? [a, b, bandB] : [b, a, bandA];
      const lead = `${donor.token} and ${acceptor.token}: about ${Math.round(share * 100)}% of the light in the ${acceptor.token} detection band (${Math.round(band.startNm)}-${Math.round(band.endNm)} nm) would come from ${donor.token} at equal brightness`;
      const separable = exGapNm >= excitationSeparableNm;
      const flag = {
        field: 'panel',
        message: separable
          ? `${lead}. Their excitation peaks are ${Math.round(exGapNm)} nm apart, so acquiring the two channels one at a time (sequential excitation) should separate them. Estimated from schematic curves, not measured spectra.`
          : `${lead}, and their excitation peaks are only ${Math.round(exGapNm)} nm apart, so acquiring one channel at a time is unlikely to separate them. Estimated from schematic curves, not measured spectra. Change a dye, move or narrow a detection filter, or plan for spectral unmixing.`,
        severity: separable ? 'info' : 'error',
        pairKey,
        share,
        direction: { donor: donor.token, acceptor: acceptor.token },
      };
      const ack = separable ? null : findSpilloverAck(acknowledged, pairKey);
      if (ack) {
        const label = SPILLOVER_ACK_REASON_LABELS[ack.reason] || ack.reason;
        const caveat =
          ack.reason === 'sequential-acquisition'
            ? ' (this estimate says sequential acquisition alone is unlikely to separate them)'
            : '';
        flag.severity = 'warning';
        flag.message = `${flag.message} -- acknowledged: ${label}${caveat}`;
        flag.acknowledged = true;
      }
      flags.push(flag);
    }
  }

  // `pairKey` lets a caller classify/attribute a flag and match it back to an
  // acknowledgement; `acknowledged` is present only when true.
  return flags.sort(
    (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || y.share - x.share || x.pairKey.localeCompare(y.pairKey)
  );
}

/**
 * Derive the panel-level FACTS engine/controls.js's predicate DSL needs but
 * cannot compute itself -- the DSL only reads plain paths off the flat
 * assay view (evaluatePredicate never resolves an alias, never asks "is
 * this marker an antibody"), so anything that requires resolving markers
 * against the KB has to be pre-computed here and handed in as ordinary
 * data at `panel.derived.*`.
 *
 * This exists because of a real, verified defect: every 'panel'-kind
 * control rule used to share ONE predicate (`exists(markers) AND markers
 * != 'NONE'`), so on the app's own default study three of four assays
 * (SYTO9/PI, phalloidin/DAPI, DCF/DAPI -- none of them antibody-based) were
 * told to run an isotype control and a secondary-antibody-only control.
 * `hasAntibody` lets those two rules gate on the right fact instead of
 * firing as a block; `fluorophoreCount` lets single-stain/FMO controls gate
 * on actual panel complexity instead of "any markers at all";
 * `hasMarkersDeclared` replaces the old exact-string `!= 'NONE'` guard
 * (case-sensitive, untrimmed -- verified to let 'none', 'N/A', 'unstained',
 * 'label-free' all slip through) with the same sentinel-aware resolution
 * resolvePanel already does for the Color panel step, so the two surfaces
 * can never disagree about what counts as "no markers here."
 *
 * Returns `{fluorophoreCount, hasAntibody, hasTag, classes, hasMarkersDeclared}`.
 * `fluorophoreCount` counts every resolved, non-typo entry (known,
 * ambiguous-family, no-intrinsic-spectrum, spectrum-unavailable) -- a
 * phalloidin or a not-yet-drafted dye is still a real channel in the panel,
 * it just isn't 'known' to the spillover checker; only 'unrecognized'
 * tokens (likely typos) are excluded. TOTAL: never throws.
 */
export function derivePanelFacts(markersFieldText, markerIndex, markersKb, fluorophores) {
  const { panelState, entries } = resolvePanel(markersFieldText, markerIndex, markersKb, fluorophores);
  if (panelState !== 'has-entries') {
    return { fluorophoreCount: 0, hasAntibody: false, hasTag: false, classes: [], hasMarkersDeclared: false };
  }

  const recognized = entries.filter((e) => e.state !== 'unrecognized');
  const classes = new Set();
  for (const entry of recognized) {
    const markerEntry = entry.canonical ? kbMarker(markersKb, entry.canonical) : undefined;
    if (markerEntry && typeof markerEntry.class === 'string') classes.add(markerEntry.class);
  }

  return {
    fluorophoreCount: recognized.length,
    hasAntibody: classes.has('target'),
    hasTag: classes.has('tag'),
    classes: [...classes].sort(),
    hasMarkersDeclared: true,
  };
}
