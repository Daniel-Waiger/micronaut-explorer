// .ics (iCalendar, RFC 5545) export -- zen-planner Phase 1's timing
// interview (web/kb/questions.json, phase 'timing'; core/assay.js's
// `timing` root) turned into a schedule any calendar app can import with no
// login and no server, the same `<a download>` mechanism
// core/persist.js's downloadTextFile already uses for the .micronaut.json
// export. This is the `file://`/offline path; a future Google Calendar
// sync (deferred to a later phase) is the online-only alternative built
// from the SAME buildIcsSchedule() events.
//
// Pure functions: no DOM, no Date.now() read implicitly -- every caller
// supplies `startDate`/`now` explicitly, so output is deterministic and
// testable. TOTAL: never throws; a missing/zero ETA answer OMITS that
// stage's block entirely rather than rendering a zero-length event that
// would misrepresent "not answered yet" as "answered as instant."

const CRLF = '\r\n';

// A working day, local time. No event starts before the first hour or ends
// after the second. Weekends are not skipped.
export const WORKDAY_START_HOUR = 9;
export const WORKDAY_END_HOUR = 17;

function pad2(n) {
  return String(n).padStart(2, '0');
}

// A local-time "floating" iCalendar date-time (no trailing Z, no VTIMEZONE)
// -- the simplest form every mainstream calendar app (Google, Outlook,
// Apple, including HUJImail's Google Workspace) accepts as "this time, in
// whichever zone the viewer is in." Correct semantics for a bench schedule:
// nobody is coordinating this across time zones.
function icsLocalDateTime(date) {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T` +
    `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  );
}

