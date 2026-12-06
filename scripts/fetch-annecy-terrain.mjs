#!/usr/bin/env node
/**
 * Sample the IGN Géoplateforme altimetry API on a regular city-wide grid.
 *
 * Run after `pnpm fetch:annecy`:
 *   pnpm fetch:annecy:terrain
 *
 * Default resolution: 10 m. Respect the public API limit of five requests/second.
 * Output is stored in public/data and can be versioned with the generated city snapshot.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALTIMETRY_URL = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json';
export const RESOURCE_ID = 'ign_rge_alti_wld';
export const MAX_POINTS_PER_REQUEST = 5000;
export const NO_DATA = -99999;
export const FAR_TERRAIN_MARGIN_M = 12_000;
export const FAR_TERRAIN_STEP_MIN_M = 50;
export const FAR_TERRAIN_STEP_MAX_M = 150;
export const FAR_TERRAIN_CACHE_DIR = '.cache/annecy-far-terrain-v1';
const MIN_REQUEST_INTERVAL_MS = 220;
const REQUEST_TIMEOUT_MS = 90_000;
const MAX_RETRIES = 4;
const MAGIC = 'VVTERRA1';

const radians = (degrees) => (degrees * Math.PI) / 180;
const degrees = (radiansValue) => (radiansValue * 180) / Math.PI;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Inverse of the Lambert-93 conversion in fetch-annecy-bdtopo.mjs. */
export function fromLambert93(easting, northing) {
  const a = 6_378_137;
  const e = Math.sqrt(0.0066943800229);
  const phi1 = radians(49);
  const phi2 = radians(44);
  const phi0 = radians(46.5);
  const lambda0 = radians(3);

  const m = (phi) => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
  const t = (phi) =>
    Math.tan(Math.PI / 4 - phi / 2) /
    ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const f = m(phi1) / (n * t(phi1) ** n);
  const rho0 = a * f * t(phi0) ** n;

  const x = easting - 700_000;
  const y = northing - 6_600_000;
  const rho = Math.hypot(x, rho0 - y);
  const theta = Math.atan2(x, rho0 - y);
  const targetT = (rho / (a * f)) ** (1 / n);
  let phi = Math.PI / 2 - 2 * Math.atan(targetT);

  for (let iteration = 0; iteration < 12; iteration++) {
    const correction =
      ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
    const next = Math.PI / 2 - 2 * Math.atan(targetT * correction);
    if (Math.abs(next - phi) < 1e-13) {
      phi = next;
      break;
    }
    phi = next;
  }

  return [degrees(lambda0 + theta / n), degrees(phi)];
}

function boundaryPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates ?? []];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates ?? [];
  if (geometry.type === 'GeometryCollection') {
    return (geometry.geometries ?? []).flatMap(boundaryPolygons);
  }
  return [];
}

/**
 * Rasterize the municipal polygon using horizontal scanlines.
 * Complexity is proportional to grid rows × boundary edges + covered cells,
 * rather than testing every grid point against every boundary edge.
 * Even/odd filling across all rings also subtracts polygon holes.
 */
export function rasterizeBoundaryMask(boundary, originX, originZ, width, height, stepM) {
  const mask = new Uint8Array(width * height);
  const polygons = boundaryPolygons(boundary)
    .map((polygon) =>
      (polygon ?? []).filter(
        (ring) =>
          Array.isArray(ring) &&
          ring.length >= 4 &&
          ring.every((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])),
      ),
    )
    .filter((polygon) => polygon.length > 0);
  const maxBoundaryZ = Math.max(
    ...polygons.flat(2).map((point) => point[1]),
  );

  for (let row = 0; row < height; row++) {
    const z = originZ + row * stepM;
    // Include a sample exactly on the northern/southern maximum edge without
    // counting both adjoining edges at the same vertex.
    const scanZ = Math.abs(z - maxBoundaryZ) < 1e-8 ? z - 1e-8 : z;
    const rowOffset = row * width;

    for (const polygon of polygons) {
      const intersections = [];
      for (const ring of polygon) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          // Half-open vertical range avoids counting a shared vertex twice.
          if ((a[1] <= scanZ && scanZ < b[1]) || (b[1] <= scanZ && scanZ < a[1])) {
            const t = (scanZ - a[1]) / (b[1] - a[1]);
            intersections.push(a[0] + (b[0] - a[0]) * t);
          }
        }
      }

      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const left = intersections[i];
        const right = intersections[i + 1];
        if (!Number.isFinite(left) || !Number.isFinite(right) || right < left) continue;

        const firstColumn = Math.max(0, Math.ceil((left - originX) / stepM - 1e-9));
        const lastColumn = Math.min(width - 1, Math.floor((right - originX) / stepM + 1e-9));
        for (let column = firstColumn; column <= lastColumn; column++) {
          mask[rowOffset + column] = 1;
        }
      }
    }
  }
  return mask;
}

