import * as THREE from 'three';
import { createSoftShadowTexture, createBuildingFacadeTexture } from './skyDome';
import {
  buildPedestrianNetwork,
  createCityCollisionIndex,
  isCityPositionBlocked,
  type CityCollisionData,
  type CityGeometry,
  type CityPoint,
} from './cityNavigation';
import type {
  BenchSpot,
  BakedStreamerView,
  DoorAnchor,
  TreeMeshes,
  TreeSpot,
  WorldBounds,
  WorldData,
  WorldFurniture,
  WorldLabel,
  WorldStoryAnchors,
} from './worldData';
import type { SeasonId } from '../types/game';

interface Feature {
  id: string;
  name?: string | null;
  nature?: string | null;
  usage?: string | null;
  widthM?: number | null;
  urban?: boolean;
  heightM?: number | null;
  floorCount?: number | null;
  geometry: CityGeometry;
  labelAnchor?: { x: number; z: number; angle?: number } | null;
}
interface StoryPlace {
  id: 'karimHome' | 'claireHome' | 'school';
  label: string;
  resident?: string | null;
  name?: string | null;
  number: string;
  street: string;
  citycode: string;
  source: string;
  score: number;
  longitude: number;
  latitude: number;
  x: number;
  z: number;
  geocoderLabel: string;
}
interface Extra {
  id: string;
  kind: string;
  x: number;
  z: number;
  name?: string | null;
  tags?: Record<string, string>;
}
interface City extends CityCollisionData {
  schemaVersion: number;
  city: { name: string; insee: string };
  areaKm2: number;
  frame: CityCollisionData['frame'] & { crs: string; units: string; originLambert93: [number, number] };
  features: {
    roads: Feature[];
    namedRoads: Feature[];
    buildings: Feature[];
    vegetation: Feature[];
    waterAreas: Feature[];
    waterways: Feature[];
    landmarks: Feature[];
    delegatedCommunes: Feature[];
    toponyms: Feature[];
  };
  labels: { streets: WorldLabel[]; sectors: WorldLabel[] };
  storyPlaces?: {
    karimHome: StoryPlace;
    claireHome: StoryPlace;
    school: StoryPlace;
  };
  osmExtras?: Extra[];
}
interface TerrainHeader {
  grid: {
    width: number; height: number; stepM: number;
    originX: number; originZ: number; noData: number;
  };
  quality?: { validRatio?: number };
}
interface Terrain {
  header: TerrainHeader;
  mask: Uint8Array;
  heights: Float32Array;
}
interface Mesh {
  header: { vertexCount: number; indexCount: number; kind: string };
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}
interface Tile {
  id: string; x: number; z: number;
  files: Partial<Record<'terrain' | 'roads' | 'sidewalks' | 'buildings', string>>;
}
interface TileManifest {
  schemaVersion: number;
  tileSizeM: number;
  frame: { bounds: WorldBounds };
  overviewFiles: Partial<Record<'terrain' | 'roads' | 'buildings' | 'boundary' | 'water' | 'vegetation' | 'waterways', string>>;
  tiles: Tile[];
}
const ROOT = '/data/annecy-tiles/';
const WORLD_ID = 'annecy-74010-v1';
const TILE_LIMIT = 48;
const MAX_PENDING = 4;
const MAX_TREES = 18000;
const TREE_BUCKET = 3;
/** Rayon de repli du bake VVTILE01 : garder l'échantillonneur runtime aligné. */
const HEIGHT_FALLBACK_CELLS = 2;

const isPoint = (value: unknown): value is CityPoint =>
  Array.isArray(value) && value.length >= 2 &&
  typeof value[0] === 'number' && typeof value[1] === 'number' &&
  Number.isFinite(value[0]) && Number.isFinite(value[1]);

function polygonRings(geometry: CityGeometry | null | undefined): CityPoint[][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    return [((geometry.coordinates ?? []) as unknown[]).map((ring) => Array.isArray(ring) ? ring.filter(isPoint) : [])];
  }
  if (geometry.type === 'MultiPolygon') {
    return ((geometry.coordinates ?? []) as unknown[]).map((polygon) =>
      Array.isArray(polygon) ? polygon.map((ring) => Array.isArray(ring) ? ring.filter(isPoint) : []) : [],
    );
  }
  if (geometry.type === 'GeometryCollection') return (geometry.geometries ?? []).flatMap(polygonRings);
  return [];
}
function linePaths(geometry: CityGeometry | null | undefined): CityPoint[][] {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [((geometry.coordinates ?? []) as unknown[]).filter(isPoint)];
  if (geometry.type === 'MultiLineString') {
    return ((geometry.coordinates ?? []) as unknown[]).map((line) => Array.isArray(line) ? line.filter(isPoint) : []);
  }
  if (geometry.type === 'GeometryCollection') return (geometry.geometries ?? []).flatMap(linePaths);
  return [];
}
function containsRing(point: CityPoint, ring: CityPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > point[1]) !== (b[1] > point[1])) {
      const cross = ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (point[0] < cross) inside = !inside;
    }
  }
  return inside;
}
function featureContainsPoint(feature: Feature, point: CityPoint): boolean {
  return polygonRings(feature.geometry).some((polygon) =>
    polygon.length > 0 &&
    containsRing(point, polygon[0]) &&
    !polygon.slice(1).some((hole) => containsRing(point, hole)),
  );
}

function nearestPointOnRing(point: CityPoint, ring: CityPoint[]): { point: CityPoint; distance: number } {
  let best: CityPoint = ring[0] ?? point;
  let distance = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-8
      ? THREE.MathUtils.clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq, 0, 1)
      : 0;
    const candidate: CityPoint = [a[0] + dx * t, a[1] + dz * t];
    const d = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
    if (d < distance) { distance = d; best = candidate; }
  }
  return { point: best, distance };
}

function featureArea(feature: Feature): number {
  return polygonRings(feature.geometry).reduce((total, polygon) => {
    const ringArea = (ring: CityPoint[]) => {
      let twiceArea = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        twiceArea += a[0] * b[1] - b[0] * a[1];
      }
      return Math.abs(twiceArea) * 0.5;
    };
    return total + Math.max(0, ringArea(polygon[0] ?? []) -
      polygon.slice(1).reduce((sum, hole) => sum + ringArea(hole), 0));
  }, 0);
}

function distanceToBuilding(building: Feature, target: CityPoint): number {
  let best = Infinity;
  for (const polygon of polygonRings(building.geometry)) {
    const outer = polygon[0];
    if (!outer || outer.length < 4) continue;
    const inside = containsRing(target, outer) &&
      !polygon.slice(1).some((hole) => containsRing(target, hole));
    best = Math.min(best, inside ? 0 : nearestPointOnRing(target, outer).distance);
  }
  return best;
}

/**
 * A BAN door point can lie on a tiny annex attached to a residential block.
 * For a home address, prefer the nearest residential footprint to that point.
 * For a school address, prefer the largest building inside the named school
 * parcel/campus polygon, rather than a small gatehouse or outbuilding nearest
 * to the postal-address point.
 */
function buildingForAddress(city: City, place: StoryPlace, campus?: Feature): Feature {
  const target: CityPoint = [place.x, place.z];
  let best: Feature | null = null;
  let bestDistance = Infinity;

  if (place.resident) {
    for (const building of city.features.buildings) {
      if (!/résidentiel/i.test(building.usage ?? '')) continue;
      const distance = distanceToBuilding(building, target);
      if (distance < bestDistance) { bestDistance = distance; best = building; }
    }
    if (best && bestDistance <= 45) return best;
    best = null;
    bestDistance = Infinity;
  }

  if (campus) {
    const campusBuildings = city.features.buildings
      .filter((building) => featureContainsPoint(campus, centerOf(building)))
      .filter((building) => featureArea(building) >= 80)
      .sort((a, b) => featureArea(b) - featureArea(a));
    if (campusBuildings.length) {
      return campusBuildings[0];
    }
  }

  for (const building of city.features.buildings) {
    const distance = distanceToBuilding(building, target);
    if (distance < bestDistance) { bestDistance = distance; best = building; }
  }
  if (!best || bestDistance > 45) {
    throw new Error(
      `Aucune empreinte de bâtiment BD TOPO fiable à proximité de l'adresse ${place.label} (distance ${bestDistance.toFixed(1)} m).`,
    );
  }
  return best;
}

export function resolveStoryBuildingId(
  city: City,
  place: StoryPlace,
  campus?: Feature,
): string {
  return buildingForAddress(city, place, campus).id;
}

function centerOf(feature: Feature): CityPoint {
  if (feature.labelAnchor) return [feature.labelAnchor.x, feature.labelAnchor.z];
  let best: CityPoint[] = [], bestArea = 0;
  for (const polygon of polygonRings(feature.geometry)) {
    const ring = polygon[0];
    if (!ring || ring.length < 4) continue;
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (Math.abs(area) > bestArea) { best = ring; bestArea = Math.abs(area); }
  }
  if (best.length) {
    let area = 0, x = 0, z = 0;
    for (let i = 0; i < best.length; i++) {
      const a = best[i], b = best[(i + 1) % best.length];
      const cross = a[0] * b[1] - b[0] * a[1];
      area += cross; x += (a[0] + b[0]) * cross; z += (a[1] + b[1]) * cross;
    }
    if (Math.abs(area) > 1e-8) return [x / (3 * area), z / (3 * area)];
  }
  return best[0] ?? [0, 0];
}
/**
 * Échantillonne exactement le maillage rendu (deux triangles par quad, diagonale b↔c,
 * voir `bake-annecy-tiles.mjs` : indices `a,c,b` puis `b,c,d`). Hors couverture, on
 * renvoie `null` : un appelant ne doit jamais confondre « absence de donnée » avec
 * une altitude nulle, surtout à ~450 m d'altitude absolue.
 */
