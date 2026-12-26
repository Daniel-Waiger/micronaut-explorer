// Tests for engine/render/ics.js -- the timing-interview -> .ics schedule
// export.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIcsSchedule,
  renderIcs,
  scheduleSummary,
  scheduleStartDate,
  WORKDAY_START_HOUR,
  WORKDAY_END_HOUR,
} from '../src/engine/render/ics.js';
import { physicalSampleCount } from '../src/engine/conditions.js';

const START = new Date(2026, 5, 15, 9, 0, 0); // 2026-06-15 09:00 local, floating

test('buildIcsSchedule omits a stage whose ETA was never answered', () => {
  const events = buildIcsSchedule({
    assayLabel: 'Bacterial viability',
    timing: { etaFixationMinutes: 30, etaMountingMinutes: null, etaAcquisitionMinutes: null, etaAnalysisMinutes: null },
    sampleCount: 4,
    startDate: START,
  });
  assert.equal(events.length, 1);
  assert.match(events[0].summary, /Sample preparation/);
});

test('buildIcsSchedule multiplies per-sample stages by sampleCount into ONE block', () => {
  const events = buildIcsSchedule({
    assayLabel: 'Bacterial viability',
    timing: { etaFixationMinutes: null, etaMountingMinutes: 10, etaAcquisitionMinutes: 15, etaAnalysisMinutes: null },
    sampleCount: 4,
    startDate: START,
  });
  assert.equal(events.length, 2);
  const mounting = events.find((e) => e.summary.includes('Mounting'));
  const acquisition = events.find((e) => e.summary.includes('Acquisition'));
  assert.equal(mounting.minutes, 40); // 10 * 4
  assert.equal(acquisition.minutes, 60); // 15 * 4
  assert.match(mounting.summary, /4 samples/);
  assert.match(acquisition.summary, /4 samples/);
});

test('buildIcsSchedule chains stages back to back, in fixed order, with no gaps or overlaps', () => {
  const events = buildIcsSchedule({
    assayLabel: 'X',
    timing: { etaFixationMinutes: 30, etaMountingMinutes: 10, etaAcquisitionMinutes: 20, etaAnalysisMinutes: 60 },
    sampleCount: 1,
    startDate: START,
  });
  assert.equal(events.length, 4);
  assert.equal(events[0].start.getTime(), START.getTime());
  for (let i = 1; i < events.length; i++) {
    const prevEnd = events[i - 1].start.getTime() + events[i - 1].minutes * 60000;
    assert.equal(events[i].start.getTime(), prevEnd, `event ${i} must start exactly when event ${i - 1} ends`);
  }
  assert.match(events[0].summary, /Sample preparation/);
  assert.match(events[1].summary, /Mounting/);
  assert.match(events[2].summary, /Acquisition/);
  assert.match(events[3].summary, /Analysis/);
});

test('buildIcsSchedule clamps sampleCount to at least 1 -- a broken/empty design still gets one worked block', () => {
  const zero = buildIcsSchedule({
    assayLabel: 'X',
    timing: { etaFixationMinutes: null, etaMountingMinutes: 10, etaAcquisitionMinutes: null, etaAnalysisMinutes: null },
    sampleCount: 0,
    startDate: START,
  });
  assert.equal(zero[0].minutes, 10);

  const negative = buildIcsSchedule({
    assayLabel: 'X',
    timing: { etaFixationMinutes: null, etaMountingMinutes: 10, etaAcquisitionMinutes: null, etaAnalysisMinutes: null },
    sampleCount: -5,
    startDate: START,
  });
  assert.equal(negative[0].minutes, 10);
});

test('buildIcsSchedule with every ETA unanswered yields zero events, never throws', () => {
  const events = buildIcsSchedule({
    assayLabel: 'X',
    timing: {},
    sampleCount: 3,
    startDate: START,
  });
  assert.deepEqual(events, []);
});

test('renderIcs wraps zero events in a still-valid, empty calendar', () => {
  const ics = renderIcs([], { now: START });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.ok(!ics.includes('BEGIN:VEVENT'));
});

test('renderIcs produces one VEVENT per event, with DTSTART/DTEND/SUMMARY', () => {
  const events = buildIcsSchedule({
    assayLabel: 'Bacterial viability',
    timing: { etaFixationMinutes: 30, etaMountingMinutes: null, etaAcquisitionMinutes: null, etaAnalysisMinutes: null },
    sampleCount: 1,
    startDate: START,
  });
  const ics = renderIcs(events, { now: START });
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.ok(ics.includes('DTSTART:20260615T090000'));
  assert.ok(ics.includes('DTEND:20260615T093000')); // 30 minutes later
  assert.ok(ics.includes('SUMMARY:Bacterial viability: Sample preparation'));
});

test('renderIcs escapes a comma/semicolon in the assay label so it cannot corrupt the property', () => {
  const events = buildIcsSchedule({
    assayLabel: 'Assay, with; special chars',
    timing: { etaFixationMinutes: 15, etaMountingMinutes: null, etaAcquisitionMinutes: null, etaAnalysisMinutes: null },
    sampleCount: 1,
    startDate: START,
  });
  const ics = renderIcs(events, { now: START });
  assert.ok(ics.includes('Assay\\, with\\; special chars'));
});

test('renderIcs uses CRLF line endings (RFC 5545)', () => {
  const ics = renderIcs([], { now: START });
  assert.ok(ics.includes('\r\n'));
  assert.ok(!ics.replace(/\r\n/g, '').includes('\n'));
});

// --- per-sample counts, working days, start date ---------------------------

