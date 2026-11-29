import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SeasonId } from '../types/game';
import {
  attachRoofSeasonShader,
  attachTerrainMicroDetail,
  type SeasonUniforms,
  synthesizeSeynodGround,
} from './groundSynthesizer';
import {
  createBuildingFacadeTexture,
  createPlasterWallTexture,
  createRoofTexture,
  createSoftShadowTexture,
} from './skyDome';

export interface RawSurveyData {
  H: string;
  T?: string;
  B: string;
  R: number;
  M: string;
  TR: string;
  start: [number, number];
  benches: Array<[number, number, number]>;
  door: [number, number];
  schoolDoor?: [number, number];
  wp: Array<[number, number]>;
  adj: number[][];
  km?: number;
  kv?: number;
  hw?: number;
  connector?: Array<[number, number]>;
}

export interface BenchSpot {
  id: string;
  x: number;
  z: number;
  ry: number;
}

export interface LampSpot {
  x: number;
  y: number;
  z: number;
}

export interface SeynodWorldData {
  km: number;
  kv: number;
  hw: number;
  rr: number;
  cel: number;
  getHeight: (x: number, z: number) => number;
  isBlocked: (x: number, z: number) => boolean;
  benches: BenchSpot[];
  lamps: LampSpot[];
  aptDoor: { x: number; z: number; exitX: number; exitZ: number; exitYaw: number };
  schoolDoor: { x: number; z: number; exitX: number; exitZ: number; exitYaw: number };
  startPos: { x: number; z: number; yaw: number };
  waypoints: Array<[number, number]>;
  adj: number[][];
  minimapCanvas: HTMLCanvasElement;
  shadowTexture: THREE.CanvasTexture;
  exteriorGroup: THREE.Group;
  applySeason: (season: SeasonId) => void;
  setLampGlow: (nightFactor: number) => void;
  dispose: () => void;
  sectorId?: string;
  linkTarget?: string;
  linkPoint?: { x: number; z: number; yaw: number };
  treeSpots?: Array<{ x: number; y: number; z: number; kind: number; s: number }>;
  treeMeshes?: { trunks: THREE.InstancedMesh; crowns: THREE.InstancedMesh };
  bakedStreamer?: { update: (pos: THREE.Vector3) => void; dispose: () => void };
}

