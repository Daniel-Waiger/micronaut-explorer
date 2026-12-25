// Tests for engine/spectra.js: the spectral-KB loader (mirrors advisor.js/
// controls.js's discipline), the five-state marker-token resolver, the
// whole-field resolver, and the pairwise spillover estimate.
// Built and tested against SYNTHETIC fixtures only (PAN-2) -- committed-
// content guards for the REAL web/kb/spectra.json live in kbpack.test.js
// (PAN-3), mirroring advisor.test.js/controls.test.js's split.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadKb, indexKb } from '../src/core/kb.js';
import { realKb } from './fixtures.js';
import {
  derivePanelFacts,
  flagPanelOverlaps,
  loadSpectraKb,
  MAX_PLAUSIBLE_PEAK_NM,
  MIN_PLAUSIBLE_PEAK_NM,
  panelDetectionBand,
  resolveMarkerToken,
  resolveMeasurementFluorophores,
  resolvePanel,
  SPECTRAL_STATES,
} from '../src/engine/spectra.js';
import { FILTER_BANDWIDTH_BOUNDS_NM } from '../src/engine/panelAssembly.js';

// A small, self-consistent synthetic marker KB: one plain dye (ALEXA488-like),
// one family with two variants (a MitoTracker-like), one tag (a HaloTag-
// like), one moiety (a phalloidin-like), and one dye with NO spectra entry
// (a content-gap stand-in).
function markerKbFixture() {
  return loadKb({
    version: 1,
    markers: {
      DYEA: { aliases: ['dyea'], freeTextAliases: ['dyea'], class: 'dye', isFamily: false, variants: [] },
      DYEB: { aliases: ['dyeb'], freeTextAliases: ['dyeb'], class: 'dye', isFamily: false, variants: [] },
      DYEGAP: { aliases: ['dyegap'], freeTextAliases: ['dyegap'], class: 'dye', isFamily: false, variants: [] },
      FAMILYDYE: {
        aliases: ['familydye', 'familydye red', 'familydye green'],
        freeTextAliases: ['familydye', 'familydye red', 'familydye green'],
        class: 'dye',
        isFamily: true,
        variants: ['familydye red', 'familydye green'],
      },
      TAGX: { aliases: ['tagx'], freeTextAliases: ['tagx'], class: 'tag', isFamily: false, variants: [] },
      MOIETYX: { aliases: ['moietyx'], freeTextAliases: ['moietyx'], class: 'moiety', isFamily: false, variants: [] },
      // An antibody TARGET (e.g. Sox2) -- distinct from MOIETYX (a
      // direct-conjugate probe, no antibody involved). derivePanelFacts's
      // hasAntibody must key on THIS class, not 'moiety'.
      TARGETX: { aliases: ['targetx'], freeTextAliases: ['targetx'], class: 'target', isFamily: false, variants: [] },
      // A hyphenated-alias stand-in (mirrors the real KB's 'calcein-am',
      // 'fura-2', 'texas-red', ...): splitMarkers's own delimiter set
      // includes '-', so this alias can ONLY be reached via resolvePanel's
      // rejoin pass, never via a single splitMarkers token.
      HYDYE: { aliases: ['hy-dye'], freeTextAliases: ['hy-dye'], class: 'dye', isFamily: false, variants: [] },
    },
    ambiguousInFreeText: [],
  }).kb;
}

function spectraFixture() {
  return loadSpectraKb({
    version: 1,
    overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50, reviewStatus: 'claude-drafted' },
    fluorophores: {
      DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, reviewStatus: 'claude-drafted' },
      DYEB: { excitationPeakNm: 493, emissionPeakNm: 518, reviewStatus: 'claude-drafted' },
      FAMILYDYE: {
        isFamily: true,
        reviewStatus: 'claude-drafted',
        variants: {
          'familydye red': { excitationPeakNm: 579, emissionPeakNm: 599 },
          'familydye green': { excitationPeakNm: 490, emissionPeakNm: 516 },
        },
      },
      // DYEGAP deliberately has NO entry here -- the content-gap stand-in.
      HYDYE: { excitationPeakNm: 550, emissionPeakNm: 570, reviewStatus: 'claude-drafted' },
    },
  }).fluorophores;
}

function fixtures() {
  const markersKb = markerKbFixture();
  const markerIndex = indexKb(markersKb);
  const fluorophores = spectraFixture();
  return { markersKb, markerIndex, fluorophores };
}

// --- loadSpectraKb: shape and totality --------------------------------------

test('a well-formed pack loads with zero issues', () => {
  const { fluorophores, overlapRules, issues } = loadSpectraKb({
    version: 1,
    overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50, reviewStatus: 'claude-drafted' },
    fluorophores: { DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, reviewStatus: 'claude-drafted' } },
  });
  assert.equal(issues.length, 0);
  assert.equal(overlapRules.bleedShareFlag, 0.2);
  assert.equal(overlapRules.excitationSeparableNm, 50);
  assert.equal(overlapRules.schematicEmissionFwhmNm, 50);
  assert.deepEqual(fluorophores.DYEA, { isFamily: false, reviewStatus: 'claude-drafted', excitationPeakNm: 490, emissionPeakNm: 525 });
});

test('an absent or malformed pack (undefined/null/array/string) reports an issue, never throws', () => {
  for (const raw of [undefined, null, [], 'nope']) {
    const { fluorophores, overlapRules, issues } = loadSpectraKb(raw);
    assert.deepEqual(fluorophores, {});
    assert.ok(overlapRules.bleedShareFlag > 0);
    assert.ok(issues.length > 0, String(raw));
  }
});

test('a wrong version is reported but does not throw', () => {
  const { issues } = loadSpectraKb({ version: 2, fluorophores: {} });
  assert.match(issues[0].message, /version is 2, expected 1/);
});

test('an unrecognized top-level key on a fluorophore entry is REPORTED but does not drop the entry', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: { DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, bogus: true } },
  });
  assert.ok(fluorophores.DYEA);
  assert.match(issues[0].message, /unrecognized property 'bogus'/);
});

test('a fluorophore entry missing numeric peaks is dropped and reported, others survive', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: {
      GOOD: { excitationPeakNm: 490, emissionPeakNm: 525 },
      BAD: { excitationPeakNm: 'nope' },
    },
  });
  assert.ok(fluorophores.GOOD);
  assert.equal(fluorophores.BAD, undefined);
  assert.ok(issues.some((i) => i.field === 'BAD' && /missing numeric/.test(i.message)));
});

test('an implausible peak pair (out of range, or emission <= excitation) is dropped and reported, others survive', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: {
      GOOD: { excitationPeakNm: 490, emissionPeakNm: 525 },
      TRANSPOSED: { excitationPeakNm: 525, emissionPeakNm: 490 }, // emission <= excitation: impossible Stokes shift
      TOOLOW: { excitationPeakNm: 100, emissionPeakNm: 150 }, // below the visible/near-UV floor
      TOOHIGH: { excitationPeakNm: 850, emissionPeakNm: 950 }, // above the near-IR ceiling
      EQUAL: { excitationPeakNm: 500, emissionPeakNm: 500 }, // zero Stokes shift: also impossible
    },
  });
  assert.ok(fluorophores.GOOD);
  for (const bad of ['TRANSPOSED', 'TOOLOW', 'TOOHIGH', 'EQUAL']) {
    assert.equal(fluorophores[bad], undefined, bad);
    assert.ok(
      issues.some((i) => i.field === bad && /implausible/.test(i.message)),
      bad
    );
  }
});