export function createTerrainGrid(city, stepM = 10) {
  if (!Number.isFinite(stepM) || stepM < 2 || stepM > 50) {
    throw new Error('La résolution du MNT doit être comprise entre 2 et 50 mètres.');
  }
  if (!city?.boundary || !city?.frame?.originLambert93) {
    throw new Error('Le paquet cartographique Annecy est absent ou invalide.');
  }

  const bounds = city.frame.bounds;
  const originX = Math.floor(bounds.minX / stepM) * stepM;
  const originZ = Math.floor(bounds.minZ / stepM) * stepM;
  const width = Math.ceil((bounds.maxX - originX) / stepM) + 1;
  const height = Math.ceil((bounds.maxZ - originZ) / stepM) + 1;
  if (width * height > 5_000_000) {
    throw new Error(`Grille MNT trop grande : ${width} × ${height}.`);
  }

  const validMask = rasterizeBoundaryMask(city.boundary, originX, originZ, width, height, stepM);
  const samplePoints = [];
  const [originEast, originNorth] = city.frame.originLambert93;

  for (let index = 0; index < validMask.length; index++) {
    if (validMask[index] !== 1) continue;
    const row = Math.floor(index / width);
    const column = index - row * width;
    const x = originX + column * stepM;
    const z = originZ + row * stepM;
    const [lon, lat] = fromLambert93(originEast + x, originNorth - z);
    samplePoints.push({ index, lon, lat });
  }

  if (!samplePoints.length) throw new Error('Aucun échantillon de terrain dans la limite communale.');
  return { width, height, stepM, originX, originZ, validMask, samplePoints };
}

/**
 * Far-relief DEM: the commune bounding box extended by 12 km on every side.
 * Unlike the local DEM there is no municipal mask: every cell is sampled, so
 * surrounding massifs are real IGN altitudes rather than a synthetic ring.
 */
export function createFarTerrainGrid(city, stepM = 100) {
  if (!Number.isFinite(stepM) || stepM < FAR_TERRAIN_STEP_MIN_M || stepM > FAR_TERRAIN_STEP_MAX_M) {
    throw new Error('La résolution du MNT lointain doit être comprise entre 50 et 150 mètres.');
  }
  if (!city?.frame?.bounds || !city?.frame?.originLambert93) {
    throw new Error('Le paquet cartographique Annecy est absent ou invalide.');
  }

  const { minX, maxX, minZ, maxZ } = city.frame.bounds;
  const originX = Math.floor((minX - FAR_TERRAIN_MARGIN_M) / stepM) * stepM;
  const originZ = Math.floor((minZ - FAR_TERRAIN_MARGIN_M) / stepM) * stepM;
  const width = Math.ceil((maxX + FAR_TERRAIN_MARGIN_M - originX) / stepM) + 1;
  const height = Math.ceil((maxZ + FAR_TERRAIN_MARGIN_M - originZ) / stepM) + 1;
  if (width * height > 5_000_000) {
    throw new Error(`Grille MNT lointain trop grande : ${width} × ${height}.`);
  }

  const validMask = new Uint8Array(width * height).fill(1);
  const samplePoints = [];
  const [originEast, originNorth] = city.frame.originLambert93;

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = originX + column * stepM;
      const z = originZ + row * stepM;
      const [lon, lat] = fromLambert93(originEast + x, originNorth - z);
      samplePoints.push({ index: row * width + column, lon, lat });
    }
  }

  return {
    width,
    height,
    stepM,
    originX,
    originZ,
    bounds: {
      minX: minX - FAR_TERRAIN_MARGIN_M,
      maxX: maxX + FAR_TERRAIN_MARGIN_M,
      minZ: minZ - FAR_TERRAIN_MARGIN_M,
      maxZ: maxZ + FAR_TERRAIN_MARGIN_M,
    },
    validMask,
    samplePoints,
  };
}

