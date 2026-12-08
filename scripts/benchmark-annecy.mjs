#!/usr/bin/env node
/**
 * Benchmark reproductible du monde Annecy actif (aucun drapeau `?lod` historique).
 * Nécessite un build de production servi par `pnpm preview`.
 * Le mode `?benchmark=1` expose une API de mesure silencieuse, sans HUD ni outil visible.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE_PATH;
let playwright;
try {
  playwright = await import('playwright');
} catch {
  if (!modulePath) {
    console.error(
      'Playwright requis : installer-le hors du dépôt puis définir PLAYWRIGHT_MODULE_PATH vers index.js (voir docs/benchmark.md).',
    );
    process.exit(2);
  }
  playwright = await import(pathToFileURL(modulePath).href);
}
const chromium = playwright.chromium ?? playwright.default?.chromium;
const baseUrl = process.env.ANNECY_BENCHMARK_URL ?? 'http://127.0.0.1:4173/?benchmark=1';
const gpuMode = process.env.ANNECY_BENCHMARK_GPU === 'hardware' ? 'hardware' : 'software';
const headless = process.env.ANNECY_BENCHMARK_HEADED !== '1';
const outputDir = process.env.ANNECY_BENCHMARK_OUTPUT ?? 'artifacts/annecy-benchmark';
const failures = [];
const webglContexts = [];

async function buildHash() {
  const dist = path.resolve('dist');
  const files = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.js') || entry.name.endsWith('.html') || entry.name.endsWith('.css'))
        files.push(full);
    }
  };
  await walk(dist);
  const digest = crypto.createHash('sha256');
  for (const file of files.sort()) digest.update(await fs.readFile(file));
  return digest.digest('hex');
}

const percentile = (samples, p) => {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)].toFixed(3));
};

async function sample(page, durationMs) {
  const result = await page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const values = [];
        const calls = [];
        const triangles = [];
        const pending = [];
        let last = performance.now();
        const end = last + duration;
        const tick = (now) => {
          values.push(now - last);
          const stats = window.__vvBenchmark?.metrics()?.stats;
          if (stats) {
            calls.push(stats.drawCalls);
            triangles.push(stats.triangles);
            pending.push(stats.pendingTiles);
          }
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else resolve({ values, calls, triangles, pending });
        };
        requestAnimationFrame(tick);
      }),
    durationMs,
  );
  const { values: samples, calls, triangles, pending } = result;
  const metrics = await page.evaluate(() => window.__vvBenchmark?.metrics() ?? null);
  const memoryMb = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null));
  return {
    samples: samples.length,
    p50Ms: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
    p99Ms: percentile(samples, 0.99),
    drawCallsMax: calls.length ? Math.max(...calls) : (metrics?.stats?.drawCalls ?? null),
    trianglesMax: triangles.length ? Math.max(...triangles) : (metrics?.stats?.triangles ?? null),
    pendingTilesMax: pending.length ? Math.max(...pending) : (metrics?.stats?.pendingTiles ?? null),
    qualityTier: metrics?.quality?.tier ?? null,
    memoryMb: memoryMb === null ? null : Number(memoryMb.toFixed(1)),
  };
}

await fs.mkdir(outputDir, { recursive: true });
const manifest = JSON.parse(await fs.readFile(path.resolve('public/data/annecy-tiles/manifest.json'), 'utf8'));
const terrainBuffer = await fs.readFile(path.resolve('public/data/annecy-terrain.bin'));
const terrainHeaderSize = terrainBuffer.readUInt32LE(8);
const terrainGrid = JSON.parse(terrainBuffer.toString('utf8', 12, 12 + terrainHeaderSize)).grid;
const terrainStart = 12 + terrainHeaderSize;
const terrainMask = new Uint8Array(
  terrainBuffer.buffer,
  terrainBuffer.byteOffset + terrainStart,
  terrainGrid.width * terrainGrid.height,
);
const hasMeasuredAltitude = (x, z) => {
  const c = Math.round((x - terrainGrid.originX) / terrainGrid.stepM);
  const r = Math.round((z - terrainGrid.originZ) / terrainGrid.stepM);
  return (
    c >= 0 && r >= 0 && c < terrainGrid.width && r < terrainGrid.height && terrainMask[r * terrainGrid.width + c] === 1
  );
};
const tilePoints = [];
for (const tile of manifest.tiles ?? []) {
  let point = null;
  for (const fraction of [0.5, 0.25, 0.75]) {
    const x = (tile.x + fraction) * manifest.tileSizeM;
    const z = (tile.z + fraction) * manifest.tileSizeM;
    if (hasMeasuredAltitude(x, z)) {
      point = { x, z, yaw: 0 };
      break;
    }
  }
  if (point) tilePoints.push(point);
  if (tilePoints.length === 10) break;
}
if (tilePoints.length < 10) throw new Error('Dix tuiles avec altitude mesurée introuvables');
const browser = await chromium.launch({
  headless,
  args: [
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    // Le mode logiciel est reproductible partout ; le mode matériel ne force
    // aucun ANGLE et exige une session graphique sur la Machine cible.
    ...(gpuMode === 'software' ? ['--use-gl=angle', '--use-angle=swiftshader'] : []),
    '--disable-dev-shm-usage',
    '--no-sandbox',
  ],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
page.on('pageerror', (error) => failures.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') failures.push(message.text());
  if (message.text().startsWith('[vv-webgl]')) {
    try {
      webglContexts.push(JSON.parse(message.text().slice('[vv-webgl]'.length).trim()));
    } catch {
      failures.push('Contexte WebGL illisible');
    }
  }
});

try {
  const passes = [];
  for (const kind of ['cold', 'hot', 'hot']) {
    if (kind === 'cold') await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    else await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page
      .getByRole('button', { name: /(?:Commencer à|Recommencer depuis) 18 h 50/ })
      .waitFor({ timeout: 300_000 });
    await page.getByRole('button', { name: /(?:Commencer à|Recommencer depuis) 18 h 50/ }).click();
    await page.waitForFunction(() => typeof window.__vvBenchmark?.metrics === 'function', undefined, {
      timeout: 180_000,
    });
    await page.evaluate(() => window.__vvBenchmark.pauseTime(true));
    await page.waitForTimeout(12_000);

    const anchors = await page.evaluate(() => window.__vvBenchmark.anchors());
    if (!anchors.park || !anchors.apartment) throw new Error('Ancres de benchmark absentes');

    const placed = await page.evaluate(
      ({ x, z, yaw }) => window.__vvBenchmark.teleport('exterior', x, z, yaw),
      anchors.park,
    );
    if (!placed) throw new Error('Téléportation extérieure impossible');
    await page.waitForTimeout(2_000);
    await page.keyboard.down('w');
    await page.waitForTimeout(6_000);
    await page.keyboard.up('w');
    await page.keyboard.down('s');
    const exterior = await sample(page, 12_000);
    await page.keyboard.up('s');

    const inside = await page.evaluate(
      ({ x, z, yaw }) => window.__vvBenchmark.teleport('apartment', x, z, yaw),
      anchors.apartment,
    );
    if (!inside) throw new Error('Téléportation intérieure impossible');
    await page.waitForTimeout(2_000);
    const interior = await sample(page, 12_000);

    // Stabilité : dix centres de tuiles du manifeste, avec mémoire à chaque
    // arrêt et un court relevé de frame time pendant la traversée.
    const tiles = [];
    const memoryMb = [];
    for (const point of tilePoints) {
      const ok = await page.evaluate(({ x, z, yaw }) => window.__vvBenchmark.teleport('exterior', x, z, yaw), point);
      tiles.push(ok);
      await page.waitForTimeout(400);
      const used = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null));
      if (used !== null) memoryMb.push(Number(used.toFixed(1)));
    }
    const borderFrames = await sample(page, 3_000);
    passes.push({
      kind,
      exterior,
      interior,
      tileBorders: {
        visited: tiles.filter(Boolean).length,
        expected: tilePoints.length,
        tileSizeM: manifest.tileSizeM,
        memoryMb,
        memoryGrowthMb: memoryMb.length ? Number((memoryMb.at(-1) - memoryMb[0]).toFixed(1)) : null,
        frameStats: borderFrames,
      },
    });
  }

  const context = webglContexts[0] ?? null;
  const targetMachine =
    context && (context.unmaskedRenderer ?? context.renderer)
      ? /Intel.*P3000|HD Graphics P3000/i.test(`${context.vendor} ${context.unmaskedRenderer ?? context.renderer}`)
      : false;
  const allowNonTarget = process.env.ANNECY_BENCHMARK_ALLOW_NON_TARGET === '1';
  const worstExteriorP95Ms = Math.max(...passes.map((pass) => pass.exterior.p95Ms));
  const worstInteriorP95Ms = Math.max(...passes.map((pass) => pass.interior.p95Ms));
  const report = {
    generatedAt: new Date().toISOString(),
    url: baseUrl,
    protocole:
      'build de production, ?benchmark=1, trois passages (un froid, deux chauds), extérieur 12 s + intérieur 12 s, dix frontières de tuiles',
    world: 'Annecy actif (aucun ?lod historique)',
    gpuMode,
    headless,
    buildHash: await buildHash(),
    webglContext: context,
    targetMachine,
    passes,
    worstExteriorP95Ms,
    worstInteriorP95Ms,
    objectiveMs: 16.7,
    floorMs: 22.2,
    verdict: targetMachine
      ? worstExteriorP95Ms <= 22.2
        ? 'target-floor-met'
        : 'target-floor-breached'
      : context?.debugRendererInfoAvailable === false
        ? 'target-machine-unknown'
        : 'target-machine-not-measured',
    nonTargetAllowed: allowNonTarget,
    failures,
  };
  await fs.writeFile(path.join(outputDir, 'benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  await fs.rm(path.join(outputDir, 'failure.png'), { force: true });
  if (failures.length) throw new Error(failures.join('\n'));
  if (targetMachine && worstExteriorP95Ms > 22.2) {
    throw new Error(`Plancher machine cible dépassé : ${worstExteriorP95Ms} ms`);
  }
  if (!targetMachine && !allowNonTarget) {
    throw new Error(
      `Machine cible non identifiée (${report.verdict}) : relancer dessus, ou ANNECY_BENCHMARK_ALLOW_NON_TARGET=1 pour archiver une mesure de développement`,
    );
  }
  console.log(`Benchmark archivé dans ${outputDir} — ${report.verdict}`);
} catch (error) {
  await page
    .screenshot({ path: path.join(outputDir, 'failure.png'), fullPage: true, timeout: 120_000 })
    .catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
