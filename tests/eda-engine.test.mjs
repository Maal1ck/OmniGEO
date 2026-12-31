import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});

const {
  profileDataset,
  buildChartSeries,
  computeCorrelationMatrix,
} = await vite.ssrLoadModule('/src/core/edaEngine.ts');
after(() => vite.close());

function makeDataset(rows, fields) {
  return {
    id: 'ds-eda-test',
    name: 'survey_points',
    originalFileName: 'survey_points.csv',
    format: 'csv',
    sizeBytes: 5000,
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

test('profileDataset detects nulls, whitespace issues, outliers, and summary stats', () => {
  const rows = [
    { region: 'Dakar', score: 10, height: 20 },
    { region: 'Dakar ', score: 12, height: 24 },
    { region: 'Thies', score: 11, height: 22 },
    { region: 'Thies', score: 13, height: 26 },
    { region: 'Dakar', score: 12, height: 24 },
    { region: 'Kaolack', score: 11, height: 22 },
    { region: 'Kaolack', score: 10, height: 20 },
    { region: null, score: 12, height: 24 },
    { region: 'Dakar', score: 13, height: 26 },
    { region: 'Dakar', score: 250, height: 500 }, // outlier
  ];
  const ds = makeDataset(rows, [
    { name: 'region', type: 'string', sampleValues: ['Dakar'] },
    { name: 'score', type: 'number', sampleValues: [10] },
    { name: 'height', type: 'number', sampleValues: [20] },
  ]);

  const profile = profileDataset(ds);
  assert.equal(profile.rowCount, 10);
  assert.equal(profile.columnCount, 3);
  assert.equal(profile.columnsWithNulls, 1);
  assert.equal(profile.columnsWithWhitespaceIssues, 1);
  assert.ok(profile.columnsWithOutliers >= 1);

  const regionCol = profile.columns.find((c) => c.name === 'region');
  assert.equal(regionCol.nullCount, 1);
  assert.equal(regionCol.whitespaceIssueCount, 1);

  const scoreCol = profile.columns.find((c) => c.name === 'score');
  assert.equal(scoreCol.inferredType, 'number');
  assert.equal(scoreCol.min, 10);
  assert.equal(scoreCol.max, 250);
  assert.ok(scoreCol.outlierCount >= 1);
});

test('buildChartSeries builds aggregated bars, histograms, and scatter trendlines', () => {
  const rows = [
    { cat: 'A', x: 1, y: 2 },
    { cat: 'A', x: 2, y: 4 },
    { cat: 'B', x: 3, y: 6 },
    { cat: 'C', x: 4, y: 8 },
    { cat: 'D', x: 5, y: 10 },
  ];
  const ds = makeDataset(rows, [
    { name: 'cat', type: 'string', sampleValues: ['A'] },
    { name: 'x', type: 'number', sampleValues: [1] },
    { name: 'y', type: 'number', sampleValues: [2] },
  ]);

  const barRes = buildChartSeries(ds, {
    id: 'c1',
    title: 'Sum y by cat',
    subtitle: '',
    chartType: 'bar',
    xField: 'cat',
    yField: 'y',
    aggregation: 'sum',
    sortBy: 'desc',
    topN: 10,
    histogramBins: 8,
    paletteId: 'contour',
    xAxisLabel: '',
    yAxisLabel: '',
    showLegend: true,
    showGrid: true,
    showDataLabels: false,
    showTrendline: false,
    filterQuery: '',
  });
  assert.equal(barRes.categories.length, 4);
  assert.equal(barRes.categories[0].label, 'D');
  assert.equal(barRes.categories[0].value, 10);

  const histRes = buildChartSeries(ds, {
    id: 'c2',
    title: 'x histogram',
    subtitle: '',
    chartType: 'histogram',
    xField: 'x',
    yField: '',
    aggregation: 'count',
    sortBy: 'none',
    topN: 'all',
    histogramBins: 5,
    paletteId: 'contour',
    xAxisLabel: '',
    yAxisLabel: '',
    showLegend: true,
    showGrid: true,
    showDataLabels: false,
    showTrendline: false,
    filterQuery: '',
  });
  assert.equal(histRes.categories.length, 5);
  assert.equal(histRes.valueSum, 5);

  const scatterRes = buildChartSeries(ds, {
    id: 'c3',
    title: 'y vs x',
    subtitle: '',
    chartType: 'scatter',
    xField: 'x',
    yField: 'y',
    aggregation: 'count',
    sortBy: 'none',
    topN: 'all',
    histogramBins: 5,
    paletteId: 'contour',
    xAxisLabel: '',
    yAxisLabel: '',
    showLegend: true,
    showGrid: true,
    showDataLabels: false,
    showTrendline: true,
    filterQuery: '',
  });
  assert.equal(scatterRes.scatterPoints.length, 5);
  assert.ok(scatterRes.trendline);
  assert.ok(Math.abs(scatterRes.trendline.slope - 2) < 1e-6);
  assert.ok(Math.abs(scatterRes.trendline.rSquared - 1) < 1e-6);

  const corr = computeCorrelationMatrix(ds, ['x', 'y']);
  assert.equal(corr.fields.length, 2);
  assert.ok(Math.abs(corr.matrix[0][1] - 1) < 1e-6);
});

test('profileDataset handles 100,000 rows without stack overflow quickly', () => {
  const rows = new Array(100_000);
  for (let i = 0; i < rows.length; i++) {
    rows[i] = {
      zone: `Z${i % 20}`,
      value: (i * 37) % 1000,
    };
  }
  const ds = makeDataset(rows, [
    { name: 'zone', type: 'string', sampleValues: ['Z0'] },
    { name: 'value', type: 'number', sampleValues: [0] },
  ]);

  const start = Date.now();
  const profile = profileDataset(ds);
  const elapsed = Date.now() - start;
  assert.equal(profile.rowCount, 100_000);
  assert.equal(profile.numericFields.includes('value'), true);
  assert.ok(elapsed < 5000, `Expected profiling under 5s, took ${elapsed}ms`);
});
