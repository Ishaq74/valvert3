import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const report = JSON.parse(fs.readFileSync(path.resolve('artifacts/annecy-geometry-report.json'), 'utf8'));
const baseline = JSON.parse(fs.readFileSync(path.resolve('docs/audit/geometry-baseline-2026-12-06.json'), 'utf8'));

const REQUIRED_CHECKS = [
  'zeroAltitudes',
  'degenerateRatio',
  'sidewalkBuriedRatio',
  'sidewalkP99DiffM',
  'roadTerrainP99DiffM',
  'farOverlapMaxM',
  'roofOver45Ratio',
  'waterways',
  'vegetationAreas',
  'osmTrees',
];

test('le rapport géométrique livré est complet et au vert', () => {
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.status, 'pass');
  for (const name of REQUIRED_CHECKS) {
    assert.ok(report.checks[name], `contrôle ${name} absent du rapport`);
    assert.equal(report.checks[name].pass, true, `contrôle ${name} en échec`);
  }
  assert.ok(report.snapshots.city, 'date de snapshot absente');
  assert.equal(report.metrics.roofs.over45, 0, 'aucun triangle de toit au-delà de 45°');
  assert.ok(report.metrics.railingTriangles > 0, 'des parapets sont rendus');
  assert.ok(report.metrics.tunnelPortalFrames > 0, 'des portails de tunnel sont rendus');
  assert.ok(report.metrics.rejectedRoofs >= 0 && report.metrics.flatRoofs > 0);
  assert.equal(report.versions.tileSchemaVersion, 2);
  for (const hash of Object.values(report.hashes)) {
    assert.match(String(hash), /^[0-9a-f]{64}$/);
  }
  assert.ok(report.advisories.railingTriangles, 'les parapets sont suivis comme avertissement');
  assert.ok(report.advisories.farCoverageCommuneCells, 'la couverture lointaine est suivie');
  const schema = JSON.parse(fs.readFileSync(path.resolve('docs/research/bdtopo-schema-2026-11-30.json'), 'utf8'));
  assert.equal(schema.url, 'https://data.geopf.fr/wfs/ows');
  assert.equal(schema.cityCode, '74010');
  assert.ok(schema.layers.some((layer: { key: string }) => layer.key === 'waterways'));
});

test('la baseline reste un constat, pas un objectif figé', () => {
  assert.match(baseline.note, /pas des objectifs/);
  assert.equal(baseline.observed.waterways, 271);
  assert.equal(baseline.observed.osmTrees, 7447);
  assert.notEqual(baseline.objectives.sidewalkBuriedRatio, baseline.observed.sidewalkBuriedRatio);
  assert.notEqual(baseline.objectives.farOverlapMaxM, baseline.observed.farOverlapMaxM);
  assert.equal(baseline.objectives.railingTriangles, '> 0 (parapets de ponts attendus)');

  for (const name of ['sidewalkBuriedRatio', 'roadTerrainP99DiffM', 'farOverlapMaxM', 'degenerateRatio']) {
    const strictZero = baseline.objectives[name] === 0 && report.checks[name].rule.max === 0;
    if (strictZero) {
      assert.ok(baseline.observed[name] > 0, `${name} : le constat historique doit rester un défaut, pas une cible`);
    } else {
      assert.ok(
        report.checks[name].rule.max > baseline.observed[name],
        `le seuil ${name} ne doit pas figer la valeur observée comme cible`,
      );
    }
  }
});
