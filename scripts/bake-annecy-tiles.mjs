#!/usr/bin/env node
/**
 * Bake city-wide terrain patches and road ribbons into 500 m streaming tiles.
 *
 * Requires:
 *   public/data/annecy-city.json
 *   public/data/annecy-terrain.bin
 *
 * Output is a local runtime-ready tile set; no legacy world assets are overwritten.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { ShapeUtils, Vector2 } from 'three';
import { pathToFileURL } from 'node:url';

const TILE_SIZE_M = 500;
const MAGIC = 'VVTILE01';
const NO_DATA = -99999;

function parseTerrain(buffer) {
  if (buffer.toString('ascii', 0, 8) !== 'VVTERRA1') {
    throw new Error('Signature MNT invalide.');
  }
  const headerLength = buffer.readUInt32LE(8);
  const headerStart = 12;
  const headerEnd = headerStart + headerLength;
  const header = JSON.parse(buffer.toString('utf8', headerStart, headerEnd));
  const { width, height } = header.grid;
  const maskLength = width * height;
  const mask = new Uint8Array(maskLength);
  mask.set(buffer.subarray(headerEnd, headerEnd + maskLength));
  const rawHeightBytes = buffer.subarray(headerEnd + maskLength);
  if (rawHeightBytes.length !== width * height * 4) {
    throw new Error('Longueur de grille MNT incompatible avec son manifeste.');
  }
  const aligned = new ArrayBuffer(rawHeightBytes.length);
  new Uint8Array(aligned).set(rawHeightBytes);
  const heights = new Float32Array(aligned);
  return { header, mask, heights };
}

function addVertex(mesh, x, y, z, nx = 0, ny = 1, nz = 0) {
  mesh.positions.push(x, y, z);
  mesh.normals.push(nx, ny, nz);
  return mesh.positions.length / 3 - 1;
}

function addQuad(mesh, points) {
  const ids = points.map((point) => addVertex(mesh, ...point));
  mesh.indices.push(ids[0], ids[2], ids[1], ids[1], ids[2], ids[3]);
}

function interpolateVertex(a, b, t) {
  return a.map((value, index) => value + (b[index] - value) * t);
}

function clipPolygonEdge(points, axis, boundary, keepGreater) {
  if (!points.length) return [];
  const output = [];
  const inside = (point) =>
    keepGreater ? point[axis] >= boundary - 1e-8 : point[axis] <= boundary + 1e-8;

  let previous = points[points.length - 1];
  let previousInside = inside(previous);
  for (const current of points) {
    const currentInside = inside(current);
    if (currentInside !== previousInside) {
      const delta = current[axis] - previous[axis];
      if (Math.abs(delta) > 1e-10) {
        const t = (boundary - previous[axis]) / delta;
        output.push(interpolateVertex(previous, current, t));
      }
    }
    if (currentInside) output.push(current);
    previous = current;
    previousInside = currentInside;
  }
  return output;
}

function clipPolygonToBounds(points, bounds) {
  let clipped = points;
  clipped = clipPolygonEdge(clipped, 0, bounds.minX, true);
  clipped = clipPolygonEdge(clipped, 0, bounds.maxX, false);
  clipped = clipPolygonEdge(clipped, 2, bounds.minZ, true);
  clipped = clipPolygonEdge(clipped, 2, bounds.maxZ, false);
  return clipped;
}

/**
 * Clip the two asphalt/pavement triangles to one exact tile rectangle.
 * Clipping the surface (not the centreline) prevents duplicate quads and
 * z-fighting where adjacent 500 m tiles meet.
 */
function addQuadClippedToTile(mesh, points, bounds, flipWinding = false) {
  const sourceTriangles = [
    [points[0], points[2], points[1]],
    [points[1], points[2], points[3]],
  ].map((triangle) =>
    flipWinding ? [triangle[0], triangle[2], triangle[1]] : triangle,
  );
  let emitted = false;

  for (const triangle of sourceTriangles) {
    const polygon = clipPolygonToBounds(triangle, bounds);
    if (polygon.length < 3) continue;

    let twiceArea = 0;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      twiceArea += a[0] * b[2] - b[0] * a[2];
    }
    if (Math.abs(twiceArea) < 1e-4) continue;

    const ids = polygon.map((point) => addVertex(mesh, ...point));
    for (let i = 1; i < ids.length - 1; i++) {
      mesh.indices.push(ids[0], ids[i], ids[i + 1]);
    }
    emitted = true;
  }
  return emitted;
}

export function clipSegment(a, b, bounds) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [
    a[0] - bounds.minX,
    bounds.maxX - a[0],
    a[1] - bounds.minZ,
    bounds.maxZ - a[1],
  ];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-10) {
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [
    [a[0] + dx * t0, a[1] + dz * t0],
    [a[0] + dx * t1, a[1] + dz * t1],
  ];
}

