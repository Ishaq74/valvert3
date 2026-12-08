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
import crypto from 'node:crypto';
import { ShapeUtils, Vector2 } from 'three';
import { pathToFileURL } from 'node:url';
import { COVERAGE_SUMMITS, DEFERRED_SUMMITS, FAR_PLANE_M } from '../src/engine/annecyCoverage.mjs';
import { createTerrainColorIndex } from '../src/engine/terrainColors.mjs';
import { roadSurfaceClass } from '../src/engine/roadSurface.mjs';

/** Structure des fichiers générés ; indépendante de la logique de production. */
export const SCHEMA_VERSION = 2;
/** Logique de production : à incrémenter quand le rendu des tuiles change. */
export const BAKE_VERSION = 3;
const GENERATOR_FILES = [
  'scripts/bake-annecy-tiles.mjs',
  'src/engine/altitude.ts',
  'src/engine/annecyCoverage.mjs',
  'src/engine/terrainColors.mjs',
  'src/engine/roadSurface.mjs',
];

const TILE_SIZE_M = 500;
const MAGIC = 'VVTILE01';
const NO_DATA = -99999;

const altitudeRejections = { count: 0 };
export function getAltitudeRejectionCount() {
  return altitudeRejections.count;
}
function rejectMissingAltitude() {
  altitudeRejections.count++;
  if (altitudeRejections.count <= 5) {
    console.warn('[Annecy] altitude absente dans le MNT : géométrie ignorée au bake.');
  }
}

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
  const inside = (point) => (keepGreater ? point[axis] >= boundary - 1e-8 : point[axis] <= boundary + 1e-8);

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
  ].map((triangle) => (flipWinding ? [triangle[0], triangle[2], triangle[1]] : triangle));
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

/** Ruban vertical découpé en XZ : les parapets et portails ont une surface 3D, pas une projection nulle. */
function addVerticalRibbon(mesh, a2, b2, bottomA, topA, bottomB, topB, normal, bounds) {
  const clipped = clipSegment(a2, b2, bounds);
  if (!clipped) return false;
  const [ca, cb] = clipped;
  const length = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) || 1;
  const t0 = Math.hypot(ca[0] - a2[0], ca[1] - a2[1]) / length;
  const t1 = Math.hypot(cb[0] - a2[0], cb[1] - a2[1]) / length;
  const lerp = (from, to, t) => from + (to - from) * t;
  const points = [
    [ca[0], lerp(bottomA, bottomB, t0), ca[1]],
    [ca[0], lerp(topA, topB, t0), ca[1]],
    [cb[0], lerp(bottomA, bottomB, t1), cb[1]],
    [cb[0], lerp(topA, topB, t1), cb[1]],
  ];
  const front = points.map((point) => addVertex(mesh, point[0], point[1], point[2], normal[0], 0, normal[1]));
  mesh.indices.push(front[0], front[2], front[1], front[1], front[2], front[3]);
  const back = points.map((point) => addVertex(mesh, point[0], point[1], point[2], -normal[0], 0, -normal[1]));
  mesh.indices.push(back[0], back[1], back[2], back[1], back[3], back[2]);
  return true;
}

function addPier(mesh, x, z, bottomY, topY, bounds, radius = 0.6) {
  const along = addVerticalRibbon(mesh, [x - radius, z], [x + radius, z], bottomY, topY, bottomY, topY, [0, 1], bounds);
  const across = addVerticalRibbon(
    mesh,
    [x, z - radius],
    [x, z + radius],
    bottomY,
    topY,
    bottomY,
    topY,
    [1, 0],
    bounds,
  );
  return along && across;
}

export function clipSegment(a, b, bounds) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [a[0] - bounds.minX, bounds.maxX - a[0], a[1] - bounds.minZ, bounds.maxZ - a[1]];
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
  // NoData : aucun triangle n'est rendu à cet endroit, donc aucune altitude
  // empruntée à une cellule voisine. Le géomètre doit refuser la pose.
  if (!values.every(Number.isFinite)) return null;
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

export function emptyMesh() {
  return { positions: [], normals: [], indices: [] };
}

