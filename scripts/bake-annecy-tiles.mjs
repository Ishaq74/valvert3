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
    // The rendered mesh triangulates each quad a,c,b / b,c,d (diagonal b-c).
    // Interpolate inside that exact triangle: physics and draped objects must
    // not float above the visible ground.
    const tx = fx - c0;
    const tz = fz - r0;
    if (tx + tz <= 1) {
      return values[0] * (1 - tx - tz) + values[1] * tx + values[2] * tz;
    }
    return values[3] * (tx + tz - 1) + values[1] * (1 - tz) + values[2] * (1 - tx);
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

const ROAD_STEP_M = 4;
const ROAD_LIFT_M = 0.18;
const BRIDGE_DECK_M = 0.8;
const UPPER_LEVEL_M = 8;
const TUNNEL_PORTAL_M = 12;

/** Code BD TOPO `position_par_rapport_au_sol` -> explicit road class. */
function roadSurfaceClass(road) {
  const code = String(road.surfacePosition ?? '0');
  if (code === '1') return 'bridge';
  if (code === '-1') return 'tunnel';
  if (code === '2') return 'upper-level';
  return 'ground';
}

function edgeNormal(dirX, dirZ, nx, nz, alongSlope, acrossSlope) {
  const vx = -alongSlope * dirX - acrossSlope * nx;
  const vy = 1;
  const vz = -alongSlope * dirZ - acrossSlope * nz;
  const length = Math.hypot(vx, vy, vz);
  return [vx / length, vy / length, vz / length];
}

/**
 * Rebuild a road as a continuous strip: every polyline is resampled every
 * ROAD_STEP_M, and both pavement edges get their own height sample. The old
 * one-quad-per-segment version left long quads floating over the 10 m DEM.
 */
