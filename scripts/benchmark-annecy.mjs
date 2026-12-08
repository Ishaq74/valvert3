#!/usr/bin/env node
/**
 * Benchmark reproductible du monde Annecy actif (aucun drapeau `?lod` historique).
 * Nécessite un build de production servi par `pnpm preview`.
 * Le mode `?benchmark=1` expose une API de mesure silencieuse, sans HUD ni outil visible.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE_PATH;
const playwright = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const chromium = playwright.chromium ?? playwright.default?.chromium;
const baseUrl = process.env.ANNECY_BENCHMARK_URL ?? 'http://127.0.0.1:4173/?benchmark=1';
const outputDir = process.env.ANNECY_BENCHMARK_OUTPUT ?? 'artifacts/annecy-benchmark';
const failures = [];
const webglContexts = [];

const percentile = (samples, p) => {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)].toFixed(3));
};

async function sample(page, durationMs) {
  const samples = await page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const values = [];
        let last = performance.now();
        const end = last + duration;
        const tick = (now) => {
          values.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else resolve(values);
        };
        requestAnimationFrame(tick);
      }),
    durationMs,
  );
  const metrics = await page.evaluate(() => window.__vvBenchmark?.metrics() ?? null);
  const memoryMb = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null));
  return {
    samples: samples.length,
    p50Ms: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
    p99Ms: percentile(samples, 0.99),
    drawCalls: metrics?.stats?.drawCalls ?? null,
    triangles: metrics?.stats?.triangles ?? null,
    pendingTiles: metrics?.stats?.pendingTiles ?? null,
    qualityTier: metrics?.quality?.tier ?? null,
    memoryMb: memoryMb === null ? null : Number(memoryMb.toFixed(1)),
  };
}

await fs.mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=swiftshader',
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
    await page.keyboard.down('z');
    await page.waitForTimeout(6_000);
    await page.keyboard.up('z');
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

    // Stabilité : traverser dix frontières de tuiles de 500 m puis relever la mémoire.
    const memoryBefore = await page.evaluate(() =>
      performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
    );
    const tiles = [];
    for (let i = 0; i < 10; i++) {
      const ok = await page.evaluate(({ x, z, yaw }) => window.__vvBenchmark.teleport('exterior', x, z, yaw), {
        x: -2000 + i * 450,
        z: -3000 + i * 650,
        yaw: 0,
      });
      tiles.push(ok);
      await page.waitForTimeout(400);
    }
    const memoryAfter = await page.evaluate(() =>
      performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
    );
    passes.push({
      kind,
      exterior,
      interior,
      tileBorders: {
        visited: tiles.filter(Boolean).length,
        expected: 10,
        memoryBeforeMb: memoryBefore === null ? null : Number(memoryBefore.toFixed(1)),
        memoryAfterMb: memoryAfter === null ? null : Number(memoryAfter.toFixed(1)),
      },
    });
  }

  const context = webglContexts[0] ?? null;
  const targetMachine = context
    ? /Intel.*P3000|HD Graphics P3000/i.test(`${context.vendor} ${context.unmaskedRenderer}`)
    : false;
  const worstExteriorP95Ms = Math.max(...passes.map((pass) => pass.exterior.p95Ms));
  const worstInteriorP95Ms = Math.max(...passes.map((pass) => pass.interior.p95Ms));
  const report = {
    generatedAt: new Date().toISOString(),
    url: baseUrl,
    protocole:
      'build de production, ?benchmark=1, trois passages (un froid, deux chauds), extérieur 12 s + intérieur 12 s, dix frontières de tuiles',
    world: 'Annecy actif (aucun ?lod historique)',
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
      : 'target-machine-not-measured',
    failures,
  };
  await fs.writeFile(path.join(outputDir, 'benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  if (failures.length) throw new Error(failures.join('\n'));
  if (targetMachine && worstExteriorP95Ms > 22.2) {
    throw new Error(`Plancher machine cible dépassé : ${worstExteriorP95Ms} ms`);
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