export function roadWidth(road) {
  const nature = String(road.nature ?? '').toLowerCase();
  // widthM décrit l'arc livré (souvent 3 m), pas la largeur de la chaussée circulaire.
  if (nature.includes('rond-point')) return 8;
  const supplied = Number(road.widthM);
  if (Number.isFinite(supplied) && supplied > 0) return Math.max(1.2, Math.min(36, supplied));
  if (nature.includes('autoroutier')) return 16;
  if (nature.includes('2 chaussées')) return 13;
  if (nature.includes('1 chaussée')) return 6.5;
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
      groundSidewalkVertices: [],
      groundRoadVertices: [],
      railVertices: [],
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
const LAKE_LEVEL_M = 447;
const MAX_SURFACE_EDGE_M = 25;
const MAX_SURFACE_SPLIT_DEPTH = 2;

/** Constantes qui changent la géométrie produite : toute modification invalide le cache. */
export const BAKE_CONSTANTS = {
  TILE_SIZE_M,
  ROAD_STEP_M,
  ROAD_LIFT_M,
  BRIDGE_DECK_M,
  UPPER_LEVEL_M,
  TUNNEL_PORTAL_M,
  LAKE_LEVEL_M,
  MAX_SURFACE_EDGE_M,
  MAX_SURFACE_SPLIT_DEPTH,
};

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
    junctionSegments: 0,
    bridgePiers: 0,
    deckEdgeTriangles: 0,
    tunnelPortalFrames: 0,
  };

  // Un rond-point est livré en arcs courts : les regrouper en une couronne
  // pleine évite les traits laissés par les extrémités des bandes de chaussée.
  const roundaboutDiscs = [];
  for (const road of city.features.roads ?? []) {
    if (!/rond[\s-]?point/i.test(String(road.nature ?? ''))) continue;
    for (const point of linePaths(road.geometry).flat()) {
      const existing = roundaboutDiscs.find((disc) => Math.hypot(disc.x - point[0], disc.z - point[1]) < 18);
      if (existing) existing.points.push(point);
      else roundaboutDiscs.push({ x: point[0], z: point[1], points: [point], radius: 0 });
    }
  }
  const recomputeDisc = (disc) => {
    disc.x = disc.points.reduce((sum, point) => sum + point[0], 0) / disc.points.length;
    disc.z = disc.points.reduce((sum, point) => sum + point[1], 0) / disc.points.length;
    disc.radius = Math.max(...disc.points.map((point) => Math.hypot(point[0] - disc.x, point[1] - disc.z))) + 2;
  };
  roundaboutDiscs.forEach(recomputeDisc);
  let mergedDiscs = true;
  while (mergedDiscs) {
    mergedDiscs = false;
    outer: for (let i = 0; i < roundaboutDiscs.length; i++) {
      for (let j = i + 1; j < roundaboutDiscs.length; j++) {
        const first = roundaboutDiscs[i],
          second = roundaboutDiscs[j];
        if (Math.hypot(first.x - second.x, first.z - second.z) >= (first.radius + second.radius) * 0.6) continue;
        first.points.push(...second.points);
        recomputeDisc(first);
        roundaboutDiscs.splice(j, 1);
        mergedDiscs = true;
        break outer;
      }
    }
  }

  const roadLines = [];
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
      roadLines.push({ width, line });
      const lengths = [];
      let totalLength = 0;
      for (let i = 1; i < line.length; i++) {
        const length = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        lengths.push(length);
        totalLength += length;
      }
      if (totalLength < 0.1) continue;
      const deckStart = sampleHeight(terrain, line[0][0], line[0][1]);
      const deckEnd = sampleHeight(terrain, line.at(-1)[0], line.at(-1)[1]);
      if (deckStart === null || deckEnd === null) {
        rejectMissingAltitude();
        continue;
      }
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
          if (centerY === null) return null;
          const offsetY = (offset) => sampleHeight(terrain, point[0] + nx * offset, point[1] + nz * offset);
          const fraction = totalLength > 0 ? distance / totalLength : 0;
          let base = centerY;
          if (surfaceClass === 'bridge') base = deckStart + (deckEnd - deckStart) * fraction + BRIDGE_DECK_M;
          else if (surfaceClass === 'tunnel') base = deckStart + (deckEnd - deckStart) * fraction;
          else if (surfaceClass === 'upper-level') base = centerY + UPPER_LEVEL_M;

          // Les tabliers ne sont pas drapés : leurs bords suivent le deck.
          if (surfaceClass !== 'ground') {
            const deck = {
              leftSidewalkInner: base,
              leftSidewalkOuter: base,
              rightSidewalkInner: base,
              rightSidewalkOuter: base,
            };
            return { centerY, leftY: base, rightY: base, base, ...deck, rawSidewalk: null };
          }

          // Chaque bord est échantillonné sous sa propre position. Une absence
          // est refusée, jamais remplacée par l'altitude de l'axe.
          const leftY = offsetY(half);
          const rightY = offsetY(-half);
          const leftSidewalkInner = offsetY(half);
          const leftSidewalkOuter = offsetY(half + sidewalkWidth);
          const rightSidewalkInner = offsetY(-half);
          const rightSidewalkOuter = offsetY(-half - sidewalkWidth);
          if (
            [leftY, rightY, leftSidewalkInner, leftSidewalkOuter, rightSidewalkInner, rightSidewalkOuter].some(
              (value) => value === null,
            )
          )
            return null;
          return {
            centerY,
            leftY,
            rightY,
            base,
            leftSidewalkInner,
            leftSidewalkOuter,
            rightSidewalkInner,
            rightSidewalkOuter,
            rawSidewalk: { leftSidewalkInner, leftSidewalkOuter, rightSidewalkInner, rightSidewalkOuter },
          };
        };
        let nextPierAt = 40;
        const SIDEWALK_EDGES = ['leftSidewalkInner', 'leftSidewalkOuter', 'rightSidewalkInner', 'rightSidewalkOuter'];
        let previousSidewalk = null;
        const limitStep = (current, previous) => {
          if (!previous) return;
          for (const key of SIDEWALK_EDGES) {
            const delta = current[key] - previous[key];
            if (Math.abs(delta) > 0.3) current[key] = previous[key] + Math.sign(delta) * 0.3;
            const floor = current.rawSidewalk?.[key];
            if (floor !== undefined && floor !== null) current[key] = Math.max(current[key], floor);
          }
        };

        for (let step = 0; step < steps; step++) {
          const d0 = travelled + step * stepLength;
          const d1 = d0 + stepLength;
          if (surfaceClass === 'tunnel' && d0 > TUNNEL_PORTAL_M && d1 < totalLength - TUNNEL_PORTAL_M) continue;
          const p = [a[0] + dirX * stepLength * step, a[1] + dirZ * stepLength * step];
          const q = [p[0] + dirX * stepLength, p[1] + dirZ * stepLength];
          const cp = crossSection(p, d0);
          const cq = crossSection(q, d1);
          if (cp && cq) {
            limitStep(cp, previousSidewalk);
            limitStep(cq, cp);
            previousSidewalk = cq;
          }
          if (!cp || !cq) {
            rejectMissingAltitude();
            continue;
          }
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
              const firstRoadVertex = tile.roads.positions.length / 3;
              if (addQuadClippedToTile(tile.roads, asphalt, tileBounds)) {
                if (surfaceClass === 'ground') {
                  const count = tile.roads.positions.length / 3;
                  for (let vertex = firstRoadVertex; vertex < count; vertex++) tile.groundRoadVertices.push(vertex);
                }
                tile.roadFeatures.add(road.id);
                statistics.roadSegments++;
                if (surfaceClass === 'bridge') statistics.bridgeSegments++;
                if (surfaceClass === 'tunnel') statistics.tunnelPortals++;
                if (surfaceClass === 'upper-level') statistics.upperLevelSegments++;
              }

              if (surfaceClass === 'bridge' || surfaceClass === 'upper-level') {
                // Garde-corps et épaisseur du tablier : rubans verticaux, jamais
                // envoyés au clipper XZ qui les réduisait à une aire nulle.
                for (const side of [-1, 1]) {
                  const edgeP = [p[0] + nx * half * side, p[1] + nz * half * side];
                  const edgeQ = [q[0] + nx * half * side, q[1] + nz * half * side];
                  const normal = [nx * side, nz * side];
                  const firstRailVertex = tile.roads.positions.length / 3;
                  if (
                    addVerticalRibbon(
                      tile.roads,
                      edgeP,
                      edgeQ,
                      cp.base + ROAD_LIFT_M,
                      cp.base + ROAD_LIFT_M + 0.65,
                      cq.base + ROAD_LIFT_M,
                      cq.base + ROAD_LIFT_M + 0.65,
                      normal,
                      tileBounds,
                    )
                  ) {
                    const count = tile.roads.positions.length / 3;
                    for (let vertex = firstRailVertex; vertex < count; vertex++) tile.railVertices.push(vertex);
                    statistics.railingSegments++;
                  }
                  if (
                    addVerticalRibbon(
                      tile.roads,
                      edgeP,
                      edgeQ,
                      cp.base - 0.35,
                      cp.base + ROAD_LIFT_M,
                      cq.base - 0.35,
                      cq.base + ROAD_LIFT_M,
                      normal,
                      tileBounds,
                    )
                  )
                    statistics.deckEdgeTriangles++;
                }
              }

              if (surfaceClass === 'bridge' && d0 >= nextPierAt && d1 < totalLength - 10) {
                nextPierAt += 40;
                const midX = p[0] + (dirX * stepLength) / 2;
                const midZ = p[1] + (dirZ * stepLength) / 2;
                for (const side of [-1, 1]) {
                  const x = midX + nx * half * side,
                    z = midZ + nz * half * side;
                  const ground = sampleHeight(terrain, x, z);
                  if (ground === null) continue;
                  const bottom = Math.min(ground, cp.base - 0.35);
                  if (addPier(tile.roads, x, z, bottom, cp.base - 0.35, tileBounds)) statistics.bridgePiers++;
                }
              }

              if (surfaceClass === 'tunnel' && (step === 0 || step === steps - 1)) {
                // Portail à chaque entrée : encadrement vertical traversant la chaussée.
                const atStart = step === 0;
                const portalPoint = atStart ? p : q;
                const portalBase = atStart ? cp.base : cq.base;
                const a2 = [portalPoint[0] + nx * half, portalPoint[1] + nz * half];
                const b2 = [portalPoint[0] - nx * half, portalPoint[1] - nz * half];
                if (
                  addVerticalRibbon(
                    tile.roads,
                    a2,
                    b2,
                    portalBase,
                    portalBase + 4,
                    portalBase,
                    portalBase + 4,
                    [dirX, dirZ],
                    tileBounds,
                  )
                )
                  statistics.tunnelPortalFrames++;
              }

              if (isUrban) {
                for (const side of [-1, 1]) {
                  const inner = half;
                  const outer = half + sidewalkWidth;
                  const keyInner = side > 0 ? 'leftSidewalkInner' : 'rightSidewalkInner';
                  const keyOuter = side > 0 ? 'leftSidewalkOuter' : 'rightSidewalkOuter';
                  const pavement = [
                    [p[0] + nx * inner * side, cp[keyInner] + ROAD_LIFT_M + 0.025, p[1] + nz * inner * side, 0, 1, 0],
                    [p[0] + nx * outer * side, cp[keyOuter] + ROAD_LIFT_M, p[1] + nz * outer * side, 0, 1, 0],
                    [q[0] + nx * inner * side, cq[keyInner] + ROAD_LIFT_M + 0.025, q[1] + nz * inner * side, 0, 1, 0],
                    [q[0] + nx * outer * side, cq[keyOuter] + ROAD_LIFT_M, q[1] + nz * outer * side, 0, 1, 0],
                  ];
                  // The +normal side has the opposite XZ winding; flip its
                  // triangles so both sidewalks face upward in the world frame.
                  const firstVertex = tile.sidewalks.positions.length / 3;
                  if (addQuadClippedToTile(tile.sidewalks, pavement, tileBounds, side > 0)) {
                    statistics.sidewalkSegments++;
                    if (surfaceClass === 'ground') {
                      const vertexCount = tile.sidewalks.positions.length / 3;
                      for (let vertex = firstVertex; vertex < vertexCount; vertex++) {
                        tile.groundSidewalkVertices.push(vertex);
                      }
                    }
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
  // Les axes se croisent entre sections : un patch au carrefour évite le trou
  // entre deux bandes de chaussée, sans toucher au MNT source.
  const junctionKeys = new Set();
  for (let i = 0; i < roadLines.length; i++) {
    for (let j = i + 1; j < roadLines.length; j++) {
      const first = roadLines[i],
        second = roadLines[j];
      for (let a = 1; a < first.line.length; a++) {
        for (let b = 1; b < second.line.length; b++) {
          const point = segmentIntersection(first.line[a - 1], first.line[a], second.line[b - 1], second.line[b]);
          if (!point) continue;
          const key = `${Math.round(point[0] * 100)}:${Math.round(point[1] * 100)}`;
          if (junctionKeys.has(key)) continue;
          junctionKeys.add(key);
          const ground = sampleHeight(terrain, point[0], point[1]);
          if (ground === null) continue;
          // Un léger débord couvre les interstices entre bandes et trottoirs
          // aux carrefours, sans élargir la chaussée visible.
          const half = Math.max(first.width, second.width) / 2 + 1.5;
          const y = ground + ROAD_LIFT_M;
          const [tx, tz] = tileFor(point[0], point[1]);
          const tile = createTile(tiles, tx, tz);
          addRoofTriangle(
            tile.roads,
            [point[0] - half, point[1] - half],
            [point[0] + half, point[1] - half],
            [point[0] - half, point[1] + half],
            y,
            y,
            y,
          );
          addRoofTriangle(
            tile.roads,
            [point[0] + half, point[1] - half],
            [point[0] + half, point[1] + half],
            [point[0] - half, point[1] + half],
            y,
            y,
            y,
          );
          statistics.junctionSegments++;
        }
      }
    }
  }

  for (const disc of roundaboutDiscs) {
    if (disc.points.length < 3 || !Number.isFinite(disc.radius) || disc.radius <= 0) continue;
    const ground = sampleHeight(terrain, disc.x, disc.z);
    if (ground === null) continue;
    const [tx, tz] = tileFor(disc.x, disc.z);
    const tile = createTile(tiles, tx, tz);
    const y = ground + ROAD_LIFT_M + 0.02;
    const segments = Math.max(16, Math.ceil((disc.radius * 2) / 3));
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const next = ((i + 1) / segments) * Math.PI * 2;
      const a = [disc.x + Math.cos(angle) * disc.radius, disc.z + Math.sin(angle) * disc.radius];
      const b = [disc.x + Math.cos(next) * disc.radius, disc.z + Math.sin(next) * disc.radius];
      addRoofTriangle(
        tile.roads,
        [disc.x, disc.z],
        a,
        b,
        y,
        (sampleHeight(terrain, a[0], a[1]) ?? ground) + ROAD_LIFT_M + 0.02,
        (sampleHeight(terrain, b[0], b[1]) ?? ground) + ROAD_LIFT_M + 0.02,
      );
      statistics.junctionSegments++;
    }
  }

  statistics.groundSidewalkVerticesAligned = alignGroundSidewalks(tiles, terrain);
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
  const boundaryRings = polygonRings(city.boundary).map((polygon) => polygon.map(openRing));
  const boundaryPoints = boundaryRings.flat(2);
  const communeBounds = {
    minX: Math.min(...boundaryPoints.map((point) => point[0])),
    maxX: Math.max(...boundaryPoints.map((point) => point[0])),
    minZ: Math.min(...boundaryPoints.map((point) => point[1])),
    maxZ: Math.max(...boundaryPoints.map((point) => point[1])),
  };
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
      const nx =
        leftValid && rightValid ? -(terrain.heights[right] - terrain.heights[left]) / (2 * stride * grid.stepM) : 0;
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
      const points = ring.filter(
        (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]),
      );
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
    const points = ring.filter(
      (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]),
    );
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const y0 = sampleHeight(terrain, a[0], a[1]);
      const y1 = sampleHeight(terrain, b[0], b[1]);
      if (y0 === null || y1 === null) {
        rejectMissingAltitude();
        continue;
      }
      addLineSegment(boundaryMesh, [a[0], y0 + 10, a[1]], [b[0], y1 + 10, b[1]]);
    }
  }

  const edgeDistance = (edge) => Math.hypot(edge[1][0] - edge[0][0], edge[1][1] - edge[0][1]);
  const longestOf = (a, b, c) => Math.max(edgeDistance([a, b]), edgeDistance([b, c]), edgeDistance([c, a]));

  /** Subdivide a triangle until no edge spans more than 25 m, sampling the height at new points. */
  const pushSurfaceTriangle = (mesh, a, b, c, flatLevel, lift) => {
    const split = ([a0, b0, c0], depth) => {
      if (depth < MAX_SURFACE_SPLIT_DEPTH && longestOf(a0, b0, c0) > MAX_SURFACE_EDGE_M) {
        const edges = [
          [a0, b0],
          [b0, c0],
          [c0, a0],
        ];
        const [u, v] = edges.reduce((best, edge) => (edgeDistance(edge) > edgeDistance(best) ? edge : best));
        const mid = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
        split([a0, b0, mid], depth + 1);
        split([b0, c0, mid], depth + 1);
        split([c0, a0, mid], depth + 1);
        return;
      }
      // Aucune surface détaillée hors de la limite communale : les sommets
      // extérieurs sont ramenés sur le bord, les triangles entièrement dehors
      // sont écartés.
      const centroid = [(a0[0] + b0[0] + c0[0]) / 3, (a0[1] + b0[1] + c0[1]) / 3];
      if (!insideCommune(centroid, boundaryRings)) return;
      const clamped = [a0, b0, c0].map((point) =>
        insideCommune(point, boundaryRings) ? point : clipSegmentToCommune(point, centroid, boundaryRings)?.[0],
      );
      if (clamped.some((point) => !point)) return;
      [a0, b0, c0] = clamped;

      let ys;
      if (flatLevel == null) {
        const sampled = [a0, b0, c0].map((point) => sampleHeight(terrain, point[0], point[1]));
        if (sampled.some((height) => height === null)) {
          rejectMissingAltitude();
          return;
        }
        ys = sampled.map((height) => height + lift);
      } else {
        ys = [flatLevel, flatLevel, flatLevel];
      }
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
        const holes = (polygon ?? [])
          .slice(1)
          .map(openRing)
          .filter((ring) => ring.length >= 3);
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
        if (flatLevel !== null) {
          // Rive du lac : habillage vertical entre le niveau documenté (447 m)
          // et le MNT, sans trou ni flottaison au bord.
          for (let i = 0; i < outer.length; i++) {
            const a = outer[i],
              b = outer[(i + 1) % outer.length];
            const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (!insideCommune(mid, boundaryRings)) continue;
            const groundA = sampleHeight(terrain, a[0], a[1]);
            const groundB = sampleHeight(terrain, b[0], b[1]);
            if (groundA === null || groundB === null) continue;
            const dx = b[0] - a[0],
              dz = b[1] - a[1];
            const length = Math.hypot(dx, dz) || 1;
            const normal = [dz / length, -dx / length];
            addVerticalRibbon(
              mesh,
              a,
              b,
              Math.min(groundA, flatLevel),
              Math.max(groundA, flatLevel),
              Math.min(groundB, flatLevel),
              Math.max(groundB, flatLevel),
              normal,
              communeBounds,
            );
          }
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
      const halfWidth = Math.max(0.5, Number(feature.widthM) || 4) / 2;
      for (let i = 1; i < path.length; i++) {
        if (levels[i] > levels[i - 1]) levels[i] = levels[i - 1] - 0.01;
        const clipped = clipSegmentToCommune(path[i - 1], path[i], boundaryRings);
        if (!clipped) continue;
        const [start, end] = clipped;
        const length = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) || 1;
        const t0 = Math.hypot(start[0] - path[i - 1][0], start[1] - path[i - 1][1]) / length;
        const t1 = Math.hypot(end[0] - path[i - 1][0], end[1] - path[i - 1][1]) / length;
        const y0 = levels[i - 1] + (levels[i] - levels[i - 1]) * t0;
        const y1 = levels[i - 1] + (levels[i] - levels[i - 1]) * t1;
        const clippedLength = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
        const nx = (-(end[1] - start[1]) / clippedLength) * halfWidth;
        const nz = ((end[0] - start[0]) / clippedLength) * halfWidth;
        const leftStart = [start[0] + nx, start[1] + nz];
        const rightStart = [start[0] - nx, start[1] - nz];
        const leftEnd = [end[0] + nx, end[1] + nz];
        const rightEnd = [end[0] - nx, end[1] - nz];
        addRoofTriangle(waterwayMesh, leftStart, rightStart, leftEnd, y0, y0, y1);
        addRoofTriangle(waterwayMesh, leftEnd, rightStart, rightEnd, y1, y0, y1);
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

export function polygonRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(polygonRings);
  return [];
}

function containsRing(point, ring) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
    if (
      Math.abs(cross) < 1e-6 &&
      point[0] >= Math.min(a[0], b[0]) - 1e-6 &&
      point[0] <= Math.max(a[0], b[0]) + 1e-6 &&
      point[1] >= Math.min(a[1], b[1]) - 1e-6 &&
      point[1] <= Math.max(a[1], b[1]) + 1e-6
    )
      return true;
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (a[1] > point[1] !== b[1] > point[1]) {
      const cross = ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (point[0] < cross) inside = !inside;
    }
  }
  return inside;
}