export function sampleHeight(terrain, x, z) {
  const { width, height, stepM, originX, originZ } = terrain.header.grid;
  const fx = (x - originX) / stepM;
  const fz = (z - originZ) / stepM;
  if (fx < 0 || fz < 0 || fx > width - 1 || fz > height - 1) return null;
  const c0 = Math.min(width - 1, Math.floor(fx));
  const r0 = Math.min(height - 1, Math.floor(fz));
  const c1 = Math.min(width - 1, c0 + 1);
  const r1 = Math.min(height - 1, r0 + 1);
  const at = (col, row) => row * width + col;
  const samples = [
    [at(c0, r0), 0],
    [at(c1, r0), 1],
    [at(c0, r1), 2],
    [at(c1, r1), 3],
  ];
  const values = samples.map(([index]) =>
    terrain.mask[index] === 1 && terrain.heights[index] > NO_DATA ? terrain.heights[index] : NaN,
  );
  if (values.every(Number.isFinite)) {
    const tx = fx - c0;
    const tz = fz - r0;
    return (
      values[0] * (1 - tx) * (1 - tz) +
      values[1] * tx * (1 - tz) +
      values[2] * (1 - tx) * tz +
      values[3] * tx * tz
    );
  }

  let best = null;
  let bestDistance = Infinity;
  for (let row = Math.max(0, r0 - 2); row <= Math.min(height - 1, r0 + 2); row++) {
    for (let col = Math.max(0, c0 - 2); col <= Math.min(width - 1, c0 + 2); col++) {
      const index = at(col, row);
      const value = terrain.heights[index];
      if (terrain.mask[index] !== 1 || !Number.isFinite(value) || value <= NO_DATA) continue;
      const distance = (col - fx) ** 2 + (row - fz) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = value;
      }
    }
  }
  return best;
}

export function emptyMesh() {
  return { positions: [], normals: [], indices: [] };
}

export function roadWidth(road) {
  const supplied = Number(road.widthM);
  if (Number.isFinite(supplied) && supplied > 0) return Math.max(1.2, Math.min(36, supplied));
  const nature = String(road.nature ?? '').toLowerCase();
  if (nature.includes('autoroutier')) return 16;
  if (nature.includes('2 chaussées')) return 13;
  if (nature.includes('1 chaussée')) return 6.5;
  if (nature.includes('rond-point')) return 8;
  if (nature.includes('chemin')) return 3;
  if (nature.includes('sentier')) return 1.5;
  if (nature.includes('escalier')) return 1.4;
  if (nature.includes('empierrée')) return 3;
  return 4.5;
}

function linePaths(geometry) {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'LineString':
      return [geometry.coordinates];
    case 'MultiLineString':
      return geometry.coordinates;
    case 'GeometryCollection':
      return geometry.geometries.flatMap(linePaths);
    default:
      return [];
  }
}

function tileFor(x, z) {
  return [Math.floor(x / TILE_SIZE_M), Math.floor(z / TILE_SIZE_M)];
}

function tileKey(tx, tz) {
  return `${tx}_${tz}`;
}

function createTile(tiles, tx, tz) {
  const key = tileKey(tx, tz);
  if (!tiles.has(key)) {
    tiles.set(key, {
      x: tx,
      z: tz,
      terrain: emptyMesh(),
      roads: emptyMesh(),
      sidewalks: emptyMesh(),
      buildings: emptyMesh(),
      roadFeatures: new Set(),
      buildingFeatures: new Set(),
    });
  }
  return tiles.get(key);
}

