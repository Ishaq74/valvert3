import type * as THREE from 'three';
import type { AltitudeRejections } from './altitude';
import type { FarReliefBuild } from './farRelief';
import type { TreeDiagnostics } from './treeBudget';
import type { PedestrianSurfaceClass } from './cityNavigation';
import type { SceneId, SeasonId } from '../types/game';

export interface BakedStreamerView {
  update: (pos: THREE.Vector3) => void;
  setRadius: (radius: number) => void;
  dispose: () => void;
  readonly pendingCount: number;
}

export interface TreeSpot {
  x: number;
  y: number;
  z: number;
  kind: number;
  s: number;
}

export interface TreeMeshes {
  /** Une paire d'InstancedMesh par essence : 0 tremble, 1 chêne, 2 pin. */
  trunks: THREE.InstancedMesh[];
  crowns: THREE.InstancedMesh[];
  /** Emplacement compact de chaque TreeSpot dans le mesh de son essence. */
  slotsBySpot: number[];
}

export interface DoorAnchor {
  x: number;
  z: number;
  exitX: number;
  exitZ: number;
  exitYaw: number;
  buildingId?: string;
  addressLabel?: string;
}

export interface BenchSpot {
  id: string;
  x: number;
  z: number;
  ry: number;
  estimated?: boolean;
  name?: string;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WorldLabel {
  id: string;
  text: string;
  kind: 'street' | 'sector';
  x: number;
  z: number;
  angle?: number;
}

export interface WorldFurniture {
  id: string;
  kind: 'street-lamp' | 'bus-stop' | 'waste-basket' | 'bicycle-parking' | 'entrance';
  x: number;
  z: number;
  yaw: number;
  name?: string;
  buildingId?: string;
}

export interface WorldStoryAnchors {
  karim: { x: number; z: number; yaw: number };
  pere: { x: number; z: number; yaw: number };
  prof: { x: number; z: number; yaw: number };
  karimHome?: { x: number; z: number; yaw: number };
  claireHome?: { x: number; z: number; yaw: number };
  school?: { x: number; z: number; yaw: number };
  garnier: { x: number; z: number; yaw: number };
  yanis: { x: number; z: number; yaw: number };
  marc: { x: number; z: number; yaw: number };
}

/** Seam unique entre les données du monde chargées, le rendu et la simulation. */
export interface WorldData {
  /** Stable identifier written into saves to prevent loading coordinates in another world. */
  worldId?: string;
  bounds?: WorldBounds;
  farPlane?: number;
  fogDensity?: number;
  maxAltitude?: number;
  storyAnchors?: WorldStoryAnchors;
  npcPatrols?: Record<string, Array<[number, number]>>;
  furniture?: WorldFurniture[];
  devLabelsGroup?: THREE.Group;
  updateDevLabels?: (x: number, z: number, showStreets: boolean, showSectors: boolean) => void;
  findPath?: (from: [number, number], to: [number, number], level?: PedestrianSurfaceClass) => number[];
  nearestWaypoint?: (x: number, z: number, level?: PedestrianSurfaceClass) => number;
  findSafePosition?: (x: number, z: number, radius?: number, maxDistance?: number) => [number, number] | null;
  km: number;
  kv: number;
  hw: number;
  rr: number;
  cel: number;
  /** `null` hors couverture du MNT communal : jamais une altitude inventée. */
  getHeight: (x: number, z: number) => number | null;
  altitudeDiagnostics?: AltitudeRejections;
  farRelief?: FarReliefBuild;
  bridgeViewpoint?: { x: number; z: number; yaw: number };
  landscapeViewpoints?: Record<'communeEdge' | 'lake', { x: number; z: number; yaw: number }>;
  debugTiles?: import('./annecyWorldLoader').Tile[];
  debugMaterials?: Record<string, THREE.Material>;
  debugNoData?: Array<[number, number, number]>;
  treeDiagnostics?: TreeDiagnostics;
  isBlocked: (x: number, z: number, radius?: number, level?: PedestrianSurfaceClass) => boolean;
  benches: BenchSpot[];
  lamps: Array<{ x: number; y: number; z: number }>;
  /** Home of Karim / family at 9 rue du Val Vert. */
  aptDoor: DoorAnchor;
  /** Lycée Gabriel Fauré main entrance at 2 avenue du Rhône. */
  schoolDoor: DoorAnchor;
  /** Separate Claire home at 5 rue du Val Vert. */
  claireHomeDoor?: DoorAnchor;
  startPos: { x: number; z: number; yaw: number };
  waypoints: Array<[number, number]>;
  adj: number[][];
  minimapCanvas: HTMLCanvasElement;
  shadowTexture: THREE.CanvasTexture;
  exteriorGroup: THREE.Group;
  applySeason: (season: SeasonId) => void;
  setLampGlow: (nightFactor: number) => void;
  dispose: () => void;
  treeSpots?: TreeSpot[];
  treeMeshes?: TreeMeshes;
  bakedStreamer?: BakedStreamerView;
  bakedActive: boolean;
}

export interface TerrainField {
  km: number;
  kv: number;
  hw: number;
  step: number;
  sample: (i: number, j: number) => number;
}

/**
 * Interpolation exacte du maillage rendu : triangles A-B-C et B-D-C, pas une
 * interpolation bilinéaire plus fine. Le rendu construit ses sommets avec la
 * même fonction d'échantillonnage que celle utilisée ici.
 */
export function terrainHeightAt(field: TerrainField, X: number, Z: number): number {
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const center = (field.hw - 1) / 2;
  const x = clamp(X / field.km + center, 0, field.hw - 1 - 1e-6);
  const y = clamp(-Z / field.km + center, 0, field.hw - 1 - 1e-6);
  const gw = Math.floor((field.hw - 1) / field.step) + 1;
  const gi = Math.min(gw - 2, Math.floor(x / field.step));
  const gj = Math.min(gw - 2, Math.floor(y / field.step));
  const fx = clamp((x - gi * field.step) / field.step, 0, 1);
  const fy = clamp((y - gj * field.step) / field.step, 0, 1);
  const i = gi * field.step;
  const j = gj * field.step;
  const a = field.sample(i, j);
  const b = field.sample(i + field.step, j);
  const c = field.sample(i, j + field.step);
  const d = field.sample(i + field.step, j + field.step);
  return fx + fy <= 1 ? a + fx * (b - a) + fy * (c - a) : d + (1 - fx) * (c - d) + (1 - fy) * (b - d);
}

/** Hauteur du sol utilisée par la physique, fournie par l'interface du monde. */
export function groundHeightAt(world: WorldData, sceneId: SceneId, x: number, z: number): number | null {
  return sceneId === 'exterior' ? world.getHeight(x, z) : 0;
}

/** Contrainte de vol libre : jamais sous le sol, jamais hors du monde. */
export function clampFlyPosition(
  world: WorldData,
  sceneId: SceneId,
  x: number,
  y: number,
  z: number,
  minAboveGround = 1.6,
  maxAltitude = 240,
): { x: number; y: number; z: number } {
  const half = ((world.hw - 1) / 2) * world.km;
  const bounds = world.bounds;
  const cx = bounds ? Math.max(bounds.minX, Math.min(bounds.maxX, x)) : Math.max(-half, Math.min(half, x));
  const cz = bounds ? Math.max(bounds.minZ, Math.min(bounds.maxZ, z)) : Math.max(-half, Math.min(half, z));
  const ground = groundHeightAt(world, sceneId, cx, cz);
  const ceiling = world.maxAltitude ?? maxAltitude;
  if (ground === null) return { x: cx, y: Math.min(y, ceiling), z: cz };
  return { x: cx, y: Math.max(ground + minAboveGround, Math.min(y, ceiling)), z: cz };
}