export function insideCommune(point, rings) {
  if (!rings.length) return true;
  return rings.some(
    (polygon) =>
      polygon.length > 0 &&
      containsRing(point, polygon[0]) &&
      !polygon.slice(1).some((hole) => containsRing(point, hole)),
  );
}

function clipSegmentToCommune(a, b, rings) {
  const insideA = insideCommune(a, rings),
    insideB = insideCommune(b, rings);
  if (insideA && insideB) return [a, b];
  if (!insideA && !insideB) return null;
  const inside = insideA ? a : b;
  const outside = insideA ? b : a;
  let low = 0,
    high = 1;
  for (let i = 0; i < 20; i++) {
    const t = (low + high) / 2;
    const point = [inside[0] + (outside[0] - inside[0]) * t, inside[1] + (outside[1] - inside[1]) * t];
    if (insideCommune(point, rings)) low = t;
    else high = t;
  }
  const boundary = [inside[0] + (outside[0] - inside[0]) * low, inside[1] + (outside[1] - inside[1]) * low];
  return insideA ? [a, boundary] : [boundary, b];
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
  const abx = b[0] - a[0],
    abz = b[1] - a[1],
    aby = yb - ya;
  const acx = c[0] - a[0],
    acz = c[1] - a[1],
    acy = yc - ya;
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

function addGableTriangle(mesh, a, b, ridge, outward) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [ridge[0] - a[0], ridge[1] - a[1], ridge[2] - a[2]];
  const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  const points = normal[0] * outward[0] + normal[2] * outward[1] >= 0 ? [a, b, ridge] : [a, ridge, b];
  const ids = points.map((point) => addVertex(mesh, point[0], point[1], point[2], outward[0], 0, outward[1]));
  mesh.indices.push(ids[0], ids[1], ids[2]);
}

