import { roadSurfaceClass as classifyRoad } from './roadSurface.mjs';

export type CityPoint = [number, number];

/** Classe de surface issue du champ source `position_par_rapport_au_sol`. */
export type PedestrianSurfaceClass = 'ground' | 'bridge' | 'tunnel' | 'upper-level';

export function roadSurfaceClass(road: { surfacePosition?: string | number | null }): PedestrianSurfaceClass {
  return classifyRoad(road) as PedestrianSurfaceClass;
}

export interface CityGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: CityGeometry[];
}

export interface CityCollisionData {
  frame: {
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  };
  boundary: CityGeometry;
  features: {
    roads?: Array<{ geometry?: CityGeometry | null }>;
    buildings?: Array<{ geometry?: CityGeometry | null }>;
    waterAreas?: Array<{ geometry?: CityGeometry | null }>;
    waterways?: Array<{ geometry?: CityGeometry | null; widthM?: number | null }>;
  };
}

export interface CityCollisionShape {
  outer: CityPoint[];
  holes: CityPoint[][];
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
}

export interface CityCollisionIndex {
  cellSize: number;
  buckets: Map<string, CityCollisionShape[]>;
  largeShapes: CityCollisionShape[];
  boundary: CityGeometry;
  boundaryRings: CityPoint[][][];
  waterwayBuckets: Map<string, Array<{ a: CityPoint; b: CityPoint; widthM: number }>>;
  bounds: CityCollisionData['frame']['bounds'];
}

function isPoint(value: unknown): value is CityPoint {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

/** Polygones → anneaux → points. La profondeur est conservée : un trou reste un anneau distinct. */
export function polygonRings(geometry: CityGeometry | null | undefined): CityPoint[][][] {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'Polygon':
      return [
        ((geometry.coordinates ?? []) as unknown[]).map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : [])),
      ];
    case 'MultiPolygon':
      return ((geometry.coordinates ?? []) as unknown[]).map((polygon) =>
        Array.isArray(polygon) ? polygon.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : [])) : [],
      );
    case 'GeometryCollection':
      return (geometry.geometries ?? []).flatMap(polygonRings);
    default:
      return [];
  }
}

/** Lignes → points. Un MultiLineString garde une entrée par ligne, sans aplatissement. */
export function linePaths(geometry: CityGeometry | null | undefined): CityPoint[][] {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'LineString':
      return [((geometry.coordinates ?? []) as unknown[]).filter(isPoint)];
    case 'MultiLineString':
      return ((geometry.coordinates ?? []) as unknown[]).map((line) =>
        Array.isArray(line) ? line.filter(isPoint) : [],
      );
    case 'GeometryCollection':
      return (geometry.geometries ?? []).flatMap(linePaths);
    default:
      return [];
  }
}

function containsRing(point: CityPoint, ring: CityPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > point[1] !== b[1] > point[1]) {
      const crossX = ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (point[0] < crossX) inside = !inside;
    }
  }
  return inside;
}

export function containsPolygon(point: CityPoint, rings: CityPoint[][]): boolean {
  if (!rings.length || rings[0].length < 4 || !containsRing(point, rings[0])) return false;
  return !rings.slice(1).some((hole) => hole.length >= 4 && containsRing(point, hole));
}

function containsGeometry(point: CityPoint, geometry: CityGeometry): boolean {
  return polygonRings(geometry).some((polygon) => containsPolygon(point, polygon));
}

function shapeFromPolygon(rings: CityPoint[][]): CityCollisionShape | null {
  const outer = rings[0];
  if (!outer || outer.length < 4) return null;
  const points = rings.flat();
  return {
    outer,
    holes: rings.slice(1).filter((ring) => ring.length >= 4),
    bounds: {
      minX: Math.min(...points.map((point) => point[0])),
      minZ: Math.min(...points.map((point) => point[1])),
      maxX: Math.max(...points.map((point) => point[0])),
      maxZ: Math.max(...points.map((point) => point[1])),
    },
  };
}

const keyFor = (x: number, z: number) => `${x}:${z}`;