test("a family variant with an implausible peak pair is dropped and reported, sibling variants survive", () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: {
      FAM: {
        isFamily: true,
        variants: {
          'fam red': { excitationPeakNm: 579, emissionPeakNm: 599 },
          'fam transposed': { excitationPeakNm: 599, emissionPeakNm: 579 },
        },
      },
    },
  });
  assert.ok(fluorophores.FAM.variants['fam red']);
  assert.equal(fluorophores.FAM.variants['fam transposed'], undefined);
  assert.ok(issues.some((i) => i.field === 'FAM' && /variant 'fam transposed' has an implausible/.test(i.message)));
});

test('a valid emissionFwhmNm is kept on both a direct entry and a family variant', () => {
  const { fluorophores } = loadSpectraKb({
    version: 1,
    fluorophores: {
      DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, emissionFwhmNm: 40 },
      FAM: { isFamily: true, variants: { 'fam red': { excitationPeakNm: 579, emissionPeakNm: 599, emissionFwhmNm: 55 } } },
    },
  });
  assert.equal(fluorophores.DYEA.emissionFwhmNm, 40);
  assert.equal(fluorophores.FAM.variants['fam red'].emissionFwhmNm, 55);
});

test('a missing emissionFwhmNm is simply absent, never a fabricated default, and reports no issue', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50, reviewStatus: 'claude-drafted' },
    fluorophores: { DYEA: { excitationPeakNm: 490, emissionPeakNm: 525 } },
  });
  assert.equal('emissionFwhmNm' in fluorophores.DYEA, false);
  assert.equal(issues.length, 0);
});

test('an implausible emissionFwhmNm is dropped and reported, but does not drop the whole entry', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: {
      DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, emissionFwhmNm: -5 },
      FAM: { isFamily: true, variants: { 'fam red': { excitationPeakNm: 579, emissionPeakNm: 599, emissionFwhmNm: 'wide' } } },
    },
  });
  assert.ok(fluorophores.DYEA);
  assert.equal('emissionFwhmNm' in fluorophores.DYEA, false);
  assert.ok(fluorophores.FAM.variants['fam red']);
  assert.equal('emissionFwhmNm' in fluorophores.FAM.variants['fam red'], false);
  assert.ok(issues.some((i) => i.field === 'DYEA' && /implausible emissionFwhmNm/.test(i.message)));
  assert.ok(issues.some((i) => i.field === 'FAM' && /implausible emissionFwhmNm/.test(i.message)));
});

test("a family entry ('isFamily: true') requires a non-empty 'variants' object", () => {
  for (const variants of [undefined, {}, [], 'nope']) {
    const { fluorophores, issues } = loadSpectraKb({
      version: 1,
      fluorophores: { FAM: { isFamily: true, variants } },
    });
    assert.equal(fluorophores.FAM, undefined, String(variants));
    assert.ok(issues.some((i) => /'variants' must be a non-empty object/.test(i.message)));
  }
});

test('a family variant missing numeric peaks is dropped and reported, sibling variants survive', () => {
  const { fluorophores, issues } = loadSpectraKb({
    version: 1,
    fluorophores: {
      FAM: {
        isFamily: true,
        variants: {
          'fam red': { excitationPeakNm: 579, emissionPeakNm: 599 },
          'fam bad': { excitationPeakNm: 'nope' },
        },
      },
    },
  });
  assert.ok(fluorophores.FAM.variants['fam red']);
  assert.equal(fluorophores.FAM.variants['fam bad'], undefined);
  assert.ok(issues.some((i) => /variant 'fam bad' is missing numeric/.test(i.message)));
});

test('missing/non-numeric overlapRules thresholds default and are reported, never throw', () => {
  const { overlapRules, issues } = loadSpectraKb({ version: 1, fluorophores: {}, overlapRules: {} });
  assert.equal(overlapRules.bleedShareFlag, 0.2);
  assert.equal(overlapRules.excitationSeparableNm, 50);
  assert.equal(overlapRules.schematicEmissionFwhmNm, 50);
  assert.equal(overlapRules.reviewStatus, 'claude-drafted');
  assert.ok(issues.some((i) => /bleedShareFlag must be/.test(i.message)));
  assert.ok(issues.some((i) => /excitationSeparableNm must be/.test(i.message)));
});

test('loader: the two spillover thresholds are validated, and retired peak-proximity keys are ignored', () => {
  const load = (rules) => loadSpectraKb({ version: 1, fluorophores: {}, overlapRules: rules });
  const good = { bleedShareFlag: 0.3, excitationSeparableNm: 80 };
  const onlyMissingShare = load({ excitationSeparableNm: 80 });
  assert.equal(onlyMissingShare.overlapRules.bleedShareFlag, 0.2);
  assert.equal(onlyMissingShare.issues.length, 1);
  for (const bad of [1.5, 1, 0, -0.1, NaN, '0.2']) {
    const out = load({ ...good, bleedShareFlag: bad });
    assert.equal(out.overlapRules.bleedShareFlag, 0.2, String(bad));
    assert.equal(out.issues.length, 1, String(bad));
  }
  for (const bad of [0, 0.5, 301, Infinity, '50']) {
    const out = load({ ...good, excitationSeparableNm: bad });
    assert.equal(out.overlapRules.excitationSeparableNm, 50, String(bad));
    assert.equal(out.issues.length, 1, String(bad));
  }
  const oldKeys = load({ ...good, emissionProximityNm: 25, excitationProximityNm: 20 });
  assert.deepEqual(oldKeys.issues, []);
  assert.equal('emissionProximityNm' in oldKeys.overlapRules, false);
  assert.equal(oldKeys.overlapRules.bleedShareFlag, 0.3);
  assert.equal(oldKeys.overlapRules.excitationSeparableNm, 80);
});

test('schematic curve width is data-driven, backwards-compatible, and rejects implausible provided values', () => {
  const supplied = loadSpectraKb({
    version: 1,
    fluorophores: {},
    overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50, schematicEmissionFwhmNm: 72 },
  });
  assert.equal(supplied.overlapRules.schematicEmissionFwhmNm, 72);
  assert.deepEqual(supplied.issues, []);

  const absent = loadSpectraKb({
    version: 1,
    fluorophores: {},
    overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50 },
  });
  assert.equal(absent.overlapRules.schematicEmissionFwhmNm, 50);
  assert.deepEqual(absent.issues, []);

  for (const bad of [-1, 0, 301, Infinity, '50']) {
    const malformed = loadSpectraKb({
      version: 1,
      fluorophores: {},
      overlapRules: { bleedShareFlag: 0.2, excitationSeparableNm: 50, schematicEmissionFwhmNm: bad },
    });
    assert.equal(malformed.overlapRules.schematicEmissionFwhmNm, 50, String(bad));
    assert.ok(malformed.issues.some((i) => /schematicEmissionFwhmNm/.test(i.message)), String(bad));
  }
});