function addBuildingWall(mesh, a, b, baseY, topA, topB, normal, orientation) {
  const aBottom = [a[0], baseY, a[1]];
  const aTop = [a[0], topA, a[1]];
  const bBottom = [b[0], baseY, b[1]];
  const bTop = [b[0], topB, b[1]];
  const points = orientation > 0 ? [aBottom, aTop, bTop, bBottom] : [bBottom, bTop, aTop, aBottom];
  const ids = points.map((point) => addVertex(mesh, ...point, normal[0], 0, normal[1]));
  mesh.indices.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
}

/**
 * Toit à deux pans dont le faîtage suit le grand axe de l'emprise (PCA 2D).
 * La montée est plafonnée à 4 m, ce qui borne la pente à 0,35 (~19,3°).
 * Les emprises trop étroites ou trop courtes restent plates par règle
 * explicite, sans être comptées comme un refus.
 */
export function orientedRoof(points, roofY, height) {
  const flat = (reason) => ({
    heights: points.map(() => roofY),
    axis: [1, 0],
    riseM: 0,
    rejected: false,
    reason,
  });
  if (points.length < 3) return { ...flat('insufficient-points'), rejected: true };

  const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const cz = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  let sxx = 0,
    sxz = 0,
    szz = 0;
  for (const point of points) {
    const dx = point[0] - cx,
      dz = point[1] - cz;
    sxx += dx * dx;
    sxz += dx * dz;
    szz += dz * dz;
  }
  if (sxx + szz < 1e-6 || sxx * szz - sxz * sxz < 1e-6) {
    return { ...flat('degenerate-footprint'), rejected: true };
  }

  const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const axis = [Math.cos(angle), Math.sin(angle)];
  const perp = [-axis[1], axis[0]];
  const projections = points.map((point) => ({
    along: point[0] * axis[0] + point[1] * axis[1],
    across: point[0] * perp[0] + point[1] * perp[1],
  }));
  const alongMin = Math.min(...projections.map((projection) => projection.along));
  const alongMax = Math.max(...projections.map((projection) => projection.along));
  const acrossMin = Math.min(...projections.map((projection) => projection.across));
  const acrossMax = Math.max(...projections.map((projection) => projection.across));
  const longLength = alongMax - alongMin;
  const shortLength = acrossMax - acrossMin;
  if (longLength < 16 || shortLength < 10 || height < 3) return flat('flat-by-rule');

  const riseM = Math.min(4, shortLength * 0.35);
  const slope = riseM / (shortLength / 2);
  const acrossCenter = (acrossMin + acrossMax) / 2;
  const ridgePoint = (along) => [axis[0] * along + perp[0] * acrossCenter, axis[1] * along + perp[1] * acrossCenter];
  return {
    heights: points.map((point) => {
      const across = point[0] * perp[0] + point[1] * perp[1];
      return roofY + riseM - slope * Math.abs(across - acrossCenter);
    }),
    axis,
    perp,
    riseM,
    ridge: {
      min: [...ridgePoint(alongMin), roofY + riseM],
      max: [...ridgePoint(alongMax), roofY + riseM],
    },
    alongMin,
    alongMax,
    acrossCenter,
    rejected: false,
    reason: 'oriented-ridge',
  };
}

