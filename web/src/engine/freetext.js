// Deterministic free-text ingest: scan a pasted paragraph for markers,
// replicate counts, magnification, and an ISO date -- with the LLM off.
// See docs/plans/planner-web-p1-task-graph.json, task C1-4.
//
// Every proposal is tagged 'freetext' (WEAK). This module NEVER writes to
// the store -- C0-2's canOverwrite then structurally guarantees a re-parse
// can never clobber a value the user actually typed.
//
// Imports only the two rules a magnification suggestion must satisfy; the KB
// `index` is passed in (from C1-1's indexKb) rather than read from a global.
//
// A suggestion is made only when the text supports it. Anything that looks
// relevant but could mean two things is returned as an `ambiguous` item
// ({ kind, evidence, index, message }) for the user to decide -- never guessed.
import { normalizeMagnificationToken } from './naming.js';
import { DEFAULT_PROFILE, compileFullMatch } from './validation.js';

// --- Replicates ------------------------------------------------------------

const FREETEXT_NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const FREETEXT_NUMBER = `(?:\\d+|(?:${FREETEXT_NUMBER_WORDS.join('|')})\\b)`;
// A count that is not the tail of a longer number or word ('1,200', 'P30').
const FREETEXT_COUNT = `(?<![\\w.])(?<!\\d,)(${FREETEXT_NUMBER})`;
// Only these name an independent unit. Cells, fields, wells, sections,
// coverslips and samples deliberately do not.
const FREETEXT_UNIT_NOUN =
  '(?:animals?|mice|mouse|rats?|fish|embryos?|plants?|donors?|patients?|cultures?)';
// Up to two describing words may sit between the count and the unit
// ("3 male mice", "four adult female rats"). The list is closed on purpose:
// an arbitrary word there ("5 images of mice") would turn a sub-sample count
// into an independent-unit count.
const FREETEXT_UNIT_ADJECTIVE =
  '(?:male|female|adult|juvenile|young|aged|old|healthy|naive|na\\u00efve|control|treated|untreated|wild-?type|mutant|transgenic|knockout|knock-?in|primary|independent)';
const FREETEXT_UNIT = `(?:${FREETEXT_UNIT_ADJECTIVE}\\s+){0,2}${FREETEXT_UNIT_NOUN}`;
const FREETEXT_REPEATS =
  '(?:(?:(?:biological|independent)\\s+){1,2}(?:replicates?|repeats?)|independent(?:\\s+biological)?\\s+experiments?)';

const FREETEXT_BIOLOGICAL_PATTERNS = [
  `${FREETEXT_COUNT}\\s+(?:${FREETEXT_REPEATS}|biological\\s+experiments?)\\b`,
  `${FREETEXT_COUNT}\\s+${FREETEXT_UNIT}\\s+per\\s+(?:group|condition|genotype|treatment|arm)\\b`,
  `\\bn\\s*=\\s*(${FREETEXT_NUMBER})\\s+(?:${FREETEXT_UNIT}|${FREETEXT_REPEATS})\\b`,
];
// Group 1 is a count, or the word triplicate / duplicate.
const FREETEXT_TECHNICAL_PATTERNS = [
  `${FREETEXT_COUNT}\\s+technical\\s+(?:replicates?|repeats?)\\b`,
  '\\b(triplicate|duplicate)[\\s-]+(?:wells?\\b|technical\\s+[a-z]+)',
  '\\btechnical\\s+(triplicate|duplicate)s?\\b',
];
// Looks like a replicate count, but does not say what was repeated.
const FREETEXT_UNCLEAR_PATTERNS = [
  `\\bn\\s*[=\u2265>]\\s*${FREETEXT_NUMBER}`,
  `${FREETEXT_COUNT}\\s+(?:[a-z]+\\s+){0,2}(?:replicates?|repeats?|experiments)\\b`,
  `\\brepeated\\s+${FREETEXT_NUMBER}\\s+times\\b`,
  '(?:\\bin\\s+)?\\b(?:triplicate|duplicate)s?\\b',
  `${FREETEXT_COUNT}\\s+(?:fields(?:\\s+of\\s+view)?|cells|images|wells|sections|coverslips|samples|ROIs)\\s+per\\s+[a-z]+`,
];
// '3-5 mice', '3 or 4 ...', 'twenty-three mice': not one count.
const FREETEXT_RANGE_BEFORE =
  /(?:(?:\d+|\b(?:two|three|four|five|six|seven|eight|nine|ten))\s*(?:-|\u2013|\bto\b|\bor\b)|\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[\s-])\s*$/i;