export function buildRoadTiles(city, terrain, tiles) {
  const statistics = {
    roadSegments: 0,
    sidewalkSegments: 0,
    estimatedWidths: 0,
    maxSegmentLengthM: 0,
    bridgeSegments: 0,
    tunnelPortals: 0,
    upperLevelSegments: 0,
    railingSegments: 0,
  };

  for (const road of city.features.roads ?? []) {
    const width = roadWidth(road);
    const suppliedWidth = Number(road.widthM);
    if (!Number.isFinite(suppliedWidth) || suppliedWidth <= 0) statistics.estimatedWidths++;
    const half = width / 2;
    const isUrban = road.urban === true;
    const sidewalkWidth = isUrban ? 1.5 : 0;
    const surfaceClass = roadSurfaceClass(road);

    for (const line of linePaths(road.geometry)) {
      if (line.length < 2) continue;
      const lengths = [];
      let totalLength = 0;
      for (let i = 1; i < line.length; i++) {
        const length = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        lengths.push(length);
        totalLength += length;
      }
      if (totalLength < 0.1) continue;
      const deckStart = sampleHeight(terrain, line[0][0], line[0][1]) ?? 0;
      const deckEnd = sampleHeight(terrain, line.at(-1)[0], line.at(-1)[1]) ?? deckStart;
      let travelled = 0;

      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const length = lengths[i - 1];
        if (length < 0.1) continue;
        const dirX = (b[0] - a[0]) / length;
        const dirZ = (b[1] - a[1]) / length;
        const nx = -dirZ;
        const nz = dirX;
        const steps = Math.max(1, Math.ceil(length / ROAD_STEP_M));
        const stepLength = length / steps;
        const pad = half + sidewalkWidth + 2;
        const minTileX = Math.floor((Math.min(a[0], b[0]) - pad) / TILE_SIZE_M);
        const maxTileX = Math.floor((Math.max(a[0], b[0]) + pad) / TILE_SIZE_M);
        const minTileZ = Math.floor((Math.min(a[1], b[1]) - pad) / TILE_SIZE_M);
        const maxTileZ = Math.floor((Math.max(a[1], b[1]) + pad) / TILE_SIZE_M);

        const crossSection = (point, distance) => {
          const centerY = sampleHeight(terrain, point[0], point[1]);
          let leftY = sampleHeight(terrain, point[0] + nx * half, point[1] + nz * half);
          let rightY = sampleHeight(terrain, point[0] - nx * half, point[1] - nz * half);
          if (leftY === null) leftY = centerY;
          if (rightY === null) rightY = centerY;
          if (centerY === null) return null;
          const fraction = totalLength > 0 ? distance / totalLength : 0;
          let base = centerY;
          if (surfaceClass === 'bridge') {
            base = deckStart + (deckEnd - deckStart) * fraction + BRIDGE_DECK_M;
            leftY = base;
            rightY = base;
          } else if (surfaceClass === 'upper-level') {
            base = centerY + UPPER_LEVEL_M;
            leftY = base;
            rightY = base;
          }
          return { centerY, leftY, rightY, base };
        };

        for (let step = 0; step < steps; step++) {
          const d0 = travelled + step * stepLength;
          const d1 = d0 + stepLength;
          if (surfaceClass === 'tunnel' && d0 > TUNNEL_PORTAL_M && d1 < totalLength - TUNNEL_PORTAL_M) continue;
          const p = [a[0] + dirX * stepLength * step, a[1] + dirZ * stepLength * step];
          const q = [p[0] + dirX * stepLength, p[1] + dirZ * stepLength];
          const cp = crossSection(p, d0);
          const cq = crossSection(q, d1);
          if (!cp || !cq) continue;
          statistics.maxSegmentLengthM = Math.max(statistics.maxSegmentLengthM, stepLength);
          const alongSlope = (cq.base - cp.base) / stepLength;
          const acrossP = (cp.rightY - cp.leftY) / (2 * half);
          const acrossQ = (cq.rightY - cq.leftY) / (2 * half);
          const np = edgeNormal(dirX, dirZ, nx, nz, alongSlope, acrossP);
          const nq = edgeNormal(dirX, dirZ, nx, nz, alongSlope, acrossQ);
          const asphalt = [
            [p[0] + nx * half, cp.leftY + ROAD_LIFT_M, p[1] + nz * half, ...np],
            [p[0] - nx * half, cp.rightY + ROAD_LIFT_M, p[1] - nz * half, ...np],
            [q[0] + nx * half, cq.leftY + ROAD_LIFT_M, q[1] + nz * half, ...nq],
            [q[0] - nx * half, cq.rightY + ROAD_LIFT_M, q[1] - nz * half, ...nq],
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
                statistics.roadSegments++;
                if (surfaceClass === 'bridge') statistics.bridgeSegments++;
                if (surfaceClass === 'tunnel') statistics.tunnelPortals++;
                if (surfaceClass === 'upper-level') statistics.upperLevelSegments++;
              }

              if (surfaceClass === 'bridge' || surfaceClass === 'upper-level') {
                // Thin double-sided guard rails on both deck edges.
                for (const side of [-1, 1]) {
                  const rail = [
                    [p[0] + nx * half * side, cp.base + ROAD_LIFT_M, p[1] + nz * half * side, 0, 1, 0],
                    [p[0] + nx * half * side, cp.base + ROAD_LIFT_M + 0.65, p[1] + nz * half * side, 0, 1, 0],
                    [q[0] + nx * half * side, cq.base + ROAD_LIFT_M, q[1] + nz * half * side, 0, 1, 0],
                    [q[0] + nx * half * side, cq.base + ROAD_LIFT_M + 0.65, q[1] + nz * half * side, 0, 1, 0],
                  ];
                  if (addQuadClippedToTile(tile.roads, rail, tileBounds)) {
                    addQuadClippedToTile(tile.roads, [rail[0], rail[2], rail[1], rail[3]], tileBounds);
                    statistics.railingSegments++;
                  }
                }
              }

              if (isUrban) {
                for (const side of [-1, 1]) {
                  const inner = half;
                  const outer = half + sidewalkWidth;
                  const pavement = [
                    [p[0] + nx * inner * side, cp.centerY + ROAD_LIFT_M + 0.025, p[1] + nz * inner * side, 0, 1, 0],
                    [p[0] + nx * outer * side, cp.centerY + ROAD_LIFT_M, p[1] + nz * outer * side, 0, 1, 0],
                    [q[0] + nx * inner * side, cq.centerY + ROAD_LIFT_M + 0.025, q[1] + nz * inner * side, 0, 1, 0],
                    [q[0] + nx * outer * side, cq.centerY + ROAD_LIFT_M, q[1] + nz * outer * side, 0, 1, 0],
                  ];
                  // The +normal side has the opposite XZ winding; flip its
                  // triangles so both sidewalks face upward in the world frame.
                  if (addQuadClippedToTile(tile.sidewalks, pavement, tileBounds, side > 0)) {
                    statistics.sidewalkSegments++;
                  }
                }
              }
            }
          }
        }
        travelled += length;
      }
    }
  }
  return statistics;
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

  const LAKE_LEVEL_M = 447;
  const MAX_SURFACE_EDGE_M = 25;

  const edgeDistance = (edge) => Math.hypot(edge[1][0] - edge[0][0], edge[1][1] - edge[0][1]);
  const longestOf = (a, b, c) => Math.max(edgeDistance([a, b]), edgeDistance([b, c]), edgeDistance([c, a]));

  /** Subdivide a triangle until no edge spans more than 25 m, sampling the height at new points. */
  const pushSurfaceTriangle = (mesh, a, b, c, flatLevel, lift) => {
    const split = ([a0, b0, c0], depth) => {
      if (depth < 5 && longestOf(a0, b0, c0) > MAX_SURFACE_EDGE_M) {
        const edges = [[a0, b0], [b0, c0], [c0, a0]];
        const [u, v] = edges.reduce((best, edge) => (edgeDistance(edge) > edgeDistance(best) ? edge : best));
        const mid = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
        split([a0, b0, mid], depth + 1);
        split([b0, c0, mid], depth + 1);
        split([c0, a0, mid], depth + 1);
        return;
      }
      const ys = [a0, b0, c0].map((point) => flatLevel ?? ((sampleHeight(terrain, point[0], point[1]) ?? 0) + lift));
      let [ta, tb, tc] = [a0, b0, c0];
      let [ya, yb, yc] = ys;
      const signed = (tb[0] - ta[0]) * (tc[1] - ta[1]) - (tc[0] - ta[0]) * (tb[1] - ta[1]);
      // X=east/Z=south reverses the conventional 2D Y axis.
      if (signed > 0) {
        [tb, tc] = [tc, tb];
        [yb, yc] = [yc, yb];
      }
      const ids = [
        addVertex(mesh, ta[0], ya, ta[1], 0, 1, 0),
        addVertex(mesh, tb[0], yb, tb[1], 0, 1, 0),
        addVertex(mesh, tc[0], yc, tc[1], 0, 1, 0),
      ];
      mesh.indices.push(ids[0], ids[1], ids[2]);
    };
    split([a, b, c], 0);
  };

  const buildDrapedPolygons = (features, lift, horizontalLakes = false) => {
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
        const area = Math.abs(signedRingArea(outer));
        const flatLevel = horizontalLakes && area > 1_000_000 ? LAKE_LEVEL_M : null;
        for (const face of faces) {
          const a = allPoints[face[0]];
          const b = allPoints[face[1]];
          const c = allPoints[face[2]];
          if (a && b && c) pushSurfaceTriangle(mesh, a, b, c, flatLevel, lift);
        }
      }
    }
    return mesh;
  };

  const waterMesh = buildDrapedPolygons(city.features.waterAreas, 0.12, true);
  const vegetationMesh = buildDrapedPolygons(city.features.vegetation, 0.2, false);

  const waterwayMesh = emptyMesh();
  for (const feature of city.features.waterways ?? []) {
    for (const line of linePaths(feature.geometry)) {
      if (line.length < 2) continue;
      const heights = line.map((point) => sampleHeight(terrain, point[0], point[1]));
      if (heights.some((value) => value === null)) continue;
      // BD TOPO gives no flow direction: orient the profile from the higher
      // to the lower end, then clamp every step to be non-increasing.
      const forward = heights[0] >= heights.at(-1);
      const path = forward ? line : [...line].reverse();
      const levels = (forward ? heights : [...heights].reverse()).map((value) => value + 0.12);
      for (let i = 1; i < path.length; i++) {
        if (levels[i] > levels[i - 1]) levels[i] = levels[i - 1] - 0.01;
        addLineSegment(
          waterwayMesh,
          [path[i - 1][0], levels[i - 1], path[i - 1][1]],
          [path[i][0], levels[i], path[i][1]],
        );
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

function addRoofTriangle(mesh, a, b, c, ya, yb, yc) {
  // x/east and z/south invert the conventional 2D Y axis: negative XZ
  // signed area is the upward-facing winding in the Three.js world frame.
  const signedArea = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (signedArea > 0) {
    [b, c] = [c, b];
    [yb, yc] = [yc, yb];
  }
  const abx = b[0] - a[0], abz = b[1] - a[1], aby = yb - ya;
  const acx = c[0] - a[0], acz = c[1] - a[1], acy = yc - ya;
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz) || 1;
  const ids = [
    addVertex(mesh, a[0], ya, a[1], nx / length, ny / length, nz / length),
    addVertex(mesh, b[0], yb, b[1], nx / length, ny / length, nz / length),
    addVertex(mesh, c[0], yc, c[1], nx / length, ny / length, nz / length),
  ];
  mesh.indices.push(ids[0], ids[1], ids[2]);
}

function addBuildingWall(mesh, a, b, baseY, topA, topB, normal, orientation) {
  const aBottom = [a[0], baseY, a[1]];
  const aTop = [a[0], topA, a[1]];
  const bBottom = [b[0], baseY, b[1]];
  const bTop = [b[0], topB, b[1]];
  const points =
    orientation > 0
      ? [aBottom, aTop, bTop, bBottom]
      : [bBottom, bTop, aTop, aBottom];
  const ids = points.map((point) => addVertex(mesh, ...point, normal[0], 0, normal[1]));
  mesh.indices.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
}

/** Two-pane roof along the long axis for narrow footprints; flat otherwise. */
function roofHeights(points, roofY, height) {
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanZ = Math.max(...zs) - Math.min(...zs);
  const longX = spanX >= spanZ;
  const along = longX ? 1 : 0;
  const short = longX ? spanZ : spanX;
  if (short < 10 || Math.max(spanX, spanZ) < 16 || height < 3) {
    return points.map(() => roofY);
  }
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cz = (Math.max(...zs) + Math.min(...zs)) / 2;
  const slope = 0.35;
  const ridgeY = roofY + slope * (short / 2);
  return points.map((point) => {
    const distance = longX ? Math.abs(point[1] - cz) : Math.abs(point[0] - cx);
    return ridgeY - slope * distance;
  });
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
      // The base follows the lowest terrain point under the whole footprint,
      // not the centroid: a single-point base leaves the downhill wall floating.
      const outline = [...outer, ...holes.flat()];
      const ground = outline.map((point) => sampleHeight(terrain, point[0], point[1]));
      if (ground.some((value) => value === null)) {
        statistics.skippedFootprints++;
        continue;
      }
      const baseY = Math.min(...ground) - 0.5;
      const roofY = baseY + heightInfo.value;
      const tileCoords = tileFor(cx, cz);
      const tile = createTile(tiles, tileCoords[0], tileCoords[1]);
      const mesh = tile.buildings;

      // ShapeUtils/Earcut triangulates concave footprints and courtyard holes.
      const contour = outer.map(([x, z]) => new Vector2(x, z));
      const holeContours = holes.map((ring) => ring.map(([x, z]) => new Vector2(x, z)));
      const allPoints = outline;
      let roofFaces = [];
      try {
        roofFaces = ShapeUtils.triangulateShape(contour, holeContours);
      } catch {
        statistics.skippedFootprints++;
        continue;
      }
      const roofLevel = roofHeights(allPoints, roofY, heightInfo.value);
      for (const face of roofFaces) {
        const a = allPoints[face[0]];
        const b = allPoints[face[1]];
        const c = allPoints[face[2]];
        if (a && b && c) {
          addRoofTriangle(mesh, a, b, c, roofLevel[face[0]], roofLevel[face[1]], roofLevel[face[2]]);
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
          const pointIndex = (point) => allPoints.findIndex((p) => p[0] === point[0] && p[1] === point[1]);
          const topA = roofLevel[pointIndex(a)] ?? roofY;
          const topB = roofLevel[pointIndex(b)] ?? roofY;
          addBuildingWall(mesh, a, b, baseY, topA, topB, normal, orientation);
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