function buildingHeightM(building) {
  const ground = Number(building.groundElevationM);
  const roof = Number(building.roofElevationM);
  const verticalDelta = roof - ground;
  if (Number.isFinite(ground) && Number.isFinite(roof) && verticalDelta >= 2.5 && verticalDelta <= 150) {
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

function segmentIntersection(a, b, c, d) {
  const rx = b[0] - a[0],
    rz = b[1] - a[1];
  const sx = d[0] - c[0],
    sz = d[1] - c[1];
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / denominator;
  const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / denominator;
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return [a[0] + rx * t, a[1] + rz * t];
}

/** Bake each building footprint independently; no mask-cell rectangle merging. */
export function buildBuildingTiles(city, terrain, tiles) {
  const statistics = {
    buildingParts: 0,
    measuredHeights: 0,
    estimatedHeights: 0,
    roofTriangles: 0,
    rejectedRoofs: 0,
    flatRoofs: 0,
    orientedRoofs: 0,
    maxRoofRiseM: 0,
    flattenedRoofTriangles: 0,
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
      const holes = (polygon ?? [])
        .slice(1)
        .map(openRing)
        .filter((ring) => ring.length >= 3);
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

      const allPoints = outline;
      const roof = orientedRoof(allPoints, roofY, heightInfo.value);
      if (roof.rejected) statistics.rejectedRoofs++;
      else if (roof.riseM === 0) statistics.flatRoofs++;
      else {
        statistics.orientedRoofs++;
        statistics.maxRoofRiseM = Math.max(statistics.maxRoofRiseM, roof.riseM);
      }
      const roofLevel = roof.heights;
      let roofFaces = [];

      // Une emprise quadrangulaire convexe reçoit un vrai faîtage partagé et
      // deux pignons ; les formes complexes restent triangulées par Earcut.
      let structuredRoof = false;
      if (outer.length === 4 && holes.length === 0 && roof.ridge && roof.riseM > 0) {
        const projected = outer.map((point) => ({
          point,
          along: point[0] * roof.axis[0] + point[1] * roof.axis[1],
          across: point[0] * roof.perp[0] + point[1] * roof.perp[1],
        }));
        const minAlong = Math.min(...projected.map((entry) => entry.along));
        const maxAlong = Math.max(...projected.map((entry) => entry.along));
        const end = (along) => projected.filter((entry) => Math.abs(entry.along - along) < 1e-3);
        const [minEnd, maxEnd] = [end(minAlong), end(maxAlong)];
        if (minEnd.length === 2 && maxEnd.length === 2) {
          const side = (entry) => (entry.across < roof.acrossCenter ? 0 : 1);
          const pick = (entries, index) => entries.find((entry) => side(entry) === index);
          const ridgeMin = [roof.ridge.min[0], roof.ridge.min[2], roof.ridge.min[1]];
          const ridgeMax = [roof.ridge.max[0], roof.ridge.max[2], roof.ridge.max[1]];
          for (let index = 0; index < 2; index++) {
            const lowMin = pick(minEnd, index).point;
            const lowMax = pick(maxEnd, index).point;
            addRoofTriangle(mesh, lowMin, lowMax, [ridgeMax[0], ridgeMax[2]], roofY, roofY, ridgeMax[1]);
            addRoofTriangle(
              mesh,
              lowMin,
              [ridgeMax[0], ridgeMax[2]],
              [ridgeMin[0], ridgeMin[2]],
              roofY,
              ridgeMax[1],
              ridgeMin[1],
            );
            statistics.roofTriangles += 2;
          }
          for (const [entries, ridge, outward] of [
            [minEnd, ridgeMin, [-roof.axis[0], -roof.axis[1]]],
            [maxEnd, ridgeMax, roof.axis],
          ]) {
            const [left, right] = entries.map((entry) => entry.point);
            addGableTriangle(mesh, [left[0], roofY, left[1]], [right[0], roofY, right[1]], ridge, outward);
            statistics.roofTriangles++;
          }
          structuredRoof = true;
        }
      }
      if (!structuredRoof) {
        const contour = outer.map(([x, z]) => new Vector2(x, z));
        const holeContours = holes.map((ring) => ring.map(([x, z]) => new Vector2(x, z)));
        try {
          roofFaces = ShapeUtils.triangulateShape(contour, holeContours);
        } catch {
          statistics.skippedFootprints++;
          continue;
        }
      }
      for (const face of roofFaces) {
        const a = allPoints[face[0]];
        const b = allPoints[face[1]];
        const c = allPoints[face[2]];
        if (a && b && c) {
          const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
          const maxEdge = Math.max(
            Math.hypot(b[0] - a[0], b[1] - a[1]),
            Math.hypot(c[0] - a[0], c[1] - a[1]),
            Math.hypot(c[0] - b[0], c[1] - b[1]),
          );
          const heights = [roofLevel[face[0]], roofLevel[face[1]], roofLevel[face[2]]];
          const ux = b[0] - a[0],
            uy = heights[1] - heights[0],
            uz = b[1] - a[1];
          const vx = c[0] - a[0],
            vy = heights[2] - heights[0],
            vz = c[1] - a[1];
          const ny = uz * vx - ux * vz;
          const normalLength = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1;
          const slopeDeg = (Math.acos(Math.min(1, Math.abs(ny) / normalLength)) * 180) / Math.PI;
          const sliver = area < 0.5 || maxEdge === 0 || (2 * area) / maxEdge < 4 || slopeDeg > 45;
          if (sliver) {
            // Une face fine donne une normale instable et une pente artificielle :
            // on la met à plat avec la hauteur moyenne du toit, sans trou.
            const flat = heights.reduce((sum, value) => sum + value, 0) / 3;
            statistics.flattenedRoofTriangles++;
            addRoofTriangle(mesh, a, b, c, flat, flat, flat);
          } else {
            addRoofTriangle(mesh, a, b, c, heights[0], heights[1], heights[2]);
          }
          statistics.roofTriangles++;
        }
      }

      // Outer walls face outward; courtyard walls face into the courtyard.
      [outer, ...holes].forEach((ring, ringIndex) => {
        const area = signedRingArea(ring);
        const orientation = ringIndex === 0 ? (area >= 0 ? 1 : -1) : area <= 0 ? 1 : -1;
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
          const segmentGround = [
            sampleHeight(terrain, a[0], a[1]),
            sampleHeight(terrain, b[0], b[1]),
            sampleHeight(terrain, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2),
            baseY + 0.5,
          ].filter((value) => value !== null);
          const segmentBase = Math.min(...segmentGround) - 0.5;
          addBuildingWall(mesh, a, b, segmentBase, topA, topB, normal, orientation);
          statistics.wallTriangles += 2;
        }
      });
      tile.buildingFeatures.add(building.id);
      statistics.buildingParts++;
    }
  }
  return statistics;
}