// The range engine/conditions.js accepts for a replicate axis.
const FREETEXT_MAX_REPLICATES = 99;
const FREETEXT_MAX_UNCLEAR = 5;
const FREETEXT_MAX_LISTED = 6;

function freetextMatches(text, source) {
  return [...text.matchAll(new RegExp(source, 'gi'))];
}

function freetextCount(token) {
  const word = token.toLowerCase();
  if (word === 'triplicate') return 3;
  if (word === 'duplicate') return 2;
  const position = FREETEXT_NUMBER_WORDS.indexOf(word);
  return position === -1 ? Number(word) : position + 2;
}

function freetextUnsure(kind, evidence, index, message) {
  return { kind, evidence, index, message };
}

function freetextList(items) {
  const shown = items.slice(0, FREETEXT_MAX_LISTED).join(', ');
  return items.length > FREETEXT_MAX_LISTED ? `${shown} and others` : shown;
}

// ISO form only (YYYY-MM-DD). Deliberately does NOT attempt ambiguous
// formats like '03/04/2026', whose meaning (day-first vs month-first)
// differs by locale -- guessing wrong would silently mislabel data, which
// is worse than not proposing a date at all.
const ISO_DATE_RE = /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
// Words that mark a date as the date of the measurement itself.
const FREETEXT_DATE_CUE_RE = /\b(?:imag|acqui|microscop|session|scan|scheduled|planned)/i;
const FREETEXT_DATE_REACH = 40;
const FREETEXT_SENTENCE_BREAK_RE = /[.!?](?=\s)|[;\n]/;

function freeTextProposal(path, value, match, extra) {
  return {
    path,
    value,
    tag: 'freetext',
    evidence: match[0],
    index: match.index,
    confidence: 0.7,
    ...extra,
  };
}