function sampleHeight(terrain: Terrain, x: number, z: number): number | null {
  const g = terrain.header.grid;
  const fx = (x - g.originX) / g.stepM, fz = (z - g.originZ) / g.stepM;
  if (fx < 0 || fz < 0 || fx > g.width - 1 || fz > g.height - 1) return null;
  const c0 = Math.min(g.width - 1, Math.floor(fx)), r0 = Math.min(g.height - 1, Math.floor(fz));
  const c1 = Math.min(g.width - 1, c0 + 1), r1 = Math.min(g.height - 1, r0 + 1);
  const at = (c: number, r: number) => r * g.width + c;
  const ids = [at(c0, r0), at(c1, r0), at(c0, r1), at(c1, r1)];
  const values = ids.map((i) => terrain.mask[i] === 1 && terrain.heights[i] > g.noData
    ? terrain.heights[i] : NaN);
  if (values.every(Number.isFinite)) {
    const tx = fx - c0, tz = fz - r0;
    const [a, b, c, d] = values;
    return tx + tz <= 1
      ? a + tx * (b - a) + tz * (c - a)
      : d + (1 - tx) * (c - d) + (1 - tz) * (b - d);
  }
  let best: number | null = null, bestDistance = Infinity;
  for (let r = Math.max(0, r0 - HEIGHT_FALLBACK_CELLS); r <= Math.min(g.height - 1, r0 + HEIGHT_FALLBACK_CELLS); r++) {
    for (let c = Math.max(0, c0 - HEIGHT_FALLBACK_CELLS); c <= Math.min(g.width - 1, c0 + HEIGHT_FALLBACK_CELLS); c++) {
      const i = at(c, r), value = terrain.heights[i];
      if (terrain.mask[i] !== 1 || !Number.isFinite(value) || value <= g.noData) continue;
      const distance = (c - fx) ** 2 + (r - fz) ** 2;
      if (distance < bestDistance) { bestDistance = distance; best = value; }
    }
  }
  return best;
}
async function json(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch (error) {
    throw new Error(`Impossible de lire le fichier cartographique local ${url} : ${error instanceof Error ? error.message : String(error)}.`);
  }
  if (!response.ok) {
    throw new Error(`Fichier cartographique local absent ou inaccessible : ${url} (HTTP ${response.status}). Génère les données avec pnpm cartography:annecy.`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`Le fichier cartographique local ${url} n’est pas un JSON valide : ${error instanceof Error ? error.message : String(error)}.`);
  }
}
function parseTerrain(buffer: ArrayBuffer, headerOverride?: TerrainHeader): Terrain {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  const embedded = buffer.byteLength >= 12 && new TextDecoder().decode(bytes.subarray(0, 8)) === 'VVTERRA1';
  let header: TerrainHeader, dataStart: number;
  if (embedded) {
    const headerSize = view.getUint32(8, true);
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + headerSize))) as TerrainHeader;
    dataStart = 12 + headerSize;
  } else if (headerOverride) {
    header = headerOverride;
    dataStart = 0;
  } else {
    throw new Error('Signature du MNT Annecy invalide.');
  }
  const count = header.grid.width * header.grid.height;
  const maskStart = dataStart, heightStart = maskStart + count;
  if (heightStart + count * 4 !== buffer.byteLength) throw new Error('Longueur du MNT Annecy invalide.');
  const mask = bytes.slice(maskStart, heightStart), heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = view.getFloat32(heightStart + i * 4, true);
  return { header, mask, heights };
}

/** En-tête séparé éventuel (`annecy-far-terrain.json`) pour un .bin sans magie. */
function normalizeTerrainHeader(raw: unknown): TerrainHeader {
  const source = raw as Record<string, unknown>;
  const grid = (source.grid ?? source) as Record<string, unknown>;
  const bounds = (grid.bounds ?? source.bounds) as Record<string, unknown> | undefined;
  const width = Number(grid.width), height = Number(grid.height);
  const stepM = Number(grid.stepM ?? grid.resolutionM ?? source.resolutionM ?? 100);
  const originX = Number(grid.originX ?? bounds?.minX);
  const originZ = Number(grid.originZ ?? bounds?.minZ);
  const noData = Number(grid.noData ?? source.noData ?? -99999);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
      !Number.isFinite(stepM) || stepM <= 0 || !Number.isFinite(originX) || !Number.isFinite(originZ) ||
      !Number.isFinite(noData)) throw new Error('En-tête du MNT lointain invalide.');
  return { grid: { width, height, stepM, originX, originZ, noData } };
}

async function tryFetchTerrain(binUrl: string, headerUrl: string): Promise<Terrain | null> {
  let response: Response;
  try {
    response = await fetch(binUrl, { cache: 'no-store' });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const buffer = await response.arrayBuffer();
  const embedded = buffer.byteLength >= 12 &&
    new TextDecoder().decode(new Uint8Array(buffer, 0, 8)) === 'VVTERRA1';
  if (embedded) return parseTerrain(buffer);
  try {
    return parseTerrain(buffer, normalizeTerrainHeader(await json(headerUrl)));
  } catch {
    return null;
  }
}
async function meshPayload(file: string): Promise<Mesh> {
  const response = await fetch(ROOT + file, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`Mesh ${file} indisponible (HTTP ${response.status}).`);
  const buffer = await response.arrayBuffer(), bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (buffer.byteLength < 12 || new TextDecoder().decode(bytes.subarray(0, 8)) !== 'VVTILE01') {
    throw new Error(`Signature invalide pour ${file}.`);
  }
  const headerSize = view.getUint32(8, true), end = 12 + headerSize;
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, end))) as Mesh['header'];
  const n = header.vertexCount, m = header.indexCount;
  if (!Number.isInteger(n) || n < 0 || !Number.isInteger(m) || m < 0 ||
      end + n * 24 + m * 4 !== buffer.byteLength) throw new Error(`Mesh tronqué ${file}.`);
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), indices = new Uint32Array(m);
  const ns = end + n * 12, is = ns + n * 12;
  for (let i = 0; i < n * 3; i++) {
    positions[i] = view.getFloat32(end + i * 4, true);
    normals[i] = view.getFloat32(ns + i * 4, true);
    if (!Number.isFinite(positions[i]) || !Number.isFinite(normals[i])) throw new Error(`Sommet invalide dans ${file}.`);
  }
  for (let i = 0; i < m; i++) {
    indices[i] = view.getUint32(is + i * 4, true);
    if (indices[i] >= n) throw new Error(`Indice invalide dans ${file}.`);
  }
  return { header, positions, normals, indices };
}
function asGeometry(payload: Mesh): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(payload.positions, 3));
  if (payload.normals.length) geometry.setAttribute('normal', new THREE.BufferAttribute(payload.normals, 3));
  if (payload.indices.length) geometry.setIndex(new THREE.BufferAttribute(payload.indices, 1));
  if (!geometry.getAttribute('normal') && payload.indices.length) geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Texture de grain (herbe / bitume / dalle) : multiplie la couleur du matériau, évite l'aplat uni. */
function createGrainTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e4e4e4'; ctx.fillRect(0, 0, 128, 128);
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 2600; i++) {
    const v = 190 + Math.floor(rnd() * 65);
    ctx.fillStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.3})`;
    ctx.fillRect(Math.floor(rnd() * 128), Math.floor(rnd() * 128), 1 + Math.floor(rnd() * 2), 1 + Math.floor(rnd() * 2));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 1;
  return t;
}

type TerrainColorKey = 'grass' | 'forest' | 'meadow' | 'park' | 'rock' | 'shore' | 'water' | 'urban';
const TERRAIN_COLORS: Record<TerrainColorKey, THREE.Color> = {
  grass: new THREE.Color(0x8fa070),
  forest: new THREE.Color(0x5d7e51),
  meadow: new THREE.Color(0x86a064),
  park: new THREE.Color(0x70955b),
  rock: new THREE.Color(0x9d9788),
  shore: new THREE.Color(0x93a79a),
  water: new THREE.Color(0x4d7d8d),
  urban: new THREE.Color(0xa8a49a),
};
const COLOR_BUCKET = 128;
const WATER_REACH = 26;
const URBAN_REACH = 22;
const NO_REGIONS: ColorRegion[] = [];

interface ColorRegion {
  rings: CityPoint[][];
  paths: CityPoint[][];
  bounds: [number, number, number, number];
  key: TerrainColorKey;
}
interface TerrainColorIndex {
  write: (x: number, z: number, normalY: number, out: Float32Array, offset: number) => void;
}

function regionBounds(points: CityPoint[][], margin: number): [number, number, number, number] | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const line of points) for (const p of line) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minZ) minZ = p[1];
    if (p[1] > maxZ) maxZ = p[1];
  }
  return Number.isFinite(minX) ? [minX - margin, minZ - margin, maxX + margin, maxZ + margin] : null;
}
function regionContains(region: ColorRegion, point: CityPoint): boolean {
  return region.rings.some((polygon) =>
    polygon.length > 0 && containsRing(point, polygon[0]) &&
    !polygon.slice(1).some((hole) => containsRing(point, hole)));
}
function regionDistance(region: ColorRegion, point: CityPoint): number {
  if (regionContains(region, point)) return 0;
  let best = Infinity;
  for (const polygon of region.rings) {
    if (polygon[0]) best = Math.min(best, nearestPointOnRing(point, polygon[0]).distance);
  }
  for (const path of region.paths) for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const dx = b[0] - a[0], dz = b[1] - a[1], lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-8
      ? THREE.MathUtils.clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq, 0, 1)
      : 0;
    best = Math.min(best, Math.hypot(a[0] + dx * t - point[0], a[1] + dz * t - point[1]));
  }
  return best;
}

/**
 * Index spatial unique (128 m) sur les polyégones IGN : on ne teste que les
 * quelques régions de la cellule courante, jamais les 3 110 surfaces de végétation
 * ni les 30 245 emprises pour chaque sommet de tuile 10 m.
 */
function createTerrainColorIndex(city: City): TerrainColorIndex {
  const vegetation = new Map<string, ColorRegion[]>();
  const hydrology = new Map<string, ColorRegion[]>();
  const urban = new Map<string, ColorRegion[]>();
  const insert = (map: Map<string, ColorRegion[]>, region: ColorRegion) => {
    const [minX, minZ, maxX, maxZ] = region.bounds;
    for (let cz = Math.floor(minZ / COLOR_BUCKET); cz <= Math.floor(maxZ / COLOR_BUCKET); cz++) {
      for (let cx = Math.floor(minX / COLOR_BUCKET); cx <= Math.floor(maxX / COLOR_BUCKET); cx++) {
        const key = `${cx}:${cz}`;
        const bucket = map.get(key);
        if (bucket) bucket.push(region); else map.set(key, [region]);
      }
    }
  };
  const region = (rings: CityPoint[][], paths: CityPoint[][], margin: number, key: TerrainColorKey): ColorRegion | null => {
    const bounds = regionBounds([...rings.flat(), ...paths.flat()], margin);
    return bounds ? { rings, paths, bounds, key } : null;
  };

  for (const feature of city.features.vegetation) {
    const nature = feature.nature ?? '';
    const key: TerrainColorKey = /forêt|bois|bosquet/i.test(nature) ? 'forest'
      : /parc|jardin|verger|espace vert/i.test(nature) ? 'park' : 'meadow';
    const item = region(polygonRings(feature.geometry), [], 0, key);
    if (item) insert(vegetation, item);
  }
  for (const feature of city.features.waterAreas) {
    const item = region(polygonRings(feature.geometry), [], WATER_REACH, 'water');
    if (item) insert(hydrology, item);
  }
  for (const feature of city.features.waterways) {
    const item = region([], linePaths(feature.geometry), WATER_REACH, 'water');
    if (item) insert(hydrology, item);
  }
  for (const feature of city.features.buildings) {
    const item = region(polygonRings(feature.geometry), [], URBAN_REACH, 'urban');
    if (item) insert(urban, item);
  }

  const lookup = (map: Map<string, ColorRegion[]>, x: number, z: number): ColorRegion[] =>
    map.get(`${Math.floor(x / COLOR_BUCKET)}:${Math.floor(z / COLOR_BUCKET)}`) ?? NO_REGIONS;
  return {
    write(x, z, normalY, out, offset) {
      const point: CityPoint = [x, z];
      const inBounds = (item: ColorRegion) => {
        const [minX, minZ, maxX, maxZ] = item.bounds;
        return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
      };
      let base = TERRAIN_COLORS.grass;
      for (const item of lookup(vegetation, x, z)) {
        if (!inBounds(item) || !regionContains(item, point)) continue;
        base = TERRAIN_COLORS[item.key];
        break;
      }
      let r = base.r, g = base.g, b = base.b;
      const slope = Math.acos(THREE.MathUtils.clamp(normalY, 0, 1)) * (180 / Math.PI);
      if (slope > 35) {
        const t = Math.min(1, (slope - 35) / 20), rock = TERRAIN_COLORS.rock;
        r += (rock.r - r) * t; g += (rock.g - g) * t; b += (rock.b - b) * t;
      }
      for (const item of lookup(urban, x, z)) {
        if (!inBounds(item)) continue;
        const d = regionDistance(item, point);
        if (d >= URBAN_REACH) continue;
        const t = d === 0 ? 0.85 : 0.85 * (1 - d / URBAN_REACH), c = TERRAIN_COLORS.urban;
        r += (c.r - r) * t; g += (c.g - g) * t; b += (c.b - b) * t;
      }
      for (const item of lookup(hydrology, x, z)) {
        if (!inBounds(item)) continue;
        const d = regionDistance(item, point);
        if (d === 0) {
          const c = TERRAIN_COLORS.water;
          r = c.r; g = c.g; b = c.b; break;
        }
        if (d >= WATER_REACH) continue;
        const t = 0.9 * (1 - d / WATER_REACH), c = TERRAIN_COLORS.shore;
        r += (c.r - r) * t; g += (c.g - g) * t; b += (c.b - b) * t;
      }
      out[offset] = r; out[offset + 1] = g; out[offset + 2] = b;
    },
  };
}

function applyTerrainColors(geometry: THREE.BufferGeometry, index: TerrainColorIndex): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const nor = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!pos) return;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    index.write(pos.getX(i), pos.getZ(i), nor ? nor.getY(i) : 1, colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Un seul maillage pour le relief hors commune (bbox + 12 km, pas 100 m). Il reste
 * en coordonnées absolues : WorldRenderer ne doit pas le recentrer sur la caméra.
 * `fog: false` est indispensable avec fogDensity = 0.0004, sinon les massifs
 * disparaissent avant 5 km ; la perspective aérienne est portée par les couleurs.
 */
function buildFarReliefMesh(far: Terrain, bounds: WorldBounds): THREE.Mesh {
  const g = far.header.grid;
  const minX = g.originX, maxX = g.originX + (g.width - 1) * g.stepM;
  const minZ = g.originZ, maxZ = g.originZ + (g.height - 1) * g.stepM;
  const stepM = 100;
  const columns = Math.max(2, Math.floor((maxX - minX) / stepM) + 1);
  const rows = Math.max(2, Math.floor((maxZ - minZ) / stepM) + 1);
  const positions = new Float32Array(columns * rows * 3);
  const colors = new Float32Array(columns * rows * 3);
  const indices = new Uint32Array((columns - 1) * (rows - 1) * 6);
  let fallbackHeight: number | null = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = Math.min(maxX, minX + c * stepM), z = Math.min(maxZ, minZ + r * stepM);
      const i = r * columns + c, height = sampleHeight(far, x, z);
      if (height !== null && fallbackHeight === null) fallbackHeight = height;
      positions[i * 3] = x;
      positions[i * 3 + 1] = height ?? Number.NaN;
      positions[i * 3 + 2] = z;
    }
  }
  if (fallbackHeight === null) fallbackHeight = 0;
  for (let i = 0; i < columns * rows; i++) {
    if (!Number.isFinite(positions[i * 3 + 1])) positions[i * 3 + 1] = fallbackHeight;
  }
  let cursor = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = r * columns + c, b = a + 1, below = a + columns, d = below + 1;
      if (![a, b, below, d].every((i) => Number.isFinite(positions[i * 3 + 1]))) continue;
      indices[cursor++] = a; indices[cursor++] = below; indices[cursor++] = b;
      indices[cursor++] = b; indices[cursor++] = below; indices[cursor++] = d;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, cursor), 1));
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const valley = new THREE.Color(0x6f8a5a), rock = new THREE.Color(0x99968c);
  const snow = new THREE.Color(0xd7dcd8), haze = new THREE.Color(0xb9c9d2);
  const tint = new THREE.Color();
  for (let i = 0; i < columns * rows; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const slope = Math.acos(THREE.MathUtils.clamp(normals.getY(i), 0, 1)) * (180 / Math.PI);
    tint.copy(valley);
    if (y > 900) tint.lerp(rock, THREE.MathUtils.clamp((y - 900) / 500, 0, 1));
    if (slope > 35) tint.lerp(rock, Math.min(1, (slope - 35) / 20));
    if (y > 1700) tint.lerp(snow, THREE.MathUtils.clamp((y - 1700) / 450, 0, 1));
    const dx = Math.max(bounds.minX - x, 0, x - bounds.maxX);
    const dz = Math.max(bounds.minZ - z, 0, z - bounds.maxZ);
    const distance = Math.hypot(dx, dz);
    const air = 0.82 * THREE.MathUtils.clamp((distance - 1500) / 13000, 0, 1);
    if (air > 0) tint.lerp(haze, air);
    colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  const material = new THREE.MeshLambertMaterial({
    color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Annecy · relief lointain IGN';
  return mesh;
}

/**
 * Les tuiles cuites ne contiennent que positions + normales (pas d'UV). On génère
 * ici des UV monde (planaires) + couleurs de sommet pour pouvoir texturer sans coût GPU notable.
 */
function decorateTileGeometry(geometry: THREE.BufferGeometry, kind: string, colorIndex?: TerrainColorIndex): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const nor = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!pos) return;
  const n = pos.count, uv = new Float32Array(n * 2);
  if (kind !== 'buildings' || !nor) {
    const k = kind === 'terrain' ? 1 / 5 : kind === 'roads' ? 1 / 5 : 1 / 3;
    for (let i = 0; i < n; i++) { uv[i * 2] = pos.getX(i) * k; uv[i * 2 + 1] = pos.getZ(i) * k; }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (kind === 'terrain' && colorIndex) applyTerrainColors(geometry, colorIndex);
    return;
  }
  const BAY = 2.2 * 4, STOREY = 3.1;
  const colors = new Float32Array(n * 3);
  const base = new Map<string, number>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 10)}:${Math.round(pos.getZ(i) * 10)}`;
  for (let i = 0; i < n; i++) if (Math.abs(nor.getY(i)) < 0.5) {
    const kk = key(i), y = pos.getY(i); const b = base.get(kk);
    if (b === undefined || y < b) base.set(kk, y);
  }
  const wall = new THREE.Color(0xd9ccb4), roof = new THREE.Color(0x8d7468);
  for (let i = 0; i < n; i++) {
    const nx = nor.getX(i), nz = nor.getZ(i), isWall = Math.abs(nor.getY(i)) < 0.5;
    const c = isWall ? wall : roof;
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    if (isWall) {
      const l = Math.hypot(nx, nz) || 1, tx = nz / l, tz = -nx / l;
      uv[i * 2] = (pos.getX(i) * tx + pos.getZ(i) * tz) / BAY;
      uv[i * 2 + 1] = (pos.getY(i) - (base.get(key(i)) ?? pos.getY(i))) / STOREY;
    } else { uv[i * 2] = pos.getX(i) / 9; uv[i * 2 + 1] = 0.05 + (Math.abs(pos.getZ(i) * 0.37) % 0.12); }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
function nearestRoadPoint(city: City, point: CityPoint): { p: CityPoint; yaw: number } {
  let best: CityPoint = point, yaw = 0, distance = Infinity;
  for (const road of city.features.roads) {
    for (const path of linePaths(road.geometry)) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
        const t = l2 > 1e-8 ? THREE.MathUtils.clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / l2, 0, 1) : 0;
        const candidate: CityPoint = [a[0] + dx * t, a[1] + dz * t];
        const d = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
        if (d < distance) { distance = d; best = candidate; yaw = Math.atan2(dx, dz); }
      }
    }
  }
  return { p: best, yaw };
}
function doorAnchor(
  city: City,
  graph: ReturnType<typeof buildPedestrianNetwork>,
  collision: ReturnType<typeof createCityCollisionIndex>,
  place: StoryPlace,
  campus?: Feature,
): DoorAnchor {
  const addressPoint: CityPoint = [place.x, place.z];
  const building = buildingForAddress(city, place, campus);
  const road = nearestRoadPoint(city, addressPoint);
  let facade: CityPoint = addressPoint;
  let facadeDistance = Infinity;
  for (const polygon of polygonRings(building.geometry)) {
    const ring = polygon[0];
    if (!ring || ring.length < 4) continue;
    const nearest = nearestPointOnRing(road.p, ring);
    if (nearest.distance < facadeDistance) {
      facadeDistance = nearest.distance;
      facade = nearest.point;
    }
  }

  let nx = road.p[0] - facade[0], nz = road.p[1] - facade[1];
  const length = Math.hypot(nx, nz);
  if (length < 0.1) {
    nx = road.p[0] - addressPoint[0];
    nz = road.p[1] - addressPoint[1];
  }
  const normalizedLength = Math.hypot(nx, nz) || 1;
  nx /= normalizedLength;
  nz /= normalizedLength;

  const outside: CityPoint = [facade[0] + nx * 3.2, facade[1] + nz * 3.2];
  const node = graph.nearestNode(outside[0], outside[1]);
  const candidate = node >= 0 ? graph.points[node] : road.p;
  const safe = !isCityPositionBlocked(collision, candidate[0], candidate[1], 0.42)
    ? candidate
    : outside;

  return {
    x: facade[0],
    z: facade[1],
    exitX: safe[0],
    exitZ: safe[1],
    exitYaw: Math.atan2(nx, nz),
    buildingId: building.id,
    addressLabel: place.label,
  };
}