function encodeMesh(mesh, metadata, colors = null) {
  const positions = new Float32Array(mesh.positions);
  const normals = new Float32Array(mesh.normals);
  const indices = new Uint32Array(mesh.indices);
  const colorBytes = colors ? Buffer.from(new Float32Array(colors).buffer) : Buffer.alloc(0);
  const header = Buffer.from(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      vertexCount: positions.length / 3,
      indexCount: indices.length,
      colorCount: colorBytes.length / 12,
      ...metadata,
    }),
    'utf8',
  );
  const positionBytes = Buffer.from(positions.buffer);
  const normalBytes = Buffer.from(normals.buffer);
  const indexBytes = Buffer.from(indices.buffer);
  const output = Buffer.alloc(
    8 + 4 + header.length + positionBytes.length + normalBytes.length + colorBytes.length + indexBytes.length,
  );
  output.write(MAGIC, 0, 'ascii');
  output.writeUInt32LE(header.length, 8);
  let offset = 12;
  header.copy(output, offset);
  offset += header.length;
  positionBytes.copy(output, offset);
  offset += positionBytes.length;
  normalBytes.copy(output, offset);
  offset += normalBytes.length;
  colorBytes.copy(output, offset);
  offset += colorBytes.length;
  indexBytes.copy(output, offset);
  return output;
}

