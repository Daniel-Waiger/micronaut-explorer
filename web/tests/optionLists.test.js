// Extendable pick-lists: the shipped web/kb/optionLists.json pack, the pure
// list logic (engine/optionLists.js), and the study-level customOptions field
// that stores what a user added (core/customOptions.js, schema, import).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_OPTION_MAX_LENGTH,
  CUSTOM_OPTION_MAX_ITEMS,
  normalizeCustomOptions,
} from '../src/core/customOptions.js';
import {
  loadOptionLists,
  optionGroupsFor,
  isListedOption,
  addCustomOption,
  removeCustomOption,
} from '../src/engine/optionLists.js';
import { techniqueKinds, techniqueOptionGroups } from '../src/core/technique.js';
import { emptyExperiment, migrate, SCHEMA_VERSION } from '../src/core/schema.js';
import { validateImportedExperiment } from '../src/core/importValidate.js';
import { parseAndMigrateExperiment, serializeExperiment } from '../src/core/persist.js';
import { shapeAppKb } from '../src/engine/kbpack.js';
import { readKbJson, realKb } from './fixtures.js';

const LIST_IDS = [
  'objective', 'lightSource', 'detector', 'acceleratingVoltage', 'electronDetector', 'coating',
  'probeMode', 'probeTip', 'scanSize', 'environment', 'excitationWavelength', 'readout',
];

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const lists = () => loadOptionLists(readKbJson('optionLists')).lists;

function v6Save(extra) {
  const study = emptyExperiment();
  delete study.customOptions;
  return { ...study, ...extra };
}

test('the shipped option-list pack loads with zero issues and has exactly the twelve lists', () => {
  const loaded = loadOptionLists(readKbJson('optionLists'));
  assert.deepEqual(loaded.issues, []);
  assert.equal(loaded.reviewStatus, 'claude-drafted');
  assert.ok(loaded.note);
  assert.deepEqual(Object.keys(loaded.lists), LIST_IDS);
  for (const id of LIST_IDS) assert.ok(loaded.lists[id].label && loaded.lists[id].items.length > 0, id);
});

test('loadOptionLists on a missing pack yields no lists plus one error issue', () => {
  for (const raw of [undefined, null, 'nope', []]) {
    const loaded = loadOptionLists(raw);
    assert.deepEqual(loaded.lists, {});
    assert.equal(loaded.issues.length, 1);
    assert.equal(loaded.issues[0].severity, 'error');
    assert.ok(loaded.issues[0].field && loaded.issues[0].message);
  }
});

test('loadOptionLists drops malformed entries with an issue, trims and de-duplicates items', () => {
  const raw = JSON.parse(`{"version":1,"lists":{
    "__proto__":{"label":"x","items":["a"]},
    "constructor":{"label":"x","items":["a"]},
    "noLabel":{"items":["a"]},
    "noItems":{"label":"x","items":"a"},
    "ok":{"label":" Ok ","items":[" a ","A","",7,"b"]}
  }}`);
  const loaded = loadOptionLists(raw);
  assert.deepEqual(Object.keys(loaded.lists), ['ok']);
  assert.deepEqual(loaded.lists.ok, { label: 'Ok', items: ['a', 'b'] });
  assert.equal(loaded.issues.length, 6);
  assert.equal(({}).label, undefined);
});

test("optionGroupsFor('modality') is the technique groups, plus 'Your items' for an unlisted custom modality", () => {
  assert.deepEqual(optionGroupsFor('modality', lists(), {}), techniqueOptionGroups());
  assert.deepEqual(optionGroupsFor('modality', lists(), undefined), techniqueOptionGroups());
  assert.deepEqual(optionGroupsFor('modality', lists(), { modality: ['X-ray microscopy'] }), [
    ...techniqueOptionGroups(),
    { label: 'Your items', options: ['X-ray microscopy'] },
  ]);
});

test('a custom item equal to a listed one (ignoring case) is not shown twice', () => {
  assert.deepEqual(optionGroupsFor('modality', lists(), { modality: ['sem'] }), techniqueOptionGroups());
  assert.deepEqual(optionGroupsFor('coating', lists(), { coating: ['GOLD', 'osmium'] }), [
    { label: '', options: lists().coating.items },
    { label: 'Your items', options: ['osmium'] },
  ]);
});

test('optionGroupsFor handles techniqueKind and unknown list ids', () => {
  assert.deepEqual(optionGroupsFor('techniqueKind', lists(), { techniqueKind: ['mine'] }), [
    { label: '', options: techniqueKinds().map((k) => k.label) },
  ]);
  for (const id of ['nope', 'constructor', '__proto__']) {
    assert.deepEqual(optionGroupsFor(id, lists(), {}), [], id);
  }
  assert.deepEqual(optionGroupsFor('nope', lists(), { nope: ['a'] }), [{ label: 'Your items', options: ['a'] }]);
});

test('isListedOption covers predetermined and custom items, ignoring case', () => {
  assert.equal(isListedOption('objective', ' 63X ', lists(), {}), true);
  assert.equal(isListedOption('objective', '63x/1.4 oil', lists(), {}), false);
  assert.equal(isListedOption('objective', '63x/1.4 OIL', lists(), { objective: ['63x/1.4 oil'] }), true);
  assert.equal(isListedOption('objective', '', lists(), {}), false);
  assert.equal(isListedOption('modality', 'afm', lists(), {}), true);
});

