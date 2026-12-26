import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseFreeText } from '../src/engine/freetext.js';
import { indexKb, loadKb } from '../src/core/kb.js';
import { DEFAULT_PROFILE, validateFields } from '../src/engine/validation.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const kbPath = path.join(here, '..', 'kb', 'markers.json');
const fixturePath = path.join(here, '..', '..', 'tests', 'fixtures', 'freetext_conformance.json');

const rawKb = JSON.parse(readFileSync(kbPath, 'utf-8'));
const { kb, issues: kbIssues } = loadKb(rawKb);
const index = indexKb(kb);
const fixtures = JSON.parse(readFileSync(fixturePath, 'utf-8'));

function markersFrom(result) {
  const markerProposal = result.proposals.find((p) => p.path === 'naming.fields.markers');
  return markerProposal ? new Set(markerProposal.value.split('-')) : new Set();
}

test('the real web/kb/markers.json loads with zero issues (sanity check for the fixtures below)', () => {
  assert.deepEqual(kbIssues, []);
});

test('conformance fixtures: parseFreeText finds exactly the expected marker SET', () => {
  for (const { note, text, expectedMarkers } of fixtures) {
    const result = parseFreeText(text, index);
    const found = markersFrom(result);
    const expected = new Set(expectedMarkers);
    assert.deepEqual(found, expected, `${note}\ntext: ${text}`);
  }
});

test('B2/B3 overlap resolution: ATTO 647-N and ATTO 647 both surface, not just one', () => {
  const result = parseFreeText('ch1 ATTO 647-N ch2 ATTO 647', index);
  const markerProposal = result.proposals.find((p) => p.path === 'naming.fields.markers');
  assert.ok(markerProposal, 'expected a markers proposal');
  assert.equal(markerProposal.value, 'ATTO647N-ATTO647');
  const canonicals = markerProposal.matches.map((m) => m.canonical);
  assert.deepEqual(canonicals, ['ATTO647N', 'ATTO647']);
});

test('AMBIGUOUS_IN_FREE_TEXT: a sentence built entirely of ambiguous words proposes zero markers', () => {
  const result = parseFreeText('we took a snap of the halo around the tomato explant', index);
  assert.equal(result.proposals.find((p) => p.path === 'naming.fields.markers'), undefined);
});

test('the same ambiguous words ARE real hits when spelled as an unambiguous alias', () => {
  const result = parseFreeText('Cells labeled with HaloTag and SNAP-tag constructs.', index);
  const found = markersFrom(result);
  assert.deepEqual(found, new Set(['HALO', 'SNAP']));
});

function scan(text) {
  return parseFreeText(text, index);
}
function valueOf(result, path) {
  return result.proposals.find((p) => p.path === path)?.value;
}
const BIO = 'design.biologicalReplicates';
const TECH = 'design.technicalReplicates';
const MAG = 'naming.fields.magnification';
const DATE = 'naming.fields.date';

test('replicates: a count tied to an independent unit is proposed as biological', () => {
  for (const text of [
    '3 mice per group', '3 biological replicates', 'three independent experiments', 'n = 3 animals',
    'n=3 independent experiments', 'Three independent biological repeats', '3 donors per condition',
  ]) {
    const result = scan(text);
    assert.equal(valueOf(result, BIO), 3, text);
    assert.equal(valueOf(result, TECH), undefined, text);
    assert.deepEqual(result.ambiguous, [], text);
  }
});

test('replicates: n=200 cells is never a biological count, and is left to the user', () => {
  const result = scan('n=200 cells per condition from 3 mice');
  assert.equal(valueOf(result, BIO), undefined);
  assert.equal(valueOf(result, TECH), undefined);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].kind, 'replicates');
  assert.equal(result.ambiguous[0].evidence, 'n=200');
  assert.equal(
    result.ambiguous[0].message,
    '"n=200" could be independent units or repeat measurements of the same unit. Enter the counts on Samples & design.',
  );
});

test('replicates: technical wording is proposed as technical, alongside any biological count', () => {
  const both = scan('triplicate technical wells from 4 biological replicates');
  assert.equal(valueOf(both, TECH), 3);
  assert.equal(valueOf(both, BIO), 4);
  assert.deepEqual(both.ambiguous, []);
  for (const [text, count] of [['duplicate wells', 2], ['4 technical replicates', 4], ['run as technical triplicates', 3]]) {
    const result = scan(text);
    assert.equal(valueOf(result, TECH), count, text);
    assert.equal(valueOf(result, BIO), undefined, text);
  }
});