/** One count for one replicate axis, or an explanation of why there is none. */
function freetextReplicateAxis(text, path, patterns, claimed, ambiguous) {
  const found = [];
  for (const source of patterns) {
    for (const match of freetextMatches(text, source)) {
      const end = match.index + match[0].length;
      if (claimed.some((span) => match.index < span.end && end > span.start)) continue;
      claimed.push({ start: match.index, end });
      const countAt = match.index + match[0].indexOf(match[1]);
      const range = FREETEXT_RANGE_BEFORE.exec(text.slice(Math.max(0, countAt - 30), countAt));
      const value = freetextCount(match[1]);
      if (range) {
        const start = Math.min(match.index, countAt - range[0].length);
        const evidence = text.slice(start, end);
        ambiguous.push(freetextUnsure('replicates', evidence, start,
          `"${evidence}" does not give one clear count. Enter the counts on Samples & design.`));
      } else if (value < 1 || value > FREETEXT_MAX_REPLICATES) {
        ambiguous.push(freetextUnsure('replicates', match[0], match.index,
          `"${match[0]}" is outside the range of 1 to ${FREETEXT_MAX_REPLICATES} replicates. Check the counts on Samples & design.`));
      } else {
        found.push({ match, value });
      }
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.match.index - b.match.index);
  if (found.some((item) => item.value !== found[0].value)) {
    const quotes = freetextList(found.map((item) => `"${item.match[0]}"`));
    ambiguous.push(freetextUnsure('replicates', found[0].match[0], found[0].match.index,
      `${quotes} give different counts. Enter the counts on Samples & design.`));
    return null;
  }
  return freeTextProposal(path, found[0].value, found[0].match);
}

function proposeReplicates(text, ambiguous) {
  const claimed = [];
  const proposals = [
    freetextReplicateAxis(text, 'design.technicalReplicates', FREETEXT_TECHNICAL_PATTERNS, claimed, ambiguous),
    freetextReplicateAxis(text, 'design.biologicalReplicates', FREETEXT_BIOLOGICAL_PATTERNS, claimed, ambiguous),
  ].filter(Boolean);

  const unclear = FREETEXT_UNCLEAR_PATTERNS
    .flatMap((source) => freetextMatches(text, source))
    .sort((a, b) => a.index - b.index || b[0].length - a[0].length);
  let listed = 0;
  for (const match of unclear) {
    if (listed >= FREETEXT_MAX_UNCLEAR) break;
    const end = match.index + match[0].length;
    if (claimed.some((span) => match.index < span.end && end > span.start)) continue;
    claimed.push({ start: match.index, end });
    listed += 1;
    ambiguous.push(freetextUnsure('replicates', match[0], match.index,
      `"${match[0]}" could be independent units or repeat measurements of the same unit. Enter the counts on Samples & design.`));
  }
  return proposals;
}

// --- Magnification ---------------------------------------------------------

// '63x' / '20,000x' and 'x63'. Both are read so they normalize identically.
const FREETEXT_TRAILING_X = '(?<![\\w.])(?<!\\d,)(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,6}(?:\\.\\d+)?)\\s?[x\u00d7](?!\\w)';
const FREETEXT_LEADING_X = '(?<![\\w.])[x\u00d7]\\s?(\\d{1,6}(?:\\.\\d+)?)(?![\\w^]|[.,]\\d)';
// 'Magnification: 63' -- only read when the text holds no 'x' form at all.
const FREETEXT_KEYWORD_NUMBER =
  '\\b(?:magnification|objective|zoom)\\b\\s*(?:[:=]|of\\b|was\\b|is\\b)?\\s*(\\d{1,6}(?:\\.\\d+)?)(?![a-z0-9]|[.,/]\\d)(?!\\s*(?:[x\u00d7/%]|mm\\b|[u\u00b5]m\\b|nm\\b))';
// '1x PBS', '10x Genomics', '3x washes': a strength, brand or repeat count.
const FREETEXT_NOT_LENS_AFTER =
  /^[\s-]*(?:PBS|PBST|DPBS|TBS|TBST|SSC|TAE|TBE|HBSS|(?:sample\s+|loading\s+)?buffer|Laemmli|blocking|Genomics|loading|concentrated|stock|FLAG|Myc|NLS|wash|washes|washed|times)\b/i;
// The wash word plus at most two words ('washed in PBS 3x'), but not across
// 'then' / 'and' / 'at', which start a new step.
const FREETEXT_NOT_LENS_BEFORE =
  /\b(?:washed|rinsed|wash|washes|times)\b(?:\s+(?!(?:then|and|at)\b)[a-z-]+){0,2}\s*$/i;
const FREETEXT_APERTURE_BEFORE = /\b(?:NA|numerical aperture)\s*[:=]?\s*$/i;
const FREETEXT_LENS_WORD = '\\b(?:objective|magnification|lens)';
const FREETEXT_LENS_REACH = 25;

function freetextMagnificationValue(number) {
  const value = normalizeMagnificationToken(number);
  return value && compileFullMatch(DEFAULT_PROFILE.magnificationPattern).test(value) ? value : null;
}

// "512 x 512" would otherwise be misread: a trailing-x match followed by
// another number, or a leading-x match preceded by one, is a dimension pair.
function isDimensionPair(text, matchEndIndex) {
  const after = text.slice(matchEndIndex);
  // "63x 1.4 NA": the number after the lens is its numerical aperture, not
  // the second side of a dimension.
  if (/^\s*\d+(?:\.\d+)?\s*NA\b/i.test(after)) return false;
  return /^\s*\d/.test(after);
}

function isPrecededByNumber(text, matchStartIndex) {
  return /\d\s*$/.test(text.slice(0, matchStartIndex));
}

function freetextLensCandidates(text) {
  const candidates = [];
  const add = (match) => {
    const value = freetextMagnificationValue(match[1]);
    const before = text.slice(0, match.index + match[0].indexOf(match[1]));
    if (value && !FREETEXT_APERTURE_BEFORE.test(before)) candidates.push({ match, value });
  };
  const usable = (match) => {
    const end = match.index + match[0].length;
    return !FREETEXT_NOT_LENS_AFTER.test(text.slice(end)) &&
      !FREETEXT_NOT_LENS_BEFORE.test(text.slice(0, match.index));
  };
  let sawX = false;
  for (const match of freetextMatches(text, FREETEXT_TRAILING_X)) {
    sawX = true;
    if (usable(match) && !isDimensionPair(text, match.index + match[0].length)) add(match);
  }
  for (const match of freetextMatches(text, FREETEXT_LEADING_X)) {
    sawX = true;
    if (usable(match) && !isPrecededByNumber(text, match.index)) add(match);
  }
  if (!sawX) freetextMatches(text, FREETEXT_KEYWORD_NUMBER).forEach(add);
  return candidates.sort((a, b) => a.match.index - b.match.index);
}

function proposeMagnification(text, ambiguous) {
  const candidates = freetextLensCandidates(text);
  if (candidates.length === 0) return null;

  const words = freetextMatches(text, FREETEXT_LENS_WORD);
  const near = candidates.filter(({ match }) => words.some((word) => {
    const gap = Math.max(word.index - (match.index + match[0].length), match.index - (word.index + word[0].length));
    return gap <= FREETEXT_LENS_REACH;
  }));
  const pool = near.length > 0 ? near : candidates;
  if (pool.every((item) => item.value === pool[0].value)) {
    return freeTextProposal('naming.fields.magnification', pool[0].value, pool[0].match);
  }
  const distinct = [...new Map(pool.map((item) => [item.value, `"${item.match[0]}"`])).values()];
  ambiguous.push(freetextUnsure('magnification', pool[0].match[0], pool[0].match.index,
    `Found several magnifications: ${freetextList(distinct)}. Enter the one used for this measurement.`));
  return null;
}

// --- Date ------------------------------------------------------------------

/** True when a cue word sits close to the date, in the same sentence, with no other date between. */
function freetextDateIsCued(text, dates, position) {
  const date = dates[position];
  const end = date.index + date[0].length;
  const previousEnd = position > 0 ? dates[position - 1].index + dates[position - 1][0].length : 0;
  const nextStart = position + 1 < dates.length ? dates[position + 1].index : text.length;
  const before = text.slice(Math.max(previousEnd, date.index - FREETEXT_DATE_REACH), date.index)
    .split(FREETEXT_SENTENCE_BREAK_RE)
    .pop();
  const after = text.slice(end, Math.min(nextStart, end + FREETEXT_DATE_REACH)).split(FREETEXT_SENTENCE_BREAK_RE)[0];
  return FREETEXT_DATE_CUE_RE.test(before) || FREETEXT_DATE_CUE_RE.test(after);
}

function proposeDate(text, ambiguous) {
  const dates = [...text.matchAll(ISO_DATE_RE)];
  if (dates.length === 0) return null;
  const distinct = [...new Set(dates.map((match) => match[0]))];
  let chosen = dates[0];
  if (distinct.length > 1) {
    const cued = dates.filter((_, position) => freetextDateIsCued(text, dates, position));
    if (cued.length === 0 || cued.some((match) => match[0] !== cued[0][0])) {
      ambiguous.push(freetextUnsure('date', dates[0][0], dates[0].index,
        `Found several dates: ${freetextList(distinct)}. Enter the date of this measurement yourself.`));
      return null;
    }
    chosen = cued[0];
  }
  return freeTextProposal('naming.fields.date', chosen[0], chosen);
}

/**
 * Longest-match-wins, non-overlapping alias scan over `text`, using ONLY
 * `freeTextAliasToCanonical` -- never `aliasToCanonical` -- because C1-1's
 * exporter has already stripped every alias in `ambiguousInFreeText`
 * ("snap", "halo", "clip", "venus", "citrine", "emerald", "cerulean",
 * "tomato": real marker spellings that are ALSO common English words) out
 * of `freeTextAliases`. Scanning the wrong map here would defeat the entire
 * point of that exclusion list.
 *
 * Faithful port of metadata.py::_extract_markers's overlap resolution:
 * every whole-word occurrence of every alias is found (finditer, not
 * search -- B2/B3's fix, since one-match-per-alias silently drops a real
 * second occurrence of the SAME alias later in the text), candidates are
 * sorted by (start, -length) so a longer alias is considered first at a
 * shared start position, and a candidate is kept only if its span does not
 * overlap an already-accepted span. This is what makes 'ATTO 647-N' resolve
 * to ATTO647N rather than ATTO647 plus a dangling N.
 */
function scanMarkers(text, freeTextAliasToCanonical) {
  const candidates = [];
  for (const [alias, canonical] of freeTextAliasToCanonical.entries()) {
    const pattern = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'gi');
    let match;
    while ((match = pattern.exec(text)) !== null) {
      candidates.push({ start: match.index, end: match.index + match[0].length, canonical, evidence: match[0] });
      // A zero-length alias can't happen (aliases are non-empty strings),
      // so no lastIndex nudge is needed to avoid an infinite loop here.
    }
  }

  candidates.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.end - b.start - (a.end - a.start)));

  const accepted = [];
  for (const candidate of candidates) {
    const overlaps = accepted.some((a) => candidate.start < a.end && candidate.end > a.start);
    if (!overlaps) accepted.push(candidate);
  }

  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function proposeMarkers(text, index) {
  const freeTextAliasToCanonical = index && index.freeTextAliasToCanonical instanceof Map
    ? index.freeTextAliasToCanonical
    : new Map();
  const accepted = scanMarkers(text, freeTextAliasToCanonical);
  if (accepted.length === 0) return null;

  const seen = new Set();
  const canonicalsInOrder = [];
  const matches = [];
  for (const hit of accepted) {
    matches.push({ canonical: hit.canonical, evidence: hit.evidence, index: hit.start });
    if (!seen.has(hit.canonical)) {
      seen.add(hit.canonical);
      canonicalsInOrder.push(hit.canonical);
    }
  }

  const first = accepted[0];
  return {
    path: 'naming.fields.markers',
    value: canonicalsInOrder.join('-'),
    tag: 'freetext',
    evidence: first.evidence,
    index: first.start,
    confidence: 0.7,
    matches,
  };
}

/**
 * Parse `text` and return { proposals, unmatched, ambiguous }. `index` is
 * C1-1's indexKb(...) output. TOTAL with respect to malformed input: an
 * empty/non-string text or a missing/malformed index simply yields no
 * proposals, never a throw.
 *
 * NEVER writes to any store -- returns proposals only.
 */
export function parseFreeText(text, index) {
  const safeText = typeof text === 'string' ? text : '';
  const proposals = [];
  const unmatched = [];
  const ambiguous = [];

  const markers = proposeMarkers(safeText, index);
  if (markers) proposals.push(markers);
  else unmatched.push('markers');

  const replicates = proposeReplicates(safeText, ambiguous);
  if (replicates.length > 0) proposals.push(...replicates);
  else unmatched.push('replicates');

  const magnification = proposeMagnification(safeText, ambiguous);
  if (magnification) proposals.push(magnification);
  else unmatched.push('magnification');

  const date = proposeDate(safeText, ambiguous);
  if (date) proposals.push(date);
  else unmatched.push('date');

  proposals.sort((a, b) => a.index - b.index);
  ambiguous.sort((a, b) => a.index - b.index);
  return { proposals, unmatched, ambiguous };
}
