// Tests for engine/render/llmprompt.js -- the "export for your own LLM"
// prompt + JSON builder (Wave 2D, alpha-pilot-readiness).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStudyDocument } from '../src/engine/studydoc.js';
import { renderLlmPrompt } from '../src/engine/render/llmprompt.js';
import { renderJson } from '../src/engine/render/json.js';
import { createDefaultStudy } from '../src/core/defaultStudy.js';
import { checkConformance } from '../src/engine/conformance.js';
import { decisionTriage } from '../src/engine/decisionTriage.js';
import { buildExperimentMap } from '../src/engine/experimentMap.js';
import { NAMING_CONFIG, BASE_TEMPLATE, realKb } from './fixtures.js';

test('contains the ground rules that keep the model from inventing domain facts', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const prompt = renderLlmPrompt(doc);
  assert.match(prompt, /Do not invent a marker/);
  assert.match(prompt, /say that it is missing/);
  assert.match(prompt, /not yet reviewed by a specialist/i);
  assert.match(prompt, /planning aid, not a validated instrument model/);
  assert.doesNotMatch(prompt, /at the microscope|microscopy experiment plan/i);
  assert.match(prompt, /measurements, readouts, modality, design axes/i);
  assert.match(prompt, /some disciplines call it an assay/i);
  assert.match(prompt, /"assays" key/);
});

test('embeds the study JSON byte-identically to the raw-data export -- one serialization, not two', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const prompt = renderLlmPrompt(doc);
  assert.ok(prompt.includes(renderJson(doc)));
});

test('includes suggested questions the user can just send as-is', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  const prompt = renderLlmPrompt(doc);
  assert.match(prompt, /QUESTIONS TO CONSIDER/);
  assert.match(prompt, /missing from my controls/);
});

test('TOTAL: never throws on a malformed/missing document, and says so honestly rather than pasting a broken block', () => {
  for (const bad of [undefined, null, {}, 'nope']) {
    assert.doesNotThrow(() => renderLlmPrompt(bad), String(bad));
  }
  assert.ok(renderLlmPrompt(undefined).includes('null'));
});

test('deterministic: same document in, byte-identical prompt out', () => {
  const doc = buildStudyDocument(createDefaultStudy(), realKb(), NAMING_CONFIG, BASE_TEMPLATE);
  assert.equal(renderLlmPrompt(doc), renderLlmPrompt(doc));
});

test('open decisions the engines already detected are named for the model', () => {
  const decisions = {
    groups: [
      {
        tier: 'study-shape',
        count: 1,
        items: [{ id: 'unit', tier: 'study-shape', label: 'Define the independent experimental unit', reason: 'nothing is recorded yet' }],
      },
      {
        tier: 'before-acquisition',
        count: 1,
        items: [{ id: 'modality', tier: 'before-acquisition', label: 'Choose an acquisition method', reason: '' }],
      },
      // `later` is deliberately excluded: an unassigned acquisition date is not
      // something a model should spend a review on.
      { tier: 'later', count: 1, items: [{ id: 'date', tier: 'later', label: 'Acquisition date' }] },
    ],
  };
  const prompt = renderLlmPrompt({}, decisions);
  assert.match(prompt, /DECISIONS THIS PLAN HAS NOT MADE YET/);
  assert.match(prompt, /Study shape:/);
  assert.match(prompt, /- Define the independent experimental unit -- nothing is recorded yet/);
  assert.match(prompt, /Before acquisition:/);
  assert.match(prompt, /- Choose an acquisition method$/m);
  assert.doesNotMatch(prompt, /Acquisition date/);
});

test('a missing or malformed triage omits the section instead of throwing', () => {
  for (const bad of [undefined, null, {}, { groups: 'nope' }, { groups: [null, { items: [{}] }] }]) {
    const prompt = renderLlmPrompt({}, bad);
    assert.doesNotMatch(prompt, /DECISIONS THIS PLAN HAS NOT MADE YET/);
    assert.match(prompt, /QUESTIONS TO CONSIDER/);
  }
});

test('the preamble does not claim the JSON is the complete plan, and the JSON carries the experimental unit', () => {
  const study = createDefaultStudy();
  study.studyContext = { ...study.studyContext, experimentalUnit: 'one culture dish' };
  const prompt = renderLlmPrompt(buildStudyDocument(study, realKb(), NAMING_CONFIG, BASE_TEMPLATE));
  assert.doesNotMatch(prompt, /complete plan/i);
  assert.match(prompt, /the plan as entered/);
  assert.match(prompt, /"experimentalUnit": "one culture dish"/);
});

test('a blocking spillover pair reaches the decisions section through the real triage', () => {
  const study = createDefaultStudy();
  const assay = study.assays[0];
  const channels = ['ALEXA488', 'FITC'].map((fluorophore, i) => ({
    id: `c${i}`, target: `t${i}`, fluorophore, conjugation: 'direct',
  }));
  study.activeAssayId = assay.id;
  assay.acquisition = { ...assay.acquisition, modality: 'CONFOCAL' };
  assay.panel = { ...assay.panel, channels };
  study.acquisition = { ...study.acquisition, modality: 'CONFOCAL' };
  study.panel = { ...study.panel, channels };
  const kb = realKb();
  const conformance = checkConformance(study, kb, NAMING_CONFIG, BASE_TEMPLATE);
  const triage = decisionTriage(buildExperimentMap(study, { conformance }), conformance);
  const prompt = renderLlmPrompt(buildStudyDocument(study, kb, NAMING_CONFIG, BASE_TEMPLATE), triage);
  const section = prompt.split('--- DECISIONS THIS PLAN HAS NOT MADE YET ---')[1];
  assert.ok(section, 'decisions section exists');
  const decisions = section.split('--- QUESTIONS TO CONSIDER ---')[0];
  assert.match(decisions, /ALEXA488/);
  assert.match(decisions, /FITC/);
  // With several measurements the same export-check message can repeat, so
  // each such line names the measurement it is about.
  const line = decisions.split('\n').find((l) => l.includes('ALEXA488'));
  assert.ok(line.startsWith(`- ${assay.label}: `), line);
});

test('items without a label fall back to their text, and a blocking one is not cut by the per-tier cap', () => {
  const filler = Array.from({ length: 10 }, (_, i) => ({ label: `open ${i}` }));
  const prompt = renderLlmPrompt({}, {
    groups: [{
      tier: 'before-acquisition',
      items: [{ reason: 'only a reason' }, ...filler, { severity: 'error', message: 'blocking\npair' }],
    }, { tier: 'later', items: [{ severity: 'error', message: 'later item' }] }],
  });
  assert.match(prompt, /^- blocking pair$/m);
  assert.match(prompt, /^- only a reason$/m);
  assert.doesNotMatch(prompt, /later item|open 9/);
});