test('replicates: unclear wording proposes nothing and returns one item each', () => {
  for (const text of [
    'we ran this in triplicate', 'samples were run in duplicate', 'n=3', 'n = 3', '3 replicates',
    '10 fields per coverslip', '3 coverslips per group', '5 samples per group', 'repeated three times',
    '3-5 mice per group', '3 or 4 biological replicates', '500 biological replicates',
  ]) {
    const result = scan(text);
    assert.deepEqual(result.proposals.filter((p) => p.path.startsWith('design.')), [], text);
    assert.equal(result.ambiguous.length, 1, text);
    assert.ok(text.includes(result.ambiguous[0].evidence), text);
  }
  assert.equal(scan('n = 200 cells, in triplicate').ambiguous.length, 2);
});

test('replicates: two different biological counts are not guessed between', () => {
  const result = scan('5 mice per group across 3 independent experiments');
  assert.equal(valueOf(result, BIO), undefined);
  assert.equal(result.ambiguous.length, 1);
});

test('magnification: buffers, washes, brands and apertures are not magnifications', () => {
  for (const [text, expected] of [
    ['washed 3x in PBS, imaged with a 63x objective', 'X63'],
    ['objective (NA 1.4) at 63x', 'X63'],
    ['10x Genomics libraries; imaged at 20x', 'X20'],
    ['5x objective', 'X5'],
    ['2.5x objective', 'X2P5'],
    ['SEM at 20,000x', 'X20000'],
    ['3x washes then 40x oil objective', 'X40'],
    ['washed in PBS 3x', undefined],
    ['1x PBS', undefined],
    ['rinsed 3x before mounting', undefined],
    ['blocked in 5x SSC', undefined],
  ]) {
    assert.equal(valueOf(scan(text), MAG), expected, text);
  }
});

test('magnification: two different values with no lens word are left to the user', () => {
  const result = scan('imaged at 10x and 40x');
  assert.equal(valueOf(result, MAG), undefined);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].kind, 'magnification');
  assert.match(result.ambiguous[0].message, /"10x".*"40x"/);
});

test('every proposed magnification passes the app\'s own validator', () => {
  for (const text of ['63x', 'x63', '2.5x objective', '20,000x', '0x', 'Magnification: 100', '1.23456x', '1234567x']) {
    const value = valueOf(scan(text), MAG);
    if (value === undefined) continue;
    assert.deepEqual(validateFields({ magnification: value }, DEFAULT_PROFILE), [], text);
  }
});

test('date: the measurement date is chosen only when the wording singles it out', () => {
  assert.equal(valueOf(scan('IACUC approval 2024-01-15. Imaging planned for 2026-03-02'), DATE), '2026-03-02');
  assert.equal(valueOf(scan('Imaging on 2026-03-02 (approval 2024-01-15).'), DATE), '2026-03-02');
  assert.equal(valueOf(scan('2026-03-02 and again 2026-03-02'), DATE), '2026-03-02');
  for (const text of ['2024-01-15 and 2026-03-02', 'Imaged 2026-03-02; imaged again 2026-03-09.']) {
    const result = scan(text);
    assert.equal(valueOf(result, DATE), undefined, text);
    assert.equal(result.ambiguous.length, 1, text);
    assert.equal(result.ambiguous[0].kind, 'date');
  }
});

test('magnification: 63x, 63X, and x63 all normalize to X63', () => {
  for (const text of ['imaged at 63x', 'imaged at 63X', 'imaged at x63']) {
    const result = parseFreeText(text, index);
    const magProposal = result.proposals.find((p) => p.path === 'naming.fields.magnification');
    assert.ok(magProposal, `expected a magnification proposal for: ${text}`);
    assert.equal(magProposal.value, 'X63', `for: ${text}`);
  }
});

test('magnification: a keyword-anchored value is also recognized', () => {
  const result = parseFreeText('Objective: 40, oil immersion', index);
  const magProposal = result.proposals.find((p) => p.path === 'naming.fields.magnification');
  assert.equal(magProposal.value, 'X40');
});

test('magnification: a "NUMBER x NUMBER" dimension pair is NOT proposed as a magnification (D1)', () => {
  // metadata.py's own comment on _extract_magnification explicitly warns:
  // "dimension strings like '512 x 512' would be misread as a
  // magnification" -- that is exactly why its bare-x form is gated off
  // general prose (allow_bare_x=False by default). This module's trailing-x
  // form is a deliberate extension beyond that default (needed for '63x' in
  // free-flowing prose), so it must reject the dimension-pair shape itself.
  for (const text of [
    'the field of view was 512 x 512 pixels',
    'we ran 100 x 100 tiles',
    'imaged at 1024 x 768 resolution',
  ]) {
    const result = parseFreeText(text, index);
    const magProposal = result.proposals.find((p) => p.path === 'naming.fields.magnification');
    assert.equal(magProposal, undefined, `expected no magnification proposal for: ${text}`);
  }
});