/** Spatial hash for building and water footprints across the full commune. */
export function createCityCollisionIndex(city: CityCollisionData, cellSize = 100): CityCollisionIndex {
  if (!Number.isFinite(cellSize) || cellSize < 10 || cellSize > 500) {
    throw new Error('Résolution de la grille de collision urbaine invalide.');
  }
  const buckets = new Map<string, CityCollisionShape[]>();
  const largeShapes: CityCollisionShape[] = [];
  const blockers = [...(city.features.buildings ?? []), ...(city.features.waterAreas ?? [])];

  for (const feature of blockers) {
    for (const polygon of polygonRings(feature.geometry)) {
      const shape = shapeFromPolygon(polygon);
      if (!shape) continue;
      const minCellX = Math.floor(shape.bounds.minX / cellSize);
      const maxCellX = Math.floor(shape.bounds.maxX / cellSize);
      const minCellZ = Math.floor(shape.bounds.minZ / cellSize);
      const maxCellZ = Math.floor(shape.bounds.maxZ / cellSize);
      const bucketCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
      // Oversized complexes are indexed by their centroid cell; collision
      // queries still test their exact polygon and bounds.
      if (bucketCount > 256) {
        largeShapes.push(shape);
        continue;
      }
      const cells = Array.from({ length: bucketCount }, (_, index) => [
        minCellX + (index % (maxCellX - minCellX + 1)),
        minCellZ + Math.floor(index / (maxCellX - minCellX + 1)),
      ]);

      for (const [cx, cz] of cells) {
        const key = keyFor(cx, cz);
        const bucket = buckets.get(key);
        if (bucket) bucket.push(shape);
        else buckets.set(key, [shape]);
      }
    }
  }
  const waterwayBuckets = new Map<string, Array<{ a: CityPoint; b: CityPoint; widthM: number }>>();
  for (const feature of city.features.waterways ?? []) {
    for (const line of linePaths(feature.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          b = line[i];
        if (!isPoint(a) || !isPoint(b) || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.1) continue;
        const widthM = Number(feature.widthM);
        const minX = Math.floor(Math.min(a[0], b[0]) / cellSize);
        const maxX = Math.floor(Math.max(a[0], b[0]) / cellSize);
        const minZ = Math.floor(Math.min(a[1], b[1]) / cellSize);
        const maxZ = Math.floor(Math.max(a[1], b[1]) / cellSize);
        for (let cz = minZ; cz <= maxZ; cz++) {
          for (let cx = minX; cx <= maxX; cx++) {
            const key = keyFor(cx, cz);
            const bucket = waterwayBuckets.get(key);
            const segment = { a, b, widthM: Number.isFinite(widthM) && widthM > 0 ? widthM : 4 };
            if (bucket) bucket.push(segment);
            else waterwayBuckets.set(key, [segment]);
          }
        }
      }
    }
  }
  return {
    cellSize,
    buckets,
    largeShapes,
    boundary: city.boundary,
    boundaryRings: polygonRings(city.boundary),
    waterwayBuckets,
    bounds: city.frame.bounds,
  };
}

export function isCityPositionBlocked(
  index: CityCollisionIndex,
  x: number,
  z: number,
  radius = 0.35,
  surfaceClass: PedestrianSurfaceClass = 'ground',
): boolean {
  if (
    x < index.bounds.minX ||
    x > index.bounds.maxX ||
    z < index.bounds.minZ ||
    z > index.bounds.maxZ ||
    !index.boundaryRings.some((polygon) => containsPolygon([x, z], polygon))
  ) {
    return true;
  }

  const offsets: CityPoint[] = [
    [0, 0],
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
    [radius * 0.7, radius * 0.7],
    [-radius * 0.7, radius * 0.7],
    [radius * 0.7, -radius * 0.7],
    [-radius * 0.7, -radius * 0.7],
  ];
  const blockedByShape = (px: number, pz: number, shape: CityCollisionShape) => {
    const b = shape.bounds;
    return (
      px >= b.minX &&
      px <= b.maxX &&
      pz >= b.minZ &&
      pz <= b.maxZ &&
      containsPolygon([px, pz], [shape.outer, ...shape.holes])
    );
  };

  for (const point of offsets) {
    const px = x + point[0];
    const pz = z + point[1];
    if (!index.boundaryRings.some((polygon) => containsPolygon([px, pz], polygon))) {
      return true;
    }
    const bucket = index.buckets.get(keyFor(Math.floor(px / index.cellSize), Math.floor(pz / index.cellSize)));
    if (bucket) {
      for (const shape of bucket) {
        if (blockedByShape(px, pz, shape)) return true;
      }
    }
    for (const shape of index.largeShapes) {
      if (blockedByShape(px, pz, shape)) return true;
    }
  }
  // Les ponts et niveaux supérieurs passent au-dessus des cours d'eau.
  if (surfaceClass !== 'bridge' && surfaceClass !== 'upper-level') {
    const bucket = index.waterwayBuckets.get(keyFor(Math.floor(x / index.cellSize), Math.floor(z / index.cellSize)));
    if (bucket) {
      for (const { a, b, widthM } of bucket) {
        const dx = b[0] - a[0],
          dz = b[1] - a[1];
        const lengthSq = dx * dx + dz * dz;
        const t = lengthSq > 1e-8 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq)) : 0;
        if (Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) <= radius + Math.max(0.2, widthM / 2)) return true;
      }
    }
  }
  return false;
}