// --- resolveMarkerToken: the five-state resolution --------------------------

test('SPECTRAL_STATES names exactly the five documented states', () => {
  assert.deepEqual(SPECTRAL_STATES, ['unrecognized', 'ambiguous-family', 'no-intrinsic-spectrum', 'spectrum-unavailable', 'known']);
});

test("an unknown token resolves 'unrecognized', canonical null", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const resolved = resolveMarkerToken('TOTALLY-MADE-UP', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'unrecognized');
  assert.equal(resolved.canonical, null);
});

test("a tag/moiety class resolves 'no-intrinsic-spectrum' even with no spectra.json entry", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  assert.equal(resolveMarkerToken('TAGX', markerIndex, markersKb, fluorophores).state, 'no-intrinsic-spectrum');
  assert.equal(resolveMarkerToken('MOIETYX', markerIndex, markersKb, fluorophores).state, 'no-intrinsic-spectrum');
});

test("a real dye/protein canonical with no spectra.json entry resolves 'spectrum-unavailable'", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const resolved = resolveMarkerToken('DYEGAP', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'spectrum-unavailable');
  assert.equal(resolved.canonical, 'DYEGAP');
});

test("a bare family name (no variant specified) resolves 'ambiguous-family'", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const resolved = resolveMarkerToken('FAMILYDYE', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'ambiguous-family');
  assert.equal(resolved.canonical, 'FAMILYDYE');
});

test("a specific family variant resolves 'known' with that variant's peaks", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const resolved = resolveMarkerToken('FAMILYDYE RED', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'known');
  assert.equal(resolved.excitationPeakNm, 579);
  assert.equal(resolved.emissionPeakNm, 599);
});

test("a plain (non-family) recognized dye with a spectra.json entry resolves 'known'", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const resolved = resolveMarkerToken('DYEA', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'known');
  assert.equal(resolved.excitationPeakNm, 490);
  assert.equal(resolved.emissionPeakNm, 525);
  assert.equal(resolved.reviewStatus, 'claude-drafted');
});

test("resolveMarkerToken carries a resolved fluorophore's emissionFwhmNm through to the caller (plain and family-variant), absent when the pack has none", () => {
  const { markerIndex, markersKb } = fixtures();
  const { fluorophores } = loadSpectraKb({
    version: 1,
    fluorophores: {
      DYEA: { excitationPeakNm: 490, emissionPeakNm: 525, emissionFwhmNm: 40 },
      FAMILYDYE: {
        isFamily: true,
        variants: { 'familydye red': { excitationPeakNm: 579, emissionPeakNm: 599, emissionFwhmNm: 55 } },
      },
      HYDYE: { excitationPeakNm: 550, emissionPeakNm: 570 }, // no width authored -- must stay absent, not defaulted
    },
  });
  assert.equal(resolveMarkerToken('DYEA', markerIndex, markersKb, fluorophores).emissionFwhmNm, 40);
  assert.equal(resolveMarkerToken('FAMILYDYE RED', markerIndex, markersKb, fluorophores).emissionFwhmNm, 55);
  assert.equal(resolveMarkerToken('HYDYE', markerIndex, markersKb, fluorophores).emissionFwhmNm, undefined);
});

test('resolution is case/whitespace-insensitive on the token, matching splitMarkers uppercasing', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  assert.equal(resolveMarkerToken('  dyea  ', markerIndex, markersKb, fluorophores).state, 'known');
  assert.equal(resolveMarkerToken('DyeA', markerIndex, markersKb, fluorophores).state, 'known');
});

test('resolveMarkerToken never throws on malformed inputs', () => {
  assert.doesNotThrow(() => resolveMarkerToken('', undefined, undefined, undefined));
  assert.doesNotThrow(() => resolveMarkerToken(null, {}, {}, {}));
  assert.doesNotThrow(() => resolveMarkerToken('DYEA', { aliasToCanonical: undefined }, {}, {}));
});

test("a resolved family variant carries 'variantKey' (the matched variant), a non-family 'known' entry does not", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const familyResolved = resolveMarkerToken('FAMILYDYE RED', markerIndex, markersKb, fluorophores);
  assert.equal(familyResolved.variantKey, 'familydye red');
  const plainResolved = resolveMarkerToken('DYEA', markerIndex, markersKb, fluorophores);
  assert.equal(plainResolved.variantKey, undefined);
});

// --- resolvePanel: the whole-field resolution -------------------------------

test("an empty/whitespace-only markers field resolves panelState 'unanswered' with no entries", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  for (const text of ['', '   ', undefined, null]) {
    const { panelState, entries } = resolvePanel(text, markerIndex, markersKb, fluorophores);
    assert.equal(panelState, 'unanswered', String(text));
    assert.deepEqual(entries, []);
  }
});

test("a filled markers field resolves panelState 'has-entries', one per distinct canonical", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { panelState, entries } = resolvePanel('DyeA-DyeB', markerIndex, markersKb, fluorophores);
  assert.equal(panelState, 'has-entries');
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((e) => e.canonical),
    ['DYEA', 'DYEB']
  );
});

test('a marker typed twice under different casing/spacing dedupes to one entry, keeping the first-seen spelling', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('DyeA, dyea , DYEA', markerIndex, markersKb, fluorophores);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].token, 'DYEA'); // splitMarkers uppercases every token before this ever sees it
});

test('unrecognized tokens dedupe by their own text (no canonical to key on) instead of collapsing into one', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('NOPE1-NOPE2-NOPE1', markerIndex, markersKb, fluorophores);
  assert.deepEqual(
    entries.map((e) => e.token),
    ['NOPE1', 'NOPE2']
  );
});

test('two different colors of the same family both survive as distinct entries, not collapsed by shared canonical', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('FamilyDye Red, FamilyDye Green', markerIndex, markersKb, fluorophores);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((e) => e.variantKey),
    ['familydye red', 'familydye green']
  );
  assert.ok(entries.every((e) => e.canonical === 'FAMILYDYE' && e.state === 'known'));
});

test('a marker typed twice as the SAME family variant still dedupes to one entry', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('FamilyDye Red, familydye red', markerIndex, markersKb, fluorophores);
  assert.equal(entries.length, 1);
});

test('a hyphenated alias unreachable by a single splitMarkers token is recovered by the rejoin pass', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('Hy-Dye', markerIndex, markersKb, fluorophores);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].state, 'known');
  assert.equal(entries[0].canonical, 'HYDYE');
});

test('the hyphen rejoin pass does not falsely glue two unrelated markers together', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { entries } = resolvePanel('DyeA-DyeB', markerIndex, markersKb, fluorophores);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((e) => e.canonical),
    ['DYEA', 'DYEB']
  );
});

