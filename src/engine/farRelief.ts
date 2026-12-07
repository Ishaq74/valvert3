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
    seamGaps: number;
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
  let validHeightCount = 0;

  const metrics = {
    blockCount: 0,
    triangles: 0,
    coarseTriangles: 0,
    communeCellsCovered: 0,
    maxSeamDiffM: 0,
    rawSeamDiffM: 0,
    seamVerticesSnapped: 0,
    seamGaps: 0,
  };

  const heights = new Float32Array(columns * rows).fill(Number.NaN);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = Math.min(g.originX + (g.width - 1) * g.stepM, originX + c * RENDER_STEP_M);
      const z = Math.min(g.originZ + (g.height - 1) * g.stepM, originZ + r * RENDER_STEP_M);
      const height = sampleAltitude(far, x, z);
      if (height === null) continue;
      heights[r * columns + c] = height;
      validHeightCount++;
    }
  }
  if (validHeightCount === 0) {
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
      let height = heights[i];
      if (!Number.isFinite(height)) continue;
      if (x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ) {
        const localHeight = sampleAltitude(local, x, z);
        if (localHeight !== null) {
          metrics.rawSeamDiffM = Math.max(metrics.rawSeamDiffM, Math.abs(height - localHeight));
          height = localHeight;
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
      const a = r * columns + c;
      if (![a, a + 1, a + columns, a + columns + 1].every((index) => Number.isFinite(heights[index]))) continue;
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

  if (!cells.length) {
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

  // Couture réelle : le contour de la commune est lu dans le masque du MNT
  // communal, jamais dans le rectangle englobant. Chaque sommet du contour
  // porte une altitude mesurée ; le ruban rejoint le premier cellule du
  // maillage lointain réellement rendue. Aucun repli d'altitude : un point
  // sans altitude mesurée n'est pas dessiné.
  const lg = local.header.grid;
  const localValid = (c: number, r: number): boolean =>
    c >= 0 &&
    r >= 0 &&
    c < lg.width &&
    r < lg.height &&
    local.mask[r * lg.width + c] === 1 &&
    local.heights[r * lg.width + c] > lg.noData;

  const rendered = new Uint8Array((columns - 1) * (rows - 1));
  for (const [r, c] of cells) rendered[r * (columns - 1) + c] = 1;
  const renderedCellAt = (x: number, z: number): boolean => {
    const c = Math.floor((x - originX) / RENDER_STEP_M),
      r = Math.floor((z - originZ) / RENDER_STEP_M);
    return c >= 0 && r >= 0 && c < columns - 1 && r < rows - 1 && rendered[r * (columns - 1) + c] === 1;
  };
  // Même interpolation triangulaire que buildGeometry (diagonale a↔d) : le
  // bord extérieur du ruban recouvre exactement la surface lointaine rendue.
  const renderedHeightAt = (x: number, z: number): number | null => {
    const fx = (x - originX) / RENDER_STEP_M,
      fz = (z - originZ) / RENDER_STEP_M;
    const c = Math.floor(fx),
      r = Math.floor(fz);
    if (c < 0 || r < 0 || c >= columns - 1 || r >= rows - 1) return null;
    const a = heights[r * columns + c],
      b = heights[r * columns + c + 1];
    const d = heights[(r + 1) * columns + c],
      e = heights[(r + 1) * columns + c + 1];
    if (![a, b, d, e].every(Number.isFinite)) return null;
    const tx = fx - c,
      tz = fz - r;
    return tx + tz <= 1 ? a + tx * (b - a) + tz * (d - a) : e + (1 - tx) * (d - e) + (1 - tz) * (b - e);
  };

  type Radial = Array<[number, number, number]>;
  const radials = new Map<number, Radial>();
  const MAX_RADIAL_STEPS = 8;
  const radialFor = (c: number, r: number, hintX: number, hintZ: number): Radial => {
    const key = r * lg.width + c;
    const cached = radials.get(key);
    if (cached) return cached;
    if (!localValid(c, r)) {
      radials.set(key, []);
      return [];
    }
    const x0 = lg.originX + c * lg.stepM,
      z0 = lg.originZ + r * lg.stepM;
    const y0 = local.heights[key];
    // La direction sortante vient du côté du segment de contour : la moyenne
    // des voisins NoData peut pointer vers l'intérieur d'une baie et faire
    // passer le ruban au-dessus du joueur.
    const normal = Math.hypot(hintX, hintZ) || 1;
    const nx = hintX / normal,
      nz = hintZ / normal;
    const chain: Radial = [[x0, y0, z0]];
    const farAtEdge = renderedHeightAt(x0, z0);
    if (farAtEdge !== null) metrics.rawSeamDiffM = Math.max(metrics.rawSeamDiffM, Math.abs(farAtEdge - y0));
    for (let step = 1; step <= MAX_RADIAL_STEPS; step++) {
      const x = x0 + nx * step * RENDER_STEP_M,
        z = z0 + nz * step * RENDER_STEP_M;
      const y = renderedHeightAt(x, z);
      if (y === null) break;
      chain.push([x, y - 0.05, z]);
      if (renderedCellAt(x, z)) break;
    }
    if (chain.length < 2) metrics.seamGaps++;
    radials.set(key, chain);
    return chain;
  };

  const seamPositions: number[] = [];
  const seamColors: number[] = [];
  const seamIndices: number[] = [];
  const pushVertex = (point: [number, number, number]): number => {
    const index = seamPositions.length / 3;
    seamPositions.push(point[0], point[1], point[2]);
    tintAt(tint, point[0], point[1], point[2], bounds);
    seamColors.push(tint.r, tint.g, tint.b);
    return index;
  };
  const interpolate = (from: [number, number, number], to: [number, number, number], t: number) =>
    [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t] as [
      number,
      number,
      number,
    ];
  // Le bord communal est densifié au pas source : une arête de 200 m pèche
  // jusqu'à 4,95 m contre le MNT 10 m sur les pentes, au-delà du seuil de 0,5 m.
  const SEAM_SUBDIVISIONS = 1;
  const stitch = (a: Radial, b: Radial) => {
    if (!a.length || !b.length) return;
    if (a.length > 1 && b.length > 1) {
      const inner: Array<[number, number, number]> = [a[0]];
      const outer: Array<[number, number, number]> = [a[1]];
      for (let sub = 1; sub < SEAM_SUBDIVISIONS; sub++) {
        const t = sub / SEAM_SUBDIVISIONS;
        const point = interpolate(a[0], b[0], t);
        const surface = sampleAltitude(local, point[0], point[2]);
        if (surface !== null) point[1] = surface;
        inner.push(point);
        outer.push(interpolate(a[1], b[1], t));
      }
      inner.push(b[0]);
      outer.push(b[1]);
      for (let i = 0; i < SEAM_SUBDIVISIONS; i++) {
        const mid = interpolate(inner[i], inner[i + 1], 0.5);
        const midSurface = sampleAltitude(local, mid[0], mid[2]);
        if (midSurface !== null) {
          metrics.maxSeamDiffM = Math.max(metrics.maxSeamDiffM, Math.abs(mid[1] - midSurface));
        }
      }
      for (let i = 0; i < SEAM_SUBDIVISIONS; i++) {
        const va = pushVertex(inner[i]),
          vb = pushVertex(outer[i]);
        const vaNext = pushVertex(inner[i + 1]),
          vbNext = pushVertex(outer[i + 1]);
        seamIndices.push(va, vb, vaNext, vaNext, vb, vbNext);
        metrics.triangles += 2;
      }
    }
    const steps = Math.max(a.length, b.length) - 1;
    for (let step = a.length > 1 && b.length > 1 ? 1 : 0; step < steps; step++) {
      const i0 = Math.min(step, a.length - 1),
        i1 = Math.min(step + 1, a.length - 1);
      const j0 = Math.min(step, b.length - 1),
        j1 = Math.min(step + 1, b.length - 1);
      const va = pushVertex(a[i0]),
        vb = pushVertex(b[j0]);
      const vaNext = pushVertex(a[i1]),
        vbNext = pushVertex(b[j1]);
      seamIndices.push(va, vb, vaNext, vaNext, vb, vbNext);
      metrics.triangles += 2;
    }
  };
  // Les côtés consécutifs forment des segments droits : la couture est
  // échantillonnée au pas de rendu (200 m), pas au pas du MNT source (10 m).
  const sampleCells = 1;
  const stitchRun = (fixed: number, from: number, to: number, alongX: boolean, hintX: number, hintZ: number) => {
    const at = (v: number): [number, number] => (alongX ? [v, fixed] : [fixed, v]);
    const validAt = (v: number) => {
      const [c, r] = at(v);
      return localValid(c, r);
    };
    // Une extrémité peut appartenir à une cellule NoData : on rentre d'une
    // cellule dans le segment plutôt que d'inventer son altitude.
    const inward = (v: number) => {
      let result = v;
      while (result > from && !validAt(result)) result--;
      if (!validAt(result)) {
        result = v;
        while (result < to && !validAt(result)) result++;
      }
      return validAt(result) ? result : null;
    };
    const values = new Set<number>();
    for (let v = from; v <= to; v += sampleCells) {
      const valid = validAt(v) ? v : inward(v);
      if (valid !== null) values.add(valid);
    }
    for (const v of [from, to]) {
      const valid = validAt(v) ? v : inward(v);
      if (valid !== null) values.add(valid);
    }
    const ordered = [...values].sort((a, b) => a - b);
    let previous: Radial | null = null;
    for (const v of ordered) {
      const [c, r] = at(v);
      const chain = radialFor(c, r, hintX, hintZ);
      if (previous) stitch(previous, chain);
      previous = chain;
    }
  };
  for (let c = 0; c < lg.width; c++) {
    for (const dc of [-1, 1]) {
      let start = -1;
      for (let r = 0; r < lg.height; r++) {
        const boundary = r < lg.height - 1 && localValid(c, r) && !localValid(c + dc, r);
        if (boundary && start < 0) start = r;
        if (!boundary && start >= 0) {
          stitchRun(c + (dc > 0 ? 1 : 0), start, r, false, dc, 0);
          start = -1;
        }
      }
    }
  }
  for (let r = 0; r < lg.height; r++) {
    for (const dr of [-1, 1]) {
      let start = -1;
      for (let c = 0; c < lg.width; c++) {
        const boundary = c < lg.width - 1 && localValid(c, r) && !localValid(c, r + dr);
        if (boundary && start < 0) start = c;
        if (!boundary && start >= 0) {
          stitchRun(r + (dr > 0 ? 1 : 0), start, c, true, 0, dr);
          start = -1;
        }
      }
    }
  }
  for (const [key, chain] of radials) {
    if (!chain.length) continue;
    metrics.seamVerticesSnapped++;
  }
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