/** Start the walking viewer on the nearest unblocked road segment to city center. */
export function findCityWalkStart(city: CityCollisionData, index: CityCollisionIndex): CityPoint {
  const bounds = city.frame.bounds;
  const center: CityPoint = [(bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2];
  let best: CityPoint | null = null;
  let bestDistance = Infinity;

  for (const road of city.features.roads ?? []) {
    for (const line of linePaths(road.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        for (const t of [0.25, 0.5, 0.75]) {
          const candidate: CityPoint = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          if (isCityPositionBlocked(index, candidate[0], candidate[1], 0.42)) continue;
          const distance = (candidate[0] - center[0]) ** 2 + (candidate[1] - center[1]) ** 2;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = candidate;
          }
        }
      }
    }
  }
  if (best) return best;

  // If the road layer is temporarily incomplete, scan inward for a safe spot
  // rather than spawning inside a building or outside the commune.
  const scanStep = 100;
  const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  for (let radius = 0; radius <= span / 2; radius += scanStep) {
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
      const x = center[0] + Math.cos(angle) * radius;
      const z = center[1] + Math.sin(angle) * radius;
      if (!isCityPositionBlocked(index, x, z, 0.42)) return [x, z];
    }
  }
  throw new Error('Aucun point de marche libre trouvé dans la commune.');
}

export interface PedestrianRoadFeature {
  id?: string;
  nature?: string | null;
  pedestrianAccess?: string | number | boolean | null;
  surfacePosition?: string | number | null;
  geometry?: CityGeometry | null;
}

export interface PedestrianNetwork {
  points: CityPoint[];
  adjacency: number[][];
  levels: PedestrianSurfaceClass[];
  nearestNode: (x: number, z: number, level?: PedestrianSurfaceClass) => number;
  findPath: (from: CityPoint, to: CityPoint, level?: PedestrianSurfaceClass) => number[];
}

class MinHeap {
  private values: Array<{ node: number; score: number }> = [];

  get size(): number {
    return this.values.length;
  }

  push(node: number, score: number): void {
    const item = { node, score };
    this.values.push(item);
    let index = this.values.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.values[parent].score <= item.score) break;
      this.values[index] = this.values[parent];
      index = parent;
    }
    this.values[index] = item;
  }

  pop(): { node: number; score: number } | null {
    if (!this.values.length) return null;
    const first = this.values[0];
    const last = this.values.pop()!;
    if (this.values.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.values.length) break;
        let child = left;
        if (right < this.values.length && this.values[right].score < this.values[left].score) {
          child = right;
        }
        if (this.values[child].score >= last.score) break;
        this.values[index] = this.values[child];
        index = child;
      }
      this.values[index] = last;
    }
    return first;
  }
}

function pedestrianRoadAllowed(road: PedestrianRoadFeature): boolean {
  const nature = String(road.nature ?? '').toLowerCase();
  if (/autorout|bretelle|échangeur|ferr[ée]|télécabine/.test(nature)) return false;
  const access = String(road.pedestrianAccess ?? '').toLowerCase();
  if (['non', 'interdit', 'false', '0', 'no'].includes(access)) return false;
  return true;
}