function makeMinimap(city: City): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 1024;
  const ctx = canvas.getContext('2d'); if (!ctx) return canvas;
  const b = city.frame.bounds, sx = b.maxX - b.minX, sz = b.maxZ - b.minZ;
  const scale = 1024 / Math.max(sx, sz), ox = (1024 - sx * scale) / 2, oz = (1024 - sz * scale) / 2;
  const project = (p: CityPoint): CityPoint => [ox + (p[0] - b.minX) * scale, oz + (p[1] - b.minZ) * scale];
  ctx.fillStyle = '#9b9d88'; ctx.fillRect(0, 0, 1024, 1024);
  const fill = (features: Feature[], color: string) => {
    ctx.fillStyle = color;
    for (const f of features) for (const polygon of polygonRings(f.geometry)) {
      if (!polygon[0]?.length) continue;
      ctx.beginPath();
      polygon[0].forEach((p, i) => { const q = project(p); if (!i) ctx.moveTo(...q); else ctx.lineTo(...q); });
      ctx.closePath();
      polygon.slice(1).forEach((hole) => { hole.forEach((p, i) => { const q = project(p); if (!i) ctx.moveTo(...q); else ctx.lineTo(...q); }); ctx.closePath(); });
      ctx.fill('evenodd');
    }
  };
  fill(city.features.vegetation, '#66865d'); fill(city.features.waterAreas, '#5d91ac');
  ctx.strokeStyle = '#c9c5b7'; ctx.lineWidth = Math.max(0.35, scale * 5);
  for (const road of city.features.roads) {
    ctx.beginPath();
    for (const path of linePaths(road.geometry)) path.forEach((p, i) => { const q = project(p); if (!i) ctx.moveTo(...q); else ctx.lineTo(...q); });
    ctx.stroke();
  }
  ctx.strokeStyle = '#eadfc6'; ctx.lineWidth = 2;
  for (const polygon of polygonRings(city.boundary)) for (const ring of polygon) {
    ctx.beginPath(); ring.forEach((p, i) => { const q = project(p); if (!i) ctx.moveTo(...q); else ctx.lineTo(...q); });
    ctx.closePath(); ctx.stroke();
  }
  return canvas;
}

/**
 * Masque des tuiles détaillées chargées (1 texel = 1 tuile) : le maillage global 50 m
 * et ses lignes y sont écartés par un discard dans le fragment shader (1 lecture de texture).
 */
function createTileMask(tiles: Tile[], tileSize: number) {
  const xs = tiles.map((t) => t.x), zs = tiles.map((t) => t.z);
  const minX = Math.min(...xs), minZ = Math.min(...zs);
  const w = Math.max(...xs) - minX + 1, h = Math.max(...zs) - minZ + 1;
  const data = new Uint8Array(w * h);
  const texture = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestFilter; texture.needsUpdate = true;
  const uniforms = {
    uTileMask: { value: texture },
    uTileMaskOrigin: { value: new THREE.Vector2(minX * tileSize, minZ * tileSize) },
    uTileMaskSize: { value: new THREE.Vector2(w * tileSize, h * tileSize) },
  };
  return {
    set(tile: Tile, loaded: boolean) {
      if (!tile.files.terrain) return;
      data[(tile.z - minZ) * w + (tile.x - minX)] = loaded ? 255 : 0;
      texture.needsUpdate = true;
    },
    apply(material: THREE.Material) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = 'varying vec2 vTileMaskXZ;\n' + shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n  vTileMaskXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
        );
        shader.fragmentShader =
          'uniform sampler2D uTileMask;\nuniform vec2 uTileMaskOrigin;\nuniform vec2 uTileMaskSize;\nvarying vec2 vTileMaskXZ;\n' +
          shader.fragmentShader.replace(
            'void main() {',
            'void main() {\n  vec2 tileMaskUv = (vTileMaskXZ - uTileMaskOrigin) / uTileMaskSize;\n' +
              '  if (all(greaterThanEqual(tileMaskUv, vec2(0.0))) && all(lessThan(tileMaskUv, vec2(1.0))) &&\n' +
              '      texture2D(uTileMask, tileMaskUv).r > 0.5) discard;',
          );
      };
      material.customProgramCacheKey = () => 'annecy-tile-mask';
    },
    dispose() { texture.dispose(); },
  };
}