test('addCustomOption adds a trimmed new item without mutating its input', () => {
  const input = deepFreeze({ objective: ['2x'] });
  const next = addCustomOption(input, 'objective', '  63x/1.4 oil ', deepFreeze(lists()));
  assert.deepEqual(next, { objective: ['2x', '63x/1.4 oil'] });
  assert.notEqual(next, input);
  assert.deepEqual(input, { objective: ['2x'] });
  assert.deepEqual(addCustomOption(undefined, 'modality', 'X-ray', lists()), { modality: ['X-ray'] });
});

test('addCustomOption is a no-op for blank, listed, duplicate, techniqueKind and hostile ids', () => {
  const input = deepFreeze({ objective: ['2x'] });
  const cases = [
    ['objective', '   '],
    ['objective', null],
    ['objective', '63X'],
    ['objective', '2X'],
    ['modality', 'sem'],
    ['techniqueKind', 'mine'],
    ['__proto__', 'x'],
    ['constructor', 'x'],
  ];
  for (const [listId, value] of cases) {
    const next = addCustomOption(input, listId, value, lists());
    assert.deepEqual(next, input, `${listId}:${value}`);
    assert.notEqual(next, input);
    assert.equal(Object.getPrototypeOf(next), Object.prototype);
  }
});

test('removeCustomOption removes ignoring case, drops an emptied list, and never mutates', () => {
  const input = deepFreeze({ objective: ['2x', 'My Lens'], coating: ['osmium'] });
  assert.deepEqual(removeCustomOption(input, 'objective', ' my lens '), { objective: ['2x'], coating: ['osmium'] });
  assert.deepEqual(removeCustomOption(input, 'coating', 'OSMIUM'), { objective: ['2x', 'My Lens'] });
  assert.deepEqual(removeCustomOption(input, 'nope', 'x'), input);
  assert.deepEqual(removeCustomOption(input, 'constructor', 'x'), input);
  assert.equal(input.objective.length, 2);
});

test('normalizeCustomOptions drops hostile keys and non-conforming values without polluting', () => {
  const raw = JSON.parse(`{
    "__proto__": {"polluted": true},
    "constructor": ["a"],
    "prototype": ["a"],
    "bad key": ["a"],
    "notArray": "a",
    "empty": ["  ", 3, null, {}],
    "ok": [" a ", "A", 3, "b"]
  }`);
  const result = normalizeCustomOptions(raw);
  assert.deepEqual(result, { ok: ['a', 'b'] });
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.deepEqual(Object.keys(result), ['ok']);
  assert.equal(({}).polluted, undefined);
  for (const bad of [undefined, null, 'garbage', 4, ['a']]) assert.deepEqual(normalizeCustomOptions(bad), {});
});

test('normalizeCustomOptions caps item length and item count', () => {
  const long = 'x'.repeat(CUSTOM_OPTION_MAX_LENGTH + 20);
  const many = Array.from({ length: CUSTOM_OPTION_MAX_ITEMS + 5 }, (_, i) => `item ${i}`);
  const result = normalizeCustomOptions({ long: [long], many });
  assert.equal(CUSTOM_OPTION_MAX_LENGTH, 60);
  assert.equal(CUSTOM_OPTION_MAX_ITEMS, 40);
  assert.deepEqual(result.long, ['x'.repeat(60)]);
  assert.equal(result.many.length, 40);
  assert.equal(result.many[39], 'item 39');
});

test('emptyExperiment carries an empty customOptions object', () => {
  assert.deepEqual(emptyExperiment().customOptions, {});
});

test('a v6 save with no customOptions migrates to {} with no schema version bump', () => {
  const migrated = migrate(v6Save({}));
  assert.deepEqual(migrated.customOptions, {});
  assert.equal(migrated.schemaVersion, 6);
  assert.equal(SCHEMA_VERSION, 6);
});

test('customOptions survive migrate, import validation and a JSON round trip', () => {
  const customOptions = { objective: ['63x/1.4 oil'] };
  const save = v6Save({ customOptions });
  const migrated = migrate(save);
  assert.equal(migrated, save, 'an already-valid save keeps its identity');
  assert.deepEqual(validateImportedExperiment(migrated).experiment.customOptions, customOptions);
  const restored = parseAndMigrateExperiment(serializeExperiment(migrated)).experiment;
  assert.deepEqual(restored.customOptions, customOptions);
});

test("a garbage customOptions becomes {} on load and on import", () => {
  assert.deepEqual(migrate(v6Save({ customOptions: 'garbage' })).customOptions, {});
  const imported = validateImportedExperiment(v6Save({ customOptions: 'garbage' }));
  assert.deepEqual(imported.experiment.customOptions, {});
});

test('shapeAppKb exposes the option lists and merges their issues', () => {
  const kb = shapeAppKb({ optionLists: readKbJson('optionLists') });
  assert.ok(kb.optionLists.objective.items.includes('63x'));
  assert.equal(kb.optionListsReviewStatus, 'claude-drafted');
  assert.ok(kb.optionListsNote);
  assert.ok(shapeAppKb({}).issues.some((i) => /option lists pack is missing/.test(i.message)));
  assert.deepEqual(realKb().issues, []);
});