export function parseBakeOptions(argv = process.argv.slice(2)) {
  return { force: argv.includes('--force'), validate: argv.includes('--validate') };
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function sha256File(file) {
  return sha256Buffer(await fs.readFile(file));
}

async function bakeContext() {
  const dataDir = path.resolve(process.cwd(), 'public/data');
  const cityBuffer = await fs.readFile(path.join(dataDir, 'annecy-city.json'));
  const city = JSON.parse(cityBuffer.toString('utf8'));
  const terrainBuffer = await fs.readFile(path.join(dataDir, 'annecy-terrain.bin'));
  const terrain = parseTerrain(terrainBuffer);
  const sourceHashes = {
    city: sha256Buffer(cityBuffer),
    terrain: sha256Buffer(terrainBuffer),
    farTerrain: await sha256File(path.join(dataDir, 'annecy-far-terrain.bin')),
  };
  const fingerprint = await generatorFingerprint();
  return {
    dataDir,
    city,
    terrain,
    sourceHashes,
    fingerprint,
    context: {
      generatorFingerprint: fingerprint,
      cityInsee: city.city?.insee,
      citySnapshotRetrievedAt: city.source?.retrievedAt,
      terrainSnapshotRequestedAt: terrain.header.source?.requestedAt,
      terrainStepM: terrain.header.grid.stepM,
      originLambert93: city.frame?.originLambert93,
      sourceHashes,
    },
  };
}

/** Validation sans écriture : versions, empreintes et fichiers livrés. */
export async function validateBakeOutputs() {
  const { dataDir, sourceHashes, fingerprint, context } = await bakeContext();
  const manifest = JSON.parse(await fs.readFile(path.join(dataDir, 'annecy-tiles/manifest.json'), 'utf8'));
  const assets = [
    ...(manifest.gradingFile ? [manifest.gradingFile] : []),
    ...Object.values(manifest.overviewFiles ?? {}),
    ...(manifest.tiles ?? []).flatMap((tile) => Object.values(tile.files ?? {})),
  ];
  const missing = [],
    corrupted = [];
  for (const file of assets) {
    try {
      const stat = await fs.stat(path.join(dataDir, 'annecy-tiles', file));
      if (manifest.assetSizes?.[file] !== stat.size) corrupted.push(file);
    } catch {
      missing.push(file);
    }
  }
  return {
    ok: isManifestReusable(manifest, context) && missing.length === 0 && corrupted.length === 0,
    schemaVersion: manifest.schemaVersion,
    bakeVersion: manifest.bakeVersion,
    generatorFingerprint: fingerprint,
    tiles: manifest.tiles?.length ?? 0,
    missing,
    corrupted,
  };
}

async function buildGeographicCoverage(dataDir) {
  const far = JSON.parse(await fs.readFile(path.join(dataDir, 'annecy-far-terrain.json'), 'utf8'));
  const g = far.grid;
  return {
    decision: '4-near-summits',
    anchor: { label: 'Lycée Gabriel Fauré', latitude: 45.897406, longitude: 6.120247 },
    summits: COVERAGE_SUMMITS,
    deferredSummits: DEFERRED_SUMMITS,
    farTerrainExtentM: {
      minX: g.bounds.minX,
      maxX: g.bounds.maxX,
      minZ: g.bounds.minZ,
      maxZ: g.bounds.maxZ,
      stepM: g.stepM,
      marginM: far.marginM ?? 12000,
    },
    farPlaneM: FAR_PLANE_M,
    farDatum: {
      verticalDatum: 'altitudes absolues du MNT VVTERRA1 (EPSG:2154 local)',
      seamRule:
        'sommets de couture recalés sur le MNT communal ; écart résiduel mesuré dans artifacts/annecy-geometry-report.json',
    },
    captureReference: {
      aerial: 'artifacts/annecy-sommets/01-lycee-13h00.png',
      map: 'artifacts/annecy-sommets/02-carte-emprise.png',
      viewpoint: 'ancre du lycée Gabriel Fauré',
      hour: '13:00',
    },
    source: 'docs/research/annecy-massifs.md',
  };
}

export async function generatorFingerprint() {
  const hash = crypto.createHash('sha256');
  hash.update(JSON.stringify({ schemaVersion: SCHEMA_VERSION, bakeVersion: BAKE_VERSION, constants: BAKE_CONSTANTS }));
  for (const file of GENERATOR_FILES) {
    hash.update(`${file}:`);
    hash.update(await fs.readFile(path.resolve(file)));
  }
  return hash.digest('hex');
}

/** Cache strict : toute version, empreinte ou source différente force un rebake. */
export function isManifestReusable(current, context) {
  return Boolean(
    current?.schemaVersion === SCHEMA_VERSION &&
    current.bakeVersion === BAKE_VERSION &&
    current.gradingFile === 'grading.json' &&
    current.generatorFingerprint === context.generatorFingerprint &&
    current.city?.insee === context.cityInsee &&
    current.citySnapshotRetrievedAt === context.citySnapshotRetrievedAt &&
    current.terrainSnapshotRequestedAt === context.terrainSnapshotRequestedAt &&
    current.terrainStepM === context.terrainStepM &&
    JSON.stringify(current.frame?.originLambert93) === JSON.stringify(context.originLambert93) &&
    JSON.stringify(current.sourceHashes) === JSON.stringify(context.sourceHashes) &&
    current.tiles?.length > 0 &&
    current.quality?.tileCount === current.tiles.length &&
    current.quality?.roadTriangles > 0 &&
    current.quality?.buildingTriangles > 0,
  );
}

/**
 * Le découpage en tuiles interpole linéairement les Y entre deux sections :
 * le MNT, lui, est courbe. On recale donc chaque sommet de trottoir au sol
 * sur l'altitude réellement échantillonnée sous lui, sans toucher aux tabliers.
 */
function alignGroundSidewalks(tiles, terrain) {
  const byPosition = new Map();
  let adjusted = 0;
  for (const tile of tiles.values()) {
    for (const vertex of tile.groundSidewalkVertices ?? []) {
      const positions = tile.sidewalks.positions;
      const ground = sampleHeight(terrain, positions[vertex * 3], positions[vertex * 3 + 2]);
      if (ground === null) continue;
      const target = ground + ROAD_LIFT_M;
      const current = positions[vertex * 3 + 1];
      // On corrige seulement les écarts hors tolérance : le lip de 0,025 m
      // entre bord intérieur et bord extérieur reste intact.
      if (current < target) positions[vertex * 3 + 1] = target;
      else if (current - target > 0.17) positions[vertex * 3 + 1] = target + 0.17;
      adjusted++;
      const key = `${Math.round(positions[vertex * 3] * 10)}:${Math.round(positions[vertex * 3 + 2] * 10)}`;
      const group = byPosition.get(key);
      if (group) group.push({ tile, vertex, target });
      else byPosition.set(key, [{ tile, vertex, target }]);
    }
  }
  // Aux intersections, plusieurs axes partagent le même point : une seule
  // altitude commune évite la marche brutale entre deux trottoirs.
  for (const group of byPosition.values()) {
    if (group.length < 2) continue;
    const height = Math.min(
      Math.max(...group.map(({ tile, vertex }) => tile.sidewalks.positions[vertex * 3 + 1])),
      ...group.map(({ target }) => target + 0.17),
    );
    for (const { tile, vertex, target } of group) {
      tile.sidewalks.positions[vertex * 3 + 1] = Math.max(height, target);
    }
  }
  return adjusted;
}

function terrainVertexColors(mesh, colorIndex) {
  const colors = new Float32Array(mesh.positions.length);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    colorIndex.write(mesh.positions[i], mesh.positions[i + 2], mesh.normals[i + 1] ?? 1, colors, i);
  }
  return colors;
}