test("the app's own no-markers sentinels ('NONE', 'N/A', 'unstained', ...) resolve panelState 'no-markers-declared', not per-token 'unrecognized'", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  for (const text of ['NONE', 'none', ' NONE ', 'N/A', 'n/a', 'unstained', 'label-free', 'Unknown', 'TBD']) {
    const { panelState, entries } = resolvePanel(text, markerIndex, markersKb, fluorophores);
    assert.equal(panelState, 'no-markers-declared', String(text));
    assert.deepEqual(entries, []);
  }
});

test('a sentinel word embedded in longer prose is NOT treated as a no-markers declaration', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const { panelState } = resolvePanel('none yet, TBD pending panel design', markerIndex, markersKb, fluorophores);
  assert.equal(panelState, 'has-entries');
});

// --- flagPanelOverlaps: the pairwise spillover estimate ----------------------

function known(token, canonical, excitationPeakNm, emissionPeakNm) {
  return { token, canonical, state: 'known', excitationPeakNm, emissionPeakNm, reviewStatus: 'claude-drafted' };
}

const PAIR_RULES = { bleedShareFlag: 0.2, excitationSeparableNm: 50 };

test('two co-emitting entries with close excitation flag severity error with share, direction and both gaps', () => {
  const flags = flagPanelOverlaps([known('A', 'A', 400, 500), known('B', 'B', 415, 510)], PAIR_RULES);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].severity, 'error');
  assert.ok(flags[0].share >= 0.2 && flags[0].share < 1);
  assert.deepEqual(flags[0].direction, { donor: 'A', acceptor: 'B' });
  assert.match(
    flags[0].message,
    /^A and B: about \d+% of the light in the B detection band \(495-525 nm\) would come from A at equal brightness, and their excitation peaks are only 15 nm apart, so acquiring one channel at a time is unlikely to separate them\. Estimated from schematic curves, not measured spectra\. Change a dye, move or narrow a detection filter, or plan for spectral unmixing\.$/
  );
});

test('excitation peaks at least excitationSeparableNm apart turn the same emission overlap into info', () => {
  const flags = flagPanelOverlaps([known('A', 'A', 400, 500), known('B', 'B', 450, 510)], PAIR_RULES);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].severity, 'info');
  assert.match(
    flags[0].message,
    /^A and B: about \d+% of the light in the B detection band \(495-525 nm\) would come from A at equal brightness\. Their excitation peaks are 50 nm apart, so acquiring the two channels one at a time \(sequential excitation\) should separate them\. Estimated from schematic curves, not measured spectra\.$/
  );
});

test('close excitation alone (emission far apart) is no longer flagged', () => {
  assert.deepEqual(flagPanelOverlaps([known('A', 'A', 400, 500), known('B', 'B', 415, 600)], PAIR_RULES), []);
});

test('panelDetectionBand: entered filter, else the default band around the emission peak', () => {
  const entry = known('A', 'A', 400, 500);
  assert.deepEqual(panelDetectionBand(entry, PAIR_RULES), { startNm: 485, endNm: 515, source: 'default' });
  assert.deepEqual(panelDetectionBand(entry, { filterBandDefaultNm: 40 }), { startNm: 480, endNm: 520, source: 'default' });
  assert.deepEqual(panelDetectionBand({ ...entry, filterCenterNm: 530, filterBandwidthNm: 20 }, PAIR_RULES), { startNm: 520, endNm: 540, source: 'entered' });
  assert.equal(panelDetectionBand({ ...entry, filterCenterNm: 530, filterBandwidthNm: null }, PAIR_RULES).source, 'default');
  assert.doesNotThrow(() => panelDetectionBand(undefined, undefined));
});

test('the same dye in two channels is one error; a filter that collects neither dye scores nothing', () => {
  const twice = flagPanelOverlaps([known('A', 'A', 400, 500), known('A', 'A', 400, 500)], PAIR_RULES);
  assert.deepEqual(twice.map((f) => [f.severity, f.pairKey, f.share]), [['error', 'A|A', 0.5]]);
  const farOff = { filterCenterNm: 900, filterBandwidthNm: 1 };
  const dark = [{ ...known('A', 'A', 300, 320), emissionFwhmNm: 5, ...farOff }, { ...known('B', 'B', 300, 325), emissionFwhmNm: 5, ...farOff }];
  assert.deepEqual(flagPanelOverlaps(dark, PAIR_RULES), []);
  const noPeaks = [{ token: 'X', canonical: 'X', state: 'known' }, known('B', 'B', 415, 510)];
  assert.deepEqual(flagPanelOverlaps(noPeaks, PAIR_RULES), []);
});

test('non-known entries (unrecognized/ambiguous/etc.) never participate in the pairwise scan', () => {
  const entries = [
    known('A', 'A', 400, 500),
    { token: 'B', canonical: null, state: 'unrecognized' },
    { token: 'C', canonical: 'C', state: 'spectrum-unavailable' },
  ];
  const flags = flagPanelOverlaps(entries, { bleedShareFlag: 0.2, excitationSeparableNm: 50 });
  assert.deepEqual(flags, []);
});

test('flags order errors, then acknowledged warnings, then info, by descending share, whatever the input order', () => {
  const entries = [known('A', 'A', 400, 500), known('B', 'B', 405, 505), known('C', 'C', 460, 515), known('D', 'D', 410, 512)];
  const options = { acknowledged: [{ pair: ['A', 'B'], reason: 'other' }] };
  const first = flagPanelOverlaps(entries, PAIR_RULES, options);
  const second = flagPanelOverlaps(entries.slice().reverse(), PAIR_RULES, options);
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((f) => f.severity),
    ['error', 'error', 'warning', 'info', 'info', 'info']
  );
  for (const severity of ['error', 'info']) {
    const shares = first.filter((f) => f.severity === severity).map((f) => f.share);
    assert.deepEqual(shares, [...shares].sort((x, y) => y - x), severity);
  }
  assert.deepEqual(first.map((f) => f.pairKey), ['B|D', 'A|D', 'A|B', 'C|D', 'B|C', 'A|C']);
});

test('flagPanelOverlaps never throws on an empty or malformed overlapRules', () => {
  assert.doesNotThrow(() => flagPanelOverlaps([], undefined));
  assert.doesNotThrow(() => flagPanelOverlaps([known('A', 'A', 400, 500)], {}));
});

test('flagPanelOverlaps keeps pairKey on every returned flag (A2/A3 wiring: the ack-matching key)', () => {
  const entries = [known('A', 'A', 400, 500), known('B', 'B', 460, 510)];
  const flags = flagPanelOverlaps(entries, { bleedShareFlag: 0.2, excitationSeparableNm: 50 });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].pairKey, 'A|B');
});

test('flagPanelOverlaps: an acknowledged pair (order-independent) downgrades its error to a warning, appends the reason label, and marks acknowledged: true', () => {
  const entries = [known('A', 'A', 400, 500), known('B', 'B', 415, 510)];
  const acknowledged = [{ pair: ['B', 'A'], reason: 'filter-separated', at: '2026-01-01T00:00:00.000Z' }];

  const bare = flagPanelOverlaps(entries, PAIR_RULES);
  assert.equal(bare[0].severity, 'error');
  assert.equal(bare[0].acknowledged, undefined);

  const acked = flagPanelOverlaps(entries, PAIR_RULES, { acknowledged });
  assert.equal(acked.length, 1);
  assert.equal(acked[0].severity, 'warning');
  assert.equal(acked[0].acknowledged, true);
  assert.match(acked[0].message, /acknowledged: filter-separated$/);
  assert.equal(acked[0].pairKey, 'A|B');
});