function buildTerrainTiles(terrain, tiles) {
  const grid = terrain.header.grid;
  const { width, height, stepM, originX, originZ } = grid;
  const tileStartX = Math.floor(originX / TILE_SIZE_M);
  const tileEndX = Math.floor((originX + (width - 1) * stepM) / TILE_SIZE_M);
  const tileStartZ = Math.floor(originZ / TILE_SIZE_M);
  const tileEndZ = Math.floor((originZ + (height - 1) * stepM) / TILE_SIZE_M);

  for (let tz = tileStartZ; tz <= tileEndZ; tz++) {
    for (let tx = tileStartX; tx <= tileEndX; tx++) {
      const tile = createTile(tiles, tx, tz);
      const xMin = tx * TILE_SIZE_M;
      const xMax = (tx + 1) * TILE_SIZE_M;
      const zMin = tz * TILE_SIZE_M;
      const zMax = (tz + 1) * TILE_SIZE_M;
      const cMin = Math.max(0, Math.ceil((xMin - originX) / stepM));
      const cMax = Math.min(width - 1, Math.floor((xMax - originX) / stepM));
      const rMin = Math.max(0, Math.ceil((zMin - originZ) / stepM));
      const rMax = Math.min(height - 1, Math.floor((zMax - originZ) / stepM));
      if (cMax <= cMin || rMax <= rMin) continue;

      const localIndex = new Map();
      for (let row = rMin; row <= rMax; row++) {
        for (let col = cMin; col <= cMax; col++) {
          const index = row * width + col;
          if (terrain.mask[index] !== 1 || terrain.heights[index] <= NO_DATA) continue;
          const x = originX + col * stepM;
          const z = originZ + row * stepM;
          const leftIndex = row * width + Math.max(0, col - 1);
          const rightIndex = row * width + Math.min(width - 1, col + 1);
          const upIndex = Math.max(0, row - 1) * width + col;
          const downIndex = Math.min(height - 1, row + 1) * width + col;
          const left = terrain.heights[leftIndex];
          const right = terrain.heights[rightIndex];
          const up = terrain.heights[upIndex];
          const down = terrain.heights[downIndex];
          const leftValid = terrain.mask[leftIndex] === 1 && left > NO_DATA;
          const rightValid = terrain.mask[rightIndex] === 1 && right > NO_DATA;
          const upValid = terrain.mask[upIndex] === 1 && up > NO_DATA;
          const downValid = terrain.mask[downIndex] === 1 && down > NO_DATA;
          const nxRaw = leftValid && rightValid ? -(right - left) / (2 * stepM) : 0;
          const nzRaw = upValid && downValid ? -(down - up) / (2 * stepM) : 0;
          const length = Math.hypot(nxRaw, 1, nzRaw);
          const vertex = addVertex(
            tile.terrain,
            x,
            terrain.heights[index],
            z,
            nxRaw / length,
            1 / length,
            nzRaw / length,
          );
          localIndex.set(`${col},${row}`, vertex);
        }
      }

      for (let row = rMin; row < rMax; row++) {
        for (let col = cMin; col < cMax; col++) {
          const a = localIndex.get(`${col},${row}`);
          const b = localIndex.get(`${col + 1},${row}`);
          const c = localIndex.get(`${col},${row + 1}`);
          const d = localIndex.get(`${col + 1},${row + 1}`);
          if (a === undefined || b === undefined || c === undefined || d === undefined) continue;
          tile.terrain.indices.push(a, c, b, b, c, d);
        }
      }
    }
  }
}

export function buildRoadTiles(city, terrain, tiles) {
  let roadSegments = 0;
  let sidewalkSegments = 0;
  let estimatedWidths = 0;

  for (const road of city.features.roads ?? []) {
    const width = roadWidth(road);
    const suppliedWidth = Number(road.widthM);
    if (!Number.isFinite(suppliedWidth) || suppliedWidth <= 0) estimatedWidths++;
    const half = width / 2;
    const isUrban = road.urban === true;
    const sidewalkWidth = isUrban ? 1.5 : 0;

    for (const line of linePaths(road.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        if (!a || !b) continue;
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const length = Math.hypot(dx, dz);
        if (length < 0.1) continue;
        const nx = -dz / length;
        const nz = dx / length;
        const pad = half + sidewalkWidth + 2;
        const minTileX = Math.floor((Math.min(a[0], b[0]) - pad) / TILE_SIZE_M);
        const maxTileX = Math.floor((Math.max(a[0], b[0]) + pad) / TILE_SIZE_M);
        const minTileZ = Math.floor((Math.min(a[1], b[1]) - pad) / TILE_SIZE_M);
        const maxTileZ = Math.floor((Math.max(a[1], b[1]) + pad) / TILE_SIZE_M);

        const y0 = sampleHeight(terrain, a[0], a[1]);
        const y1 = sampleHeight(terrain, b[0], b[1]);
        if (y0 === null || y1 === null) continue;
        const lift = 0.06;
        const asphalt = [
          [a[0] + nx * half, y0 + lift, a[1] + nz * half, 0, 1, 0],
          [a[0] - nx * half, y0 + lift, a[1] - nz * half, 0, 1, 0],
          [b[0] + nx * half, y1 + lift, b[1] + nz * half, 0, 1, 0],
          [b[0] - nx * half, y1 + lift, b[1] - nz * half, 0, 1, 0],
        ];

        for (let tz = minTileZ; tz <= maxTileZ; tz++) {
          for (let tx = minTileX; tx <= maxTileX; tx++) {
            const tile = createTile(tiles, tx, tz);
            const tileBounds = {
              minX: tx * TILE_SIZE_M,
              maxX: (tx + 1) * TILE_SIZE_M,
              minZ: tz * TILE_SIZE_M,
              maxZ: (tz + 1) * TILE_SIZE_M,
            };

            if (addQuadClippedToTile(tile.roads, asphalt, tileBounds)) {
              tile.roadFeatures.add(road.id);
              roadSegments++;
            }

            if (isUrban) {
              for (const side of [-1, 1]) {
                const inner = half;
                const outer = half + sidewalkWidth;
                const pavement = [
                  [a[0] + nx * inner * side, y0 + lift + 0.025, a[1] + nz * inner * side, 0, 1, 0],
                  [a[0] + nx * outer * side, y0 + lift + 0.025, a[1] + nz * outer * side, 0, 1, 0],
                  [b[0] + nx * inner * side, y1 + lift + 0.025, b[1] + nz * inner * side, 0, 1, 0],
                  [b[0] + nx * outer * side, y1 + lift + 0.025, b[1] + nz * outer * side, 0, 1, 0],
                ];
                // The +normal side has the opposite XZ winding; flip its
                // triangles so both sidewalks face upward in the world frame.
                if (addQuadClippedToTile(tile.sidewalks, pavement, tileBounds, side > 0)) {
                  sidewalkSegments++;
                }
              }
            }
          }
        }
      }
    }
  }
  return { roadSegments, sidewalkSegments, estimatedWidths };
}

