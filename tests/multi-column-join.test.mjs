import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});

const { executeAttributeJoin } = await vite.ssrLoadModule('/src/core/spatialJoinEngine.ts');
after(() => vite.close());

function makeTable(id, name, rows, fields) {
  return {
    id,
    name,
    originalFileName: `${name}.csv`,
    format: 'csv',
    sizeBytes: 1000,
    featureCount: rows.length,
    geometryType: 'Unknown',
    detectedCRS: { code: 'EPSG:4326', name: 'WGS 84', proj4: '' },
    crsStatus: 'verified',
    bounds: [0, 0, 0, 0],
    fields,
    geojson: {
      type: 'FeatureCollection',
      features: rows.map((properties) => ({ type: 'Feature', geometry: null, properties })),
    },
    validationIssues: [],
    status: 'ready',
    addedAt: Date.now(),
    isNonSpatial: true,
  };
}

test('2-column composite exact join matches only when both columns match', () => {
  const target = makeTable(
    't1',
    'parcels',
    [
      { region: 'Dakar', commune: 'Plateau', area: 12 },
      { region: 'Dakar', commune: 'Medina', area: 20 },
      { region: 'Thies', commune: 'Plateau', area: 15 },
      { region: 'Dakar', commune: '', area: 8 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Dakar'] },
      { name: 'commune', type: 'string', sampleValues: ['Plateau'] },
      { name: 'area', type: 'number', sampleValues: [12] },
    ],
  );

  const source = makeTable(
    's1',
    'metrics',
    [
      { reg: 'Dakar', com: 'Plateau', score: 95 },
      { reg: 'Dakar', com: 'Medina', score: 80 },
      { reg: 'Thies', com: 'Mbour', score: 70 },
    ],
    [
      { name: 'reg', type: 'string', sampleValues: ['Dakar'] },
      { name: 'com', type: 'string', sampleValues: ['Plateau'] },
      { name: 'score', type: 'number', sampleValues: [95] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [
      { targetField: 'region', sourceField: 'reg' },
      { targetField: 'commune', sourceField: 'com' },
    ],
    joinType: 'left',
    selectedSourceFields: ['score'],
    prefix: 'j_',
    outputName: 'joined_2col',
    fuzzyMatching: false,
  });

  assert.equal(result.matchedCount, 2);
  assert.equal(result.unmatchedCount, 2);
  const scores = result.dataset.geojson.features.map((f) => f.properties.j_score);
  assert.deepEqual(scores, [95, 80, null, null]);
});

test('3-column composite mixed join uses exact numeric match plus fuzzy text match', () => {
  const target = makeTable(
    't2',
    'census',
    [
      { region: 'Thies', commune: 'Mbour', year: 2024 },
      { region: 'Thies', commune: 'Mbour', year: 2025 },
      { region: 'Saint-Louis', commune: 'Dagana', year: 2024 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Thies'] },
      { name: 'commune', type: 'string', sampleValues: ['Mbour'] },
      { name: 'year', type: 'number', sampleValues: [2024] },
    ],
  );

  const source = makeTable(
    's2',
    'reference',
    [
      { region: 'Thiès', commune: 'Mboor', year: 2024, population: 120000 },
      { region: 'Thiès', commune: 'Mboor', year: 2023, population: 110000 },
      { region: 'Saint Louis', commune: 'Dagana', year: 2024, population: 45000 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Thiès'] },
      { name: 'commune', type: 'string', sampleValues: ['Mboor'] },
      { name: 'year', type: 'number', sampleValues: [2024] },
      { name: 'population', type: 'number', sampleValues: [120000] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [
      { targetField: 'region', sourceField: 'region' },
      { targetField: 'commune', sourceField: 'commune' },
      { targetField: 'year', sourceField: 'year' },
    ],
    joinType: 'inner',
    selectedSourceFields: ['population'],
    prefix: '',
    outputName: 'joined_3col_fuzzy',
    fuzzyMatching: true,
    fuzzyThreshold: 0.78,
  });

  assert.equal(result.matchedCount, 2);
  assert.equal(result.fuzzyMatchedCount, 2);
  assert.equal(result.dataset.geojson.features.length, 2);
  const pops = result.dataset.geojson.features.map((f) => f.properties.population);
  assert.deepEqual(pops, [120000, 45000]);
});

test('single-column backward compatibility works without keyPairs', () => {
  const target = makeTable(
    't3',
    'sites',
    [{ id: 'A1' }, { id: 'A2' }],
    [{ name: 'id', type: 'string', sampleValues: ['A1'] }],
  );
  const source = makeTable(
    's3',
    'lookup',
    [{ code: 'a1', label: 'North' }],
    [
      { name: 'code', type: 'string', sampleValues: ['a1'] },
      { name: 'label', type: 'string', sampleValues: ['North'] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    targetKeyField: 'id',
    sourceKeyField: 'code',
    joinType: 'left',
    selectedSourceFields: ['label'],
    prefix: 'src_',
    outputName: 'compat',
    fuzzyMatching: false,
  });

  assert.equal(result.matchedCount, 1);
  assert.equal(result.dataset.geojson.features[0].properties.src_label, 'North');
  assert.equal(result.dataset.geojson.features[1].properties.src_label, null);
});
