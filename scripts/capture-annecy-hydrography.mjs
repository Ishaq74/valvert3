#!/usr/bin/env node
/**
 * Capture reproductible de la coloration hydrographique sur les données Annecy livrées.
 * Nécessite un serveur `pnpm preview` et Playwright (PLAYWRIGHT_MODULE_PATH ou dépendance locale).
 */
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const modulePath = process.env.PLAYWRIGHT_MODULE_PATH;
const playwright = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const chromium = playwright.chromium ?? playwright.default?.chromium;

const baseUrl = process.env.ANNECY_SMOKE_URL ?? 'http://127.0.0.1:4173';
const profile = process.env.ANNECY_CAPTURE_PROFILE ?? 'hydrographie';
const summits = profile === 'sommets';
const bridges = profile === 'ponts';
const relief = profile === 'relief';
const outputDir =
  process.env.ANNECY_CAPTURE_OUTPUT ?? (summits ? 'artifacts/annecy-sommets' : 'artifacts/annecy-hydrographie');
const aerialFile = relief
  ? '01-lycee-sol.png'
  : summits
    ? '01-lycee-13h00.png'
    : bridges
      ? '02-pont-thiou.png'
      : '01-vue-aerienne-cours-deau.png';
const mapFile = summits ? '02-carte-emprise.png' : '02-carte-cours-deau.png';
const failures = [];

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
});

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('button', { name: /Commencer à 18 h 50/ }).waitFor({ timeout: 300_000 });
  await page.getByRole('button', { name: /Commencer à 18 h 50/ }).click();
  await page.getByRole('button', { name: /F3 Dev/ }).waitFor({ timeout: 180_000 });
  await page.waitForTimeout(8_000);

  await page.keyboard.press('F3');
  if (profile === 'debug') {
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: `${outputDir}/01-panneau-bascules.png`, fullPage: true, timeout: 120_000 });
    const toggles = [
      ['Relief', 'relief'],
      ['Anneau', 'ring'],
      ['Frontières de tuiles', 'tile-borders'],
      ['Filaire toits', 'toits-filaire'],
      ['Couleurs régions', 'regions'],
      ['Eau', 'eau'],
      ['Routes', 'routes'],
      ['Végétation', 'vegetation'],
      ['Collisions', 'collisions'],
      ['NoData', 'nodata'],
      ['LOD', 'lod'],
    ];
    for (const [label, slug] of toggles) {
      const button = page.getByRole('button', { name: new RegExp(label) });
      if (!(await button.count())) continue;
      const before = await button.getAttribute('aria-pressed');
      await button.click({ force: true });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${outputDir}/bascule-${slug}.png`, fullPage: true, timeout: 120_000 });
      if (before !== 'true') await button.click({ force: true });
    }
    await fs.writeFile(
      `${outputDir}/capture.json`,
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          url: baseUrl,
          profil: profile,
          failures,
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`Capture écrite dans ${outputDir}`);
    await browser.close();
    process.exit(0);
  }
  if (summits) {
    await page.getByRole('button', { name: /13:00 Midi/ }).click({ force: true });
  }
  const viewButton = relief
    ? /Lycée \(Ext\.\)/
    : bridges
      ? /Pont · Thiou/
      : summits
        ? /Lycée · vue ADR-0003/
        : /Vue aérienne/;
  await page.getByRole('button', { name: viewButton }).click({ force: true });
  // Le canvas reste noir tant que la première image n'a pas été rendue :
  // attendre un FPS non nul puis laisser quelques images se stabiliser.
  await page.waitForFunction(
    () => {
      const hud = [...document.querySelectorAll('span')]
        .map((node) => node.textContent?.trim() ?? '')
        .find((text) => /^\d+ FPS$/.test(text));
      return hud !== undefined && Number.parseInt(hud, 10) > 0;
    },
    undefined,
    { timeout: 180_000 },
  );
  await page.waitForTimeout(8_000);
  await page.screenshot({ path: `${outputDir}/${aerialFile}`, fullPage: true, timeout: 120_000 });

  if (relief) {
    for (const [label, file] of [
      [/Bord communal/, '02-bord-communal.png'],
      [/^Lac$/, '03-lac.png'],
    ]) {
      if (!(await page.getByRole('button', { name: label }).count())) await page.keyboard.press('F3');
      await page.getByRole('button', { name: label }).click({ force: true });
      await page.waitForTimeout(3_000);
      await page.screenshot({ path: `${outputDir}/${file}`, fullPage: true, timeout: 120_000 });
    }
  }

  const skipMap = process.env.ANNECY_CAPTURE_MAP === '0';
  if (!skipMap) {
    await page.getByRole('button', { name: /Inspecter la carte complète/ }).click({ force: true });
    await page.getByText('Chargement de la carte communale…').waitFor({ state: 'hidden', timeout: 180_000 });
    if (summits) {
      // La vue 2D trace l'emprise communale sans attendre les tuiles proches.
      await page.getByRole('button', { name: /Plan 2D/ }).click({ force: true });
      await page.waitForTimeout(4_000);
    } else {
      await page.getByText('Chargement du terrain et des détails…').waitFor({ state: 'hidden', timeout: 180_000 });
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('*')].some((node) => /Détails proches : [1-9]/.test(node.textContent ?? '')),
        undefined,
        { timeout: 180_000 },
      );
      await page.waitForTimeout(2_000);
    }
    await page.screenshot({ path: `${outputDir}/${mapFile}`, fullPage: true, timeout: 120_000 });
  }

  await fs.rm(`${outputDir}/failure.png`, { force: true });
  await fs.writeFile(
    `${outputDir}/capture.json`,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        url: baseUrl,
        profil: profile,
        source: 'données BD TOPO livrées dans public/data, rendu Chromium SwiftShader',
        pointsDeVue: relief
          ? ['lycée (sol)', 'bord communal (sol)', 'lac (sol)']
          : skipMap
            ? ['vue aérienne depuis le point de départ']
            : summits
              ? [
                  'vue aérienne depuis le lycée à 13:00 (quatre sommets proches de l’ADR-0003)',
                  'carte complète d’Annecy et emprise paysagère',
                ]
              : ['vue aérienne depuis le lycée', 'carte complète d’Annecy'],
        failures,
      },
      null,
      2,
    ) + '\n',
  );
  if (failures.length) throw new Error(failures.join('\n'));
  console.log(`Captures écrites dans ${outputDir}`);
} catch (error) {
  await page.screenshot({ path: `${outputDir}/failure.png`, fullPage: true, timeout: 120_000 }).catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