test('flagPanelOverlaps: an acknowledgement for a DIFFERENT pair leaves an error alone, and never touches info', () => {
  const rules = PAIR_RULES;
  const flags = flagPanelOverlaps([known('A', 'A', 400, 500), known('B', 'B', 415, 510)], rules, {
    acknowledged: [{ pair: ['X', 'Y'], reason: 'other' }],
  });
  assert.equal(flags[0].severity, 'error');

  const infoOnly = flagPanelOverlaps([known('A', 'A', 400, 500), known('B', 'B', 460, 510)], rules, {
    acknowledged: [{ pair: ['A', 'B'], reason: 'other' }],
  });
  assert.equal(infoOnly.length, 1);
  assert.equal(infoOnly[0].severity, 'info');
  assert.equal(infoOnly[0].acknowledged, undefined);
});

test('flagPanelOverlaps never throws on a malformed `acknowledged` option', () => {
  const entries = [known('A', 'A', 400, 500), known('B', 'B', 415, 510)];
  const rules = { bleedShareFlag: 0.2, excitationSeparableNm: 50 };
  assert.doesNotThrow(() => flagPanelOverlaps(entries, rules, undefined));
  assert.doesNotThrow(() => flagPanelOverlaps(entries, rules, null));
  assert.doesNotThrow(() => flagPanelOverlaps(entries, rules, {}));
  assert.doesNotThrow(() => flagPanelOverlaps(entries, rules, { acknowledged: 'nope' }));
  assert.doesNotThrow(() => flagPanelOverlaps(entries, rules, { acknowledged: [null, {}, { pair: ['A'] }] }));
});

// --- derivePanelFacts: the panel-level facts engine/controls.js gates on ---
// (fixes a real, verified defect: every 'panel'-kind control rule shared
// ONE predicate, so an isotype/secondary-antibody control fired on panels
// that never used an antibody at all -- see this function's own header.)

test("an empty or 'no markers declared' field derives an all-false/zero shape, never a throw", () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  for (const text of ['', '   ', 'NONE', 'n/a', 'unstained']) {
    const facts = derivePanelFacts(text, markerIndex, markersKb, fluorophores);
    assert.deepEqual(facts, { fluorophoreCount: 0, hasAntibody: false, hasTag: false, classes: [], hasMarkersDeclared: false }, text);
  }
});

test('fluorophoreCount counts every resolved, non-typo entry -- a tag/moiety/gap still counts as a real channel', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  // DYEA (known), TAGX (no-intrinsic-spectrum), DYEGAP (spectrum-unavailable),
  // BOGUS (unrecognized -- excluded).
  const facts = derivePanelFacts('DyeA, TagX, DyeGap, Bogus', markerIndex, markersKb, fluorophores);
  assert.equal(facts.fluorophoreCount, 3);
  assert.equal(facts.hasMarkersDeclared, true);
});

test('hasAntibody is true only when a resolved marker is class "target", not merely "moiety"', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const withTarget = derivePanelFacts('DyeA, TargetX', markerIndex, markersKb, fluorophores);
  assert.equal(withTarget.hasAntibody, true);

  const withMoietyOnly = derivePanelFacts('DyeA, MoietyX', markerIndex, markersKb, fluorophores);
  assert.equal(withMoietyOnly.hasAntibody, false, 'a direct-conjugate moiety (no antibody) must not set hasAntibody');
});

test('hasTag is true only when a resolved marker is class "tag"', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  assert.equal(derivePanelFacts('TagX', markerIndex, markersKb, fluorophores).hasTag, true);
  assert.equal(derivePanelFacts('DyeA', markerIndex, markersKb, fluorophores).hasTag, false);
});

test('classes lists every distinct resolved class, sorted, deduplicated', () => {
  const { markerIndex, markersKb, fluorophores } = fixtures();
  const facts = derivePanelFacts('DyeA, DyeB, TagX', markerIndex, markersKb, fluorophores);
  assert.deepEqual(facts.classes, ['dye', 'tag']);
});

test('derivePanelFacts never throws on malformed inputs', () => {
  assert.doesNotThrow(() => derivePanelFacts(undefined, undefined, undefined, undefined));
  assert.doesNotThrow(() => derivePanelFacts(null, {}, {}, {}));
});

// ============================================================================
// Committed-content guards for the REAL web/kb/spectra.json (PAN-3), mirroring
// advisor.test.js/controls.test.js's split between synthetic-fixture tests
// (above) and real-content guards (below).
// ============================================================================

const here = path.dirname(fileURLToPath(import.meta.url));
const realSpectraRaw = JSON.parse(readFileSync(path.join(here, '..', 'kb', 'spectra.json'), 'utf-8'));
const realMarkersRaw = JSON.parse(readFileSync(path.join(here, '..', 'kb', 'markers.json'), 'utf-8'));
const sourceLedgerRaw = JSON.parse(
  readFileSync(
    path.join(here, '..', '..', 'docs', 'references', 'planner-fluorophore-sources.json'),
    'utf-8'
  )
);

const SOURCE_VARIANT_KEYS = {
  LYSOTRACKERBLUE: 'lysotracker blue',
  LYSOTRACKERYELLOW: 'lysotracker yellow',
  LYSOTRACKERDEEPRED: 'lysotracker deep red',
  LIVEDEADAQUA: 'livedead aqua',
  LIVEDEADYELLOW: 'livedead yellow',
  LIVEDEADNEARIR: 'livedead near ir',
  SYTO40: 'syto 40',
  SYTO41: 'syto 41',
  SYTO42: 'syto 42',
  SYTO45: 'syto 45',
  SYTORNASELECT: 'syto rnaselect',
  MITOTRACKERGREEN: 'mitotracker green',
  MITOTRACKERORANGE: 'mitotracker orange',
  MITOTRACKERRED: 'mitotracker red',
  MITOTRACKERDEEPRED: 'mitotracker deep red',
  LYSOTRACKERGREEN: 'lysotracker green',
  LYSOTRACKERRED: 'lysotracker red',
  SYTOXBLUE: 'sytox blue',
  SYTOXGREEN: 'sytox green',
  SYTOXORANGE: 'sytox orange',
  SYTOXRED: 'sytox red',
  BODIPYFL: 'bodipy fl',
  BODIPYTMR: 'bodipy tmr',
  BODIPYTR: 'bodipy tr',
  BODIPY630: 'bodipy 630',
  CELLMASKGREEN: 'cellmask green',
  CELLMASKORANGE: 'cellmask orange',
  CELLMASKDEEPRED: 'cellmask deep red',
  ERTRACKERGREEN: 'er-tracker green',
  ERTRACKERRED: 'er-tracker red',
  SYTO9: 'syto9',
  SYTO13: 'syto13',
  SYTO60: 'syto60',
  SYTO82: 'syto82',
  SYTO85: 'syto85',
  LIVEDEADBLUE: 'livedead blue',
  LIVEDEADGREEN: 'livedead green',
  LIVEDEADVIOLET: 'livedead violet',
  LIVEDEADRED: 'livedead red',
  LIVEDEADFARRED: 'livedead far red',
};