/**
 * Builds a metric pedestrian graph from the actual BD TOPO road polylines.
 * Vertices are sampled along every road; endpoints/intersections less than
 * snapDistance apart are welded through a spatial hash. Edges retain distance
 * costs, so the NPCs follow mapped paths rather than crossing buildings.
 */
export function buildPedestrianNetwork(
  roads: PedestrianRoadFeature[],
  options: {
    sampleSpacingM?: number;
    snapDistanceM?: number;
    isBlocked?: (x: number, z: number, radius?: number, level?: PedestrianSurfaceClass) => boolean;
  } = {},
): PedestrianNetwork {
  const sampleSpacing = Math.max(8, Math.min(40, options.sampleSpacingM ?? 20));
  const isBlocked = options.isBlocked ?? (() => false);
  const snapDistance = Math.max(2, Math.min(20, options.snapDistanceM ?? 8));
  const nodeCellSize = snapDistance;
  const intersectionCellSize = 100;
  const points: CityPoint[] = [];
  const levels: PedestrianSurfaceClass[] = [];
  const adjacency: Array<Map<number, number>> = [];
  const nodeBuckets = new Map<string, number[]>();
  const nodeKey = (x: number, z: number, level: PedestrianSurfaceClass) =>
    `${Math.floor(x / nodeCellSize)}:${Math.floor(z / nodeCellSize)}:${level}`;

  const nodeFor = (x: number, z: number, level: PedestrianSurfaceClass): number => {
    const cx = Math.floor(x / nodeCellSize);
    const cz = Math.floor(z / nodeCellSize);
    let best = -1;
    let bestDistance = snapDistance * snapDistance;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const candidates = nodeBuckets.get(`${cx + dx}:${cz + dz}:${level}`);
        if (!candidates) continue;
        for (const candidate of candidates) {
          if (levels[candidate] !== level) continue;
          const point = points[candidate];
          const distance = (point[0] - x) ** 2 + (point[1] - z) ** 2;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = candidate;
          }
        }
      }
    }
    if (best >= 0) return best;
    const id = points.length;
    points.push([x, z]);
    levels.push(level);
    adjacency.push(new Map());
    const key = nodeKey(x, z, level);
    const bucket = nodeBuckets.get(key);
    if (bucket) bucket.push(id);
    else nodeBuckets.set(key, [id]);
    return id;
  };

  const promotedNodes = new Set<number>();
  const link = (a: number, b: number): void => {
    if (a === b) return;
    if (levels[a] !== levels[b] && !promotedNodes.has(a) && !promotedNodes.has(b)) return;
    const pa = points[a],
      pb = points[b];
    const distance = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    if (distance < 0.1 || distance > sampleSpacing * 1.65) return;
    // Refuse an edge if any point along it crosses a building, water or the
    // municipal border. Checking intermediate points avoids long diagonal
    // shortcuts through obstacles between two otherwise safe samples.
    for (const t of [0.25, 0.5, 0.75]) {
      if (isBlocked(pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, 0.18, levels[a])) return;
    }
    const current = adjacency[a].get(b);
    if (current === undefined || distance < current) {
      adjacency[a].set(b, distance);
      adjacency[b].set(a, distance);
    }
  };

  interface Segment {
    a: CityPoint;
    b: CityPoint;
    cuts: number[];
    pathId: number;
    segmentId: number;
    level: PedestrianSurfaceClass;
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  }
  const segments: Segment[] = [];
  let pathId = 0;
  for (const road of roads) {
    if (!pedestrianRoadAllowed(road)) continue;
    for (const line of linePaths(road.geometry)) {
      if (line.length < 2) continue;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          b = line[i];
        if (!isPoint(a) || !isPoint(b)) continue;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.1) continue;
        segments.push({
          a,
          b,
          cuts: [0, 1],
          pathId,
          segmentId: i - 1,
          level: roadSurfaceClass(road),
          bounds: {
            minX: Math.min(a[0], b[0]),
            maxX: Math.max(a[0], b[0]),
            minZ: Math.min(a[1], b[1]),
            maxZ: Math.max(a[1], b[1]),
          },
        });
      }
      pathId++;
    }
  }

  // Node every 2D crossing before sampling. Without this step two crossing
  // streets can remain disconnected simply because their 20 m samples miss
  // the exact intersection by a few metres.
  const intersectionBuckets = new Map<string, number[]>();
  const cross = (ax: number, az: number, bx: number, bz: number) => ax * bz - az * bx;
  const addCut = (segment: Segment, t: number) => {
    if (t <= 1e-6 || t >= 1 - 1e-6) return;
    if (!segment.cuts.some((value) => Math.abs(value - t) < 1e-5)) segment.cuts.push(t);
  };

  for (let currentIndex = 0; currentIndex < segments.length; currentIndex++) {
    const current = segments[currentIndex];
    const minCellX = Math.floor(current.bounds.minX / intersectionCellSize);
    const maxCellX = Math.floor(current.bounds.maxX / intersectionCellSize);
    const minCellZ = Math.floor(current.bounds.minZ / intersectionCellSize);
    const maxCellZ = Math.floor(current.bounds.maxZ / intersectionCellSize);
    const candidates = new Set<number>();
    for (let cz = minCellZ; cz <= maxCellZ; cz++) {
      for (let cx = minCellX; cx <= maxCellX; cx++) {
        const bucket = intersectionBuckets.get(`${cx}:${cz}`);
        if (bucket) for (const index of bucket) candidates.add(index);
      }
    }

    for (const otherIndex of candidates) {
      const other = segments[otherIndex];
      if (other.level !== current.level) continue;
      if (other.pathId === current.pathId && Math.abs(other.segmentId - current.segmentId) <= 1) continue;
      if (
        current.bounds.maxX < other.bounds.minX - 1e-7 ||
        current.bounds.minX > other.bounds.maxX + 1e-7 ||
        current.bounds.maxZ < other.bounds.minZ - 1e-7 ||
        current.bounds.minZ > other.bounds.maxZ + 1e-7
      )
        continue;

      const rx = current.b[0] - current.a[0],
        rz = current.b[1] - current.a[1];
      const sx = other.b[0] - other.a[0],
        sz = other.b[1] - other.a[1];
      const qx = other.a[0] - current.a[0],
        qz = other.a[1] - current.a[1];
      const denominator = cross(rx, rz, sx, sz);
      if (Math.abs(denominator) < 1e-8) continue;
      const t = cross(qx, qz, sx, sz) / denominator;
      const u = cross(qx, qz, rx, rz) / denominator;
      if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) continue;
      addCut(current, Math.max(0, Math.min(1, t)));
      addCut(other, Math.max(0, Math.min(1, u)));
    }

    const maxCells = 256;
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
    if (cellCount <= maxCells) {
      for (let cz = minCellZ; cz <= maxCellZ; cz++) {
        for (let cx = minCellX; cx <= maxCellX; cx++) {
          const key = `${cx}:${cz}`;
          const bucket = intersectionBuckets.get(key);
          if (bucket) bucket.push(currentIndex);
          else intersectionBuckets.set(key, [currentIndex]);
        }
      }
    } else {
      // Very long segments are rare; include them in cells along their
      // dominant axis rather than allowing a city-wide bbox explosion.
      const dx = Math.abs(current.b[0] - current.a[0]);
      const dz = Math.abs(current.b[1] - current.a[1]);
      const count = Math.ceil(Math.max(dx, dz) / intersectionCellSize);
      for (let step = 0; step <= count; step++) {
        const t = count ? step / count : 0;
        const x = current.a[0] + (current.b[0] - current.a[0]) * t;
        const z = current.a[1] + (current.b[1] - current.a[1]) * t;
        const key = `${Math.floor(x / intersectionCellSize)}:${Math.floor(z / intersectionCellSize)}`;
        const bucket = intersectionBuckets.get(key);
        if (bucket) bucket.push(currentIndex);
        else intersectionBuckets.set(key, [currentIndex]);
      }
    }
  }

  for (const segment of segments) {
    segment.cuts.sort((a, b) => a - b);
    let previous = -1;
    for (let cutIndex = 1; cutIndex < segment.cuts.length; cutIndex++) {
      const t0 = segment.cuts[cutIndex - 1],
        t1 = segment.cuts[cutIndex];
      const ax = segment.a[0] + (segment.b[0] - segment.a[0]) * t0;
      const az = segment.a[1] + (segment.b[1] - segment.a[1]) * t0;
      const bx = segment.a[0] + (segment.b[0] - segment.a[0]) * t1;
      const bz = segment.a[1] + (segment.b[1] - segment.a[1]) * t1;
      const length = Math.hypot(bx - ax, bz - az);
      const divisions = Math.max(1, Math.ceil(length / sampleSpacing));
      for (let division = 0; division <= divisions; division++) {
        const t = division / divisions;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        let level = segment.level;
        if (isBlocked(x, z, 0.18, level)) {
          // Une voie au sol qui franchit un cours d'eau nivelé est portée par
          // le tablier : le rendu et la navigation restent cohérents.
          if (level !== 'ground' || isBlocked(x, z, 0.18, 'bridge')) {
            previous = -1;
            continue;
          }
          level = 'bridge';
        }
        const node = nodeFor(x, z, level);
        if (level === 'bridge' && segment.level === 'ground') promotedNodes.add(node);
        if (previous >= 0) link(previous, node);
        previous = node;
      }
    }
  }

  if (points.length < 2) throw new Error('Le réseau piéton IGN ne contient pas assez de points.');

  const nearestNode = (x: number, z: number, level: PedestrianSurfaceClass = 'ground'): number => {
    const cx = Math.floor(x / nodeCellSize),
      cz = Math.floor(z / nodeCellSize);
    let best = -1,
      bestDistance = Infinity;
    for (let ring = 0; ring <= 12; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (ring > 0 && Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const candidates = nodeBuckets.get(`${cx + dx}:${cz + dz}:${level}`);
          if (!candidates) continue;
          for (const candidate of candidates) {
            if (levels[candidate] !== level) continue;
            const point = points[candidate];
            const distance = (point[0] - x) ** 2 + (point[1] - z) ** 2;
            if (distance < bestDistance) {
              bestDistance = distance;
              best = candidate;
            }
          }
        }
      }
      if (best >= 0 && bestDistance <= (ring + 1) ** 2 * nodeCellSize * nodeCellSize) break;
    }
    if (best < 0) {
      for (let i = 0; i < points.length; i++) {
        if (levels[i] !== level) continue;
        const distance = (points[i][0] - x) ** 2 + (points[i][1] - z) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
    }
    return best;
  };

  const findPath = (from: CityPoint, to: CityPoint, level: PedestrianSurfaceClass = 'ground'): number[] => {
    const start = nearestNode(from[0], from[1], level),
      goal = nearestNode(to[0], to[1], level);
    if (start < 0 || goal < 0) return [];
    if (start === goal) return [start];
    const costs = new Float64Array(points.length);
    costs.fill(Infinity);
    costs[start] = 0;
    const parents = new Int32Array(points.length);
    parents.fill(-1);
    const closed = new Uint8Array(points.length);
    const heap = new MinHeap();
    const heuristic = (node: number) =>
      Math.hypot(points[node][0] - points[goal][0], points[node][1] - points[goal][1]);
    heap.push(start, heuristic(start));
    while (heap.size) {
      const current = heap.pop()!;
      if (closed[current.node]) continue;
      if (current.node === goal) break;
      closed[current.node] = 1;
      for (const [next, distance] of adjacency[current.node]) {
        if (closed[next]) continue;
        const cost = costs[current.node] + distance;
        if (cost >= costs[next]) continue;
        costs[next] = cost;
        parents[next] = current.node;
        heap.push(next, cost + heuristic(next));
      }
    }
    if (!Number.isFinite(costs[goal])) return [];
    const path: number[] = [];
    let cursor = goal;
    while (cursor >= 0) {
      path.push(cursor);
      if (cursor === start) break;
      cursor = parents[cursor];
    }
    if (path[path.length - 1] !== start) return [];
    path.reverse();
    return path;
  };

  return { points, levels, adjacency: adjacency.map((row) => [...row.keys()]), nearestNode, findPath };
}
