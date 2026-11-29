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