// The canonicals deliberately excluded from spectra.json as honest content
// gaps (docs/plans/planner-web-color-panel.md), updated by the alpha-
// readiness content pass: BODIPY/CELLMASK/ERTRACKER were promoted to real
// families with named variants (no longer gaps), and SOX/SOX2 were
// reclassified 'moiety' (they are antibody targets, not dyes -- covered by
// the tag/moiety branch below, not this list) rather than staying dyes with
// no spectrum. What remains genuinely uncovered:
//   - RFP: heterogeneous, "RFP" is not one protein.
//   - FURA2: ratiometric (two excitation peaks by Ca2+ state) -- does not
//     fit this app's single-peak model at all.
// Named explicitly so an accidental future omission (rather than a
// deliberate one) fails this guard loudly.
// (ARL was removed from markers.json entirely as an unidentified leftover
// example value, so it no longer needs a guard entry here.)
const DELIBERATELY_UNCOVERED = new Set(['RFP', 'FURA2', 'HALO', 'SNAP', 'CLIP', 'PHALLOIDIN', 'WGA']);

test('the real web/kb/spectra.json loads with zero issues', () => {
  const { issues } = loadSpectraKb(realSpectraRaw);
  assert.deepEqual(issues, []);
});

test('all 136 direct and 40 family additions exactly match the source ledger and runtime whitelist', () => {
  assert.equal(sourceLedgerRaw.directRecords.length, 136);
  assert.equal(sourceLedgerRaw.familyVariantRecords.length, 40);
  const directFields = new Set([
    'excitationPeakNm',
    'emissionPeakNm',
    // emissionFwhmNm (color-panel curve-shape patch) is a claude-drafted
    // CLASS-based estimate, not a vendor-sourced peak -- it deliberately has
    // no ledger row of its own and isn't value-checked below, only allowed
    // to be present without failing this "no undocumented field" guard.
    'emissionFwhmNm',
    'reviewStatus',
    'note',
  ]);

  for (const row of sourceLedgerRaw.directRecords) {
    const entry = realSpectraRaw.fluorophores[row.id];
    assert.ok(entry && entry.isFamily !== true, `${row.id}: missing direct spectrum`);
    assert.deepEqual(
      Object.keys(entry).filter((key) => !directFields.has(key)),
      [],
      `${row.id}: unrecognized runtime field`
    );
    assert.equal(entry.excitationPeakNm, row.excitationPeakNm, `${row.id}: excitation`);
    assert.equal(entry.emissionPeakNm, row.emissionPeakNm, `${row.id}: emission`);
    assert.equal(entry.note, row.measurementContext, `${row.id}: condition note`);
    // Every direct record's numeric peaks (and note) match this ledger row
    // exactly (checked above), so its reviewStatus has been upgraded from
    // the default 'claude-drafted' to 'source-cited' -- see
    // docs/references/planner-fluorophore-sources.json's sourceUrl/
    // retrievalDate for the citation. Family records (below) are different:
    // reviewStatus lives on the whole family entry, not per variant, so a
    // family may only be upgraded once EVERY variant it declares has a
    // ledger row -- otherwise the upgrade would falsely certify whichever
    // sibling variants remain unsourced. Most families here now clear that
    // bar (MITOTRACKER, LYSOTRACKER, SYTOX, BODIPY, CELLMASK, SYTO, LIVEDEAD);
    // ERTRACKER doesn't (its 'blue-white dpx' variant's emission is a range,
    // not a point value) and so stays 'claude-drafted' despite having two of
    // its three variants ledgered. See the fullyCovered computation below,
    // which is data-driven rather than a hardcoded family list.
    assert.equal(entry.reviewStatus, 'source-cited', `${row.id}: review status`);
    assert.ok(realMarkersRaw.markers[row.id], `${row.id}: missing marker canonical`);
    assert.ok(
      300 <= entry.excitationPeakNm &&
        entry.excitationPeakNm < entry.emissionPeakNm &&
        entry.emissionPeakNm <= 900,
      `${row.id}: implausible peak pair`
    );
  }

  // Group ledger rows by family so we can tell, PER FAMILY and computed from
  // the data (not a hardcoded family list), whether every variant that
  // family's spectra.json entry declares has a corresponding ledger row. Only
  // when that coverage is total may the family's single, whole-entry
  // reviewStatus be 'source-cited' -- a family with any uncited sibling
  // variant must stay 'claude-drafted', because upgrading it would falsely
  // certify those siblings too (see ERTRACKER: 2 of its 3 variants are
  // ledgered, its 'blue-white dpx' variant is not, so it stays drafted).
  const ledgerVariantKeysByFamily = new Map();
  for (const row of sourceLedgerRaw.familyVariantRecords) {
    const variantKey = SOURCE_VARIANT_KEYS[row.id];
    assert.ok(variantKey, `${row.id}: missing runtime variant-key mapping`);
    if (!ledgerVariantKeysByFamily.has(row.family)) ledgerVariantKeysByFamily.set(row.family, new Set());
    ledgerVariantKeysByFamily.get(row.family).add(variantKey);
  }

  for (const row of sourceLedgerRaw.familyVariantRecords) {
    const variantKey = SOURCE_VARIANT_KEYS[row.id];
    const familyEntry = realSpectraRaw.fluorophores[row.family];
    const variant = familyEntry?.variants?.[variantKey];
    assert.ok(variant, `${row.id}: missing '${row.family}' variant '${variantKey}'`);
    // Peak-only plus the same claude-drafted emissionFwhmNm every direct
    // record may carry (see directFields above) -- not ledger-verified,
    // just allowed.
    assert.deepEqual(
      Object.keys(variant).sort(),
      ['emissionFwhmNm', 'emissionPeakNm', 'excitationPeakNm'],
      `${row.id}: family variants stay peak(+width)-only`
    );
    assert.equal(variant.excitationPeakNm, row.excitationPeakNm, `${row.id}: excitation`);
    assert.equal(variant.emissionPeakNm, row.emissionPeakNm, `${row.id}: emission`);

    const allVariantKeys = Object.keys(familyEntry.variants);
    const ledgerKeys = ledgerVariantKeysByFamily.get(row.family);
    const fullyCovered = allVariantKeys.every((k) => ledgerKeys.has(k));
    assert.equal(
      familyEntry.reviewStatus,
      fullyCovered ? 'source-cited' : 'claude-drafted',
      `${row.family}: review status (${ledgerKeys.size}/${allVariantKeys.length} variants ledgered)`
    );
    assert.ok(
      realMarkersRaw.markers[row.family].variants.includes(variantKey),
      `${row.id}: variant missing from markers.json`
    );
  }
});

test('every top-level web/kb/spectra.json fluorophore key exists as a canonical in web/kb/markers.json', () => {
  for (const canonical of Object.keys(realSpectraRaw.fluorophores)) {
    assert.ok(canonical in realMarkersRaw.markers, `'${canonical}' has no markers.json entry`);
  }
});