const NOW = new Date(2026, 5, 14, 15, 30);
const timingOf = (prep, mounting, acquisition, analysis) => ({
  etaFixationMinutes: prep,
  etaMountingMinutes: mounting,
  etaAcquisitionMinutes: acquisition,
  etaAnalysisMinutes: analysis,
});
const minutesOf = (events, word) =>
  events.filter((e) => e.summary.includes(word)).reduce((sum, e) => sum + e.minutes, 0);

function assertInsideWorkingDays(events) {
  for (const event of events) {
    const end = new Date(event.start.getTime() + event.minutes * 60000);
    assert.ok(event.start.getHours() >= WORKDAY_START_HOUR, `${event.summary} starts too early`);
    assert.equal(end.getDate(), event.start.getDate(), `${event.summary} crosses midnight`);
    const closes = new Date(event.start);
    closes.setHours(WORKDAY_END_HOUR, 0, 0, 0);
    assert.ok(end <= closes, `${event.summary} crosses ${WORKDAY_END_HOUR}:00`);
  }
}

test('technical replicates do not multiply acquisition: 18 samples x 30 min = 9 h, split at 17:00', () => {
  const sampleCount = physicalSampleCount({
    groups: { levels: Array.from({ length: 18 }, (_, i) => `A${i + 1}`) },
    factors: [],
    biologicalReplicates: 1,
    technicalReplicates: 5,
  });
  assert.equal(sampleCount, 18);
  const args = { assayLabel: 'X', timing: timingOf(null, null, 30, null), sampleCount, startDate: START, scheduleId: 's-a' };
  const events = buildIcsSchedule(args);
  assert.equal(minutesOf(events, 'Acquisition'), 540);
  assert.deepEqual(events.map((e) => e.summary), [
    'X: Acquisition (18 samples) (part 1 of 2)',
    'X: Acquisition (18 samples) (part 2 of 2)',
  ]);
  assert.equal(events[0].description, '30 min per sample x 18 samples = 9 h');
  assert.equal(events[1].start.getTime(), new Date(2026, 5, 16, 9, 0).getTime());
  assertInsideWorkingDays(events);
  const uids = events.map((e) => e.uid);
  assert.equal(new Set(uids).size, uids.length);
  assert.deepEqual(buildIcsSchedule(args).map((e) => e.uid), uids);
});

test('mounting 10 min x 18 samples = 3 h, stated in the description', () => {
  const [mounting] = buildIcsSchedule({ timing: timingOf(null, 10, null, null), sampleCount: 18, startDate: START });
  assert.equal(mounting.minutes, 180);
  assert.equal(mounting.description, '10 min per sample x 18 samples = 3 h');
});

test('UIDs with a scheduleId survive a duration or date change', () => {
  const uids = (acquisition, date) => buildIcsSchedule({
    timing: timingOf(30, null, acquisition, 60), sampleCount: 2, acquisitionDate: date, now: NOW, scheduleId: 'study-a1',
  }).map((e) => e.uid);
  assert.deepEqual(uids(20, '2026-06-20'), uids(45, '2026-06-25'));
  assert.ok(uids(20, '2026-06-20')[0].startsWith('micronaut-fixation-study-a1'));
});

test('the schedule starts at 09:00 on a planned date that is today or later', () => {
  for (const date of ['2026-06-24', '2026-06-14']) {
    const [first] = buildIcsSchedule({ timing: timingOf(30, null, null, null), acquisitionDate: date, now: NOW });
    const [y, m, d] = date.split('-').map(Number);
    assert.equal(first.start.getTime(), new Date(y, m - 1, d, 9, 0).getTime());
  }
});

test('a past, invalid or missing date falls back to tomorrow at 09:00', () => {
  const tomorrow = new Date(2026, 5, 15, 9, 0).getTime();
  for (const date of ['2026-06-13', '2026-02-31', '2026-13-01', 'next week', '', undefined]) {
    assert.equal(scheduleStartDate(date, NOW).getTime(), tomorrow, String(date));
  }
});

test('a stage of exactly 8 h fills one day and the next stage starts the next morning', () => {
  const events = buildIcsSchedule({ timing: timingOf(480, null, null, 60), startDate: START });
  assert.equal(events.length, 2);
  assert.doesNotMatch(events[0].summary, /part/);
  assert.equal(events[0].minutes, 480);
  assert.equal(events[1].start.getTime(), new Date(2026, 5, 16, 9, 0).getTime());
});

test('zero and blank stages are omitted from events and summary', () => {
  const args = { timing: timingOf(0, null, '', 15), sampleCount: 3, startDate: START };
  assert.equal(buildIcsSchedule(args).length, 1);
  assert.deepEqual(scheduleSummary(args).rows.map((r) => r.key), ['analysis']);
  assert.equal(scheduleSummary({ timing: {}, startDate: START }).workingDays, 0);
});

test('the summary and the events state the same totals, start and days', () => {
  const args = { timing: timingOf(200, 15, 40, 500), sampleCount: 18, acquisitionDate: '2026-06-20', now: NOW };
  const events = buildIcsSchedule(args);
  const summary = scheduleSummary(args);
  assertInsideWorkingDays(events);
  for (const row of summary.rows) assert.equal(minutesOf(events, row.stage), row.totalMinutes, row.stage);
  assert.equal(summary.totalMinutes, events.reduce((sum, e) => sum + e.minutes, 0));
  assert.equal(summary.start.getTime(), events[0].start.getTime());
  assert.equal(summary.workingDays, new Set(events.map((e) => e.start.toDateString())).size);
  assert.deepEqual(
    summary.rows.map((r) => [r.perUnit, r.count, r.total]),
    [[null, null, '3 h 20 min'], ['15 min per sample', '18 samples', '4 h 30 min'],
      ['40 min per sample', '18 samples', '12 h'], [null, null, '8 h 20 min']]
  );
});