// DTSTAMP alone is a true UTC instant (RFC 5545 3.8.7.2: "MUST be specified
// in UTC time"), unlike DTSTART/DTEND above which are deliberately floating
// -- the two use different date formatting on purpose, not by oversight.
function icsUtcDateTime(date) {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T` +
    `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

// RFC 5545 3.3.11: a literal backslash/semicolon/comma/newline inside a
// TEXT value must be escaped, or it corrupts property parsing for whatever
// follows it in the same VEVENT.
function icsEscapeText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function icsEvent(event, now) {
  const end = new Date(event.start.getTime() + event.minutes * 60000);
  const lines = [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${icsUtcDateTime(now)}`,
    `DTSTART:${icsLocalDateTime(event.start)}`,
    `DTEND:${icsLocalDateTime(end)}`,
    `SUMMARY:${icsEscapeText(event.summary)}`,
  ];
  if (event.description) lines.push(`DESCRIPTION:${icsEscapeText(event.description)}`);
  lines.push('END:VEVENT');
  return lines.join(CRLF);
}

function workdayAt(date, hour, dayOffset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + dayOffset, hour, 0, 0, 0);
}

// The first moment at or after `date` that lies inside a working day.
function nextWorkingMoment(date) {
  const opens = workdayAt(date, WORKDAY_START_HOUR);
  if (date < opens) return opens;
  if (date >= workdayAt(date, WORKDAY_END_HOUR)) return workdayAt(date, WORKDAY_START_HOUR, 1);
  return date;
}

/**
 * The day a schedule starts, at the start of the working day: the
 * measurement's acquisition date ('YYYY-MM-DD') when it is a real calendar
 * date that is today or later relative to `now`, otherwise tomorrow.
 */
export function scheduleStartDate(acquisitionDate, now = new Date()) {
  const clock = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof acquisitionDate === 'string' ? acquisitionDate : '');
  if (match) {
    const [year, month, day] = match.slice(1).map(Number);
    const planned = new Date(year, month - 1, day, WORKDAY_START_HOUR, 0, 0, 0);
    // The round trip rejects dates such as 2026-02-31, which Date would roll over.
    const real = planned.getFullYear() === year && planned.getMonth() === month - 1 && planned.getDate() === day;
    if (real && planned >= workdayAt(clock, WORKDAY_START_HOUR)) return planned;
  }
  return workdayAt(clock, WORKDAY_START_HOUR, 1);
}

function formatScheduleDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round((minutes - hours * 60) * 100) / 100;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

// The one list both the calendar events and the on-page table are built from.
// Mounting and acquisition are per-sample answers, multiplied by the number of
// physical samples (at least 1); preparation and analysis are already totals.
// A stage with no positive duration is left out: "not answered yet" and
// "takes no time" are different facts.
function scheduleStages(timing, sampleCount) {
  const t = timing && typeof timing === 'object' ? timing : {};
  const count = Number.isFinite(sampleCount) && sampleCount > 0 ? Math.max(1, Math.floor(sampleCount)) : 1;
  const samples = `${count} sample${count === 1 ? '' : 's'}`;
  const answered = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
  const total = (key, stage, minutes, description) => ({
    key, stage, title: stage, perUnit: null, count: null, totalMinutes: minutes, description,
  });
  const perSample = (key, stage, minutes) => {
    const totalMinutes = minutes * count;
    return {
      key,
      stage,
      title: `${stage} (${samples})`,
      perUnit: answered(minutes) ? `${formatScheduleDuration(minutes)} per sample` : null,
      count: samples,
      totalMinutes,
      description: answered(minutes)
        ? `${formatScheduleDuration(minutes)} per sample x ${samples} = ${formatScheduleDuration(totalMinutes)}`
        : '',
    };
  };
  return [
    total('fixation', 'Sample preparation', t.etaFixationMinutes, 'Bench prep -- sample preparation, before mounting.'),
    perSample('mounting', 'Mounting', answered(t.etaMountingMinutes) ? t.etaMountingMinutes : null),
    perSample('acquisition', 'Acquisition', answered(t.etaAcquisitionMinutes) ? t.etaAcquisitionMinutes : null),
    total('analysis', 'Analysis', t.etaAnalysisMinutes, 'Analysis / processing.'),
  ].filter((stage) => answered(stage.totalMinutes));
}

function resolveScheduleStart({ startDate, acquisitionDate, now }) {
  return startDate instanceof Date && !Number.isNaN(startDate.getTime())
    ? startDate
    : scheduleStartDate(acquisitionDate, now);
}

/**
 * What the schedule contains, without building its events: one row per
 * answered stage (`stage`, `perUnit`, `count`, `totalMinutes`, with null for a
 * stage that is already a total), the start, and the number of working days
 * the stages reach into. Takes the same arguments as buildIcsSchedule.
 */
export function scheduleSummary({ timing, sampleCount, startDate, acquisitionDate, now = new Date() } = {}) {
  const rows = scheduleStages(timing, sampleCount).map(({ key, stage, perUnit, count, totalMinutes }) => ({
    key, stage, perUnit, count, totalMinutes, total: formatScheduleDuration(totalMinutes),
  }));
  const start = nextWorkingMoment(resolveScheduleStart({ startDate, acquisitionDate, now }));
  const totalMinutes = rows.reduce((sum, row) => sum + row.totalMinutes, 0);
  const usedOnFirstDay = (start - workdayAt(start, WORKDAY_START_HOUR)) / 60000;
  const workingDays = totalMinutes > 0
    ? Math.ceil((usedOnFirstDay + totalMinutes) / ((WORKDAY_END_HOUR - WORKDAY_START_HOUR) * 60))
    : 0;
  return { rows, start, totalMinutes, workingDays };
}

/**
 * Build the bench schedule for ONE measurement from its timing answers
 * (core/assay.js's `timing` shape) and its planned number of physical samples.
 *
 * Stages follow one another inside working days. A stage that does not fit in
 * what is left of a day continues at the start of the next one, as separate
 * events titled '(part i of k)'. The start is `startDate` when given, else
 * scheduleStartDate(acquisitionDate, now).
 *
 * UIDs: the first part is `micronaut-<stage>-<id>@planner`, later parts add
 * `-part<i>`. <id> is `scheduleId` when given, so that a regenerated file
 * keeps the same UIDs after a duration or date change; without it, the
 * stage's start time.
 *
 * Pure for a given `now`. Returns `{uid, summary, description, start,
 * minutes}` objects; renderIcs (below) is the one place that turns them into
 * iCalendar text.
 */
export function buildIcsSchedule({
  assayLabel,
  timing,
  sampleCount,
  startDate,
  acquisitionDate,
  now = new Date(),
  scheduleId,
}) {
  const label = typeof assayLabel === 'string' && assayLabel.trim() ? assayLabel.trim() : 'This assay';
  const id = typeof scheduleId === 'string' ? scheduleId.replace(/[^A-Za-z0-9_-]/g, '') : '';

  let cursor = resolveScheduleStart({ startDate, acquisitionDate, now });
  const events = [];
  for (const stage of scheduleStages(timing, sampleCount)) {
    let remaining = Math.round(stage.totalMinutes * 60000);
    const parts = [];
    while (remaining > 0) {
      const start = nextWorkingMoment(cursor);
      const length = Math.min(remaining, workdayAt(start, WORKDAY_END_HOUR) - start);
      parts.push({ start, minutes: length / 60000 });
      remaining -= length;
      cursor = new Date(start.getTime() + length);
    }
    parts.forEach((part, index) => {
      const base = `micronaut-${stage.key}-${id || parts[0].start.getTime()}`;
      events.push({
        uid: `${base}${index === 0 ? '' : `-part${index + 1}`}@planner`,
        summary: `${label}: ${stage.title}${parts.length > 1 ? ` (part ${index + 1} of ${parts.length})` : ''}`,
        description: stage.description,
        start: part.start,
        minutes: part.minutes,
      });
    });
  }
  return events;
}

/**
 * Render `events` (buildIcsSchedule's output) as a complete .ics file body.
 * TOTAL: an empty event list still yields a valid, importable (empty)
 * calendar -- never a thrown error, and never a blank string a downstream
 * download button could mistake for a failure.
 */
export function renderIcs(events, { now } = {}) {
  const list = Array.isArray(events) ? events : [];
  const stamp = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return (
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Micronaut Planner//Schedule Export//EN',
      'CALSCALE:GREGORIAN',
      ...list.map((event) => icsEvent(event, stamp)),
      'END:VCALENDAR',
    ].join(CRLF) + CRLF
  );
}