function addLineSegment(mesh, a, b) {
  const ia = addVertex(mesh, a[0], a[1], a[2], 0, 1, 0);
  const ib = addVertex(mesh, b[0], b[1], b[2], 0, 1, 0);
  mesh.indices.push(ia, ib);
}

function ringPaths(geometry) {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'Polygon':
      return geometry.coordinates ?? [];
    case 'MultiPolygon':
      return (geometry.coordinates ?? []).flat();
    case 'GeometryCollection':
      return (geometry.geometries ?? []).flatMap(ringPaths);
    default:
      return [];
  }
}

function buildingHeightForOverview(building) {
  const measuredBase = Number(building.groundElevationM);
  const measuredRoof = Number(building.roofElevationM);
  const delta = measuredRoof - measuredBase;
  if (Number.isFinite(delta) && delta >= 2.5 && delta <= 150) return delta;
  const measured = Number(building.heightM);
  if (Number.isFinite(measured) && measured >= 2.5 && measured <= 150) return measured;
  const floors = Number(building.floorCount);
  if (Number.isFinite(floors) && floors >= 1 && floors <= 45) {
    return Math.max(3, Math.min(135, floors * 3.05));
  }
  return 6;
}

/**
 * Low-cost municipal overview meshes: one terrain mesh and batched line
 * meshes for the complete road network, building outlines and city boundary.
 * Detailed 500 m tiles are streamed on top of this overview when close.
 */
