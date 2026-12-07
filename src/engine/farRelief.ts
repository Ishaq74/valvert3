import * as THREE from 'three';
import { sampleAltitude, type AltitudeTerrain } from './altitude';
import type { WorldBounds } from './worldData';

/** Pas de rendu du MNT paysager : 100 m en source, 200 m affichés en première passe. */
const RENDER_STEP_M = 200;
const BLOCK_CELLS = 32;
const COARSE_DISTANCE_M = 8000;
const LOD_HYSTERESIS_M = 800;

export interface FarReliefBlock {
  id: string;
  detailed: THREE.Mesh;
  coarse: THREE.Mesh;
  triangles: number;
  coarseTriangles: number;
  coarseActive: boolean;
  center: THREE.Vector3;
  radius: number;
}

export interface FarReliefBuild {
  group: THREE.Group;
  blocks: FarReliefBlock[];
  metrics: {
    blockCount: number;
    triangles: number;
    coarseTriangles: number;
    communeCellsCovered: number;
    maxSeamDiffM: number;
    rawSeamDiffM: number;
    seamVerticesSnapped: number;
  };
  update: (camera: THREE.Camera) => void;
  setCoarseAlways: (value: boolean) => void;
  dispose: () => void;
}

interface Grid {
  columns: number;
  rows: number;
  positions: Float32Array;
  colors: Float32Array;
}

function tintAt(target: THREE.Color, x: number, y: number, z: number, bounds: WorldBounds): THREE.Color {
  const valley = new THREE.Color(0x6f8a5a),
    rock = new THREE.Color(0x99968c);
  const snow = new THREE.Color(0xd7dcd8),
    haze = new THREE.Color(0xb9c9d2);
  target.copy(valley);
  if (y > 900) target.lerp(rock, THREE.MathUtils.clamp((y - 900) / 500, 0, 1));
  if (y > 1700) target.lerp(snow, THREE.MathUtils.clamp((y - 1700) / 450, 0, 1));
  const dx = Math.max(bounds.minX - x, 0, x - bounds.maxX);
  const dz = Math.max(bounds.minZ - z, 0, z - bounds.maxZ);
  const air = 0.82 * THREE.MathUtils.clamp((Math.hypot(dx, dz) - 1500) / 13000, 0, 1);
  if (air > 0) target.lerp(haze, air);
  return target;
}