test("every family entry's variant keys are a subset of that canonical's markers.json 'variants' list", () => {
  for (const [canonical, entry] of Object.entries(realSpectraRaw.fluorophores)) {
    if (!entry.isFamily) continue;
    const markerVariants = new Set(realMarkersRaw.markers[canonical].variants);
    for (const variantKey of Object.keys(entry.variants)) {
      assert.ok(markerVariants.has(variantKey), `'${canonical}' variant '${variantKey}' is not in markers.json's variants list`);
    }
  }
});

test('every markers.json canonical is accounted for: a real spectrum, a tag/moiety class, or a named deliberate gap', () => {
  const { fluorophores } = loadSpectraKb(realSpectraRaw);
  for (const [canonical, entry] of Object.entries(realMarkersRaw.markers)) {
    const hasSpectrum = canonical in fluorophores;
    const isNoIntrinsicSpectrumClass = entry.class === 'tag' || entry.class === 'moiety' || entry.class === 'target';
    const isDeliberateGap = DELIBERATELY_UNCOVERED.has(canonical);
    assert.ok(
      hasSpectrum || isNoIntrinsicSpectrumClass || isDeliberateGap,
      `'${canonical}' is neither in spectra.json, a tag/moiety, nor a named deliberate gap -- an unaccounted-for omission`
    );
    // A canonical cannot be BOTH a real spectrum entry AND a named gap --
    // that would mean DELIBERATELY_UNCOVERED is stale relative to spectra.json.
    if (hasSpectrum) assert.ok(!isDeliberateGap, `'${canonical}' has a real spectrum AND is listed as a deliberate gap -- stale list`);
  }
});

test('resolveMarkerToken against the REAL packs: a known dye, a family variant, a bare family name, and a tag all resolve as designed', () => {
  const { kb: markersKb } = loadKb(realMarkersRaw);
  const markerIndex = indexKb(markersKb);
  const { fluorophores } = loadSpectraKb(realSpectraRaw);

  assert.equal(resolveMarkerToken('ALEXA488', markerIndex, markersKb, fluorophores).state, 'known');
  assert.equal(resolveMarkerToken('MITOTRACKER RED', markerIndex, markersKb, fluorophores).state, 'known');
  assert.equal(resolveMarkerToken('MITOTRACKER', markerIndex, markersKb, fluorophores).state, 'ambiguous-family');
  assert.equal(resolveMarkerToken('HALO', markerIndex, markersKb, fluorophores).state, 'no-intrinsic-spectrum');
  assert.equal(resolveMarkerToken('BODIPY', markerIndex, markersKb, fluorophores).state, 'ambiguous-family');
  assert.equal(resolveMarkerToken('FURA2', markerIndex, markersKb, fluorophores).state, 'spectrum-unavailable');
  assert.equal(resolveMarkerToken('BODIPY FL', markerIndex, markersKb, fluorophores).state, 'known');
  assert.equal(resolveMarkerToken('SOX2', markerIndex, markersKb, fluorophores).state, 'no-intrinsic-spectrum');
});

test('the real resolver covers every new category plus unchanged ambiguity/gap/no-intrinsic states', () => {
  const { kb: markersKb } = loadKb(realMarkersRaw);
  const markerIndex = indexKb(markersKb);
  const { fluorophores } = loadSpectraKb(realSpectraRaw);
  const cases = [
    ['Alexa Fluor 790', 'ALEXA790', 'known'],
    ['mScarlet-I', 'MSCARLETI', 'known'],
    ['LipidTOX Deep Red', 'LIPIDTOXDEEPRED', 'known'],
    ['CellROX Deep Red', 'CELLROXDEEPRED', 'known'],
    ['IRDye 800CW', 'IRDYE800CW', 'known'],
    ['LysoTracker Deep Red', 'LYSOTRACKER', 'known', 'lysotracker deep red'],
    ['LIVEDEAD Near IR', 'LIVEDEAD', 'known', 'livedead near ir'],
    ['LIVE-DEAD Near IR', 'LIVEDEAD', 'known', 'livedead near ir'],
    ['SYTO RNASelect', 'SYTO', 'known', 'syto rnaselect'],
    ['LYSOTRACKER', 'LYSOTRACKER', 'ambiguous-family'],
    ['FURA2', 'FURA2', 'spectrum-unavailable'],
    ['HALO', 'HALO', 'no-intrinsic-spectrum'],
  ];
  for (const [token, canonical, state, variantKey] of cases) {
    const resolved = resolveMarkerToken(token, markerIndex, markersKb, fluorophores);
    assert.equal(resolved.canonical, canonical, token);
    assert.equal(resolved.state, state, token);
    assert.equal(resolved.variantKey, variantKey, token);
  }
});

// Real pack, producer to consumer: resolver -> flagPanelOverlaps.
function realFlags(panelText, channelFilters, options) {
  const kb = realKb();
  const [first, second] = panelText.split('+');
  const channels = channelFilters
    ? [first, second].map((fluorophore, i) => ({
        id: `c${i + 1}`,
        fluorophore,
        conjugation: 'direct-probe',
        ...(channelFilters[i] ? { filterCenterNm: channelFilters[i][0], filterBandwidthNm: channelFilters[i][1] } : {}),
      }))
    : [];
  const view = { panel: { channels }, naming: { fields: { markers: `${first}, ${second}` } } };
  const { entries } = resolveMeasurementFluorophores(view, { index: kb.index, markersKb: kb.markersKb, spectra: kb.spectra });
  assert.equal(entries.filter((e) => e.state === 'known').length, 2, panelText);
  return flagPanelOverlaps(entries, kb.overlapRules, options);
}

test('real pack, default bands: which pairs block, which are only a note, which are clear', () => {
  const verdict = (pair) => realFlags(pair).map((f) => f.severity);
  for (const pair of ['ALEXA488+FITC', 'GFP+YFP', 'DRAQ5+AF647', 'AF568+AF594']) {
    assert.deepEqual(verdict(pair), ['error'], pair);
  }
  assert.ok(realFlags('ALEXA488+FITC')[0].share >= 0.45);
  for (const pair of ['PACIFIC ORANGE+AF555', 'DAPI+GFP']) {
    assert.deepEqual(verdict(pair), ['info'], pair);
  }
  assert.deepEqual(realFlags('DAPI+GFP')[0].direction, { donor: 'DAPI', acceptor: 'GFP' });
  for (const pair of ['AF488+AF568', 'GFP+MCHERRY', 'CY3+CY5', 'AF555+AF568']) {
    assert.deepEqual(verdict(pair), [], pair);
  }
});

test('entered detection filters change the verdict', () => {
  assert.deepEqual(realFlags('GFP+YFP', [null, null]).map((f) => f.severity), ['error']);
  assert.deepEqual(realFlags('GFP+YFP', [[495, 20], [545, 20]]), []);
  // 500/20 on GFP still collects about 21% YFP, just over the 20% threshold.
  const near = realFlags('GFP+YFP', [[500, 20], [545, 20]]);
  assert.deepEqual(near.map((f) => [f.severity, Math.round(f.share * 100), f.direction.donor]), [['error', 21, 'YFP']]);
  // Clear on default bands, flagged once both channels collect the same 570-630 nm.
  const shared = realFlags('AF555+AF568', [[600, 60], [600, 60]]);
  assert.deepEqual(shared.map((f) => f.severity), ['error']);
  assert.ok(shared[0].share >= 0.2);
  assert.match(shared[0].message, /detection band \(570-630 nm\)/);
});