export function buildOverviewMeshes(city, terrain, overviewStepM = 50) {
  const grid = terrain.header.grid;
  const stride = Math.max(1, Math.round(overviewStepM / grid.stepM));
  const columns = [];
  const rows = [];
  for (let col = 0; col < grid.width; col += stride) columns.push(col);
  for (let row = 0; row < grid.height; row += stride) rows.push(row);
  if (columns.at(-1) !== grid.width - 1) columns.push(grid.width - 1);
  if (rows.at(-1) !== grid.height - 1) rows.push(grid.height - 1);

  const terrainMesh = emptyMesh();
  const vertexAt = new Map();
  for (let ri = 0; ri < rows.length; ri++) {
    const row = rows[ri];
    for (let ci = 0; ci < columns.length; ci++) {
      const col = columns[ci];
      const index = row * grid.width + col;
      if (terrain.mask[index] !== 1 || !Number.isFinite(terrain.heights[index]) || terrain.heights[index] <= NO_DATA) {
        continue;
      }

      const left = row * grid.width + Math.max(0, col - stride);
      const right = row * grid.width + Math.min(grid.width - 1, col + stride);
      const up = Math.max(0, row - stride) * grid.width + col;
      const down = Math.min(grid.height - 1, row + stride) * grid.width + col;
      const leftValid = terrain.mask[left] === 1 && terrain.heights[left] > NO_DATA;
      const rightValid = terrain.mask[right] === 1 && terrain.heights[right] > NO_DATA;
      const upValid = terrain.mask[up] === 1 && terrain.heights[up] > NO_DATA;
      const downValid = terrain.mask[down] === 1 && terrain.heights[down] > NO_DATA;
      const nx = leftValid && rightValid ? -(terrain.heights[right] - terrain.heights[left]) / (2 * stride * grid.stepM) : 0;
      const nz = upValid && downValid ? -(terrain.heights[down] - terrain.heights[up]) / (2 * stride * grid.stepM) : 0;
      const norm = Math.hypot(nx, 1, nz);
      const vertex = addVertex(
        terrainMesh,
        grid.originX + col * grid.stepM,
        terrain.heights[index],
        grid.originZ + row * grid.stepM,
        nx / norm,
        1 / norm,
        nz / norm,
      );
      vertexAt.set(`${ri},${ci}`, vertex);
    }
  }

  for (let ri = 0; ri < rows.length - 1; ri++) {
    for (let ci = 0; ci < columns.length - 1; ci++) {
      const a = vertexAt.get(`${ri},${ci}`);
      const b = vertexAt.get(`${ri},${ci + 1}`);
      const c = vertexAt.get(`${ri + 1},${ci}`);
      const d = vertexAt.get(`${ri + 1},${ci + 1}`);
      if (a === undefined || b === undefined || c === undefined || d === undefined) continue;
      terrainMesh.indices.push(a, c, b, b, c, d);
    }
  }

  const roadsMesh = emptyMesh();
  for (const road of city.features.roads ?? []) {
    for (const line of linePaths(road.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        if (!a || !b) continue;
        const y0 = sampleHeight(terrain, a[0], a[1]);
        const y1 = sampleHeight(terrain, b[0], b[1]);
        if (y0 === null || y1 === null) continue;
        addLineSegment(roadsMesh, [a[0], y0 + 1.8, a[1]], [b[0], y1 + 1.8, b[1]]);
      }
    }
  }

  const buildingsMesh = emptyMesh();
  for (const building of city.features.buildings ?? []) {
    const height = buildingHeightForOverview(building);
    for (const ring of ringPaths(building.geometry)) {
      if (!Array.isArray(ring) || ring.length < 4) continue;
      const points = ring.filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]));
      if (points.length < 4) continue;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const y = sampleHeight(terrain, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        if (y === null) continue;
        addLineSegment(buildingsMesh, [a[0], y + height, a[1]], [b[0], y + height, b[1]]);
      }
    }
  }

  const boundaryMesh = emptyMesh();
  for (const ring of ringPaths(city.boundary)) {
    if (!Array.isArray(ring) || ring.length < 4) continue;
    const points = ring.filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]));
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const y0 = sampleHeight(terrain, a[0], a[1]);
      const y1 = sampleHeight(terrain, b[0], b[1]);
      addLineSegment(
        boundaryMesh,
        [a[0], (y0 ?? 0) + 10, a[1]],
        [b[0], (y1 ?? 0) + 10, b[1]],
      );
    }
  }

  const buildDrapedPolygons = (features, lift) => {
    const mesh = emptyMesh();
    for (const feature of features ?? []) {
      for (const polygon of polygonRings(feature.geometry)) {
        const outer = openRing(polygon?.[0]);
        const holes = (polygon ?? []).slice(1).map(openRing).filter((ring) => ring.length >= 3);
        if (outer.length < 3) continue;
        const contour = outer.map(([x, z]) => new Vector2(x, z));
        const holeContours = holes.map((ring) => ring.map(([x, z]) => new Vector2(x, z)));
        const allPoints = [...outer, ...holes.flat()];
        let faces = [];
        try {
          faces = ShapeUtils.triangulateShape(contour, holeContours);
        } catch {
          continue;
        }
        const heights = allPoints.map((point) => sampleHeight(terrain, point[0], point[1]));
        const center = polygonCentroid(outer);
        const fallbackHeight = sampleHeight(terrain, center[0], center[1]);
        for (const face of faces) {
          const points = face.map((index) => allPoints[index]);
          const ys = face.map((index) => heights[index] ?? fallbackHeight);
          if (ys.some((value) => value === null || value === undefined)) continue;
          let [a, b, d] = points;
          let [ya, yb, yd] = ys;
          const signed = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]);
          // X=east/Z=south reverses the conventional 2D Y winding.
          if (signed > 0) {
            [b, d] = [d, b];
            [yb, yd] = [yd, yb];
          }
          const ids = [
            addVertex(mesh, a[0], ya + lift, a[1], 0, 1, 0),
            addVertex(mesh, b[0], yb + lift, b[1], 0, 1, 0),
            addVertex(mesh, d[0], yd + lift, d[1], 0, 1, 0),
          ];
          mesh.indices.push(ids[0], ids[1], ids[2]);
        }
      }
    }
    return mesh;
  };

  const waterMesh = buildDrapedPolygons(city.features.waterAreas, 0.35);
  const vegetationMesh = buildDrapedPolygons(city.features.vegetation, 0.2);

  const waterwayMesh = emptyMesh();
  for (const feature of city.features.waterways ?? []) {
    for (const line of linePaths(feature.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const y0 = sampleHeight(terrain, a[0], a[1]);
        const y1 = sampleHeight(terrain, b[0], b[1]);
        if (y0 === null || y1 === null) continue;
        addLineSegment(waterwayMesh, [a[0], y0 + 1.1, a[1]], [b[0], y1 + 1.1, b[1]]);
      }
    }
  }

  return {
    terrain: terrainMesh,
    roads: roadsMesh,
    buildings: buildingsMesh,
    boundary: boundaryMesh,
    water: waterMesh,
    vegetation: vegetationMesh,
    waterways: waterwayMesh,
  };
}

function polygonRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(polygonRings);
  return [];
}

function openRing(ring) {
  if (!Array.isArray(ring)) return [];
  const points = ring.map((point) => [Number(point[0]), Number(point[1])]);
  if (
    points.length > 1 &&
    Math.abs(points[0][0] - points[points.length - 1][0]) < 1e-7 &&
    Math.abs(points[0][1] - points[points.length - 1][1]) < 1e-7
  ) {
    points.pop();
  }
  return points.filter((point) => point.every(Number.isFinite));
}

function signedRingArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function polygonCentroid(points) {
  let twiceArea = 0;
  let x = 0;
  let z = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    x += (a[0] + b[0]) * cross;
    z += (a[1] + b[1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-8) {
    return [
      points.reduce((sum, point) => sum + point[0], 0) / points.length,
      points.reduce((sum, point) => sum + point[1], 0) / points.length,
    ];
  }
  return [x / (3 * twiceArea), z / (3 * twiceArea)];
}

function addRoofTriangle(mesh, a, b, c, roofY) {
  // x/east and z/south invert the conventional 2D Y axis: negative XZ
  // signed area is the upward-facing winding in the Three.js world frame.
  const signedArea = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (signedArea > 0) [b, c] = [c, b];
  const ids = [
    addVertex(mesh, a[0], roofY, a[1], 0, 1, 0),
    addVertex(mesh, b[0], roofY, b[1], 0, 1, 0),
    addVertex(mesh, c[0], roofY, c[1], 0, 1, 0),
  ];
  mesh.indices.push(ids[0], ids[1], ids[2]);
}

function addBuildingWall(mesh, a, b, baseY, roofY, normal, orientation) {
  const aBottom = [a[0], baseY, a[1]];
  const aTop = [a[0], roofY, a[1]];
  const bBottom = [b[0], baseY, b[1]];
  const bTop = [b[0], roofY, b[1]];
  const points =
    orientation > 0
      ? [aBottom, aTop, bTop, bBottom]
      : [bBottom, bTop, aTop, aBottom];
  const ids = points.map((point) => addVertex(mesh, ...point, normal[0], 0, normal[1]));
  mesh.indices.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
}

function buildingHeightM(building) {
  const ground = Number(building.groundElevationM);
  const roof = Number(building.roofElevationM);
  const verticalDelta = roof - ground;
  if (
    Number.isFinite(ground) &&
    Number.isFinite(roof) &&
    verticalDelta >= 2.5 &&
    verticalDelta <= 150
  ) {
    return { value: verticalDelta, estimated: false, source: 'roof-ground-delta' };
  }

  const measured = Number(building.heightM);
  if (Number.isFinite(measured) && measured >= 2.5 && measured <= 150) {
    return { value: measured, estimated: false, source: 'height-attribute' };
  }

  const floors = Number(building.floorCount);
  if (Number.isFinite(floors) && floors >= 1 && floors <= 45) {
    return {
      value: Math.max(3, Math.min(135, floors * 3.05)),
      estimated: true,
      source: 'floor-count-estimate',
    };
  }
  return { value: 6, estimated: true, source: 'default-estimate' };
}

/** Bake each building footprint independently; no mask-cell rectangle merging. */
export function buildBuildingTiles(city, terrain, tiles) {
  const statistics = {
    buildingParts: 0,
    measuredHeights: 0,
    estimatedHeights: 0,
    roofTriangles: 0,
    wallTriangles: 0,
    skippedFootprints: 0,
  };

  for (const building of city.features.buildings ?? []) {
    const polygons = polygonRings(building.geometry);
    if (!polygons.length) {
      statistics.skippedFootprints++;
      continue;
    }

    const heightInfo = buildingHeightM(building);
    if (heightInfo.estimated) statistics.estimatedHeights++;
    else statistics.measuredHeights++;

    for (const polygon of polygons) {
      const outer = openRing(polygon?.[0]);
      const holes = (polygon ?? []).slice(1).map(openRing).filter((ring) => ring.length >= 3);
      if (outer.length < 3 || Math.abs(signedRingArea(outer)) < 0.1) {
        statistics.skippedFootprints++;
        continue;
      }

      const [cx, cz] = polygonCentroid(outer);
      const baseY = sampleHeight(terrain, cx, cz);
      if (baseY === null) {
        statistics.skippedFootprints++;
        continue;
      }

      const roofY = baseY + heightInfo.value;
      const tileCoords = tileFor(cx, cz);
      const tile = createTile(tiles, tileCoords[0], tileCoords[1]);
      const mesh = tile.buildings;

      // ShapeUtils/Earcut triangulates concave footprints and courtyard holes.
      const contour = outer.map(([x, z]) => new Vector2(x, z));
      const holeContours = holes.map((ring) => ring.map(([x, z]) => new Vector2(x, z)));
      const allPoints = [...outer, ...holes.flat()];
      let roofFaces = [];
      try {
        roofFaces = ShapeUtils.triangulateShape(contour, holeContours);
      } catch {
        statistics.skippedFootprints++;
        continue;
      }
      for (const face of roofFaces) {
        const a = allPoints[face[0]];
        const b = allPoints[face[1]];
        const c = allPoints[face[2]];
        if (a && b && c) {
          addRoofTriangle(mesh, a, b, c, roofY);
          statistics.roofTriangles++;
        }
      }

      // Outer walls face outward; courtyard walls face into the courtyard.
      [outer, ...holes].forEach((ring, ringIndex) => {
        const area = signedRingArea(ring);
        const orientation =
          ringIndex === 0
            ? area >= 0 ? 1 : -1
            : area <= 0 ? 1 : -1;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const length = Math.hypot(dx, dz);
          if (length < 0.05) continue;
          const normal = [(dz / length) * orientation, (-dx / length) * orientation];
          addBuildingWall(mesh, a, b, baseY, roofY, normal, orientation);
          statistics.wallTriangles += 2;
        }
      });
      tile.buildingFeatures.add(building.id);
      statistics.buildingParts++;
    }
  }
  return statistics;
}