function buildGeometry(grid: Grid, cells: Array<[number, number]>, stride: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const vertexMap = new Map<number, number>();
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const vertexAt = (index: number) => {
    let mapped = vertexMap.get(index);
    if (mapped === undefined) {
      mapped = positions.length / 3;
      vertexMap.set(index, mapped);
      positions.push(grid.positions[index * 3], grid.positions[index * 3 + 1], grid.positions[index * 3 + 2]);
      colors.push(grid.colors[index * 3], grid.colors[index * 3 + 1], grid.colors[index * 3 + 2]);
    }
    return mapped;
  };
  for (const [r, c] of cells) {
    const a = r * grid.columns + c;
    const b = a + stride;
    const below = a + stride * grid.columns;
    const d = below + stride;
    indices.push(vertexAt(a), vertexAt(below), vertexAt(b), vertexAt(b), vertexAt(below), vertexAt(d));
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Relief paysager découpé en blocs, sans recouvrement du MNT communal.
 * Les sommets à l'intérieur de la commune sont recalés sur le MNT communal :
 * la couture est donc exacte là où les deux grilles se touchent, et l'écart
 * brut entre les deux MNT reste mesuré pour le rapport géométrique.
 */
export function buildFarRelief(far: AltitudeTerrain, local: AltitudeTerrain, bounds: WorldBounds): FarReliefBuild {
  const g = far.header.grid;
  const originX = g.originX,
    originZ = g.originZ;
  const columns = Math.max(2, Math.floor(((g.width - 1) * g.stepM) / RENDER_STEP_M) + 1);
  const rows = Math.max(2, Math.floor(((g.height - 1) * g.stepM) / RENDER_STEP_M) + 1);
  const positions = new Float32Array(columns * rows * 3);
  const colors = new Float32Array(columns * rows * 3);
  const tint = new THREE.Color();
  let fallbackHeight: number | null = null;

  const metrics = {
    blockCount: 0,
    triangles: 0,
    coarseTriangles: 0,
    communeCellsCovered: 0,
    maxSeamDiffM: 0,
    rawSeamDiffM: 0,
    seamVerticesSnapped: 0,
  };

  const heights = new Float32Array(columns * rows).fill(Number.NaN);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = Math.min(g.originX + (g.width - 1) * g.stepM, originX + c * RENDER_STEP_M);
      const z = Math.min(g.originZ + (g.height - 1) * g.stepM, originZ + r * RENDER_STEP_M);
      const height = sampleAltitude(far, x, z);
      if (height === null) continue;
      heights[r * columns + c] = height;
      if (fallbackHeight === null) fallbackHeight = height;
    }
  }
  if (fallbackHeight === null) {
    return {
      group: new THREE.Group(),
      blocks: [],
      metrics,
      update: () => undefined,
      setCoarseAlways: () => undefined,
      dispose: () => undefined,
    };
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = Math.min(g.originX + (g.width - 1) * g.stepM, originX + c * RENDER_STEP_M);
      const z = Math.min(g.originZ + (g.height - 1) * g.stepM, originZ + r * RENDER_STEP_M);
      const i = r * columns + c;
      let height = Number.isFinite(heights[i]) ? heights[i] : fallbackHeight;
      if (x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ) {
        const localHeight = sampleAltitude(local, x, z);
        if (localHeight !== null) {
          metrics.rawSeamDiffM = Math.max(metrics.rawSeamDiffM, Math.abs(height - localHeight));
          height = localHeight;
          metrics.maxSeamDiffM = Math.max(metrics.maxSeamDiffM, Math.abs(height - localHeight));
          metrics.seamVerticesSnapped++;
        }
      }
      positions[i * 3] = x;
      positions[i * 3 + 1] = height;
      positions[i * 3 + 2] = z;
      tintAt(tint, x, height, z, bounds);
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
    }
  }

  const grid: Grid = { columns, rows, positions, colors };
  const cells: Array<[number, number]> = [];
  const blockCells = new Map<string, Array<[number, number]>>();
  const pad = RENDER_STEP_M / 2;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const cx = originX + (c + 0.5) * RENDER_STEP_M;
      const cz = originZ + (r + 0.5) * RENDER_STEP_M;
      if (cx >= bounds.minX - pad && cx <= bounds.maxX + pad && cz >= bounds.minZ - pad && cz <= bounds.maxZ + pad)
        continue;
      cells.push([r, c]);
      const key = `${Math.floor(r / BLOCK_CELLS)}:${Math.floor(c / BLOCK_CELLS)}`;
      const bucket = blockCells.get(key);
      if (bucket) bucket.push([r, c]);
      else blockCells.set(key, [[r, c]]);
    }
  }
  metrics.communeCellsCovered = cells.filter(([r, c]) => {
    const cx = originX + (c + 0.5) * RENDER_STEP_M;
    const cz = originZ + (r + 0.5) * RENDER_STEP_M;
    return cx >= bounds.minX && cx <= bounds.maxX && cz >= bounds.minZ && cz <= bounds.maxZ;
  }).length;

  if (fallbackHeight === null || !cells.length) {
    return {
      group: new THREE.Group(),
      blocks: [],
      metrics,
      update: () => undefined,
      setCoarseAlways: () => undefined,
      dispose: () => undefined,
    };
  }

  const group = new THREE.Group();
  group.name = 'Annecy · relief lointain IGN';
  const material = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: false,
  });
  const blocks: FarReliefBlock[] = [];
  for (const [id, bucket] of blockCells) {
    const detailedGeometry = buildGeometry(grid, bucket, 1);
    const coarseCells = bucket.filter(([r, c]) => r % 2 === 0 && c % 2 === 0 && r + 2 < rows && c + 2 < columns);
    const coarseGeometry = buildGeometry(grid, coarseCells, 2);
    const detailed = new THREE.Mesh(detailedGeometry, material);
    const coarse = new THREE.Mesh(coarseGeometry, material);
    detailed.name = `Relief lointain ${id}`;
    coarse.visible = false;
    const blockGroup = new THREE.Group();
    blockGroup.add(detailed, coarse);
    group.add(blockGroup);
    const center = detailedGeometry.boundingSphere?.center.clone() ?? new THREE.Vector3();
    const radius = detailedGeometry.boundingSphere?.radius ?? 0;
    const triangles = (detailedGeometry.getIndex()?.count ?? 0) / 3;
    const coarseTriangles = (coarseGeometry.getIndex()?.count ?? 0) / 3;
    blocks.push({ id, detailed, coarse, triangles, coarseTriangles, coarseActive: false, center, radius });
    metrics.triangles += triangles;
    metrics.coarseTriangles += coarseTriangles;
  }
  metrics.blockCount = blocks.length;

  // Couture réelle : un ruban relie le bord communal (altitude du MNT local)
  // à la première cellule lointaine, sans recouvrir la commune ni laisser de
  // fente de ciel. L'écart brut entre les deux MNT est mesuré séparément.
  const seamPositions: number[] = [];
  const seamColors: number[] = [];
  const seamIndices: number[] = [];
  const seamSide = (from: [number, number], to: [number, number], outward: [number, number]) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const steps = Math.max(1, Math.ceil(length / RENDER_STEP_M));
    let previous: { inner: number; outer: number } | null = null;
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const p: [number, number] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      const q: [number, number] = [p[0] + outward[0] * RENDER_STEP_M, p[1] + outward[1] * RENDER_STEP_M];
      const insideP: [number, number] = [
        Math.max(bounds.minX + 1, Math.min(bounds.maxX - 1, p[0])),
        Math.max(bounds.minZ + 1, Math.min(bounds.maxZ - 1, p[1])),
      ];
      const localHeight =
        sampleAltitude(local, p[0], p[1]) ?? sampleAltitude(local, insideP[0], insideP[1]) ?? fallbackHeight;
      const farAtBoundary = sampleAltitude(far, p[0], p[1]);
      const farHeight = sampleAltitude(far, q[0], q[1]) ?? fallbackHeight;
      if (localHeight === null) {
        previous = null;
        continue;
      }
      if (farAtBoundary !== null)
        metrics.rawSeamDiffM = Math.max(metrics.rawSeamDiffM, Math.abs(farAtBoundary - localHeight));
      const inner = seamPositions.length / 3;
      seamPositions.push(p[0], localHeight, p[1], q[0], farHeight, q[1]);
      tintAt(tint, p[0], localHeight, p[1], bounds);
      seamColors.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b);
      metrics.seamVerticesSnapped++;
      if (previous) {
        seamIndices.push(previous.inner, previous.outer, inner, inner, previous.outer, inner + 1);
        metrics.triangles += 2;
      }
      previous = { inner, outer: inner + 1 };
    }
  };
  seamSide([bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [0, -1]);
  seamSide([bounds.maxX, bounds.minZ], [bounds.maxX, bounds.maxZ], [1, 0]);
  seamSide([bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ], [0, 1]);
  seamSide([bounds.minX, bounds.maxZ], [bounds.minX, bounds.minZ], [-1, 0]);
  if (seamIndices.length) {
    const seamGeometry = new THREE.BufferGeometry();
    seamGeometry.setAttribute('position', new THREE.Float32BufferAttribute(seamPositions, 3));
    seamGeometry.setAttribute('color', new THREE.Float32BufferAttribute(seamColors, 3));
    seamGeometry.setIndex(seamIndices);
    seamGeometry.computeVertexNormals();
    seamGeometry.computeBoundingSphere();
    const seam = new THREE.Mesh(seamGeometry, material);
    seam.name = 'Relief lointain · couture communale';
    group.add(seam);
  }

  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  let coarseAlways = false;
  return {
    group,
    blocks,
    metrics,
    update(camera) {
      camera.updateMatrixWorld();
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projection);
      for (const block of blocks) {
        sphere.center.copy(block.center);
        sphere.radius = block.radius;
        const visible = frustum.intersectsSphere(sphere);
        const distance = camera.position.distanceTo(block.center);
        if (coarseAlways) block.coarseActive = true;
        else if (block.coarseActive && distance < COARSE_DISTANCE_M - LOD_HYSTERESIS_M) block.coarseActive = false;
        else if (!block.coarseActive && distance > COARSE_DISTANCE_M) block.coarseActive = true;
        block.detailed.visible = visible && !block.coarseActive;
        block.coarse.visible = visible && block.coarseActive;
      }
    },
    setCoarseAlways(value) {
      coarseAlways = value;
    },
    dispose() {
      for (const block of blocks) {
        block.detailed.geometry.dispose();
        block.coarse.geometry.dispose();
      }
      material.dispose();
    },
  };
}