class AnnecyTileStreamer implements BakedStreamerView {
  readonly group = new THREE.Group();
  private active = new Map<string, THREE.Group>();
  private pending = new Set<string>();
  private lastX = Infinity; private lastZ = Infinity; private lastAt = 0;
  private disposed = false; private generation = 0; private radius = 420;
  private byId: Map<string, Tile>;
  constructor(
    private tiles: Tile[],
    private materials: Record<string, THREE.Material>,
    private colorIndex: TerrainColorIndex,
    private onTileChange?: (tile: Tile, loaded: boolean) => void,
  ) { this.byId = new Map(tiles.map((tile) => [tile.id, tile])); }
  private unload(id: string, group: THREE.Group): void {
    this.group.remove(group); group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.active.delete(id);
    const tile = this.byId.get(id); if (tile) this.onTileChange?.(tile, false);
  }
  get pendingCount(): number { return this.pending.size; }
  // Le plancher était 320 m : les paliers de qualité (130–280 m) n'avaient aucun effet.
  setRadius(radius: number): void { this.radius = THREE.MathUtils.clamp(radius, 100, 900); }
  update(pos: THREE.Vector3): void {
    if (this.disposed) return;
    const now = performance.now();
    if (now - this.lastAt < 400 && (pos.x - this.lastX) ** 2 + (pos.z - this.lastZ) ** 2 < 625) return;
    this.lastAt = now; this.lastX = pos.x; this.lastZ = pos.z;
    const near = this.tiles.map((tile) => {
      const x0 = tile.x * 500, z0 = tile.z * 500;
      const x = THREE.MathUtils.clamp(pos.x, x0, x0 + 500);
      const z = THREE.MathUtils.clamp(pos.z, z0, z0 + 500);
      return { tile, d: Math.hypot(x - pos.x, z - pos.z) };
    }).filter((entry) => entry.d <= this.radius + 100).sort((a, b) => a.d - b.d);
    const desired = new Set(near.map((entry) => entry.tile.id));
    for (const [id, group] of this.active) if (!desired.has(id)) this.unload(id, group);
    const queue = near.map((entry) => entry.tile).filter((tile) => !this.active.has(tile.id) && !this.pending.has(tile.id));
    let cursor = 0;
    const pump = () => {
      if (this.disposed || cursor >= queue.length || this.pending.size >= MAX_PENDING) return;
      void this.load(queue[cursor++]).finally(pump);
    };
    for (let i = 0; i < MAX_PENDING; i++) pump();
  }
  private async load(tile: Tile): Promise<void> {
    if (this.disposed || this.pending.has(tile.id) || this.active.has(tile.id)) return;
    this.pending.add(tile.id); const generation = this.generation; const group = new THREE.Group();
    try {
      for (const [kind, file] of Object.entries(tile.files)) {
        if (!file || !this.materials[kind]) continue;
        const payload = await meshPayload(file), geometry = asGeometry(payload);
        decorateTileGeometry(geometry, kind, this.colorIndex);
        group.add(new THREE.Mesh(geometry, this.materials[kind]));
      }
      if (this.disposed || generation !== this.generation) {
        group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
        return;
      }
      this.active.set(tile.id, group); this.group.add(group);
      this.onTileChange?.(tile, true);
      while (this.active.size > TILE_LIMIT) {
        const oldest = this.active.entries().next().value as [string, THREE.Group] | undefined;
        if (!oldest) break;
        this.unload(oldest[0], oldest[1]);
      }
    } catch (error) { console.warn('Tuile Annecy indisponible', tile.id, error); }
    finally { this.pending.delete(tile.id); }
  }
  dispose(): void {
    this.disposed = true; this.generation++;
    for (const group of this.active.values()) group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.active.clear(); this.pending.clear();
  }
}

function labelSprite(label: WorldLabel, y: number): THREE.Sprite {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const sector = label.kind === 'sector';
    ctx.fillStyle = sector ? 'rgba(25,31,37,.88)' : 'rgba(18,28,38,.85)';
    ctx.strokeStyle = sector ? '#e5c78f' : '#b9d6e8'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(2, 2, 508, 92, 15); ctx.fill(); ctx.stroke();
    ctx.font = sector ? 'bold 42px system-ui' : '600 35px system-ui';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,.9)';
    ctx.fillStyle = sector ? '#f5dcae' : '#e5f1fb';
    ctx.strokeText(label.text, 256, 48, 475); ctx.fillText(label.text, 256, 48, 475);
  }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.position.set(label.x, y, label.z); sprite.material.rotation = -(label.angle ?? 0);
  sprite.scale.set(label.kind === 'sector' ? 120 : 82, label.kind === 'sector' ? 23 : 15, 1);
  sprite.renderOrder = 20; return sprite;
}

function createRoadClearance(city: City, clearanceM = 5): (x: number, z: number) => boolean {
  const cellSize = 32;
  const buckets = new Map<string, Array<{ a: CityPoint; b: CityPoint }>>();
  const key = (x: number, z: number) => `${x}:${z}`;
  for (const road of city.features.roads) {
    for (const path of linePaths(road.geometry)) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const minX = Math.floor((Math.min(a[0], b[0]) - clearanceM) / cellSize);
        const maxX = Math.floor((Math.max(a[0], b[0]) + clearanceM) / cellSize);
        const minZ = Math.floor((Math.min(a[1], b[1]) - clearanceM) / cellSize);
        const maxZ = Math.floor((Math.max(a[1], b[1]) + clearanceM) / cellSize);
        const segment = { a, b };
        for (let cz = minZ; cz <= maxZ; cz++) {
          for (let cx = minX; cx <= maxX; cx++) {
            const bucketKey = key(cx, cz);
            const bucket = buckets.get(bucketKey);
            if (bucket) bucket.push(segment);
            else buckets.set(bucketKey, [segment]);
          }
        }
      }
    }
  }

  return (x: number, z: number) => {
    const cx = Math.floor(x / cellSize), cz = Math.floor(z / cellSize);
    const candidates = new Set<Array<{ a: CityPoint; b: CityPoint }>[number]>();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = buckets.get(key(cx + dx, cz + dz));
        if (bucket) for (const segment of bucket) candidates.add(segment);
      }
    }
    const limitSq = clearanceM * clearanceM;
    for (const segment of candidates) {
      const { a, b } = segment;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-8
        ? THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq, 0, 1)
        : 0;
      const nearestX = a[0] + dx * t, nearestZ = a[1] + dz * t;
      if ((x - nearestX) ** 2 + (z - nearestZ) ** 2 < limitSq) return true;
    }
    return false;
  };
}

function treeMeshes(city: City, heightAt: (x: number, z: number) => number, collision: ReturnType<typeof createCityCollisionIndex>): {
  spots: TreeSpot[]; meshes: TreeMeshes; dispose: () => void;
} {
  let seed = 0x2f6e2b1;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
  const spots: TreeSpot[] = [], occupied = new Set<string>();
  const nearRoad = createRoadClearance(city, 5);
  const add = (x: number, z: number, kind?: number, mappedPoint = false) => {
    if (
      spots.length >= MAX_TREES ||
      isCityPositionBlocked(collision, x, z, 0.25) ||
      (!mappedPoint && nearRoad(x, z))
    ) return;
    const key = `${Math.round(x / 3)}:${Math.round(z / 3)}`;
    if (occupied.has(key)) return;
    occupied.add(key);
    spots.push({ x, z, y: heightAt(x, z), kind: kind ?? (random() < .18 ? 0 : random() < .25 ? 2 : 1), s: .78 + random() * .52 });
  };
  // Les 7 447 arbres OSM ponctuels passent en premier et ne sont plus tronqués.
  for (const item of city.osmExtras ?? []) if (item.kind === 'tree') add(item.x, item.z, undefined, true);
  for (const feature of city.features.vegetation) {
    if (spots.length >= MAX_TREES) break;
    const nature = feature.nature ?? '';
    if (!/forêt|bois|alignement|haie|verger|bosquet|parc arboré/i.test(nature)) continue;
    // Densités distinctes : une forêt est plus fourrée qu'un parc, une haie plus
    // dense au mètre linéaire qu'un verger.
    const forest = /forêt|bois|bosquet/i.test(nature);
    const hedge = /haie|alignement/i.test(nature);
    const orchard = /verger/i.test(nature);
    const divisor = forest ? 70 : hedge ? 45 : orchard ? 95 : 150;
    const cap = forest ? 260 : hedge ? 90 : orchard ? 130 : 110;
    for (const polygon of polygonRings(feature.geometry)) {
      const ring = polygon[0]; if (!ring || ring.length < 4) continue;
      const minX = Math.min(...ring.map((p) => p[0])), maxX = Math.max(...ring.map((p) => p[0]));
      const minZ = Math.min(...ring.map((p) => p[1])), maxZ = Math.max(...ring.map((p) => p[1]));
      const area = Math.abs(ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
      const target = Math.min(cap, Math.max(1, Math.floor(area / divisor)));
      let accepted = 0;
      for (let attempt = 0; attempt < target * 9 + 12 && accepted < target; attempt++) {
        const x = minX + random() * (maxX - minX), z = minZ + random() * (maxZ - minZ);
        if (!containsRing([x, z], ring) || polygon.slice(1).some((hole) => containsRing([x, z], hole))) continue;
        const before = spots.length; add(x, z); if (spots.length > before) accepted++;
        if (spots.length >= MAX_TREES) break;
      }
    }
  }
  const crownGeometries = [
    new THREE.SphereGeometry(1.55, 7, 5),
    new THREE.IcosahedronGeometry(2.0, 0),
    new THREE.ConeGeometry(1.6, 4.4, 6),
  ];
  const trunkGeometry = new THREE.CylinderGeometry(.12, .18, 3.5, 5);
  const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0x66513a });
  const crownMaterials = [
    new THREE.MeshLambertMaterial({ color: 0x65934e }),
    new THREE.MeshLambertMaterial({ color: 0x4e7e45 }),
    new THREE.MeshLambertMaterial({ color: 0x315e3d }),
  ];
  const counts = [0, 0, 0]; spots.forEach((spot) => counts[spot.kind]++);
  const trunks: THREE.InstancedMesh[] = [], crowns: THREE.InstancedMesh[] = [];
  const slots = [0, 0, 0], slotsBySpot: number[] = [];
  for (let kind = 0; kind < 3; kind++) {
    const capacity = Math.max(1, counts[kind]);
    const trunk = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, capacity);
    const crown = new THREE.InstancedMesh(crownGeometries[kind], crownMaterials[kind], capacity);
    trunk.count = counts[kind]; crown.count = counts[kind]; trunks.push(trunk); crowns.push(crown);
  }
  const dummy = new THREE.Object3D();
  spots.forEach((spot) => {
    const slot = slots[spot.kind]++; slotsBySpot.push(slot);
    dummy.position.set(spot.x, spot.y + 1.75 * spot.s, spot.z);
    dummy.rotation.set(0, random() * Math.PI * 2, 0);
    dummy.scale.set(spot.s, spot.s, spot.s); dummy.updateMatrix();
    trunks[spot.kind].setMatrixAt(slot, dummy.matrix);
    dummy.position.set(spot.x, spot.y + (spot.kind === 2 ? 4.25 : 6) * spot.s, spot.z);
    dummy.scale.set(spot.s * 1.25, spot.s, spot.s * 1.25); dummy.updateMatrix();
    crowns[spot.kind].setMatrixAt(slot, dummy.matrix);
    crowns[spot.kind].setColorAt(slot, new THREE.Color([0x65934e, 0x4e7e45, 0x315e3d][spot.kind]));
  });
  trunks.forEach((mesh) => { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); });
  crowns.forEach((mesh) => { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere(); });
  return {
    spots, meshes: { trunks, crowns, slotsBySpot },
    dispose: () => { crownGeometries.forEach((g) => g.dispose()); trunkGeometry.dispose(); trunkMaterial.dispose(); crownMaterials.forEach((m) => m.dispose()); },
  };
}