function encodeMesh(mesh, metadata) {
  const positions = new Float32Array(mesh.positions);
  const normals = new Float32Array(mesh.normals);
  const indices = new Uint32Array(mesh.indices);
  const header = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      vertexCount: positions.length / 3,
      indexCount: indices.length,
      ...metadata,
    }),
    'utf8',
  );
  const positionBytes = Buffer.from(positions.buffer);
  const normalBytes = Buffer.from(normals.buffer);
  const indexBytes = Buffer.from(indices.buffer);
  const output = Buffer.alloc(8 + 4 + header.length + positionBytes.length + normalBytes.length + indexBytes.length);
  output.write(MAGIC, 0, 'ascii');
  output.writeUInt32LE(header.length, 8);
  let offset = 12;
  header.copy(output, offset);
  offset += header.length;
  positionBytes.copy(output, offset);
  offset += positionBytes.length;
  normalBytes.copy(output, offset);
  offset += normalBytes.length;
  indexBytes.copy(output, offset);
  return output;
}

async function run() {
  const dataDir = path.resolve(process.cwd(), 'public/data');
  const city = JSON.parse(await fs.readFile(path.join(dataDir, 'annecy-city.json'), 'utf8'));
  const terrain = parseTerrain(await fs.readFile(path.join(dataDir, 'annecy-terrain.bin')));
  const outputDir = path.join(dataDir, 'annecy-tiles');
  const manifestPath = path.join(outputDir, 'manifest.json');
  const forceRefresh = process.env.ANNECY_FETCH_FORCE === '1' || process.env.ANNECY_BAKE_FORCE === '1';

  if (!forceRefresh && city.source?.extractionComplete === true) {
    try {
      const current = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      const requiredOverview = ['terrain', 'roads', 'buildings', 'boundary', 'water', 'vegetation', 'waterways'];
      const overviewComplete = requiredOverview.every((kind) =>
        typeof current.overviewFiles?.[kind] === 'string',
      );
      const assets = [
        ...Object.values(current.overviewFiles ?? {}),
        ...(current.tiles ?? []).flatMap((tile) => Object.values(tile.files ?? {})),
      ];
      let assetsComplete = assets.length > 0;
      for (const file of assets) {
        try {
          await fs.access(path.join(outputDir, file));
        } catch {
          assetsComplete = false;
          break;
        }
      }
      const sameSnapshot =
        current.city?.insee === city.city?.insee &&
        current.citySnapshotRetrievedAt === city.source?.retrievedAt &&
        current.terrainSnapshotRequestedAt === terrain.header.source?.requestedAt &&
        current.terrainStepM === terrain.header.grid.stepM &&
        JSON.stringify(current.frame?.originLambert93) === JSON.stringify(city.frame?.originLambert93);
      const hasMeshes =
        current.schemaVersion >= 2 &&
        current.tiles?.length > 0 &&
        current.quality?.tileCount === current.tiles.length &&
        current.quality?.roadTriangles > 0 &&
        current.quality?.buildingTriangles > 0;
      if (sameSnapshot && overviewComplete && assetsComplete && hasMeshes) {
        console.log(
          'Tuiles 3D locales déjà complètes : ' +
            current.tiles.length +
            ' tuiles et ' +
            assets.length +
            ' fichiers vérifiés.',
        );
        console.log('Aucun re-bake nécessaire. Pour reconstruire après actualisation, définis ANNECY_FETCH_FORCE=1.');
        return;
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn('Maillages locaux existants non réutilisables : ' + error.message);
      }
    }
  }

  await fs.rm(outputDir, { recursive: true, force: true });
  await fs.mkdir(outputDir, { recursive: true });

  const tiles = new Map();
  buildTerrainTiles(terrain, tiles);
  const roadStats = buildRoadTiles(city, terrain, tiles);
  const buildingStats = buildBuildingTiles(city, terrain, tiles);
  const overviewMeshes = buildOverviewMeshes(city, terrain, 50);
  const overviewFiles = {};
  for (const kind of ['terrain', 'roads', 'buildings', 'boundary', 'water', 'vegetation', 'waterways']) {
    const mesh = overviewMeshes[kind];
    if (!mesh.indices.length) continue;
    const file = `${kind}-overview.bin`;
    await fs.writeFile(
      path.join(outputDir, file),
      encodeMesh(mesh, { kind: `${kind}-overview`, overviewStepM: kind === 'terrain' ? 50 : null }),
    );
    overviewFiles[kind] = file;
  }

  const manifest = {
    schemaVersion: 2,
    city: city.city,
    tileSizeM: TILE_SIZE_M,
    frame: city.frame,
    terrainStepM: terrain.header.grid.stepM,
    citySnapshotRetrievedAt: city.source?.retrievedAt ?? null,
    terrainSnapshotRequestedAt: terrain.header.source?.requestedAt ?? null,
    overviewStepM: 50,
    overviewFiles,
    source: 'IGN BD TOPO V3 + IGN RGE ALTI',
    tiles: [],
    roadStats,
    buildingStats,
  };

  let terrainVertices = 0;
  let terrainTriangles = 0;
  let roadVertices = 0;
  let roadTriangles = 0;
  let sidewalkVertices = 0;
  let buildingVertices = 0;
  let buildingTriangles = 0;
  for (const tile of tiles.values()) {
    const key = tileKey(tile.x, tile.z);
    const files = {};
    for (const kind of ['terrain', 'roads', 'sidewalks', 'buildings']) {
      const mesh = tile[kind];
      if (!mesh.indices.length) continue;
      const file = `${kind}-${key}.bin`;
      await fs.writeFile(
        path.join(outputDir, file),
        encodeMesh(mesh, { kind, tile: { x: tile.x, z: tile.z }, tileSizeM: TILE_SIZE_M }),
      );
      files[kind] = file;
      if (kind === 'terrain') {
        terrainVertices += mesh.positions.length / 3;
        terrainTriangles += mesh.indices.length / 3;
      } else if (kind === 'roads') {
        roadVertices += mesh.positions.length / 3;
        roadTriangles += mesh.indices.length / 3;
      } else if (kind === 'sidewalks') {
        sidewalkVertices += mesh.positions.length / 3;
      } else {
        buildingVertices += mesh.positions.length / 3;
        buildingTriangles += mesh.indices.length / 3;
      }
    }
    manifest.tiles.push({
      id: key,
      x: tile.x,
      z: tile.z,
      files,
      roadFeatureCount: tile.roadFeatures.size,
      counts: {
        terrainVertices: tile.terrain.positions.length / 3,
        terrainTriangles: tile.terrain.indices.length / 3,
        roadVertices: tile.roads.positions.length / 3,
        roadTriangles: tile.roads.indices.length / 3,
        sidewalkVertices: tile.sidewalks.positions.length / 3,
        buildingVertices: tile.buildings.positions.length / 3,
        buildingTriangles: tile.buildings.indices.length / 3,
        buildingFeatureCount: tile.buildingFeatures.size,
      },
    });
  }

  manifest.quality = {
    tileCount: manifest.tiles.length,
    terrainVertices,
    terrainTriangles,
    roadVertices,
    roadTriangles,
    sidewalkVertices,
    roadSegments: roadStats.roadSegments,
    sidewalkSegments: roadStats.sidewalkSegments,
    estimatedRoadWidths: roadStats.estimatedWidths,
    buildingVertices,
    buildingTriangles,
    buildingParts: buildingStats.buildingParts,
    measuredBuildingHeights: buildingStats.measuredHeights,
    estimatedBuildingHeights: buildingStats.estimatedHeights,
    skippedBuildingFootprints: buildingStats.skippedFootprints,
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(
    `Tuiles Annecy : ${manifest.tiles.length} ; terrain ${terrainTriangles} triangles ; routes ${roadTriangles} triangles ; bâtiments ${buildingTriangles} triangles (${buildingStats.measuredHeights} hauteurs mesurées, ${buildingStats.estimatedHeights} estimées).`,
  );
  console.log(`Manifest : ${path.join(outputDir, 'manifest.json')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