function farSnapshotKey(city, grid) {
  return JSON.stringify({
    stepM: grid.stepM,
    marginM: FAR_TERRAIN_MARGIN_M,
    originX: grid.originX,
    originZ: grid.originZ,
    width: grid.width,
    height: grid.height,
    bounds: grid.bounds,
    citySnapshot: city.source?.retrievedAt ?? null,
  });
}

function encodeTerrainBinary(header, validMask, heights) {
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const maskBytes = Buffer.from(validMask.buffer, validMask.byteOffset, validMask.byteLength);
  const heightBytes = Buffer.from(heights.buffer, heights.byteOffset, heights.byteLength);
  const output = Buffer.alloc(8 + 4 + headerBytes.length + maskBytes.length + heightBytes.length);
  output.write(MAGIC, 0, 'ascii');
  output.writeUInt32LE(headerBytes.length, 8);
  headerBytes.copy(output, 12);
  maskBytes.copy(output, 12 + headerBytes.length);
  heightBytes.copy(output, 12 + headerBytes.length + maskBytes.length);
  return output;
}

async function fetchElevationBatch(points, batchNumber) {
  const body = {
    lon: points.map((point) => point.lon.toFixed(7)).join('|'),
    lat: points.map((point) => point.lat.toFixed(7)).join('|'),
    resource: RESOURCE_ID,
    delimiter: '|',
    indent: 'false',
    measures: 'false',
    zonly: 'false',
  };

  let lastError;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(ALTIMETRY_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      const responseText = await response.text();
      if (!response.ok) {
        throw new Error(`Altimétrie batch ${batchNumber}: HTTP ${response.status} — ${responseText.slice(0, 240)}`);
      }
      const payload = JSON.parse(responseText);
      const values = payload.elevations;
      if (!Array.isArray(values) || values.length !== points.length) {
        throw new Error(
          `Altimétrie batch ${batchNumber}: ${values?.length ?? 'aucune'} valeurs pour ${points.length} points.`,
        );
      }
      return values.map((entry) => {
        const z = typeof entry === 'number' ? entry : Number(entry?.z);
        return Number.isFinite(z) && z > -1000 ? z : NO_DATA;
      });
    } catch (error) {
      lastError = error;
      if (attempt + 1 < MAX_RETRIES) await delay(800 * 2 ** attempt);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

function farBatchPath(cacheDir, batchIndex) {
  return path.join(cacheDir, `batch-${String(batchIndex).padStart(4, '0')}.json`);
}

/** Reload only batches produced for the exact same grid and city snapshot. */
async function readFarBatchCache(cacheDir, snapshotKey, batchLengths) {
  const cached = new Array(batchLengths.length).fill(null);
  await Promise.all(
    batchLengths.map(async (length, batchIndex) => {
      try {
        const record = JSON.parse(await fs.readFile(farBatchPath(cacheDir, batchIndex), 'utf8'));
        if (
          record.snapshotKey !== snapshotKey ||
          record.batchIndex !== batchIndex ||
          !Array.isArray(record.values) ||
          record.values.length !== length ||
          !record.values.every((value) => Number.isFinite(value))
        ) {
          return;
        }
        cached[batchIndex] = record.values;
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          console.warn(`Cache MNT lointain lot ${batchIndex + 1} ignoré : ${error.message}`);
        }
      }
    }),
  );
  return cached;
}

async function writeFarBatchCache(cacheDir, batchIndex, snapshotKey, values) {
  const destination = farBatchPath(cacheDir, batchIndex);
  const temporary = `${destination}.tmp-${process.pid}`;
  await fs.writeFile(temporary, JSON.stringify({ snapshotKey, batchIndex, values }));
  await fs.rename(temporary, destination);
}

/** Build (or reuse) the second, far-relief DEM next to the commune DEM. */
export async function ensureFarTerrain(city, stepM = 100, forceRefresh = false) {
  const outputPath = path.resolve(process.cwd(), 'public/data/annecy-far-terrain.bin');
  const manifestPath = path.resolve(process.cwd(), 'public/data/annecy-far-terrain.json');
  const cacheDir = path.resolve(process.cwd(), FAR_TERRAIN_CACHE_DIR);
  const grid = createFarTerrainGrid(city, stepM);
  const snapshotKey = farSnapshotKey(city, grid);
  const sampleCount = grid.width * grid.height;

  if (!forceRefresh) {
    try {
      const [existing, manifestRaw] = await Promise.all([fs.readFile(outputPath), fs.readFile(manifestPath, 'utf8')]);
      if (existing.length >= 12 && existing.toString('ascii', 0, 8) === MAGIC) {
        const headerLength = existing.readUInt32LE(8);
        const headerEnd = 12 + headerLength;
        const header = JSON.parse(existing.toString('utf8', 12, headerEnd));
        const manifest = JSON.parse(manifestRaw);
        const expectedLength = 12 + headerLength + sampleCount * 5;
        if (
          existing.length === expectedLength &&
          header.magic === MAGIC &&
          header.purpose === 'far-relief' &&
          header.snapshotKey === snapshotKey &&
          header.grid?.stepM === stepM &&
          manifest.snapshotKey === snapshotKey &&
          manifest.purpose === 'far-relief' &&
          manifest.grid?.stepM === stepM &&
          Number(header.quality?.validRatio) >= 0.95
        ) {
          console.log(
            `MNT lointain déjà complet : ${header.grid.width} × ${header.grid.height} points à ${stepM} m sur ±12 km ` +
              `(${(100 * header.quality.validRatio).toFixed(2)} % valides).`,
          );
          console.log('Aucun nouvel appel à l’API altimétrique IGN pour le relief lointain.');
          return;
        }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn('MNT lointain existant non réutilisable : ' + error.message);
      }
    }
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const batches = [];
  for (let i = 0; i < grid.samplePoints.length; i += MAX_POINTS_PER_REQUEST) {
    batches.push(grid.samplePoints.slice(i, i + MAX_POINTS_PER_REQUEST));
  }
  const cached = forceRefresh
    ? new Array(batches.length).fill(null)
    : await readFarBatchCache(
        cacheDir,
        snapshotKey,
        batches.map((batch) => batch.length),
      );

  const heights = new Float32Array(sampleCount);
  heights.fill(NO_DATA);
  let received = 0;
  let noData = 0;
  let completedBatches = 0;
  let nextBatchIndex = 0;
  let nextRequestStart = Date.now();
  console.log(
    `MNT lointain Annecy : grille ${grid.width} × ${grid.height}, résolution ${stepM} m, ` +
      `${sampleCount} points sur ±12 km, ${batches.length} lots (${cached.filter(Boolean).length} déjà en cache).`,
  );

  const worker = async () => {
    while (true) {
      const batchIndex = nextBatchIndex++;
      if (batchIndex >= batches.length) return;

      const batch = batches[batchIndex];
      let values = cached[batchIndex];
      if (!values) {
        // Keep request starts at least 220 ms apart, with at most four in flight.
        const scheduledStart = Math.max(Date.now(), nextRequestStart);
        nextRequestStart = scheduledStart + MIN_REQUEST_INTERVAL_MS;
        const waitMs = scheduledStart - Date.now();
        if (waitMs > 0) await delay(waitMs);

        values = await fetchElevationBatch(batch, batchIndex + 1);
        await writeFarBatchCache(cacheDir, batchIndex, snapshotKey, values);
      }

      for (let i = 0; i < batch.length; i++) {
        const value = values[i];
        heights[batch[i].index] = value;
        if (value === NO_DATA) noData++;
        else received++;
      }

      completedBatches++;
      if (completedBatches % 5 === 0 || completedBatches === batches.length) {
        console.log(
          `  MNT lointain lots ${completedBatches}/${batches.length} — ${received} altitudes valides, ${noData} sans donnée.`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, () => worker()));

  const header = {
    schemaVersion: 1,
    magic: MAGIC,
    purpose: 'far-relief',
    marginM: FAR_TERRAIN_MARGIN_M,
    stepM,
    snapshotKey,
    grid: {
      width: grid.width,
      height: grid.height,
      stepM,
      originX: grid.originX,
      originZ: grid.originZ,
      noData: NO_DATA,
      layout: 'row-major; x increases east, z increases south',
      horizontalCrs: 'EPSG:2154 local frame from annecy-city.json',
      originLambert93: city.frame.originLambert93,
      marginM: FAR_TERRAIN_MARGIN_M,
      bounds: grid.bounds,
    },
    city: { name: 'Annecy', insee: '74010' },
    citySnapshot: city.source?.retrievedAt ?? null,
    source: {
      provider: 'IGN — Géoplateforme / API de calcul altimétrique',
      endpoint: ALTIMETRY_URL,
      resource: RESOURCE_ID,
      requestedAt: new Date().toISOString(),
      attribution: 'Source : IGN — RGE ALTI® via Géoplateforme.',
      note: 'Toutes les cellules sont échantillonnées, y compris hors commune, afin de fournir un relief lointain réel. Les altitudes manquantes restent à -99999 et ne sont pas interpolées artificiellement.',
    },
    quality: {
      requestedSamples: sampleCount,
      validSamples: received,
      noDataSamples: noData,
      validRatio: received / sampleCount,
    },
  };

  await fs.writeFile(outputPath, encodeTerrainBinary(header, grid.validMask, heights));
  await fs.writeFile(manifestPath, JSON.stringify(header, null, 2));
  console.log(
    `MNT lointain écrit : ${outputPath} — ${received}/${sampleCount} points valides ` +
      `(${((100 * received) / sampleCount).toFixed(2)} %).`,
  );
}

async function run() {
  const inputPath = path.resolve(process.cwd(), 'public/data/annecy-city.json');
  const outputPath = path.resolve(process.cwd(), 'public/data/annecy-terrain.bin');
  const manifestPath = path.resolve(process.cwd(), 'public/data/annecy-terrain.json');
  const stepM = Number(process.env.ANNECY_TERRAIN_STEP_M ?? 10);
  const forceRefresh = process.env.ANNECY_FETCH_FORCE === '1' || process.env.ANNECY_TERRAIN_FORCE === '1';

  const city = JSON.parse(await fs.readFile(inputPath, 'utf8'));

  // The far DEM is independent of the commune DEM (and of its early-reuse path).
  const farStepM = Number(process.env.ANNECY_FAR_TERRAIN_STEP_M ?? 100);
  await ensureFarTerrain(city, farStepM, forceRefresh);

  if (!forceRefresh && city.source?.extractionComplete === true) {
    try {
      const existing = await fs.readFile(outputPath);
      if (existing.length >= 12 && existing.toString('ascii', 0, 8) === MAGIC) {
        const headerLength = existing.readUInt32LE(8);
        const headerEnd = 12 + headerLength;
        if (headerEnd <= existing.length) {
          const existingHeader = JSON.parse(existing.toString('utf8', 12, headerEnd));
          const sampleCount = existingHeader.grid?.width * existingHeader.grid?.height;
          const expectedLength = headerEnd + sampleCount + sampleCount * 4;
          const sameCity =
            existingHeader.city?.insee === city.city?.insee &&
            existingHeader.city?.areaKm2 === city.areaKm2 &&
            JSON.stringify(existingHeader.grid?.originLambert93) === JSON.stringify(city.frame?.originLambert93);
          const sameResolution = existingHeader.grid?.stepM === stepM;
          const validQuality = Number(existingHeader.quality?.validRatio) >= 0.95;
          if (
            Number.isInteger(sampleCount) &&
            expectedLength === existing.length &&
            sameCity &&
            sameResolution &&
            validQuality
          ) {
            const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
            if (
              manifest.city?.insee === city.city.insee &&
              manifest.city?.areaKm2 === city.areaKm2 &&
              JSON.stringify(manifest.grid?.originLambert93) === JSON.stringify(city.frame?.originLambert93) &&
              manifest.grid?.stepM === stepM &&
              manifest.source?.requestedAt === existingHeader.source?.requestedAt &&
              manifest.quality?.validRatio === existingHeader.quality.validRatio
            ) {
              console.log(
                `MNT local déjà complet : ${existingHeader.grid.width} × ${existingHeader.grid.height} points à ${stepM} m (${(100 * existingHeader.quality.validRatio).toFixed(2)} % valides).`,
              );
              console.log('Aucun nouvel appel à l’API altimétrique IGN. Pour actualiser, définis ANNECY_FETCH_FORCE=1.');
              return;
            }
          }
        }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn('MNT local existant non réutilisable : ' + error.message);
      }
    }
  }

  const grid = createTerrainGrid(city, stepM);
  const heights = new Float32Array(grid.width * grid.height);
  heights.fill(NO_DATA);

  console.log(
    `MNT Annecy : grille ${grid.width} × ${grid.height}, résolution ${stepM} m, ${grid.samplePoints.length} points dans la commune.`,
  );

  const batches = [];
  for (let i = 0; i < grid.samplePoints.length; i += MAX_POINTS_PER_REQUEST) {
    batches.push(grid.samplePoints.slice(i, i + MAX_POINTS_PER_REQUEST));
  }
  let received = 0;
  let noData = 0;
  let completedBatches = 0;
  let nextBatchIndex = 0;
  let nextRequestStart = Date.now();
  const workerCount = Math.min(4, batches.length);

  const worker = async () => {
    while (true) {
      const batchIndex = nextBatchIndex++;
      if (batchIndex >= batches.length) return;

      // Four requests may be in flight, but their start times remain at least
      // 220 ms apart (4.55 req/s), below the IGN public-service ceiling.
      const now = Date.now();
      const scheduledStart = Math.max(now, nextRequestStart);
      nextRequestStart = scheduledStart + MIN_REQUEST_INTERVAL_MS;
      const waitMs = scheduledStart - Date.now();
      if (waitMs > 0) await delay(waitMs);

      const batch = batches[batchIndex];
      const values = await fetchElevationBatch(batch, batchIndex + 1);

      for (let i = 0; i < batch.length; i++) {
        const value = values[i];
        heights[batch[i].index] = value;
        if (value === NO_DATA) noData++;
        else received++;
      }

      completedBatches++;
      if (completedBatches % 10 === 0 || completedBatches === batches.length) {
        console.log(
          `  lots ${completedBatches}/${batches.length} — ${received} altitudes valides, ${noData} sans donnée.`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const header = {
    schemaVersion: 1,
    magic: MAGIC,
    grid: {
      width: grid.width,
      height: grid.height,
      stepM,
      originX: grid.originX,
      originZ: grid.originZ,
      noData: NO_DATA,
      layout: 'row-major; x increases east, z increases south',
      horizontalCrs: 'EPSG:2154 local frame from annecy-city.json',
      originLambert93: city.frame.originLambert93,
    },
    city: { name: 'Annecy', insee: '74010', areaKm2: city.areaKm2 },
    source: {
      provider: 'IGN — Géoplateforme / API de calcul altimétrique',
      endpoint: ALTIMETRY_URL,
      resource: RESOURCE_ID,
      requestedAt: new Date().toISOString(),
      attribution: 'Source : IGN — RGE ALTI® via Géoplateforme.',
      note: 'Les cellules hors commune sont exclues par le masque. Les cellules intérieures sans altitude restent à -99999 et ne sont pas interpolées artificiellement.',
    },
    quality: {
      requestedSamples: grid.samplePoints.length,
      validSamples: received,
      noDataSamples: noData,
      validRatio: received / grid.samplePoints.length,
    },
  };

  await fs.writeFile(outputPath, encodeTerrainBinary(header, grid.validMask, heights));
  await fs.writeFile(manifestPath, JSON.stringify(header, null, 2));
  console.log(
    `MNT écrit : ${outputPath} — ${received}/${grid.samplePoints.length} points valides (${(100 * received / grid.samplePoints.length).toFixed(2)} %).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
