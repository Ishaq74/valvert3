import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');

test('le protocole mesure le monde actif, sans drapeau historique', () => {
  const script = read('scripts/benchmark-annecy.mjs');
  assert.doesNotMatch(script, /\?lod=/);
  assert.match(script, /benchmark=1/);
  for (const field of ['p50Ms', 'p95Ms', 'p99Ms', 'drawCallsMax', 'trianglesMax', 'memoryMb', 'buildHash']) {
    assert.match(script, new RegExp(field), `${field} absent`);
  }
  assert.match(script, /\[vv-webgl\]/);
  assert.match(script, /ANNECY_BENCHMARK_ALLOW_NON_TARGET/);
  assert.match(script, /PLAYWRIGHT_MODULE_PATH/);
  assert.match(script, /targetMachine/);
  assert.match(script, /22\.2/);
  assert.match(script, /tileBorders/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['benchmark:annecy'], 'node scripts/benchmark-annecy.mjs');
});

test('le mode benchmark n’expose aucun outil visible en Release', () => {
  const app = read('src/App.tsx');
  assert.match(app, /BENCHMARK = new URLSearchParams\(window\.location\.search\)\.has\('benchmark'\)/);
  assert.match(app, /if \(!BENCHMARK\) return;/);
  assert.match(app, /DEV_TOOLS && mode === 'play'/);
  assert.match(app, /DEV_TOOLS && e\.code === 'F3'/);
  assert.match(app, /DEV_TOOLS && e\.code === 'F4'/);
});

test('le relevé archivé distingue machine de développement et machine cible', () => {
  const report = JSON.parse(read('artifacts/annecy-benchmark/benchmark.json'));
  assert.equal(report.world, 'Annecy actif (aucun ?lod historique)');
  assert.ok(['software', 'hardware'].includes(report.gpuMode));
  assert.equal(typeof report.headless, 'boolean');
  assert.equal(report.passes.length, 3);
  assert.deepEqual(
    report.passes.map((pass: { kind: string }) => pass.kind),
    ['cold', 'hot', 'hot'],
  );
  assert.equal(report.webglContext.depthBits, 24);
  assert.match(report.buildHash, /^[0-9a-f]{64}$/);
  assert.equal(report.targetMachine, false);
  assert.equal(report.verdict, 'target-machine-not-measured');
  for (const pass of report.passes) {
    assert.equal(pass.tileBorders.visited, 10);
    assert.equal(pass.tileBorders.memoryGrowthMb, 0);
    assert.ok(pass.tileBorders.frameStats.samples > 0);
    assert.ok(pass.exterior.drawCallsMax > 0 && pass.exterior.trianglesMax > 0);
  }
  const doc = read('docs/benchmark.md');
  assert.match(doc, /pnpm benchmark:annecy/);
  assert.match(doc, /target-machine-not-measured/);
  assert.match(doc, /non exécuté/);
});