test('magnification: a genuine trailing-x mention still works even near other numbers', () => {
  // The dimension-pair guard must not overreach: '63x' followed by
  // something that is NOT a second number (a comma, a word) is still a
  // legitimate magnification mention.
  const result = parseFreeText('Confocal of mouse cortex at 63x, n=3 replicates.', index);
  const magProposal = result.proposals.find((p) => p.path === 'naming.fields.magnification');
  assert.equal(magProposal.value, 'X63');
});

test('date: an ISO date is proposed', () => {
  const result = parseFreeText('Acquired on 2026-07-30 in the morning.', index);
  const dateProposal = result.proposals.find((p) => p.path === 'naming.fields.date');
  assert.ok(dateProposal);
  assert.equal(dateProposal.value, '2026-07-30');
});

test('date: an ambiguous non-ISO date (03/04/2026) is NOT proposed', () => {
  const result = parseFreeText('Acquired on 03/04/2026.', index);
  const dateProposal = result.proposals.find((p) => p.path === 'naming.fields.date');
  assert.equal(dateProposal, undefined);
});

test('every proposal is tagged freetext with a non-empty evidence substring genuinely at its index', () => {
  const text = 'Confocal at 63x on 2026-07-30, DAPI staining, n=3.';
  const result = parseFreeText(text, index);
  assert.ok(result.proposals.length > 0);
  for (const proposal of result.proposals) {
    assert.equal(proposal.tag, 'freetext');
    assert.ok(typeof proposal.evidence === 'string' && proposal.evidence.length > 0);
    assert.equal(
      text.slice(proposal.index, proposal.index + proposal.evidence.length),
      proposal.evidence,
      `evidence for ${proposal.path} must be the real substring at its stated index`
    );
  }
});

test('unmatched lists fields that produced no proposal', () => {
  const result = parseFreeText('nothing extractable here', index);
  assert.ok(result.unmatched.includes('markers'));
  assert.ok(result.unmatched.includes('replicates'));
  assert.ok(result.unmatched.includes('magnification'));
  assert.ok(result.unmatched.includes('date'));
});

test('parseFreeText is total: non-string text and a malformed index do not throw', () => {
  assert.doesNotThrow(() => parseFreeText(undefined, index));
  assert.doesNotThrow(() => parseFreeText(null, index));
  assert.doesNotThrow(() => parseFreeText('some text', null));
  assert.doesNotThrow(() => parseFreeText('some text', undefined));
  assert.doesNotThrow(() => parseFreeText('', {}));
});

test('the module never writes to any store (no store import, no setPath call)', () => {
  const source = readFileSync(path.join(here, '..', 'src', 'engine', 'freetext.js'), 'utf-8');
  assert.ok(!/from ['"].*store\.js['"]/.test(source), 'must not import core/store.js');
  assert.ok(!/\bsetPath\s*\(/.test(source), 'must not call setPath');
});

// --- orchestrator review additions ---

test('a lens written with its numerical aperture after it is still read as the magnification', () => {
  // "63x 1.4 NA" looked like a dimension pair ("512 x 512") to the old rule.
  const mag = (text) => parseFreeText(text, undefined).proposals.find((p) => p.path === 'naming.fields.magnification');
  assert.equal(mag('Imaged with a 63x 1.4 NA oil objective.')?.value, 'X63');
  assert.equal(mag('Imaged with a 40x 0.95NA objective.')?.value, 'X40');
  // A real dimension pair is still skipped.
  assert.equal(mag('Tiles of 512 x 512 pixels.'), undefined);
  assert.equal(mag('A 3x 3 grid of fields.'), undefined);
});

test('an adjective between the count and the unit word does not hide a biological count', () => {
  const bio = (text) => parseFreeText(text, undefined).proposals.find((p) => p.path === 'design.biologicalReplicates');
  assert.equal(bio('We used 3 male mice per group.')?.value, 3);
  assert.equal(bio('Four adult female rats per condition were imaged.')?.value, 4);
  assert.equal(bio('n = 6 wild-type mice')?.value, 6);
  // Words that are not listed adjectives still block it: these are not units.
  assert.equal(bio('5 images of mice per group'), undefined);
  assert.equal(bio('3 fields from mice per group'), undefined);
});