async function run() {
  const { dataDir, city, terrain, sourceHashes, fingerprint, context } = await bakeContext();
  const outputDir = path.join(dataDir, 'annecy-tiles');
  const manifestPath = path.join(outputDir, 'manifest.json');
  const forceRefresh =
    parseBakeOptions().force || process.env.ANNECY_FETCH_FORCE === '1' || process.env.ANNECY_BAKE_FORCE === '1';

  if (!forceRefresh && city.source?.extractionComplete === true) {
    try {
      const current = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      const requiredOverview = ['terrain', 'roads', 'buildings', 'boundary', 'water', 'vegetation', 'waterways'];
      const overviewComplete = requiredOverview.every((kind) => typeof current.overviewFiles?.[kind] === 'string');
      const assets = [
        ...(current.gradingFile ? [current.gradingFile] : []),
        ...Object.values(current.overviewFiles ?? {}),
        ...(current.tiles ?? []).flatMap((tile) => Object.values(tile.files ?? {})),
      ];
      let assetsComplete = assets.length > 0;
      for (const file of assets) {
        try {
          const stat = await fs.stat(path.join(outputDir, file));
          if (current.assetSizes?.[file] !== stat.size) assetsComplete = false;
        } catch {
          assetsComplete = false;
          break;
        }
      }
      const reusable = isManifestReusable(current, context);
      if (reusable && overviewComplete && assetsComplete) {
        console.log(
          `Cache-hit : schéma ${SCHEMA_VERSION}, bake v${BAKE_VERSION}, empreinte ${fingerprint.slice(0, 12)}, ` +
            `${current.tiles.length} tuiles et ${assets.length} fichiers vérifiés, sources inchangées.`,
        );
        console.log('Aucun re-bake nécessaire. Pour reconstruire après actualisation, définis ANNECY_BAKE_FORCE=1.');
        return;
      }
      console.log(
        'Cache invalidé : versions, empreinte du générateur, sources ou fichiers différents — rebake complet.',
      );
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
  const grading = {
    schemaVersion: 1,
    bakeVersion: BAKE_VERSION,
    sourceHash: sourceHashes.terrain,
    source: 'public/data/annecy-terrain.bin (MNT source non modifié)',
    lake: {
      levelM: LAKE_LEVEL_M,
      provenance: 'niveau documenté dans docs/audit/audit-exterieur-2026-12-06.md §1',
      verticalDatum: 'altitudes absolues du MNT VVTERRA1 (EPSG:2154 local)',
    },
    roads: roadStats.roadSegments,
    buildings: buildingStats.buildingParts,
    description:
      'Couche dérivée : altitudes de référence sous chaussées et assises, calculées au bake sans écrire le MNT source.',
  };
  await fs.writeFile(path.join(outputDir, 'grading.json'), JSON.stringify(grading, null, 2) + '\n');
  const overviewMeshes = buildOverviewMeshes(city, terrain, 50);
  const colorIndex = createTerrainColorIndex(city);
  const overviewFiles = {};
  const assetSizes = {};
  for (const kind of ['terrain', 'roads', 'buildings', 'boundary', 'water', 'vegetation', 'waterways']) {
    const mesh = overviewMeshes[kind];
    if (!mesh.indices.length) continue;
    const file = `${kind}-overview.bin`;
    const colors = kind === 'terrain' ? terrainVertexColors(mesh, colorIndex) : null;
    const bytes = encodeMesh(mesh, { kind: `${kind}-overview`, overviewStepM: kind === 'terrain' ? 50 : null }, colors);
    await fs.writeFile(path.join(outputDir, file), bytes);
    overviewFiles[kind] = file;
    assetSizes[file] = bytes.length;
  }

  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    bakeVersion: BAKE_VERSION,
    generatorFingerprint: fingerprint,
    sourceHashes,
    geographicCoverage: await buildGeographicCoverage(dataDir),
    city: city.city,
    tileSizeM: TILE_SIZE_M,
    frame: city.frame,
    terrainStepM: terrain.header.grid.stepM,
    citySnapshotRetrievedAt: city.source?.retrievedAt ?? null,
    terrainSnapshotRequestedAt: terrain.header.source?.requestedAt ?? null,
    overviewStepM: 50,
    gradingFile: 'grading.json',
    lake: {
      levelM: LAKE_LEVEL_M,
      provenance: 'docs/audit/audit-exterieur-2026-12-06.md §1',
      verticalDatum: 'altitudes absolues du MNT VVTERRA1',
    },
    overviewFiles,
    assetSizes,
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
      const colors = kind === 'terrain' ? terrainVertexColors(mesh, colorIndex) : null;
      const bytes = encodeMesh(
        mesh,
        {
          kind,
          tile: { x: tile.x, z: tile.z },
          tileSizeM: TILE_SIZE_M,
          ...(kind === 'sidewalks' ? { groundVertices: tile.groundSidewalkVertices } : {}),
          ...(kind === 'roads' ? { groundVertices: tile.groundRoadVertices, railVertices: tile.railVertices } : {}),
        },
        colors,
      );
      await fs.writeFile(path.join(outputDir, file), bytes);
      assetSizes[file] = bytes.length;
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
    bridgePiers: roadStats.bridgePiers,
    deckEdgeTriangles: roadStats.deckEdgeTriangles,
    tunnelPortalFrames: roadStats.tunnelPortalFrames,
    groundSidewalkVerticesAligned: roadStats.groundSidewalkVerticesAligned,
    estimatedRoadWidths: roadStats.estimatedWidths,
    buildingVertices,
    buildingTriangles,
    buildingParts: buildingStats.buildingParts,
    measuredBuildingHeights: buildingStats.measuredHeights,
    estimatedBuildingHeights: buildingStats.estimatedHeights,
    skippedBuildingFootprints: buildingStats.skippedFootprints,
    rejectedRoofs: buildingStats.rejectedRoofs,
    flatRoofs: buildingStats.flatRoofs,
    orientedRoofs: buildingStats.orientedRoofs,
    maxRoofRiseM: Number(buildingStats.maxRoofRiseM.toFixed(3)),
    flattenedRoofTriangles: buildingStats.flattenedRoofTriangles,
    missingAltitudes: altitudeRejections.count,
  };
  assetSizes['grading.json'] = (await fs.stat(path.join(outputDir, 'grading.json'))).size;
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(
    `Tuiles Annecy : ${manifest.tiles.length} ; terrain ${terrainTriangles} triangles ; routes ${roadTriangles} triangles ; bâtiments ${buildingTriangles} triangles (${buildingStats.measuredHeights} hauteurs mesurées, ${buildingStats.estimatedHeights} estimées) ; ${altitudeRejections.count} altitudes absentes ignorées.`,
  );
  console.log(`Manifest : ${path.join(outputDir, 'manifest.json')}`);
  const { writeGeometryReport } = await import('./report-annecy-geometry.mjs');
  const report = await writeGeometryReport();
  console.log(`Rapport géométrique : ${report.status} — artifacts/annecy-geometry-report.json`);
  if (report.status !== 'pass') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = parseBakeOptions();
  const task = options.validate
    ? validateBakeOutputs().then((result) => {
        if (!result.ok)
          throw new Error(
            `Validation échouée : ${result.missing.length} fichiers absents, ${result.corrupted.length} fichiers corrompus.`,
          );
        console.log(
          `Validation : schéma ${result.schemaVersion}, bake v${result.bakeVersion}, ` +
            `empreinte ${result.generatorFingerprint.slice(0, 12)}, ${result.tiles} tuiles — aucun fichier écrit.`,
        );
      })
    : run();
  task.catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