/** Le relevé est binaire encodé : une troncature silencieure donne du NaN partout. */
function validateSurveyData(D: RawSurveyData): void {
  const fail = (detail: string): never => {
    throw new Error(`Relevé de Seynod invalide : ${detail}`);
  };
  if (!D || typeof D !== 'object') fail('données manquantes');
  if (!Number.isInteger(D.R) || D.R <= 0) fail('résolution R invalide');
  if (D.km != null && (!Number.isFinite(D.km) || D.km <= 0)) fail('km invalide');
  if (D.kv != null && (!Number.isFinite(D.kv) || D.kv <= 0)) fail('kv invalide');
  if (D.hw != null && (!Number.isInteger(D.hw) || D.hw < 161)) fail('hw invalide');
  const decodedLength = (key: string): number => {
    const value = (D as unknown as Record<string, unknown>)[key];
    if (typeof value !== 'string') fail(`${key} manquant`);
    try {
      return atob(value as string).length;
    } catch {
      return fail(`${key} n’est pas du base64`);
    }
  };
  if (decodedLength('H') < 161 * 161) fail('carte de hauteur H trop courte (161×161 attendu)');
  if (decodedLength('M') < Math.ceil((D.R * D.R) / 8)) fail('masque M trop court');
  if (decodedLength('B') % 6 !== 0) fail('géométrie B tronquée');
  if (decodedLength('TR') % 6 !== 0) fail('arbres TR tronqués');
  if (!Array.isArray(D.benches) || !Array.isArray(D.wp) || !Array.isArray(D.adj)) fail('listes manquantes');
  if (!Array.isArray(D.start) || D.start.length < 2 || !Array.isArray(D.door) || D.door.length < 2) {
    fail('positions de départ / porte manquantes');
  }
  if (D.benches.some((b) => !Array.isArray(b) || b.length < 3)) fail('banc mal formé');
  if (D.wp.some((p) => !Array.isArray(p) || p.length < 2)) fail('waypoint mal formé');
  if (D.adj.some((row) => !Array.isArray(row))) fail('adjacence mal formée');
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function seededRand(seedRef: { v: number }): number {
  let t = (seedRef.v = (seedRef.v + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Canopée organique optimisée (~60 triangles par arbre au lieu de 320),
 * avec dégradé lumineux vertical précalculé en vertexColors.
 */
function buildOrganicCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number]> = [
    [0, 0.25, 0, 2.05],
    [-1.02, -0.28, 0.68, 1.44],
    [1.06, -0.22, -0.62, 1.38],
  ];
  for (const [cx, cy, cz, r] of specs) {
    const g = new THREE.IcosahedronGeometry(r, 0);
    const pos = g.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const wobble = 1 + Math.sin(vx * 1.9 + vz * 1.5) * 0.13;
      const py = vy * 0.88 + cy;
      pos.setXYZ(i, vx * wobble + cx, py, vz * wobble + cz);
      const shade = Math.max(0.68, Math.min(1.06, 0.84 + py * 0.1));
      cols[i * 3] = shade;
      cols[i * 3 + 1] = shade;
      cols[i * 3 + 2] = shade;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

function freezeStatic(obj: THREE.Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

export async function loadSeynodWorld(url = '/data/seynod-survey.json'): Promise<SeynodWorldData> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Impossible de charger le relevé de Seynod (${response.status})`);
  }
  const sectorId = url.match(/\/data\/sectors\/([a-z0-9-]+)\.json/i)?.[1] ?? 'seynod';
  const linkTarget = sectorId === 'valvert' ? 'oldtown' : sectorId === 'oldtown' ? 'valvert' : undefined;
  const D = (await response.json()) as RawSurveyData;

  validateSurveyData(D);

  const KM = D.km ?? 2.8;
  const KV = D.kv ?? 1.6;
  const HW = D.hw ?? 161;
  const CENTER = (HW - 1) / 2;
  const STEP = 2;
  const GW = Math.floor((HW - 1) / STEP) + 1; // 81x81, 12 800 triangles
  const H8 = decodeBase64Bytes(D.H);
  const hz = (i: number, j: number): number => (H8[j * HW + i] / 15) * KV;
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

  /**
   * Hauteur "physique" = interpolation exacte du mesh rendu (triangles A-B-C et
   * B-D-C), et non une interpolation bilinéaire plus fine. Avant cet alignement,
   * les pieds/pnj pouvaient être à plus de 2 m de la surface affichée.
   */
  const getHeight = (X: number, Z: number): number => {
    const x = clamp(X / KM + CENTER, 0, HW - 1 - 1e-6);
    const y = clamp(-Z / KM + CENTER, 0, HW - 1 - 1e-6);
    const gi = Math.min(GW - 2, Math.floor(x / STEP));
    const gj = Math.min(GW - 2, Math.floor(y / STEP));
    const fx = clamp((x - gi * STEP) / STEP, 0, 1);
    const fy = clamp((y - gj * STEP) / STEP, 0, 1);
    const i = gi * STEP;
    const j = gj * STEP;
    const a = hz(i, j);
    const b = hz(i + STEP, j);
    const c = hz(i, j + STEP);
    const d = hz(i + STEP, j + STEP);
    return fx + fy <= 1 ? a + fx * (b - a) + fy * (c - a) : d + (1 - fx) * (c - d) + (1 - fy) * (b - d);
  };

  const RR = D.R;
  const CEL = (HW - 1) / RR;
  const mk = decodeBase64Bytes(D.M);
  const BL = new Uint8Array(RR * RR);
  for (let i = 0; i < RR * RR; i++) {
    BL[i] = (mk[i >> 3] >> (7 - (i & 7))) & 1;
  }

  const cellOf = (X: number, Z: number): number => {
    const i = Math.floor((X / KM + CENTER) / CEL);
    const j = Math.floor((CENTER + Z / KM) / CEL);
    return i < 0 || j < 0 || i >= RR || j >= RR ? -1 : j * RR + i;
  };

  const isBlocked = (X: number, Z: number): boolean => {
    const c = cellOf(X, Z);
    return c < 0 || BL[c] === 1;
  };

  // Coordonnées clés du relevé réel
  const benches: BenchSpot[] = D.benches.map((b, idx) => ({
    id: `bench-${idx}`,
    x: b[0] * KM,
    z: -b[1] * KM,
    ry: b[2],
  }));

  const waypoints: Array<[number, number]> = D.wp.map((p) => [p[0] * KM, -p[1] * KM]);

  const startX = D.start[0] * KM;
  const startZ = -D.start[1] * KM;
  const startYaw = benches.length
    ? Math.atan2(-(benches[0].x - startX), -(benches[0].z - startZ))
    : Math.PI;

  const aptX = D.door[0] * KM;
  const aptZ = -D.door[1] * KM;
  const aptFaceYaw = Math.atan2(startX - aptX, startZ - aptZ);
  const aptExitX = aptX + Math.sin(aptFaceYaw) * 3.2;
  const aptExitZ = aptZ + Math.cos(aptFaceYaw) * 3.2;

  const schoolX = D.schoolDoor ? D.schoolDoor[0] * KM : 60.8;
  const schoolZ = D.schoolDoor ? -D.schoolDoor[1] * KM : -81.9;
  const schoolFaceYaw = -Math.PI / 2;
  const schoolExitX = 57.8;
  const schoolExitZ = -81.9;

  // Décodage préalable des bâtiments et arbres pour synthèse propre du sol + minimap
  const rawB = decodeBase64Bytes(D.B);
  const qB = new Int16Array(rawB.buffer, rawB.byteOffset, rawB.byteLength / 2);
  const bVertCount = qB.length / 3;
  const bPositions = new Float32Array(qB.length);
  for (let i = 0; i < bVertCount; i++) {
    bPositions[i * 3] = (qB[i * 3] / 100) * KM;
    bPositions[i * 3 + 1] = (qB[i * 3 + 2] / 100 - 1) * KV;
    bPositions[i * 3 + 2] = (-qB[i * 3 + 1] / 100) * KM;
  }

  const rawTr = decodeBase64Bytes(D.TR);
  const qTr = new Int16Array(rawTr.buffer, rawTr.byteOffset, rawTr.byteLength / 2);
  const treeCount = qTr.length / 3;
  const treeCoords: Array<{ x: number; z: number; kind: number }> = [];
  for (let i = 0; i < treeCount; i++) {
    const x = (qTr[i * 3] / 100) * KM;
    const z = (-qTr[i * 3 + 1] / 100) * KM;
    treeCoords.push({ x, z, kind: qTr[i * 3 + 2] });
    const c = cellOf(x, z);
    if (c >= 0) BL[c] = 1;
  }

  const exteriorGroup = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const shadowTexture = createSoftShadowTexture();
  disposables.push(shadowTexture);

  // 1. Sol réel synthétisé depuis le relevé + micro-détail procédural monde (net à courte distance)
  const { groundTexture, minimapCanvas } = synthesizeSeynodGround({
    km: KM,
    rr: RR,
    blockedMask: BL,
    buildingCoords: bPositions,
    treeCoords,
    benches,
    waypoints,
    adj: D.adj,
    startPos: { x: startX, z: startZ },
    aptDoor: { x: aptX, z: aptZ, exitX: aptExitX, exitZ: aptExitZ },
    schoolDoor: { x: schoolX, z: schoolZ, exitX: schoolExitX, exitZ: schoolExitZ },
    getHeight,
    worldHalf: CENTER * KM,
  });

  const terrainPos = new Float32Array(GW * GW * 3);
  const terrainUv = new Float32Array(GW * GW * 2);
  const terrainIdx: number[] = [];
  for (let gj = 0; gj < GW; gj++) {
    const j = gj * STEP;
    for (let gi = 0; gi < GW; gi++) {
      const i = gi * STEP;
      const n = gj * GW + gi;
      terrainPos[n * 3] = (i - CENTER) * KM;
      terrainPos[n * 3 + 1] = hz(i, j);
      terrainPos[n * 3 + 2] = -(j - CENTER) * KM;
      terrainUv[n * 2] = i / (HW - 1);
      terrainUv[n * 2 + 1] = j / (HW - 1);
      if (gi < GW - 1 && gj < GW - 1) {
        terrainIdx.push(n, n + 1, n + GW, n + 1, n + GW + 1, n + GW);
      }
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(terrainPos, 3));
  terrainGeo.setAttribute('uv', new THREE.BufferAttribute(terrainUv, 2));
  terrainGeo.setIndex(terrainIdx);
  terrainGeo.computeVertexNormals();

  const seasonUniforms: SeasonUniforms = {
    uSnowFactor: { value: 0 },
    uSpringLush: { value: 0 },
    uSummerWarm: { value: 0 },
  };

  const terrainMat = new THREE.MeshLambertMaterial({ map: groundTexture });
  attachTerrainMicroDetail(terrainMat, seasonUniforms);
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  freezeStatic(terrainMesh);
  exteriorGroup.add(terrainMesh);
  disposables.push(terrainGeo, terrainMat, groundTexture);

  // Chunks binaires cuits hors ligne (routes, parcs, eau, sols). L'OBJ n'est
  // jamais lu ici : seulement un manifeste et un .bin quantifié.
  let baked: { group: THREE.Group; dispose: () => void } | null = null;
  let bakedBuildings: { group: THREE.Group; dispose: () => void } | null = null;
  let bakedStreamer: { update: (pos: THREE.Vector3) => void; dispose: () => void } | null = null;
  const facadeTex = createBuildingFacadeTexture();
  disposables.push(facadeTex);
  if (sectorId !== 'seynod') {
    const requestedLod = new URLSearchParams(window.location.search).get('lod');
    const lod = requestedLod === 'lod0' || requestedLod === 'lod2' ? requestedLod : 'lod1';
    try {
      const { BakedStreamer, loadBakedSector, loadBakedBuildings } = await import('./bakedSector');
      const streamer = new BakedStreamer(sectorId, lod, facadeTex);
      if (await streamer.init()) {
        bakedStreamer = streamer;
        exteriorGroup.add(streamer.group);
      } else {
        baked = await loadBakedSector(sectorId, lod);
        if (baked) exteriorGroup.add(baked.group);
        bakedBuildings = await loadBakedBuildings(sectorId, lod, facadeTex);
        if (bakedBuildings) exteriorGroup.add(bakedBuildings.group);
      }
    } catch {
      // Le rendu procédural reste le fallback si les chunks sont absents.
    }
  }

  // Rue de Loverchy : ruban de chaussée reliant les deux secteurs (monde fusionné).
  if (D.connector && D.connector.length >= 2) {
    const roadPos: number[] = [];
    const roadIdx: number[] = [];
    const halfWidth = 3.2;
    const pts = D.connector.map(([gx, gy]) => ({
      x: gx * KM,
      z: -gy * KM,
    }));
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const p = pts[i];
      for (const side of [-1, 1]) {
        const x = p.x + nx * halfWidth * side;
        const z = p.z + nz * halfWidth * side;
        roadPos.push(x, getHeight(x, z) + 0.05, z);
      }
      if (i > 0) {
        const a = (i - 1) * 2;
        const b = i * 2;
        roadIdx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const roadMat = new THREE.MeshLambertMaterial({ color: 0x30363d, side: THREE.DoubleSide });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    freezeStatic(roadMesh);
    exteriorGroup.add(roadMesh);
    disposables.push(roadGeo, roadMat);
  }

  // 2. Bâtiments réels de Seynod : regroupement par bâtiment connexe (Union-Find),
  // séparation façades multi-étages / annexes enduites / toitures, zéro damier arbitraire
  // Conserve les faces murales (après pose au sol) pour aligner les portes d'entrée.
  const facadeTriangles: Array<{ v: Array<[number, number, number]>; nx: number; nz: number; root: number }> = [];
  if (!bakedBuildings && !bakedStreamer) {
    const triCount = (bVertCount / 3) | 0;

    // Union-Find sur sommets 2D quantifiés pour regrouper les triangles d'un même bâtiment
    const parent = new Int32Array(triCount);
    for (let i = 0; i < triCount; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const vertToTri = new Map<number, number>();
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = t * 3 + k;
        const key = ((qB[vi * 3] + 32768) << 16) | (qB[vi * 3 + 1] + 32768);
        const prev = vertToTri.get(key);
        if (prev !== undefined) union(t, prev);
        else vertToTri.set(key, t);
      }
    }

    interface BldgBounds {
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      minZ: number;
      maxZ: number;
      hash: number;
    }
    const clusterStats = new Map<number, BldgBounds>();
    for (let t = 0; t < triCount; t++) {
      const r = find(t);
      let st = clusterStats.get(r);
      if (!st) {
        const qx = qB[t * 9];
        const qy = qB[t * 9 + 1];
        const h = Math.abs(Math.imul(qx + 37, 73856093) ^ Math.imul(qy + 19, 19349663));
        st = {
          minX: 1e9,
          maxX: -1e9,
          minY: 1e9,
          maxY: -1e9,
          minZ: 1e9,
          maxZ: -1e9,
          hash: h,
        };
        clusterStats.set(r, st);
      }
      for (let k = 0; k < 3; k++) {
        const idx = (t * 3 + k) * 3;
        const px = bPositions[idx];
        const py = bPositions[idx + 1];
        const pz = bPositions[idx + 2];
        if (px < st.minX) st.minX = px;
        if (px > st.maxX) st.maxX = px;
        if (py < st.minY) st.minY = py;
        if (py > st.maxY) st.maxY = py;
        if (pz < st.minZ) st.minZ = pz;
        if (pz > st.maxZ) st.maxZ = pz;
      }
    }

    // Pose au sol : chaque bâtiment est translate verticalement du décalage médian
    // entre ses pieds de façade et la surface réellement rendue. Le relevé est dans
    // un repère décalé (mesuré : ~0,9 m en moyenne, jusqu'à 4 m sur certains).
    const triRoot = new Int32Array(triCount);
    for (let t = 0; t < triCount; t++) triRoot[t] = find(t);
    const groundDeltas = new Map<number, number[]>();
    for (let t = 0; t < triCount; t++) {
      const st = clusterStats.get(triRoot[t])!;
      for (let k = 0; k < 3; k++) {
        const idx = (t * 3 + k) * 3;
        const px = bPositions[idx];
        const py = bPositions[idx + 1];
        const pz = bPositions[idx + 2];
        if (py > st.minY + 1.2) continue;
        const delta = getHeight(px, pz) - py;
        if (!Number.isFinite(delta) || Math.abs(delta) > 12) continue;
        const arr = groundDeltas.get(triRoot[t]) ?? [];
        arr.push(delta);
        groundDeltas.set(triRoot[t], arr);
      }
    }
    const baseOffsets = new Map<number, number>();
    for (const [root, deltas] of groundDeltas) {
      if (deltas.length === 0) continue;
      deltas.sort((a, b) => a - b);
      baseOffsets.set(root, clamp(deltas[Math.floor(deltas.length / 2)], -8, 8));
    }
    for (let t = 0; t < triCount; t++) {
      const shift = baseOffsets.get(triRoot[t]) ?? 0;
      if (shift === 0) continue;
      for (let k = 0; k < 3; k++) bPositions[(t * 3 + k) * 3 + 1] += shift;
    }
    for (const [root, shift] of baseOffsets) {
      const st = clusterStats.get(root)!;
      st.minY += shift;
      st.maxY += shift;
    }

    const wallPos: number[] = [];
    const wallCol: number[] = [];
    const wallUv: number[] = [];
    const plasterPos: number[] = [];
    const plasterCol: number[] = [];
    const plasterUv: number[] = [];
    const roofPos: number[] = [];
    const roofCol: number[] = [];
    const roofUv: number[] = [];

    const facadePalette: Array<[number, number, number]> = [
      [0.95, 0.92, 0.87], // Enduit savoyard crème
      [0.90, 0.87, 0.81], // Pierre calcaire claire
      [0.89, 0.84, 0.76], // Ocre doux
      [0.87, 0.88, 0.89], // Béton clair minéral
      [0.88, 0.89, 0.85], // Sauge très pâle
    ];

    const roofPalette: Array<[number, number, number]> = [
      [0.54, 0.35, 0.29], // Tuile terre cuite
      [0.44, 0.45, 0.49], // Ardoise / zinc savoyard
      [0.57, 0.54, 0.49], // Toit-terrasse gravillonné
    ];

    // Une façade = un plan vertical stable. Les UV étaient calculés par triangle
    // (tangente et origine différentes) : les fenêtres se coupaient à chaque diagonale.
    const BAY = 2.2;
    const TILE_W = BAY * 4;
    const STOREY = 3.1;
    interface FacadeSegment {
      tx: number;
      tz: number;
      nx: number;
      nz: number;
      d: number;
      uOrigin: number;
      vOrigin: number;
      minU: number;
      maxU: number;
      maxY: number;
    }
    const segments = new Map<string, FacadeSegment>();
    for (let t = 0; t < triCount; t++) {
      const i0 = t * 9;
      const ax = bPositions[i0];
      const ay = bPositions[i0 + 1];
      const az = bPositions[i0 + 2];
      const ux = bPositions[i0 + 3] - ax;
      const uy = bPositions[i0 + 4] - ay;
      const uz = bPositions[i0 + 5] - az;
      const vx = bPositions[i0 + 6] - ax;
      const vy = bPositions[i0 + 7] - ay;
      const vz = bPositions[i0 + 8] - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      if (Math.abs(ny) > 0.48) continue;
      // Orientation canonique : deux faces opposées ne doivent pas se mirer.
      if (nx < -1e-6 || (Math.abs(nx) < 1e-6 && nz < 0)) {
        nx = -nx;
        nz = -nz;
      }
      const hLen = Math.hypot(nx, nz) || 1;
      nx /= hLen;
      nz /= hLen;
      const tx = -nz;
      const tz = nx;
      const d = nx * ax + nz * az;
      const azBin = Math.round(Math.atan2(nz, nx) / (Math.PI / 12));
      const key = `${triRoot[t]}|${azBin}|${Math.round(d * 2)}`;
      let seg = segments.get(key);
      if (!seg) {
        seg = {
          tx,
          tz,
          nx,
          nz,
          d,
          uOrigin: 0,
          vOrigin: clusterStats.get(triRoot[t])!.minY,
          minU: Infinity,
          maxU: -Infinity,
          maxY: -Infinity,
        };
        segments.set(key, seg);
      }
      for (let k = 0; k < 3; k++) {
        const idx = (t * 3 + k) * 3;
        const u = bPositions[idx] * tx + bPositions[idx + 2] * tz;
        if (u < seg.minU) seg.minU = u;
        if (u > seg.maxU) seg.maxU = u;
        if (bPositions[idx + 1] > seg.maxY) seg.maxY = bPositions[idx + 1];
      }
    }
    for (const seg of segments.values()) {
      seg.uOrigin = Math.floor(seg.minU / TILE_W) * TILE_W;
    }

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 9;
      const x0 = bPositions[i0];
      const y0 = bPositions[i0 + 1];
      const z0 = bPositions[i0 + 2];
      const x1 = bPositions[i0 + 3];
      const y1 = bPositions[i0 + 4];
      const z1 = bPositions[i0 + 5];
      const x2 = bPositions[i0 + 6];
      const y2 = bPositions[i0 + 7];
      const z2 = bPositions[i0 + 8];

      const ux = x1 - x0;
      const uy = y1 - y0;
      const uz = z1 - z0;
      const vx = x2 - x0;
      const vy = y2 - y0;
      const vz = z2 - z0;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const st = clusterStats.get(find(t))!;
      const clusterHash = st.hash;

      if (Math.abs(ny) > 0.48) {
        const rc = roofPalette[clusterHash % roofPalette.length];
        const shade = 0.92 + (clusterHash % 5) * 0.025;
        roofPos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
        for (let k = 0; k < 3; k++) {
          const px = k === 0 ? x0 : k === 1 ? x1 : x2;
          const pz = k === 0 ? z0 : k === 1 ? z1 : z2;
          roofCol.push(rc[0] * shade, rc[1] * shade, rc[2] * shade);
          roofUv.push(px * 0.14, pz * 0.14);
        }
      } else {
        facadeTriangles.push({ v: [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]], nx, nz, root: triRoot[t] });
        const fc = facadePalette[clusterHash % facadePalette.length];
        const hLen = Math.hypot(nx, nz) || 1;
        let ux = nx / hLen;
        let uz = nz / hLen;
        if (ux < -1e-6 || (Math.abs(ux) < 1e-6 && uz < 0)) {
          ux = -ux;
          uz = -uz;
        }
        const azBin = Math.round(Math.atan2(uz, ux) / (Math.PI / 12));
        const dFace = ux * x0 + uz * z0;
        const seg = segments.get(`${triRoot[t]}|${azBin}|${Math.round(dFace * 2)}`);
        const relH = st.maxY - st.minY;
        const minSpan = Math.min(st.maxX - st.minX, st.maxZ - st.minZ);
        const isMultiStory = relH >= 4.5 && minSpan >= 3.0 && !!seg && seg.maxY - seg.vOrigin >= 3.0;

        const verts: Array<[number, number, number]> = [
          [x0, y0, z0],
          [x1, y1, z1],
          [x2, y2, z2],
        ];

        if (isMultiStory && seg) {
          wallPos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
          for (const [px, py, pz] of verts) {
            const relY = py - getHeight(px, pz);
            const ao = clamp(0.78 + relY * 0.06, 0.78, 1.0);
            const plinth = relY < 2.2 ? 0.92 : 1.0;
            wallCol.push(fc[0] * ao * plinth, fc[1] * ao * plinth, fc[2] * ao * plinth);
            // UV monde : une origine par façade, pas par triangle.
            wallUv.push((px * seg.tx + pz * seg.tz - seg.uOrigin) / TILE_W, (py - seg.vOrigin) / STOREY);
          }
        } else {
          plasterPos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
          for (const [px, py, pz] of verts) {
            const relY = py - getHeight(px, pz);
            const ao = clamp(0.8 + relY * 0.05, 0.8, 1.0);
            plasterCol.push(fc[0] * ao * 0.95, fc[1] * ao * 0.95, fc[2] * ao * 0.95);
            const u = seg ? px * seg.tx + pz * seg.tz - seg.uOrigin : px + pz;
            plasterUv.push(u * 0.18, (py - st.minY) * 0.18);
          }
        }
      }
    }

    // Relief géométrique : plinthe, corniche, appuis et linteaux alignés sur les baies.
    const reliefGeos: THREE.BufferGeometry[] = [];
    const upVec = new THREE.Vector3(0, 1, 0);
    const addRelief = (
      seg: FacadeSegment,
      u: number,
      y: number,
      width: number,
      height: number,
      depth: number,
    ): void => {
      if (reliefGeos.length > 800) return;
      const px = u * seg.tx + seg.d * seg.nx;
      const pz = u * seg.tz + seg.d * seg.nz;
      const matrix = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(seg.nx, 0, seg.nz),
        upVec,
        new THREE.Vector3(seg.tx, 0, seg.tz),
      );
      matrix.setPosition(px + seg.nx * (depth * 0.5 + 0.02), y, pz + seg.nz * (depth * 0.5 + 0.02));
      const box = new THREE.BoxGeometry(depth, height, width);
      box.applyMatrix4(matrix);
      reliefGeos.push(box);
    };
    for (const seg of segments.values()) {
      const span = seg.maxU - seg.minU;
      if (span < 4 || seg.maxY - seg.vOrigin < 3) continue;
      const midU = (seg.minU + seg.maxU) * 0.5;
      addRelief(seg, midU, seg.vOrigin + 0.18, span, 0.36, 0.14);
      addRelief(seg, midU, seg.maxY - 0.12, span, 0.24, 0.32);
      const firstK = Math.ceil((seg.minU - seg.uOrigin) / BAY - 0.5);
      for (let k = firstK; seg.uOrigin + (k + 0.5) * BAY <= seg.maxU; k++) {
        const u = seg.uOrigin + (k + 0.5) * BAY;
        for (let f = 0; seg.vOrigin + f * STOREY + 2.6 < seg.maxY - 0.2; f++) {
          const base = seg.vOrigin + f * STOREY;
          addRelief(seg, u, base + 0.9, 1.08, 0.09, 0.24);
          addRelief(seg, u, base + 2.42, 1.14, 0.12, 0.16);
        }
      }
    }

    const plasterTex = createPlasterWallTexture();
    const roofTex = createRoofTexture();

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
    wallGeo.computeVertexNormals();

    const wallMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: facadeTex,
    });
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    freezeStatic(wallMesh);
    exteriorGroup.add(wallMesh);

    const plasterGeo = new THREE.BufferGeometry();
    plasterGeo.setAttribute('position', new THREE.Float32BufferAttribute(plasterPos, 3));
    plasterGeo.setAttribute('color', new THREE.Float32BufferAttribute(plasterCol, 3));
    plasterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(plasterUv, 2));
    plasterGeo.computeVertexNormals();

    const plasterMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: plasterTex,
    });
    const plasterMesh = new THREE.Mesh(plasterGeo, plasterMat);
    freezeStatic(plasterMesh);
    exteriorGroup.add(plasterMesh);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofCol, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
    roofGeo.computeVertexNormals();

    const roofMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: roofTex,
    });
    attachRoofSeasonShader(roofMat, seasonUniforms);
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    freezeStatic(roofMesh);
    exteriorGroup.add(roofMesh);

    if (reliefGeos.length > 0) {
      const reliefGeo = mergeGeometries(reliefGeos, false);
      reliefGeos.forEach((g) => g.dispose());
      const reliefMat = new THREE.MeshLambertMaterial({ color: 0xbdb5a6 });
      const reliefMesh = new THREE.Mesh(reliefGeo, reliefMat);
      freezeStatic(reliefMesh);
      exteriorGroup.add(reliefMesh);
      disposables.push(reliefGeo, reliefMat);
    }

    // Semelle : comble l'espace restant sous les pieds de façade quand le sol est en pente.
    const skirtPos: number[] = [];
    const seenEdges = new Set<string>();
    const edgeKey = (a: [number, number, number], b: [number, number, number]): string =>
      [a, b]
        .map((p) => `${Math.round(p[0] * 100)}:${Math.round(p[2] * 100)}`)
        .sort()
        .join('|');
    for (const tri of facadeTriangles) {
      const st = clusterStats.get(tri.root)!;
      for (let e = 0; e < 3; e++) {
        const a = tri.v[e];
        const b = tri.v[(e + 1) % 3];
        if (a[1] > st.minY + 1.2 || b[1] > st.minY + 1.2) continue;
        const da = a[1] - getHeight(a[0], a[2]);
        const db = b[1] - getHeight(b[0], b[2]);
        if (da < 0.08 && db < 0.08) continue;
        if (da > 2.5 || db > 2.5) continue;
        const key = edgeKey(a, b);
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        const ga = Math.min(getHeight(a[0], a[2]) - 0.06, a[1]);
        const gb = Math.min(getHeight(b[0], b[2]) - 0.06, b[1]);
        skirtPos.push(
          a[0], a[1], a[2], b[0], gb, b[2], b[0], b[1], b[2],
          a[0], a[1], a[2], a[0], ga, a[2], b[0], gb, b[2],
        );
      }
    }
    if (skirtPos.length > 0) {
      const skirtGeo = new THREE.BufferGeometry();
      skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
      skirtGeo.computeVertexNormals();
      const skirtMat = new THREE.MeshLambertMaterial({ color: 0x8f887e, side: THREE.DoubleSide });
      const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
      freezeStatic(skirtMesh);
      exteriorGroup.add(skirtMesh);
      disposables.push(skirtGeo, skirtMat);
    }

    disposables.push(
      wallGeo,
      wallMat,
      plasterGeo,
      plasterMat,
      plasterTex,
      roofGeo,
      roofMat,
      roofTex,
    );
  }

  // 3. Arbres naturels organiques (~60 tris/arbre) + buissons de sous-bois instanciés
  let treeMeshes: { trunks: THREE.InstancedMesh; crowns: THREE.InstancedMesh } | undefined;
  let treeSpots: Array<{ x: number; y: number; z: number; kind: number; s: number }> = [];
  let crownsInstanced: THREE.InstancedMesh | null = null;
  let shrubsInstanced: THREE.InstancedMesh | null = null;
  const shrubTreeKinds: number[] = [];
  {
    const trunkGeo = new THREE.CylinderGeometry(0.15, 0.28, 4.1, 6);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x563f2a });
    const crownGeo = buildOrganicCanopyGeometry();
    const crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treeCount);
    crownsInstanced = crowns;
    treeMeshes = { trunks, crowns };

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const pal = [0x937236, 0x457338, 0x315936];
    const seed = { v: 7 };
    treeSpots = [];

    const shrubPositions: Array<{ x: number; z: number; s: number; c: number; kind: number }> = [];

    for (let i = 0; i < treeCount; i++) {
      const tr = treeCoords[i];
      const s = 0.78 + seededRand(seed) * 0.56;
      const rot = seededRand(seed) * Math.PI * 2;
      const y = getHeight(tr.x, tr.z);

      dummy.position.set(tr.x, y + 1.95 * s, tr.z);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tr.x, y + 4.95 * s, tr.z);
      dummy.rotation.set(0, rot + 0.5, 0);
      dummy.scale.set(s * 0.98, s * (0.9 + seededRand(seed) * 0.24), s * 0.98);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      crowns.setColorAt(i, color.setHex(pal[tr.kind] ?? pal[1]));
      treeSpots.push({ x: tr.x, y, z: tr.z, kind: tr.kind ?? 1, s });

      if (i % 3 === 0) {
        const ang = seededRand(seed) * Math.PI * 2;
        const dist = 1.6 + seededRand(seed) * 1.6;
        const bx = tr.x + Math.cos(ang) * dist;
        const bz = tr.z + Math.sin(ang) * dist;
        shrubPositions.push({
          x: bx,
          z: bz,
          s: 0.65 + seededRand(seed) * 0.55,
          c: tr.kind === 0 ? 0x6c6d36 : 0x3d6634,
          kind: tr.kind,
        });
      }
    }

    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    trunks.computeBoundingSphere();
    crowns.computeBoundingSphere();

    freezeStatic(trunks);
    freezeStatic(crowns);
    exteriorGroup.add(trunks, crowns);
    disposables.push(trunkGeo, trunkMat, crownGeo, crownMat);

    if (shrubPositions.length > 0) {
      const shrubGeo = new THREE.DodecahedronGeometry(0.75, 0);
      shrubGeo.scale(1.2, 0.72, 1.15);
      const shrubMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubPositions.length);
      shrubsInstanced = shrubs;
      shrubPositions.forEach((sb, idx) => {
        shrubTreeKinds.push(sb.kind);
        const sy = getHeight(sb.x, sb.z);
        dummy.position.set(sb.x, sy + 0.35 * sb.s, sb.z);
        dummy.rotation.set(0, idx * 1.1, 0);
        dummy.scale.setScalar(sb.s);
        dummy.updateMatrix();
        shrubs.setMatrixAt(idx, dummy.matrix);
        shrubs.setColorAt(idx, color.setHex(sb.c));
      });
      shrubs.instanceMatrix.needsUpdate = true;
      if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
      shrubs.computeBoundingSphere();
      freezeStatic(shrubs);
      exteriorGroup.add(shrubs);
      disposables.push(shrubGeo, shrubMat);
    }
  }

  // 4. Bancs du parc fusionnés en 2 géométries statiques + ombres instanciées (3 draw calls)
  {
    const woodGeos: THREE.BufferGeometry[] = [];
    const ironGeos: THREE.BufferGeometry[] = [];
    const benchShadowGeo = new THREE.PlaneGeometry(2.2, 1.1);
    const benchShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
    });
    const benchShadows = new THREE.InstancedMesh(benchShadowGeo, benchShadowMat, benches.length);

    const mat4 = new THREE.Matrix4();
    const rotMat = new THREE.Matrix4();
    const dummy = new THREE.Object3D();

    const plankSpecs: Array<[number, number, number, number, number, number]> = [
      [1.65, 0.06, 0.16, 0, 0.45, -0.15],
      [1.65, 0.06, 0.16, 0, 0.45, 0.04],
      [1.65, 0.06, 0.16, 0, 0.45, 0.22],
      [1.65, 0.22, 0.05, 0, 0.72, -0.22],
      [1.65, 0.16, 0.05, 0, 0.92, -0.22],
    ];
    const ironSpecs: Array<[number, number, number, number, number, number]> = [
      [0.07, 0.45, 0.44, -0.7, 0.22, 0.02],
      [0.07, 0.45, 0.44, 0.7, 0.22, 0.02],
    ];

    benches.forEach((b, idx) => {
      const by = getHeight(b.x, b.z);
      rotMat.makeRotationY(b.ry);

      for (const [w, h, d, px, py, pz] of plankSpecs) {
        const g = new THREE.BoxGeometry(w, h, d);
        mat4.makeTranslation(px, py, pz).premultiply(rotMat);
        mat4.elements[12] += b.x;
        mat4.elements[13] += by;
        mat4.elements[14] += b.z;
        g.applyMatrix4(mat4);
        woodGeos.push(g);
      }

      for (const [w, h, d, px, py, pz] of ironSpecs) {
        const g = new THREE.BoxGeometry(w, h, d);
        mat4.makeTranslation(px, py, pz).premultiply(rotMat);
        mat4.elements[12] += b.x;
        mat4.elements[13] += by;
        mat4.elements[14] += b.z;
        g.applyMatrix4(mat4);
        ironGeos.push(g);
      }

      dummy.position.set(b.x, by + 0.03, b.z);
      dummy.rotation.set(-Math.PI / 2, 0, b.ry);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      benchShadows.setMatrixAt(idx, dummy.matrix);
    });

    if (woodGeos.length > 0) {
      const mergedWood = mergeGeometries(woodGeos, false);
      const woodMat = new THREE.MeshLambertMaterial({ color: 0x8d6c45 });
      const woodMesh = new THREE.Mesh(mergedWood, woodMat);
      freezeStatic(woodMesh);
      exteriorGroup.add(woodMesh);
      woodGeos.forEach((g) => g.dispose());
      disposables.push(mergedWood, woodMat);
    }
    if (ironGeos.length > 0) {
      const mergedIron = mergeGeometries(ironGeos, false);
      const ironMat = new THREE.MeshLambertMaterial({ color: 0x2c3034 });
      const ironMesh = new THREE.Mesh(mergedIron, ironMat);
      freezeStatic(ironMesh);
      exteriorGroup.add(ironMesh);
      ironGeos.forEach((g) => g.dispose());
      disposables.push(mergedIron, ironMat);
    }

    benchShadows.instanceMatrix.needsUpdate = true;
    benchShadows.computeBoundingSphere();
    freezeStatic(benchShadows);
    exteriorGroup.add(benchShadows);
    disposables.push(benchShadowGeo, benchShadowMat);
  }

  // 5. Lampadaires de quartier instanciés + positions pour éclairage dynamique de proximité
  const lamps: LampSpot[] = [];
  let lampBulbMat: THREE.MeshBasicMaterial | null = null;
  let lampPoolMat: THREE.MeshBasicMaterial | null = null;
  {
    const lampIndices = [0, 4, 5, 8, 9, 12];
    const lampCandidates: LampSpot[] = [];
    lampIndices.forEach((idx) => {
      const wp = D.wp[idx];
      if (!wp) return;
      const lx = wp[0] * KM + 1.8;
      const lz = -wp[1] * KM + 1.2;
      const ly = getHeight(lx, lz);
      lampCandidates.push({ x: lx, y: ly, z: lz });
    });
    // Lampadaires devant l'immeuble et le lycée pour guider l'œil au crépuscule
    lampCandidates.push(
      { x: aptExitX + 2.4, y: getHeight(aptExitX + 2.4, aptExitZ + 1.4), z: aptExitZ + 1.4 },
      { x: schoolExitX - 1.5, y: getHeight(schoolExitX - 1.5, schoolExitZ + 2.5), z: schoolExitZ + 2.5 },
    );
    lamps.push(...lampCandidates);

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.08, 3.7, 7);
    const headGeo = new THREE.SphereGeometry(0.16, 8, 6);
    const poolGeo = new THREE.PlaneGeometry(5.8, 5.8);

    const poleMat = new THREE.MeshLambertMaterial({ color: 0x272d33 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe0ac });
    const poolMat = new THREE.MeshBasicMaterial({
      color: 0xffba6a,
      map: shadowTexture,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    lampBulbMat = bulbMat;
    lampPoolMat = poolMat;

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length);
    const bulbs = new THREE.InstancedMesh(headGeo, bulbMat, lamps.length);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, lamps.length);
    const dummy = new THREE.Object3D();

    lamps.forEach((lp, idx) => {
      dummy.position.set(lp.x, lp.y + 1.85, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(lp.x, lp.y + 3.72, lp.z);
      dummy.updateMatrix();
      bulbs.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(lp.x, lp.y + 0.05, lp.z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      pools.setMatrixAt(idx, dummy.matrix);
    });

    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    pools.instanceMatrix.needsUpdate = true;
    poles.computeBoundingSphere();
    bulbs.computeBoundingSphere();
    pools.computeBoundingSphere();
    freezeStatic(poles);
    freezeStatic(bulbs);
    freezeStatic(pools);
    exteriorGroup.add(poles, bulbs, pools);
    disposables.push(poleGeo, headGeo, poolGeo, poleMat, bulbMat, poolMat);
  }

  // 6. Portes d'entrée : Immeuble familial & Lycée
  /** Accroche la porte à la façade réelle la plus proche, face à la sortie. */
  const facadeAnchor = (
    refX: number,
    refZ: number,
    fallbackX: number,
    fallbackZ: number,
  ): { x: number; z: number; y: number; yaw: number; nx: number; nz: number } => {
    let best = Infinity;
    let px = fallbackX;
    let pz = fallbackZ;
    let nx = refX - fallbackX;
    let nz = refZ - fallbackZ;
    const fallbackLen = Math.hypot(nx, nz) || 1;
    nx /= fallbackLen;
    nz /= fallbackLen;
    for (const tri of facadeTriangles) {
      for (let e = 0; e < 3; e++) {
        const a = tri.v[e];
        const b = tri.v[(e + 1) % 3];
        const ex = b[0] - a[0];
        const ez = b[2] - a[2];
        const len2 = ex * ex + ez * ez;
        if (len2 < 1e-6) continue;
        const t = clamp(((refX - a[0]) * ex + (refZ - a[2]) * ez) / len2, 0, 1);
        const cx = a[0] + ex * t;
        const cz = a[2] + ez * t;
        const d2 = (cx - refX) ** 2 + (cz - refZ) ** 2;
        if (d2 >= best) continue;
        let wx = tri.nx;
        let wz = tri.nz;
        const h = Math.hypot(wx, wz) || 1;
        wx /= h;
        wz /= h;
        if ((refX - cx) * wx + (refZ - cz) * wz < 0) {
          wx = -wx;
          wz = -wz;
        }
        best = d2;
        px = cx;
        pz = cz;
        nx = wx;
        nz = wz;
      }
    }
    return { x: px, z: pz, y: getHeight(px, pz), yaw: Math.atan2(nx, nz), nx, nz };
  };

  const doorWoodMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2f });
  const frameMat = new THREE.MeshLambertMaterial({ color: 0x26292d });
  const schoolDoorMat = new THREE.MeshLambertMaterial({ color: 0x3b5266 });
  const warmLightMat = new THREE.MeshBasicMaterial({ color: 0xffd79e });
  disposables.push(doorWoodMat, frameMat, schoolDoorMat, warmLightMat);

  {
    const g = new THREE.Group();
    const doorGeo = new THREE.BoxGeometry(1.5, 2.35, 0.16);
    const frameGeo = new THREE.BoxGeometry(1.78, 2.52, 0.12);
    const transomGeo = new THREE.BoxGeometry(1.3, 0.25, 0.18);
    disposables.push(doorGeo, frameGeo, transomGeo);

    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.y = 1.26;
    const leaf = new THREE.Mesh(doorGeo, doorWoodMat);
    leaf.position.set(0, 1.18, 0.03);
    const transom = new THREE.Mesh(transomGeo, warmLightMat);
    transom.position.set(0, 2.25, 0.04);

    g.add(frame, leaf, transom);
    const anchor = facadeAnchor(aptExitX, aptExitZ, aptX, aptZ);
    g.position.set(anchor.x + anchor.nx * 0.08, anchor.y, anchor.z + anchor.nz * 0.08);
    g.rotation.y = anchor.yaw;
    freezeStatic(g);
    exteriorGroup.add(g);
  }

  {
    const g = new THREE.Group();
    const doorGeo = new THREE.BoxGeometry(2.1, 2.55, 0.18);
    const frameGeo = new THREE.BoxGeometry(2.45, 2.75, 0.14);
    const glassGeo = new THREE.BoxGeometry(1.6, 0.45, 0.2);
    disposables.push(doorGeo, frameGeo, glassGeo);

    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.y = 1.38;
    const leaf = new THREE.Mesh(doorGeo, schoolDoorMat);
    leaf.position.set(0, 1.28, 0.03);
    const transom = new THREE.Mesh(glassGeo, warmLightMat);
    transom.position.set(0, 2.35, 0.04);

    g.add(frame, leaf, transom);
    const anchor = facadeAnchor(schoolExitX, schoolExitZ, schoolX, schoolZ);
    g.position.set(anchor.x + anchor.nx * 0.08, anchor.y, anchor.z + anchor.nz * 0.08);
    g.rotation.y = anchor.yaw;
    freezeStatic(g);
    exteriorGroup.add(g);
  }

  const seasonPalettes: Record<SeasonId, [number, number, number]> = {
    spring: [0xd993a8, 0x5e9c46, 0x3b763c], // Cerisiers roses / jeunes pousses / feuillus verts
    summer: [0x51883c, 0x3c7131, 0x2a572c], // Verts denses et profonds
    autumn: [0x9c7232, 0x4b7438, 0x315936], // Dorés / roux / conifères
    winter: [0x8e9ba6, 0x626b6e, 0x2c4738], // Branches givrées / conifères sombres
  };
  const shrubPalettes: Record<SeasonId, [number, number]> = {
    spring: [0x75a654, 0x4b8542],
    summer: [0x4c7e3b, 0x356430],
    autumn: [0x6c6d36, 0x3d6634],
    winter: [0x7e8a92, 0x364f42],
  };

  const applySeason = (season: SeasonId) => {
    seasonUniforms.uSnowFactor.value = season === 'winter' ? 1 : 0;
    seasonUniforms.uSpringLush.value = season === 'spring' ? 1 : 0;
    seasonUniforms.uSummerWarm.value = season === 'summer' ? 1 : 0;

    const col = new THREE.Color();
    if (crownsInstanced) {
      const pal = seasonPalettes[season];
      for (let i = 0; i < treeCount; i++) {
        crownsInstanced.setColorAt(i, col.setHex(pal[treeCoords[i].kind] ?? pal[1]));
      }
      if (crownsInstanced.instanceColor) crownsInstanced.instanceColor.needsUpdate = true;
    }
    if (shrubsInstanced) {
      const sp = shrubPalettes[season];
      for (let i = 0; i < shrubTreeKinds.length; i++) {
        shrubsInstanced.setColorAt(i, col.setHex(shrubTreeKinds[i] === 0 ? sp[0] : sp[1]));
      }
      if (shrubsInstanced.instanceColor) shrubsInstanced.instanceColor.needsUpdate = true;
    }
  };

  const bulbOff = new THREE.Color(0x9ca4ad);
  const bulbOn = new THREE.Color(0xffe0ac);
  const setLampGlow = (nightFactor: number) => {
    if (lampBulbMat) {
      lampBulbMat.color.copy(bulbOff).lerp(bulbOn, nightFactor);
    }
    if (lampPoolMat) {
      lampPoolMat.opacity = nightFactor * 0.34;
    }
  };

  return {
    km: KM,
    kv: KV,
    hw: HW,
    rr: RR,
    cel: CEL,
    getHeight,
    isBlocked,
    benches,
    lamps,
    aptDoor: {
      x: aptX,
      z: aptZ,
      exitX: aptExitX,
      exitZ: aptExitZ,
      exitYaw: aptFaceYaw,
    },
    schoolDoor: {
      x: schoolX,
      z: schoolZ,
      exitX: schoolExitX,
      exitZ: schoolExitZ,
      exitYaw: schoolFaceYaw,
    },
    startPos: { x: startX, z: startZ, yaw: startYaw },
    waypoints,
    adj: D.adj,
    minimapCanvas,
    shadowTexture,
    exteriorGroup,
    applySeason,
    setLampGlow,
    dispose: () => {
      baked?.dispose();
      bakedBuildings?.dispose();
      bakedStreamer?.dispose();
      disposables.forEach((d) => d.dispose());
    },
    sectorId,
    linkTarget,
    linkPoint: { x: aptExitX, z: aptExitZ, yaw: aptFaceYaw },
    treeSpots,
    treeMeshes,
    bakedStreamer: bakedStreamer ?? undefined,
  };
}
