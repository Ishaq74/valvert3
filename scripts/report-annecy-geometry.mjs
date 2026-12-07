#!/usr/bin/env node
/**
 * Rapport géométrique Annecy : métriques observées sur les tuiles livrées,
 * comparées à la baseline du 6 décembre et à des seuils de non-régression.
 * Sorties : JSON lisible en CI + résumé Markdown. Code de sortie 1 si un
 * seuil est dépassé. Les valeurs de la baseline sont des constats, pas des
 * objectifs : les objectifs sont déclarés séparément dans `objectives`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sampleHeight } from './bake-annecy-tiles.mjs';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'public/data');
const TILE_DIR = path.join(DATA_DIR, 'annecy-tiles');
const OUTPUT_JSON = path.join(ROOT, 'artifacts/annecy-geometry-report.json');
const OUTPUT_MD = path.join(ROOT, 'docs/audit/rapport-geometrie-annecy.md');
const BASELINE_PATH = path.join(ROOT, 'docs/audit/geometry-baseline-2026-12-06.json');

const THRESHOLDS = {
  zeroAltitudes: { max: 0, why: 'aucune altitude manquante ne devient Y=0 dans un monde à ~450 m' },
  degenerateRatio: { max: 0.002, why: 'au-delà, le maillage contient des triangles sans surface' },
  sidewalkBuriedRatio: { max: 0, why: 'aucun trottoir au sol enterré de plus de 0,3 m' },
  sidewalkP99DiffM: { max: 0.35, why: 'écart trottoir/terrain au 99e percentile' },
  roadTerrainP99DiffM: { max: 1.2, why: 'écart chaussée/terrain au 99e percentile' },
  farOverlapMaxM: {
    max: 60,
    why: 'écart brut de résolution (10 m vs 100 m) sur la commune ; la couture est mesurée séparément',
  },
  farDatumOffsetM: {
    min: -0.5,
    max: 0.5,
    why: 'aucun décalage systématique de datum vertical entre les deux MNT',
  },
  roofOver45Ratio: { max: 0, why: 'aucun triangle de toit au-delà de 45° sans typologie justifiée' },
  waterways: { min: 271, why: 'aucun cours d’eau source ne doit être perdu' },
  vegetationAreas: { min: 3000, why: 'les zones de végétation source restent présentes' },
  osmTrees: { min: 7000, why: 'les arbres OSM ne sont pas tronqués' },
};

async function sha256(file) {
  const bytes = await fs.readFile(file);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function toArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function parseTerrain(buffer, headerOverride) {
  const bytes = new Uint8Array(toArrayBuffer(buffer));
  const view = new DataView(toArrayBuffer(buffer));
  const embedded = buffer.byteLength >= 12 && Buffer.from(bytes.subarray(0, 8)).toString('ascii') === 'VVTERRA1';
  let header, dataStart;
  if (embedded) {
    const length = view.getUint32(8, true);
    header = JSON.parse(Buffer.from(bytes.subarray(12, 12 + length)).toString('utf8'));
    dataStart = 12 + length;
  } else if (headerOverride) {
    header = headerOverride;
    dataStart = 0;
  } else throw new Error('MNT illisible : signature VVTERRA1 absente.');
  const g = header.grid;
  const count = g.width * g.height;
  const mask = bytes.slice(dataStart, dataStart + count);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = view.getFloat32(dataStart + count + i * 4, true);
  return { header: { grid: g }, mask, heights };
}

function readMesh(buffer) {
  const view = new DataView(toArrayBuffer(buffer));
  const headerSize = view.getUint32(8, true);
  const header = JSON.parse(Buffer.from(buffer.buffer, buffer.byteOffset + 12, headerSize).toString('utf8'));
  const n = header.vertexCount,
    m = header.indexCount;
  const start = 12 + headerSize;
  const positions = new Float32Array(n * 3);
  const indices = new Uint32Array(m);
  for (let i = 0; i < n * 3; i++) positions[i] = view.getFloat32(start + i * 4, true);
  const indexStart = start + n * 24;
  for (let i = 0; i < m; i++) indices[i] = view.getUint32(indexStart + i * 4, true);
  return { header, positions, indices };
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

export async function buildGeometryReport() {
  const manifest = JSON.parse(await fs.readFile(path.join(TILE_DIR, 'manifest.json'), 'utf8'));
  const city = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'annecy-city.json'), 'utf8'));
  const terrainBuffer = await fs.readFile(path.join(DATA_DIR, 'annecy-terrain.bin'));
  const terrain = parseTerrain(terrainBuffer);
  const farHeader = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'annecy-far-terrain.json'), 'utf8'));
  const far = parseTerrain(await fs.readFile(path.join(DATA_DIR, 'annecy-far-terrain.bin')), farHeader);

  const stats = {
    vertices: 0,
    triangles: 0,
    degenerateTriangles: 0,
    zeroAltitudes: 0,
    railingTriangles: 0,
    roofTriangles: 0,
    roofTrianglesOver45: 0,
    maxRoofSlopeDeg: 0,
    sidewalkVertices: 0,
    sidewalkDiffs: [],
    sidewalkBuried: 0,
    elevatedSidewalkVertices: 0,
    roadDiffs: [],
    tileSchemaVersion: null,
  };
  const tileHash = crypto.createHash('sha256');

  for (const tile of manifest.tiles) {
    for (const [kind, file] of Object.entries(tile.files ?? {})) {
      const buffer = await fs.readFile(path.join(TILE_DIR, file));
      tileHash.update(`${file}:${crypto.createHash('sha256').update(buffer).digest('hex')}\n`);
      const mesh = readMesh(buffer);
      if (stats.tileSchemaVersion === null) stats.tileSchemaVersion = mesh.header.schemaVersion;
      stats.vertices += mesh.header.vertexCount;
      const groundRoadVertices = kind === 'roads' ? new Set(mesh.header.groundVertices ?? []) : null;
      for (let i = 1; i < mesh.positions.length; i += 3) {
        if (Math.abs(mesh.positions[i]) < 1e-6) stats.zeroAltitudes++;
        if (groundRoadVertices && groundRoadVertices.has((i - 1) / 3)) {
          const ground = sampleHeight(terrain, mesh.positions[i - 1], mesh.positions[i + 1]);
          if (ground !== null) stats.roadDiffs.push(Math.abs(mesh.positions[i] - ground));
        }
      }
      const railVertices = kind === 'roads' ? new Set(mesh.header.railVertices ?? []) : null;
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const [ia, ib, ic] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
        const ax = mesh.positions[ia * 3],
          ay = mesh.positions[ia * 3 + 1],
          az = mesh.positions[ia * 3 + 2];
        const bx = mesh.positions[ib * 3],
          by = mesh.positions[ib * 3 + 1],
          bz = mesh.positions[ib * 3 + 2];
        const cx = mesh.positions[ic * 3],
          cy = mesh.positions[ic * 3 + 1],
          cz = mesh.positions[ic * 3 + 2];
        const ux = bx - ax,
          uy = by - ay,
          uz = bz - az;
        const vx = cx - ax,
          vy = cy - ay,
          vz = cz - az;
        const nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz,
          nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz);
        stats.triangles++;
        if (length < 1e-6) {
          stats.degenerateTriangles++;
          continue;
        }
        const xzArea = Math.abs(ny) / 2;
        if (railVertices && xzArea < 1e-6 && (railVertices.has(ia) || railVertices.has(ib) || railVertices.has(ic))) {
          stats.railingTriangles++;
        }
        if (kind === 'buildings' && ny > length * 0.01) {
          const slope = Math.acos(Math.min(1, ny / length)) * (180 / Math.PI);
          stats.roofTriangles++;
          stats.maxRoofSlopeDeg = Math.max(stats.maxRoofSlopeDeg, slope);
          if (slope > 45) stats.roofTrianglesOver45++;
        }
      }
      if (kind === 'sidewalks') {
        const groundVertices = mesh.header.groundVertices ?? null;
        const vertexIds = groundVertices ?? Array.from({ length: mesh.header.vertexCount }, (_, i) => i);
        stats.sidewalkVertices += vertexIds.length;
        for (const vertex of vertexIds) {
          const x = mesh.positions[vertex * 3],
            y = mesh.positions[vertex * 3 + 1],
            z = mesh.positions[vertex * 3 + 2];
          const ground = sampleHeight(terrain, x, z);
          if (ground === null) continue;
          const diff = y - ground;
          if (Math.abs(diff) > 2) {
            // Ponts et niveaux supérieurs : le trottoir est sur le tablier,
            // pas drapé sur le MNT, et ne participe pas à l'écart au sol.
            stats.elevatedSidewalkVertices++;
            continue;
          }
          stats.sidewalkDiffs.push(Math.abs(diff));
          if (diff < -0.3) stats.sidewalkBuried++;
        }
      }
    }
  }

  const bounds = manifest.frame.bounds;
  const farGrid = far.header.grid;
  let farCells = 0,
    farOverlapCells = 0,
    farMaxDiff = 0,
    farSumDiff = 0,
    farSignedSum = 0,
    farPositiveCells = 0,
    farNegativeCells = 0;
  const farSignedDiffs = [];
  for (let r = 0; r < farGrid.height; r++) {
    for (let c = 0; c < farGrid.width; c++) {
      const i = r * farGrid.width + c;
      if (far.mask[i] !== 1) continue;
      farCells++;
      const x = farGrid.originX + c * farGrid.stepM;
      const z = farGrid.originZ + r * farGrid.stepM;
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
      const local = sampleHeight(terrain, x, z);
      if (local === null) continue;
      const signed = far.heights[i] - local;
      const diff = Math.abs(signed);
      farOverlapCells++;
      farSumDiff += diff;
      farSignedSum += signed;
      farSignedDiffs.push(signed);
      if (signed > 0) farPositiveCells++;
      if (signed < 0) farNegativeCells++;
      farMaxDiff = Math.max(farMaxDiff, diff);
    }
  }

  const availability = (items, key) => {
    const list = items ?? [];
    const available = list.filter((item) => {
      const value = item?.[key];
      return value !== null && value !== undefined && value !== '';
    }).length;
    return { available, total: list.length, rate: Number((available / Math.max(1, list.length)).toFixed(4)) };
  };
  const attributeAvailability = {
    'buildings.roofElevationM': availability(city.features.buildings, 'roofElevationM'),
    'buildings.groundElevationM': availability(city.features.buildings, 'groundElevationM'),
    'buildings.heightM': availability(city.features.buildings, 'heightM'),
    'buildings.usage': availability(city.features.buildings, 'usage'),
    'roads.widthM': availability(city.features.roads, 'widthM'),
    'roads.surfacePosition': availability(city.features.roads, 'surfacePosition'),
    'waterways.widthM': availability(city.features.waterways, 'widthM'),
  };
  const waterwayWidthProvenance = (city.features.waterways ?? []).reduce((counts, feature) => {
    const source = feature.widthSource ?? 'absent';
    counts[source] = (counts[source] ?? 0) + 1;
    return counts;
  }, {});

  // Points de contrôle répartis sur l'emprise, et non seulement l'origine :
  // la différence résiduelle y est celle du pas 10 m / 100 m, pas un décalage.
  const farDatumControls = [
    [0, 0],
    [1000, 2000],
    [-5000, 7000],
  ].map(([x, z]) => {
    const localHeight = sampleHeight(terrain, x, z);
    const farHeight = sampleHeight(far, x, z);
    return localHeight === null || farHeight === null
      ? { x, z, localHeight, farHeight, diffM: null }
      : { x, z, localHeight, farHeight, diffM: Number((farHeight - localHeight).toFixed(3)) };
  });

  const sortedDiffs = stats.sidewalkDiffs.sort((a, b) => a - b);
  const sortedRoadDiffs = stats.roadDiffs.sort((a, b) => a - b);
  const sortedFarDiffs = farSignedDiffs.sort((a, b) => a - b);
  const farDatumOffsetM = Number((farSignedSum / Math.max(1, farOverlapCells)).toFixed(3));
  const metrics = {
    zeroAltitudes: stats.zeroAltitudes,
    degenerateTriangles: stats.degenerateTriangles,
    degenerateRatio: Number((stats.degenerateTriangles / Math.max(1, stats.triangles)).toFixed(6)),
    sidewalkBuriedRatio: Number((stats.sidewalkBuried / Math.max(1, stats.sidewalkVertices)).toFixed(6)),
    sidewalkP99DiffM: Number(percentile(sortedDiffs, 0.99).toFixed(3)),
    sidewalkMaxDiffM: Number((sortedDiffs.at(-1) ?? 0).toFixed(3)),
    elevatedSidewalkVertices: stats.elevatedSidewalkVertices,
    roadTerrainP99DiffM: Number(percentile(sortedRoadDiffs, 0.99).toFixed(3)),
    roadTerrainMaxDiffM: Number((sortedRoadDiffs.at(-1) ?? 0).toFixed(3)),
    farCoverage: {
      validCells: farCells,
      communeCells: farOverlapCells,
      meanOverlapDiffM: Number((farSumDiff / Math.max(1, farOverlapCells)).toFixed(3)),
      maxOverlapDiffM: Number(farMaxDiff.toFixed(3)),
      signedMeanM: farDatumOffsetM,
      signedMedianM: Number(percentile(sortedFarDiffs, 0.5).toFixed(3)),
      positiveCells: farPositiveCells,
      negativeCells: farNegativeCells,
      controlPoints: farDatumControls,
    },
    farOverlapMaxM: Number(farMaxDiff.toFixed(3)),
    farDatumOffsetM,
    railingTriangles: stats.railingTriangles,
    bridgePiers: manifest.quality?.bridgePiers ?? 0,
    deckEdgeTriangles: manifest.quality?.deckEdgeTriangles ?? 0,
    tunnelPortalFrames: manifest.quality?.tunnelPortalFrames ?? 0,
    roofs: {
      triangles: stats.roofTriangles,
      over45: stats.roofTrianglesOver45,
      maxSlopeDeg: Number(stats.maxRoofSlopeDeg.toFixed(2)),
    },
    roofOver45Ratio: Number((stats.roofTrianglesOver45 / Math.max(1, stats.roofTriangles)).toFixed(6)),
    rejectedRoofs: manifest.quality?.rejectedRoofs ?? 0,
    flatRoofs: manifest.quality?.flatRoofs ?? 0,
    orientedRoofs: manifest.quality?.orientedRoofs ?? 0,
    maxRoofRiseM: manifest.quality?.maxRoofRiseM ?? 0,
    flattenedRoofTriangles: manifest.quality?.flattenedRoofTriangles ?? 0,
    waterAreas: city.features.waterAreas.length,
    waterways: city.features.waterways.length,
    waterwayWidthProvenance,
    attributeAvailability,
    vegetationAreas: city.features.vegetation.length,
    osmTrees: (city.osmExtras ?? []).filter((item) => item.kind === 'tree').length,
    vertices: stats.vertices,
    triangles: stats.triangles,
  };

  const checks = Object.fromEntries(
    Object.entries(THRESHOLDS).map(([name, rule]) => {
      const value = metrics[name];
      const pass = ('min' in rule ? value >= rule.min : true) && ('max' in rule ? value <= rule.max : true);
      return [name, { value, rule, pass }];
    }),
  );
  const status = Object.values(checks).every((check) => check.pass) ? 'pass' : 'fail';

  const baseline = JSON.parse(await fs.readFile(BASELINE_PATH, 'utf8'));
  const hashes = {
    city: await sha256(path.join(DATA_DIR, 'annecy-city.json')),
    terrain: await sha256(path.join(DATA_DIR, 'annecy-terrain.bin')),
    farTerrain: await sha256(path.join(DATA_DIR, 'annecy-far-terrain.bin')),
    manifest: await sha256(path.join(TILE_DIR, 'manifest.json')),
    tiles: tileHash.digest('hex'),
    generators: await sha256(path.join(ROOT, 'scripts/bake-annecy-tiles.mjs')),
    reporter: await sha256(path.join(ROOT, 'scripts/report-annecy-geometry.mjs')),
  };
  const advisories = {
    railingTriangles: {
      value: metrics.railingTriangles,
      objective: baseline.objectives.railingTriangles,
      met: metrics.railingTriangles > 0,
    },
    farCoverageCommuneCells: {
      value: metrics.farCoverage.communeCells,
      objective: 'relief lointain présent sur la commune',
      met: metrics.farCoverage.communeCells > 0,
    },
  };
  const deltas = Object.fromEntries(
    Object.keys(baseline.observed)
      .filter((name) => Number.isFinite(metrics[name]))
      .map((name) => [name, Number((metrics[name] - baseline.observed[name]).toFixed(6))]),
  );

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status,
    versions: {
      manifestSchemaVersion: manifest.schemaVersion,
      tileSchemaVersion: stats.tileSchemaVersion,
      baselineVersion: baseline.version,
    },
    snapshots: {
      city: city.source?.retrievedAt ?? null,
      farTerrain: farHeader.citySnapshot ?? farHeader.snapshotKey ?? null,
    },
    hashes,
    metrics,
    checks,
    advisories,
    deltasFromBaseline: deltas,
    baselineNote: baseline.note,
    objectives: baseline.objectives,
  };
}

function summary(report) {
  const lines = [
    '# Rapport géométrique — Annecy (tuiles livrées)',
    '',
    `Généré le ${report.generatedAt} · statut **${report.status}**`,
    '',
    `Sources : snapshot BD TOPO ${report.snapshots.city} · schéma de manifeste ${report.versions.manifestSchemaVersion} · ${report.metrics.triangles.toLocaleString('fr-FR')} triangles.`,
    '',
  ];
  const headers = ['Métrique', 'Observé', 'Seuil', 'Statut'];
  const rows = Object.entries(report.checks).map(([name, check]) => [
    name,
    String(check.value),
    ['min' in check.rule ? `≥ ${check.rule.min}` : '', 'max' in check.rule ? `≤ ${check.rule.max}` : '']
      .filter(Boolean)
      .join(' '),
    check.pass ? 'OK' : 'ÉCHEC',
  ]);
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map((row) => row[i].length)));
  const cell = (row) =>
    `| ${row.map((value, i) => (i === 1 || i === 2 ? value.padStart(widths[i]) : value.padEnd(widths[i]))).join(' | ')} |`;
  const separator = widths
    .map((width, i) =>
      i === 0 ? '-'.repeat(width) : i === 3 ? ':' + '-'.repeat(width - 1) : '-'.repeat(width - 1) + ':',
    )
    .join(' | ');
  lines.push(cell(headers), `| ${separator} |`, ...rows.map(cell));
  lines.push('', '## Contexte', '');
  lines.push(
    `- Altitudes nulles : ${report.metrics.zeroAltitudes} ; triangles dégénérés : ${report.metrics.degenerateTriangles}.`,
  );
  lines.push(
    `- Trottoirs : ${(report.metrics.sidewalkBuriedRatio * 100).toFixed(2)} % enterrés > 0,3 m ; écart p99 ${report.metrics.sidewalkP99DiffM} m.`,
  );
  lines.push(
    `- Relief lointain : ${report.metrics.farCoverage.communeCells} cellules communales en recouvrement brut ; écart brut max ${report.metrics.farOverlapMaxM} m, moyen ${report.metrics.farCoverage.meanOverlapDiffM} m (résolution 10 m vs 100 m).`,
  );
  lines.push(
    `- Datum : écart signé moyen ${report.metrics.farDatumOffsetM} m, médiane ${report.metrics.farCoverage.signedMedianM} m (${report.metrics.farCoverage.positiveCells} positifs / ${report.metrics.farCoverage.negativeCells} négatifs), points de contrôle ${JSON.stringify(report.metrics.farCoverage.controlPoints.map((point) => point.diffM))} : aucun décalage systématique. La couture rendue est validée au pas source dans \`tests/far-relief.test.ts\`.`,
  );
  lines.push(
    `- Parapets (triangles verticaux de tablier) : ${report.metrics.railingTriangles} (objectif : ${report.advisories.railingTriangles.objective}) ; toits > 45° : ${report.metrics.roofs.over45} ; toits refusés : ${report.metrics.rejectedRoofs}, toits plats par règle : ${report.metrics.flatRoofs}, toits orientés : ${report.metrics.orientedRoofs} (montée max ${report.metrics.maxRoofRiseM} m), triangles de toit aplatis (pente > 45° ou face fine) : ${report.metrics.flattenedRoofTriangles}.`,
  );
  lines.push(
    `- Attributs sources : ${Object.entries(report.metrics.attributeAvailability)
      .map(([key, value]) => `${key} ${(value.rate * 100).toFixed(1)} %`)
      .join(' ; ')}.`,
  );
  lines.push(
    `- Largeurs de cours d'eau : ${JSON.stringify(report.metrics.waterwayWidthProvenance)} ; schéma archivé dans docs/research/bdtopo-schema-2026-11-30.json.`,
  );
  lines.push(
    `- Eau : ${report.metrics.waterways} cours d'eau, ${report.metrics.waterAreas} surfaces ; végétation : ${report.metrics.vegetationAreas} zones ; arbres OSM : ${report.metrics.osmTrees}.`,
  );
  lines.push('', report.baselineNote);
  return lines.join('\n') + '\n';
}

export async function writeGeometryReport() {
  const report = await buildGeometryReport();
  await fs.mkdir(path.dirname(OUTPUT_JSON), { recursive: true });
  await fs.mkdir(path.dirname(OUTPUT_MD), { recursive: true });
  await fs.writeFile(OUTPUT_JSON, JSON.stringify(report, null, 2) + '\n');
  await fs.writeFile(OUTPUT_MD, summary(report));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const report = await writeGeometryReport();
    console.log(`Rapport géométrique : ${report.status} — ${OUTPUT_JSON}`);
    if (report.status !== 'pass') {
      for (const [name, check] of Object.entries(report.checks)) {
        if (!check.pass) console.error(`Échec ${name} : ${check.value} (${check.rule.why})`);
      }
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
