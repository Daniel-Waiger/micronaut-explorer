// User-visible copy must not assume one technique or promise behaviour the app
// does not have. Pins the wording a few surfaces depend on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { loadQuestions } from '../src/engine/interview.js';
import { buildIcsSchedule } from '../src/engine/render/ics.js';

const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(webDir, ...parts), 'utf-8');

test('no copy promises instrument look-ups or tailored suggestions', () => {
  const files = ['src', 'kb'].flatMap((dir) =>
    readdirSync(path.join(webDir, dir), { recursive: true })
      .filter((name) => /\.(js|json)$/.test(name))
      .map((name) => path.join(dir, name))
  );
  const stale = files.filter((f) => /(?<!does not )look up its|known objectives, lasers|later steps use this to tailor/.test(read(f)));
  assert.deepEqual(stale, []);
});

test('the question bank names organisms and materials, and generic timing stages', () => {
  const { questions, issues } = loadQuestions(JSON.parse(read('kb', 'questions.json')));
  assert.deepEqual(issues, []);
  const label = (id) => questions.find((q) => q.id === id).label;
  assert.equal(label('organism'), 'Organism / material');
  assert.equal(label('etaFixation'), 'Sample preparation');
  assert.equal(label('etaMounting'), 'Mounting / loading (per sample)');
  assert.equal(label('etaAnalysis'), 'Analysis (total)');
});

test('schedule events do not name a technique', () => {
  const events = buildIcsSchedule({
    assayLabel: 'A',
    timing: { etaFixationMinutes: 1, etaMountingMinutes: 1, etaAcquisitionMinutes: 1, etaAnalysisMinutes: 1 },
    sampleCount: 1,
    startDate: new Date(2026, 0, 1, 9, 0),
  });
  assert.deepEqual(events.map((e) => e.summary), [
    'A: Sample preparation',
    'A: Mounting (1 sample)',
    'A: Acquisition (1 sample)',
    'A: Analysis',
  ]);
  assert.doesNotMatch(events.map((e) => e.description).join(' '), /stain|fixation|image|microscop/i);
});

test('the Guide and the electron-microscopy tip describe the current behaviour', () => {
  const guide = read('src', 'ui', 'steps', 'guide.js');
  assert.match(guide, /Add your own…/);
  assert.match(guide, /can be marked as not applicable/);
  assert.match(guide, /Before the full study: a general checklist/);
  assert.doesNotMatch(guide, /recognized readout unlocks/);
  const rule = JSON.parse(read('kb', 'advisor.json')).rules?.find((r) => r.id === 'em-markers-are-contrast-agents');
  assert.equal(rule.title, 'For SEM/TEM, the labels field holds contrast agents');
  assert.doesNotMatch(rule.body, /markers/i);
});
