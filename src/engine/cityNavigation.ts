export type CityPoint = [number, number];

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

function toRings(geometry: CityGeometry | null | undefined): CityPoint[][][] {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'Polygon':
      return [((geometry.coordinates ?? []) as unknown[]).map((ring) =>
        Array.isArray(ring) ? ring.filter(isPoint) : [],
      )];
    case 'MultiPolygon':
      return ((geometry.coordinates ?? []) as unknown[]).map((polygon) =>
        Array.isArray(polygon)
          ? polygon.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : []))
          : [],
      );
    case 'GeometryCollection':
      return (geometry.geometries ?? []).flatMap(toRings);
    default:
      return [];
  }
}

function toLinePaths(geometry: CityGeometry | null | undefined): CityPoint[][] {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'LineString':
      return [((geometry.coordinates ?? []) as unknown[]).filter(isPoint)];
    case 'MultiLineString':
      return ((geometry.coordinates ?? []) as unknown[]).map((line) =>
        Array.isArray(line) ? line.filter(isPoint) : [],
      );
    case 'GeometryCollection':
      return (geometry.geometries ?? []).flatMap(toLinePaths);
    default:
      return [];
  }
}

function containsRing(point: CityPoint, ring: CityPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if ((a[1] > point[1]) !== (b[1] > point[1])) {
      const crossX = ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (point[0] < crossX) inside = !inside;
    }
  }
  return inside;
}

function containsPolygon(point: CityPoint, rings: CityPoint[][]): boolean {
  if (!rings.length || rings[0].length < 4 || !containsRing(point, rings[0])) return false;
  return !rings.slice(1).some((hole) => hole.length >= 4 && containsRing(point, hole));
}

function containsGeometry(point: CityPoint, geometry: CityGeometry): boolean {
  return toRings(geometry).some((polygon) => containsPolygon(point, polygon));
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
    for (const polygon of toRings(feature.geometry)) {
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
  return {
    cellSize,
    buckets,
    largeShapes,
    boundary: city.boundary,
    boundaryRings: toRings(city.boundary),
    bounds: city.frame.bounds,
  };
}

export function isCityPositionBlocked(
  index: CityCollisionIndex,
  x: number,
  z: number,
  radius = 0.35,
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
    const bucket = index.buckets.get(
      keyFor(Math.floor(px / index.cellSize), Math.floor(pz / index.cellSize)),
    );
    if (bucket) {
      for (const shape of bucket) {
        if (blockedByShape(px, pz, shape)) return true;
      }
    }
    for (const shape of index.largeShapes) {
      if (blockedByShape(px, pz, shape)) return true;
    }
  }
  return false;
}

/** Start the walking viewer on the nearest unblocked road segment to city center. */
export function findCityWalkStart(city: CityCollisionData, index: CityCollisionIndex): CityPoint {
  const bounds = city.frame.bounds;
  const center: CityPoint = [
    (bounds.minX + bounds.maxX) / 2,
    (bounds.minZ + bounds.maxZ) / 2,
  ];
  let best: CityPoint | null = null;
  let bestDistance = Infinity;

  for (const road of city.features.roads ?? []) {
    for (const line of toLinePaths(road.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        for (const t of [0.25, 0.5, 0.75]) {
          const candidate: CityPoint = [
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
          ];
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
  geometry?: CityGeometry | null;
}

export interface PedestrianNetwork {
  points: CityPoint[];
  adjacency: number[][];
  nearestNode: (x: number, z: number) => number;
  findPath: (from: CityPoint, to: CityPoint) => number[];
}

function linePathsForNetwork(geometry: CityGeometry | null | undefined): CityPoint[][] {
  return toLinePaths(geometry);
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
  options: { sampleSpacingM?: number; snapDistanceM?: number } = {},
): PedestrianNetwork {
  const sampleSpacing = Math.max(8, Math.min(40, options.sampleSpacingM ?? 20));
  const snapDistance = Math.max(2, Math.min(20, options.snapDistanceM ?? 8));
  const cellSize = snapDistance;
  const points: CityPoint[] = [];
  const adjacency: Array<Map<number, number>> = [];
  const buckets = new Map<string, number[]>();
  const bucketKey = (x: number, z: number) =>
    `${Math.floor(x / cellSize)}:${Math.floor(z / cellSize)}`;

  const nodeFor = (x: number, z: number): number => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    let best = -1;
    let bestDistance = snapDistance * snapDistance;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const candidates = buckets.get(`${cx + dx}:${cz + dz}`);
        if (!candidates) continue;
        for (const candidate of candidates) {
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
    adjacency.push(new Map());
    const key = bucketKey(x, z);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(id);
    else buckets.set(key, [id]);
    return id;
  };

  const link = (a: number, b: number): void => {
    if (a === b) return;
    const pa = points[a];
    const pb = points[b];
    const distance = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    if (distance < 0.1 || distance > sampleSpacing * 2.5) return;
    const current = adjacency[a].get(b);
    if (current === undefined || distance < current) {
      adjacency[a].set(b, distance);
      adjacency[b].set(a, distance);
    }
  };

  for (const road of roads) {
    if (!pedestrianRoadAllowed(road)) continue;
    for (const line of linePathsForNetwork(road.geometry)) {
      if (line.length < 2) continue;
      let previous = -1;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        if (!isPoint(a) || !isPoint(b)) continue;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < 0.1) continue;
        const segments = Math.max(1, Math.ceil(length / sampleSpacing));
        for (let segment = 0; segment <= segments; segment++) {
          const t = segment / segments;
          const node = nodeFor(
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
          );
          if (previous >= 0) link(previous, node);
          previous = node;
        }
      }
    }
  }

  if (points.length < 2) throw new Error('Le réseau piéton IGN ne contient pas assez de points.');

  const nearestNode = (x: number, z: number): number => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    let best = -1;
    let bestDistance = Infinity;
    // Search progressively farther rings so anchors can snap to the nearest
    // accessible street even in a park or courtyard.
    for (let ring = 0; ring <= 12 && best < 0; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (ring > 0 && Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const candidates = buckets.get(`${cx + dx}:${cz + dz}`);
          if (!candidates) continue;
          for (const candidate of candidates) {
            const point = points[candidate];
            const distance = (point[0] - x) ** 2 + (point[1] - z) ** 2;
            if (distance < bestDistance) {
              bestDistance = distance;
              best = candidate;
            }
          }
        }
      }
      if (best >= 0 && bestDistance <= (ring + 1) ** 2 * cellSize * cellSize) break;
    }
    if (best < 0) {
      for (let i = 0; i < points.length; i++) {
        const distance = (points[i][0] - x) ** 2 + (points[i][1] - z) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
    }
    return best;
  };

  const findPath = (from: CityPoint, to: CityPoint): number[] => {
    const start = nearestNode(from[0], from[1]);
    const goal = nearestNode(to[0], to[1]);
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

  return {
    points,
    adjacency: adjacency.map((row) => [...row.keys()]),
    nearestNode,
    findPath,
  };
}