test('acknowledgement wording: spectral unmixing, and the caveat on sequential acquisition', () => {
  const ackFor = (reason) => {
    const [flag] = realFlags('GFP+YFP');
    return realFlags('GFP+YFP', null, { acknowledged: [{ pair: flag.pairKey.split('|'), reason }] })[0];
  };
  const unmixing = ackFor('spectral-unmixing');
  assert.equal(unmixing.severity, 'warning');
  assert.equal(unmixing.acknowledged, true);
  assert.match(unmixing.message, /acknowledged: spectral unmixing$/);
  assert.match(
    ackFor('sequential-acquisition').message,
    /acknowledged: sequential acquisition \(this estimate says sequential acquisition alone is unlikely to separate them\)$/
  );
});

// --- resolveMeasurementFluorophores: one resolver for both sources (R4-01) --

test('resolveMeasurementFluorophores prefers structured channels over the free-text markers field, and both routes flag the same overlap', () => {
  const { kb: markersKb } = loadKb(realMarkersRaw);
  const markerIndex = indexKb(markersKb);
  const { fluorophores: spectra, overlapRules } = loadSpectraKb(realSpectraRaw);
  const kb = { index: markerIndex, markersKb, spectra };

  const withChannels = resolveMeasurementFluorophores(
    {
      panel: {
        channels: [
          { id: 'c1', fluorophore: 'ALEXA488', conjugation: 'direct-probe' },
          { id: 'c2', fluorophore: 'FITC', conjugation: 'direct-probe' },
        ],
      },
      naming: { fields: { markers: '' } },
    },
    kb
  );
  assert.equal(withChannels.source, 'channels');
  assert.equal(withChannels.panelState, 'has-entries');
  assert.equal(withChannels.entries.length, 2);
  assert.deepEqual(withChannels.entries.map((e) => e.channelId), ['c1', 'c2']);
  const channelFlags = flagPanelOverlaps(withChannels.entries, overlapRules);
  assert.equal(channelFlags.filter((f) => f.severity === 'error').length, 1);

  const withMarkers = resolveMeasurementFluorophores(
    { panel: { channels: [] }, naming: { fields: { markers: 'ALEXA488-FITC' } } },
    kb
  );
  assert.equal(withMarkers.source, 'markers');
  assert.equal(withMarkers.entries.length, 2);
  assert.ok(withMarkers.entries.every((e) => e.channelId === undefined));
  const markerFlags = flagPanelOverlaps(withMarkers.entries, overlapRules);
  assert.equal(markerFlags.filter((f) => f.severity === 'error').length, 1);
});

test('resolveMeasurementFluorophores never throws on malformed view/kb', () => {
  assert.doesNotThrow(() => resolveMeasurementFluorophores(undefined, undefined));
  assert.doesNotThrow(() => resolveMeasurementFluorophores({}, {}));
  assert.doesNotThrow(() => resolveMeasurementFluorophores(null, null));
});

// --- note passthrough (R3-04): loadSpectraKb / resolveMarkerToken ----------

test("a spectra.json entry's note (DCFDA) is carried through loadSpectraKb and resolveMarkerToken verbatim", () => {
  const { kb: markersKb } = loadKb(realMarkersRaw);
  const markerIndex = indexKb(markersKb);
  const { fluorophores } = loadSpectraKb(realSpectraRaw);

  // Read the literal text from the JSON itself (lesson 40) rather than
  // retyping it, so a future edit to the note can't silently desync this test.
  const jsonNote = realSpectraRaw.fluorophores.DCFDA.note;
  assert.equal(typeof jsonNote, 'string');
  assert.ok(jsonNote.length > 0);

  assert.equal(fluorophores.DCFDA.note, jsonNote);
  const resolved = resolveMarkerToken('DCFDA', markerIndex, markersKb, fluorophores);
  assert.equal(resolved.state, 'known');
  assert.equal(resolved.note, jsonNote);
});

test('an entry with no note has no `note` key on the normalized/resolved records', () => {
  const { fluorophores } = loadSpectraKb({
    version: 1,
    fluorophores: { NONOTE: { excitationPeakNm: 490, emissionPeakNm: 525 } },
  });
  assert.equal('note' in fluorophores.NONOTE, false);
  const { markerIndex, markersKb } = fixtures();
  const resolved = resolveMarkerToken('DYEA', markerIndex, markersKb, fixtures().fluorophores);
  assert.equal('note' in resolved, false);
});

// --- exported constants (V3-N5): numbers/arrays ----------------------------

test('MIN/MAX_PLAUSIBLE_PEAK_NM and FILTER_BANDWIDTH_BOUNDS_NM are exported with sane shapes', () => {
  assert.equal(typeof MIN_PLAUSIBLE_PEAK_NM, 'number');
  assert.equal(typeof MAX_PLAUSIBLE_PEAK_NM, 'number');
  assert.ok(MIN_PLAUSIBLE_PEAK_NM < MAX_PLAUSIBLE_PEAK_NM);
  assert.equal(typeof FILTER_BANDWIDTH_BOUNDS_NM.minExclusiveNm, 'number');
  assert.equal(typeof FILTER_BANDWIDTH_BOUNDS_NM.maxNm, 'number');
  assert.ok(FILTER_BANDWIDTH_BOUNDS_NM.minExclusiveNm < FILTER_BANDWIDTH_BOUNDS_NM.maxNm);
});

test('resolveMeasurementFluorophores falls back to the Markers field when no channel names a dye (Copilot review, PR #20)', () => {
  const kb = realKb();
  const view = { panel: { channels: [{ id: 'c1', target: 'Nuclei', fluorophore: '', conjugation: 'direct-probe' }] }, naming: { fields: { markers: 'ALEXA488-FITC' } } };
  const resolved = resolveMeasurementFluorophores(view, { index: kb.index, markersKb: kb.markersKb, spectra: kb.spectra });
  assert.equal(resolved.source, 'markers');
  assert.equal(resolved.entries.filter((e) => e.state === 'known').length, 2);
});

test('flagPanelOverlaps orders a family-variant pair deterministically regardless of input order (Copilot review, PR #20)', () => {
  const kb = realKb();
  const args = { index: kb.index, markersKb: kb.markersKb, spectra: kb.spectra };
  const a = resolveMarkerToken('MitoTracker Green', args.index, args.markersKb, args.spectra);
  const b = resolveMarkerToken('MitoTracker Deep Red', args.index, args.markersKb, args.spectra);
  const one = flagPanelOverlaps([a, b], kb.overlapRules).map((f) => f.message);
  const two = flagPanelOverlaps([b, a], kb.overlapRules).map((f) => f.message);
  assert.deepEqual(one, two);
});