function addWorldFurniture(
  city: City,
  heightAt: (x: number, z: number) => number,
  group: THREE.Group,
  collision: ReturnType<typeof createCityCollisionIndex>,
): {
  benches: BenchSpot[]; lamps: Array<{ x: number; y: number; z: number }>; furniture: WorldFurniture[]; dispose: () => void;
} {
  const extras = city.osmExtras ?? [];
  const benches = extras.filter((x) => x.kind === 'bench').map((x) => ({
    id: x.id,
    x: x.x,
    z: x.z,
    ry: Number.isFinite(Number(x.tags?.direction)) ? (Number(x.tags?.direction) * Math.PI) / 180 : 0,
    estimated: false,
    name: x.name ?? undefined,
  }));
  const park = city.features.landmarks.find((x) => /parc du val vert/i.test(x.name ?? ''));
  if (park && benches.length < 5) {
    const center = centerOf(park);
    const guesses = [[-25, 8], [22, 16], [45, -24], [-40, -38], [6, -55]];
    guesses.forEach(([dx, dz], i) => {
      const road = nearestRoadPoint(city, [center[0] + dx, center[1] + dz]);
      benches.push({ id: `bench-valvert-estime-${i + 1}`, x: road.p[0], z: road.p[1], ry: road.yaw, estimated: true, name: 'Banc de parc (emplacement estimé)' });
    });
  }
  const lamps = extras.filter((x) => x.kind === 'street-lamp').map((x) => ({ x: x.x, z: x.z, y: heightAt(x.x, x.z) }));
  if (!lamps.length) {
    const seen = new Set<string>();
    for (const road of city.features.roads) {
      if (!road.urban) continue;
      for (const path of linePaths(road.geometry)) for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.floor(length / 65);
        for (let j = 1; j <= steps && lamps.length < 1800; j++) {
          const t = j / (steps + 1);
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const length = Math.hypot(dx, dz) || 1;
          // Place estimated lamps along one sidewalk edge, never on the road
          // centreline. Their position remains explicitly estimated.
          const side = 1;
          const x = a[0] + dx * t - (dz / length) * 4.2 * side;
          const z = a[1] + dz * t + (dx / length) * 4.2 * side;
          if (isCityPositionBlocked(collision, x, z, .2)) continue;
          const key = `${Math.round(x / 25)}:${Math.round(z / 25)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          lamps.push({ x, z, y: heightAt(x, z) });
        }
      }
    }
  }
  const furniture: WorldFurniture[] = extras.filter((x) => ['bus-stop', 'shelter', 'waste-basket', 'bicycle-parking'].includes(x.kind))
    .map((x) => ({ id: x.id, kind: (x.kind === 'shelter' ? 'bus-stop' : x.kind) as WorldFurniture['kind'], x: x.x, z: x.z, yaw: 0, name: x.name ?? undefined }));

  const dummy = new THREE.Object3D();
  const benchSeat = new THREE.BoxGeometry(1.65, .1, .4), benchBack = new THREE.BoxGeometry(1.65, .12, .12);
  const benchIron = new THREE.BoxGeometry(.08, .55, .45);
  const wood = new THREE.MeshLambertMaterial({ color: 0x785b3e }), iron = new THREE.MeshLambertMaterial({ color: 0x383e42 });
  const seats = new THREE.InstancedMesh(benchSeat, wood, benches.length);
  const backs = new THREE.InstancedMesh(benchBack, wood, benches.length);
  const legs = new THREE.InstancedMesh(benchIron, iron, benches.length * 2);
  benches.forEach((bench, i) => {
    const y = heightAt(bench.x, bench.z);
    dummy.position.set(bench.x, y + .48, bench.z); dummy.rotation.set(0, bench.ry, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); seats.setMatrixAt(i, dummy.matrix);
    dummy.position.set(bench.x, y + .85, bench.z); dummy.updateMatrix(); backs.setMatrixAt(i, dummy.matrix);
    for (let side = -1; side <= 1; side += 2) {
      dummy.position.set(bench.x + Math.cos(bench.ry) * side * .65, y + .25, bench.z - Math.sin(bench.ry) * side * .65);
      dummy.updateMatrix(); legs.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), dummy.matrix);
    }
  });
  [seats, backs, legs].forEach((mesh) => { mesh.instanceMatrix.needsUpdate = true; group.add(mesh); });

  const poleGeo = new THREE.CylinderGeometry(.045, .075, 4, 6), headGeo = new THREE.SphereGeometry(.14, 6, 5);
  const poleMat = new THREE.MeshLambertMaterial({ color: 0x343b40 }), headMat = new THREE.MeshBasicMaterial({ color: 0xffe6bd });
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length), heads = new THREE.InstancedMesh(headGeo, headMat, lamps.length);
  lamps.forEach((lamp, i) => {
    dummy.position.set(lamp.x, lamp.y + 2, lamp.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); poles.setMatrixAt(i, dummy.matrix);
    dummy.position.set(lamp.x, lamp.y + 4, lamp.z); dummy.updateMatrix(); heads.setMatrixAt(i, dummy.matrix);
  });
  poles.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true; group.add(poles, heads);

  const markerObjects: THREE.Object3D[] = [];
  for (const item of furniture) {
    const marker = new THREE.Group(), y = heightAt(item.x, item.z);
    if (item.kind === 'bus-stop') {
      const shell = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.2, 1), new THREE.MeshLambertMaterial({ color: 0x52636c }));
      shell.position.y = 1.1; marker.add(shell);
    } else if (item.kind === 'waste-basket') {
      const bin = new THREE.Mesh(new THREE.CylinderGeometry(.23, .2, .7, 8), new THREE.MeshLambertMaterial({ color: 0x435b55 }));
      bin.position.y = .35; marker.add(bin);
    } else if (item.kind === 'bicycle-parking') {
      const rack = new THREE.Mesh(new THREE.TorusGeometry(.35, .035, 5, 10, Math.PI), new THREE.MeshLambertMaterial({ color: 0x72828a }));
      rack.position.y = .42; rack.rotation.y = Math.PI / 2; marker.add(rack);
    }
    marker.position.set(item.x, y, item.z); group.add(marker); markerObjects.push(marker);
  }
  return {
    benches, lamps: lamps.slice(0, 180), furniture,
    dispose: () => {
      [benchSeat, benchBack, benchIron, poleGeo, headGeo].forEach((x) => x.dispose());
      [wood, iron, poleMat, headMat].forEach((x) => x.dispose());
      markerObjects.forEach((marker) => marker.traverse((o) => {
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); }
      }));
    },
  };
}

function addDoor(group: THREE.Group, heightAt: (x: number, z: number) => number, anchor: DoorAnchor, width: number, color: number): void {
  const base = heightAt(anchor.x, anchor.z), door = new THREE.Group();
  const frameMat = new THREE.MeshLambertMaterial({ color: 0x252a2d }), leafMat = new THREE.MeshLambertMaterial({ color });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(width + .3, 2.5, .15), frameMat);
  frame.position.y = 1.25;
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(width, 2.28, .12), leafMat);
  leaf.position.y = 1.14;
  door.add(frame, leaf); door.position.set(anchor.x, base, anchor.z); door.rotation.y = anchor.exitYaw; group.add(door);
}

export async function loadAnnecyWorld(
  cityUrl = '/data/annecy-city.json',
  onProgress?: (message: string) => void,
): Promise<WorldData> {
  const report = async (message: string): Promise<void> => {
    onProgress?.(message);
    // Let React paint the current stage before the next synchronous geometry pass.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  };

  await report('Lecture du paquet vectoriel local : routes, bâtiments, végétation et hydrographie…');
  const cityRaw = await json(cityUrl);

  await report('Lecture du modèle numérique de terrain local (annecy-terrain.bin)…');
  const terrainResponse = await fetch('/data/annecy-terrain.bin', { cache: 'no-store' });
  if (!terrainResponse.ok) {
    throw new Error(`MNT Annecy absent ou inaccessible (HTTP ${terrainResponse.status}) : /data/annecy-terrain.bin. Lance pnpm cartography:annecy.`);
  }
  const terrainBuffer = await terrainResponse.arrayBuffer();

  await report('Recherche du MNT lointain (annecy-far-terrain.bin)…');
  const farTerrain = await tryFetchTerrain('/data/annecy-far-terrain.bin', '/data/annecy-far-terrain.json');
  if (farTerrain) await report('MNT lointain détecté : relief paysager étendu disponible.');
  else await report('MNT lointain absent : relief paysager ignoré, la scène reste chargée.');

  await report('Lecture du manifeste des tuiles 3D locales…');
  const manifestRaw = await json(ROOT + 'manifest.json');

  await report('Décodage du paquet vectoriel et du relief…');
  const city = cityRaw as City, terrain = parseTerrain(terrainBuffer), manifest = manifestRaw as TileManifest;
  if (city.city?.insee !== '74010' || city.frame?.crs !== 'EPSG:2154' || city.areaKm2 < 67 || city.areaKm2 > 72) {
    throw new Error('Le paquet cartographique ne correspond pas à Annecy (INSEE 74010).');
  }
  if (!city.features.roads.length || !city.features.buildings.length || !manifest.tiles?.length || manifest.schemaVersion < 2) {
    throw new Error('Routes, bâtiments ou tuiles 3D incomplets dans le paquet Annecy.');
  }
  await report(`Indexation spatiale des ${city.features.buildings.length.toLocaleString('fr-FR')} bâtiments et surfaces d’eau…`);
  const bounds = city.frame.bounds;
  const maxSpan = Math.ceil(Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ));
  const hw = maxSpan + 1;
  // MNT communal d'abord, MNT lointain en repli. Les objets de scène restent
  // toujours finis (un arbre ou une porte ne doit jamais recevoir NaN).
  const heightAt = (x: number, z: number): number =>
    sampleHeight(terrain, x, z) ?? sampleHeight(farTerrain, x, z) ?? 0;
  const colorIndex = createTerrainColorIndex(city);
  const collision = createCityCollisionIndex(city, 100);
  const treeCollisionBuckets = new Map<string, TreeSpot[]>();
  const treeCellSize = 8;
  const treeBucketKey = (x: number, z: number) =>
    `${Math.floor(x / treeCellSize)}:${Math.floor(z / treeCellSize)}`;
  const blockedByCity = (x: number, z: number, radius = .38): boolean => {
    if (isCityPositionBlocked(collision, x, z, radius)) return true;
    const cx = Math.floor(x / treeCellSize), cz = Math.floor(z / treeCellSize);
    const treeRadius = .68 + radius * .15;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = treeCollisionBuckets.get(`${cx + dx}:${cz + dz}`);
        if (!bucket) continue;
        for (const tree of bucket) {
          if ((tree.x - x) ** 2 + (tree.z - z) ** 2 < treeRadius * treeRadius) return true;
        }
      }
    }
    return false;
  };
  await report(`Construction du réseau piéton à partir de ${city.features.roads.length.toLocaleString('fr-FR')} tronçons routiers…`);
  const graph = buildPedestrianNetwork(city.features.roads, {
    sampleSpacingM: 18,
    snapDistanceM: 8,
    isBlocked: (x, z, radius = .18) => isCityPositionBlocked(collision, x, z, radius),
  });
  const safeAt = (x: number, z: number, maxDistance = 250): CityPoint => {
    let best: CityPoint | null = null, bestD = maxDistance * maxDistance;
    for (const p of graph.points) {
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d >= bestD || blockedByCity(p[0], p[1], .42)) continue;
      bestD = d; best = p;
    }
    if (!best) throw new Error(`Aucun accès piéton sûr à moins de ${maxDistance} m de (${Math.round(x)}, ${Math.round(z)}).`);
    return best;
  };
  await report('Vérification des trois adresses BAN et calcul des accès piétons…');
  const storyPlaces = city.storyPlaces;
  if (!storyPlaces?.karimHome || !storyPlaces?.claireHome || !storyPlaces?.school) {
    throw new Error(
      'Adresses narratives exactes manquantes : le paquet doit géocoder le 9 rue du Val Vert, le 5 rue du Val Vert et le lycée Gabriel Fauré.',
    );
  }
  for (const place of Object.values(storyPlaces)) {
    if (place.citycode !== '74010' || place.score < 0.55) {
      throw new Error(`Géocodage trop faible pour ${place.label} (score ${place.score}).`);
    }
  }

  const park = city.features.landmarks.find((x) => /parc du val vert/i.test(x.name ?? ''));
  const schoolLandmark = city.features.landmarks.find(
    (x) => /lycée gabriel fauré/i.test(x.name ?? '') && /lycée/i.test(x.nature ?? ''),
  );
  if (!park || !schoolLandmark) {
    throw new Error('Les lieux BD TOPO du Parc du Val Vert ou du Lycée Gabriel Fauré sont absents.');
  }
  const parkCenter = centerOf(park);
  const schoolCenter = centerOf(schoolLandmark);

  await report('Positionnement des portes de Karim, Claire et du lycée…');
  const aptDoor = doorAnchor(city, graph, collision, storyPlaces.karimHome);
  const claireHomeDoor = doorAnchor(city, graph, collision, storyPlaces.claireHome);
  const schoolDoor = doorAnchor(city, graph, collision, storyPlaces.school, schoolLandmark);

  const start = safeAt(schoolDoor.exitX, schoolDoor.exitZ, 90);
  const startYaw = schoolDoor.exitYaw + Math.PI;
  const pere: CityPoint = [aptDoor.exitX, aptDoor.exitZ];
  const prof = safeAt(schoolDoor.exitX, schoolDoor.exitZ, 90);
  const garnier = safeAt(parkCenter[0] + 35, parkCenter[1] - 15, 100);
  const yanis = safeAt(schoolCenter[0] + 20, schoolCenter[1] + 5, 120);
  const marc = safeAt(schoolCenter[0] - 35, schoolCenter[1] + 25, 120);
  const storyAnchors: WorldStoryAnchors = {
    karim: { x: start[0], z: start[1], yaw: startYaw },
    pere: { x: pere[0], z: pere[1], yaw: Math.atan2(aptDoor.x - pere[0], aptDoor.z - pere[1]) },
    prof: { x: prof[0], z: prof[1], yaw: schoolDoor.exitYaw + Math.PI },
    karimHome: { x: aptDoor.exitX, z: aptDoor.exitZ, yaw: aptDoor.exitYaw + Math.PI },
    claireHome: {
      x: claireHomeDoor.exitX,
      z: claireHomeDoor.exitZ,
      yaw: claireHomeDoor.exitYaw + Math.PI,
    },
    school: { x: start[0], z: start[1], yaw: startYaw },
    garnier: { x: garnier[0], z: garnier[1], yaw: startYaw + Math.PI * .55 },
    yanis: { x: yanis[0], z: yanis[1], yaw: schoolDoor.exitYaw },
    marc: { x: marc[0], z: marc[1], yaw: schoolDoor.exitYaw + Math.PI },
  };
  const safePatrol = (points: CityPoint[]) => points.map((p) => safeAt(p[0], p[1], 300) as [number, number]);
  const npcPatrols: Record<string, [number, number][]> = {
    garnier: safePatrol([
      [parkCenter[0] + 35, parkCenter[1] - 15],
      [parkCenter[0] + 65, parkCenter[1] + 5],
      [parkCenter[0] - 12, parkCenter[1] + 35],
    ]),
    yanis: safePatrol([
      [schoolCenter[0] + 20, schoolCenter[1] + 5],
      [schoolCenter[0] + 55, schoolCenter[1] - 20],
      [schoolCenter[0] - 35, schoolCenter[1] + 25],
    ]),
    marc: safePatrol([
      [schoolCenter[0] - 35, schoolCenter[1] + 25],
      [schoolCenter[0] + 20, schoolCenter[1] + 5],
      [parkCenter[0] + 45, parkCenter[1] - 25],
    ]),
  };
  const findSafePosition = (x: number, z: number, radius = .42, maxDistance = 250): CityPoint | null => {
    let best: CityPoint | null = null, bestD = maxDistance * maxDistance;
    for (const p of graph.points) {
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d >= bestD || blockedByCity(p[0], p[1], radius)) continue;
      bestD = d; best = p;
    }
    return best;
  };
  const isBlocked = (x: number, z: number) => blockedByCity(x, z, .38);
  await report('Préparation de la mini-carte et de la scène communale…');
  const minimapCanvas = makeMinimap(city), exteriorGroup = new THREE.Group();
  exteriorGroup.name = 'Annecy · commune 74010';

  const grain = createGrainTexture();
  const tileMask = createTileMask(manifest.tiles, manifest.tileSizeM ?? 500);
  const materials: Record<string, THREE.Material> = {
    terrain: new THREE.MeshLambertMaterial({ color: 0xffffff, map: grain, vertexColors: true }),
    roads: new THREE.MeshLambertMaterial({ color: 0x55595b, map: grain }),
    sidewalks: new THREE.MeshLambertMaterial({ color: 0xc2c0b3, map: grain }),
    buildings: new THREE.MeshLambertMaterial({ color: 0xffffff, map: createBuildingFacadeTexture(), vertexColors: true }),
    'roads-overview': new THREE.LineBasicMaterial({ color: 0xb49b77, transparent: true, opacity: .86 }),
    'buildings-overview': new THREE.LineBasicMaterial({ color: 0x3d4548, transparent: true, opacity: .76 }),
    'boundary-overview': new THREE.LineBasicMaterial({ color: 0xf0d4a0, transparent: true, opacity: .96 }),
    'water-overview': new THREE.MeshStandardMaterial({ color: 0x397f9d, roughness: .54, transparent: true, opacity: .9 }),
    'vegetation-overview': new THREE.MeshStandardMaterial({ color: 0x537d50, roughness: 1, transparent: true, opacity: .94 }),
    'waterways-overview': new THREE.LineBasicMaterial({ color: 0x73c2df, transparent: true, opacity: .9 }),
  };
  for (const [kind, file] of Object.entries(manifest.overviewFiles ?? {})) {
    // La végétation est désormais portée par les couleurs de sommet du terrain :
    // ni téléchargement ni ~176 k triangles de maillage d'aperçu (matériau conservé).
    if (!file || kind === 'vegetation') continue;
    await report(`Chargement du maillage global : ${kind} (${file})…`);
    const geometry = asGeometry(await meshPayload(file));
    if (kind === 'terrain') applyTerrainColors(geometry, colorIndex);
    const object = kind === 'terrain' || kind === 'water'
      ? new THREE.Mesh(geometry, materials[kind === 'terrain' ? 'terrain' : `${kind}-overview`])
      : new THREE.LineSegments(geometry, materials[`${kind}-overview`] ?? materials['roads-overview']);
    // Le maillage global (50 m) est masqué là où une tuile détaillée est chargée,
    // sinon il recouvre routes, trottoirs, bâtiments et hydrographie (z-fighting).
    // Matériau propre (libéré avec les autres) : le masque ne doit pas toucher les tuiles détaillées.
    if (kind === 'terrain') object.material = materials['terrain-overview'] = materials.terrain.clone();
    if (kind === 'terrain' || kind === 'roads' || kind === 'buildings' || kind === 'water' || kind === 'waterways') {
      tileMask.apply(object.material as THREE.Material);
    }
    object.frustumCulled = true; exteriorGroup.add(object);
  }
  await report(`Préparation des ${manifest.tiles.length.toLocaleString('fr-FR')} tuiles 3D détaillées…`);
  const streamer = new AnnecyTileStreamer(manifest.tiles, materials, colorIndex, (tile, loaded) => tileMask.set(tile, loaded));
  exteriorGroup.add(streamer.group);
  let farReliefMesh: THREE.Mesh | null = null;
  if (farTerrain) {
    await report('Construction du maillage de relief lointain (IGN, bbox + 12 km)…');
    farReliefMesh = buildFarReliefMesh(farTerrain, bounds);
    exteriorGroup.add(farReliefMesh);
  }
  await report('Construction des arbres issus des données cartographiques…');
  const forest = treeMeshes(city, heightAt, collision);
  for (const tree of forest.spots) {
    const key = treeBucketKey(tree.x, tree.z);
    const bucket = treeCollisionBuckets.get(key);
    if (bucket) bucket.push(tree);
    else treeCollisionBuckets.set(key, [tree]);
  }
  forest.meshes.trunks.forEach((mesh) => exteriorGroup.add(mesh));
  forest.meshes.crowns.forEach((mesh) => exteriorGroup.add(mesh));
  await report('Placement du mobilier urbain et des lampadaires…');
  const street = addWorldFurniture(city, heightAt, exteriorGroup, collision);
  addDoor(exteriorGroup, heightAt, aptDoor, 1.5, 0x6f4a32);
  addDoor(exteriorGroup, heightAt, claireHomeDoor, 1.5, 0x7b5d86);
  addDoor(exteriorGroup, heightAt, schoolDoor, 2, 0x36536b);

  await report('Assemblage final de la scène et des éclairages…');
  const shadowTexture = createSoftShadowTexture();
  const labelsGroup = new THREE.Group(); labelsGroup.name = 'Labels de rues et secteurs'; exteriorGroup.add(labelsGroup);
  const activeLabels = new Map<string, THREE.Sprite>();
  const updateDevLabels = (x: number, z: number, showStreets: boolean, showSectors: boolean) => {
    const wanted = new Map<string, WorldLabel>();
    const choose = (labels: WorldLabel[], enabled: boolean, max: number) => {
      if (!enabled) return;
      labels.map((label) => ({ label, d: (label.x - x) ** 2 + (label.z - z) ** 2 }))
        .filter((entry) => entry.d < 1500 * 1500).sort((a, b) => a.d - b.d).slice(0, max)
        .forEach((entry) => wanted.set(entry.label.id, entry.label));
    };
    choose(city.labels.streets, showStreets, 180); choose(city.labels.sectors, showSectors, 50);
    for (const [id, sprite] of activeLabels) if (!wanted.has(id)) {
      labelsGroup.remove(sprite); sprite.material.map?.dispose(); sprite.material.dispose(); activeLabels.delete(id);
    }
    for (const [id, label] of wanted) if (!activeLabels.has(id)) {
      const ground = sampleHeight(terrain, label.x, label.z);
      const sprite = labelSprite(label, ground + (label.kind === 'sector' ? 36 : 11));
      activeLabels.set(id, sprite); labelsGroup.add(sprite);
    }
  };

  const seasonPalettes: Record<SeasonId, number[]> = {
    spring: [0xb4c982, 0x72a75a, 0x4f864f],
    summer: [0x4f8d43, 0x3d7540, 0x2f6242],
    autumn: [0xb58a45, 0x8f7040, 0x355d42],
    winter: [0x9ca9ad, 0x87908d, 0x345341],
  };
  const applySeason = (season: SeasonId) => {
    const colors = seasonPalettes[season];
    forest.meshes.crowns.forEach((mesh, kind) => {
      for (let slot = 0; slot < mesh.count; slot++) mesh.setColorAt(slot, new THREE.Color(colors[kind]));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  };
  applySeason('autumn');
  const lampHead = exteriorGroup.children.find((child) =>
    child instanceof THREE.InstancedMesh && child.material instanceof THREE.MeshBasicMaterial,
  );
  const setLampGlow = (night: number) => {
    if (lampHead instanceof THREE.InstancedMesh && lampHead.material instanceof THREE.MeshBasicMaterial) {
      lampHead.material.color.setRGB(1, .8 + night * .12, .58 + night * .24);
  }
  };
  const dynamicLamps = street.lamps.slice(0, 180);
  const dispose = () => {
    streamer.dispose(); tileMask.dispose(); forest.dispose(); street.dispose(); shadowTexture.dispose();
    labelsGroup.traverse((object) => {
      if (object instanceof THREE.Sprite) { object.material.map?.dispose(); object.material.dispose(); }
    });
    Object.values(materials).forEach((material) => material.dispose());
    minimapCanvas.width = 0; minimapCanvas.height = 0;
  };
  const world: WorldData = {
    worldId: WORLD_ID,
    bounds,
    farPlane: 28_000,
    fogDensity: .0004,
    maxAltitude: 1_300,
    km: 1, kv: 1, hw,
    rr: graph.points.length, cel: 1,
    getHeight: (x, z) => sampleHeight(terrain, x, z),
    isBlocked,
    benches: street.benches,
    lamps: dynamicLamps,
    aptDoor, schoolDoor, claireHomeDoor,
    startPos: { x: storyAnchors.karim.x, z: storyAnchors.karim.z, yaw: storyAnchors.karim.yaw },
    waypoints: graph.points,
    adj: graph.adjacency,
    minimapCanvas, shadowTexture, exteriorGroup,
    applySeason, setLampGlow, dispose,
    treeSpots: forest.spots, treeMeshes: forest.meshes,
    bakedStreamer: streamer, bakedActive: true,
    storyAnchors, npcPatrols, furniture: street.furniture,
    devLabelsGroup: labelsGroup, updateDevLabels,
    nearestWaypoint: (x, z) => graph.nearestNode(x, z),
    findPath: (from, to) => graph.findPath(from, to),
    findSafePosition,
  };
  await report('Carte d’Annecy chargée : relief, réseau piéton, arbres et bâtiments prêts.');
  return world;
}
