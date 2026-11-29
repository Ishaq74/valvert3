import fs from 'node:fs/promises';
import { chromium } from 'playwright';

const baseUrl = process.env.ANNECY_SMOKE_URL ?? 'http://127.0.0.1:4173';
const outputDir = process.env.ANNECY_SMOKE_OUTPUT ?? 'artifacts/annecy-browser';
const failures = [];
const consoleErrors = [];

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
const page = await browser.newPage({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 1,
});
page.on('pageerror', (error) => failures.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('requestfailed', (request) => {
  const url = request.url();
  if (url.includes('/data/annecy-')) failures.push(`Requête cartographique échouée : ${url} — ${request.failure()?.errorText}`);
});

const startedAt = Date.now();
try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('button', { name: /Commencer à 18 h 50/ }).waitFor({ timeout: 120_000 });
  await page.screenshot({ path: `${outputDir}/01-menu.png`, fullPage: true });

  await page.getByRole('button', { name: /Commencer à 18 h 50/ }).click();
  await page.getByRole('button', { name: /F3 Dev/ }).waitFor({ timeout: 120_000 });
  await page.waitForTimeout(12_000);

  const worldCanvas = page.locator('canvas').filter({ has: page.locator(':scope') }).first();
  const canvasCount = await page.locator('canvas').count();
  if (canvasCount < 1) failures.push('Aucun canvas WebGL visible dans le monde jouable.');
  const canvasMetrics = await page.locator('canvas').evaluateAll((canvases) =>
    canvases.map((canvas) => ({
      width: canvas.width,
      height: canvas.height,
      clientWidth: canvas.clientWidth,
      clientHeight: canvas.clientHeight,
      visible: canvas.getBoundingClientRect().width > 0 && canvas.getBoundingClientRect().height > 0,
    })),
  );
  if (!canvasMetrics.some((canvas) => canvas.visible && canvas.clientWidth > 500 && canvas.clientHeight > 350)) {
    failures.push('Le canvas du monde jouable n’a pas une taille visible suffisante.');
  }

  await page.getByRole('button', { name: /F3 Dev/ }).click();
  await page.getByRole('button', { name: /Noms des rues/ }).click();
  await page.getByRole('button', { name: /Secteurs et lieux-dits/ }).click();
  await page.waitForTimeout(4_000);
  await page.screenshot({ path: `${outputDir}/02-annecy-world-labels.png`, fullPage: true });

  const frameStats = await page.evaluate(async () => {
    const values: number[] = [];
    let last = performance.now();
    const until = last + 6_000;
    await new Promise<void>((resolve) => {
      const tick = (now: number) => {
        values.push(now - last);
        last = now;
        if (now >= until) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const sorted = values.slice(1).sort((a, b) => a - b);
    const percentile = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
    const average = sorted.reduce((sum, value) => sum + value, 0) / Math.max(1, sorted.length);
    return {
      samples: sorted.length,
      averageFrameMs: Number(average.toFixed(2)),
      p50FrameMs: Number(percentile(0.5).toFixed(2)),
      p95FrameMs: Number(percentile(0.95).toFixed(2)),
      averageFps: Number((1000 / Math.max(0.01, average)).toFixed(1)),
      source: 'Chromium headless + SwiftShader (software WebGL, not target GPU)',
    };
  });

  await fs.writeFile(`${outputDir}/metrics.json`, JSON.stringify({
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    url: baseUrl,
    canvasCount,
    canvasMetrics,
    frameStats,
    pageErrors: failures,
    consoleErrors,
  }, null, 2));

  if (failures.length) {
    throw new Error(failures.join('\n'));
  }
  console.log(JSON.stringify({ canvasCount, canvasMetrics, frameStats, consoleErrors }, null, 2));
} catch (error) {
  await page.screenshot({ path: `${outputDir}/failure.png`, fullPage: true }).catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
