/** Palette et index de couleurs de terrain, partagés entre le bake et le runtime. */
const COLOR_BUCKET = 128;
const WATER_REACH = 26;
const URBAN_REACH = 22;

const srgbToLinear = (hex, shift) => {
  const channel = ((hex >> shift) & 255) / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};
const color = (hex) => [srgbToLinear(hex, 16), srgbToLinear(hex, 8), srgbToLinear(hex, 0)];

export const TERRAIN_COLORS = {
  grass: color(0x8fa070),
  forest: color(0x5d7e51),
  meadow: color(0x86a064),
  park: color(0x70955b),
  rock: color(0x9d9788),
  shore: color(0x93a79a),
  water: color(0x4d7d8d),
  urban: color(0xa8a49a),
};

const isPoint = (value) =>
  Array.isArray(value) &&
  value.length >= 2 &&
  typeof value[0] === 'number' &&
  typeof value[1] === 'number' &&
  Number.isFinite(value[0]) &&
  Number.isFinite(value[1]);

export function polygonRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon')
    return [(geometry.coordinates ?? []).map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : []))];
  if (geometry.type === 'MultiPolygon')
    return (geometry.coordinates ?? []).map((polygon) =>
      Array.isArray(polygon) ? polygon.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : [])) : [],
    );
  if (geometry.type === 'GeometryCollection') return (geometry.geometries ?? []).flatMap(polygonRings);
  return [];
}

export function linePaths(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates.filter(isPoint)];
  if (geometry.type === 'MultiLineString')
    return geometry.coordinates.map((line) => (Array.isArray(line) ? line.filter(isPoint) : []));
  if (geometry.type === 'GeometryCollection') return (geometry.geometries ?? []).flatMap(linePaths);
  return [];
}

function containsRing(point, ring) {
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

function containsPolygon(point, rings) {
  if (!rings.length || rings[0].length < 4 || !containsRing(point, rings[0])) return false;
  return !rings.slice(1).some((hole) => hole.length >= 4 && containsRing(point, hole));
}

function nearestPointOnRing(point, ring) {
  let best = ring[0] ?? point;
  let distance = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1],
      b = ring[i];
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    const t =
      lengthSq > 1e-8 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq)) : 0;
    const candidate = [a[0] + dx * t, a[1] + dz * t];
    const d = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
    if (d < distance) {
      distance = d;
      best = candidate;
    }
  }
  return { point: best, distance };
}

function regionBounds(points, margin) {
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity;
  for (const line of points)
    for (const p of line) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }
  return Number.isFinite(minX) ? [minX - margin, minZ - margin, maxX + margin, maxZ + margin] : null;
}

/**
 * Index spatial construit une seule fois au bake. Le runtime ne fait que lire
 * les couleurs déjà écrites dans les sommets des tuiles.
 */
export function createTerrainColorIndex(city) {
  const vegetation = new Map(),
    hydrology = new Map(),
    urban = new Map();
  const insert = (map, item) => {
    const [minX, minZ, maxX, maxZ] = item.bounds;
    for (let cz = Math.floor(minZ / COLOR_BUCKET); cz <= Math.floor(maxZ / COLOR_BUCKET); cz++) {
      for (let cx = Math.floor(minX / COLOR_BUCKET); cx <= Math.floor(maxX / COLOR_BUCKET); cx++) {
        const key = `${cx}:${cz}`;
        const bucket = map.get(key);
        if (bucket) bucket.push(item);
        else map.set(key, [item]);
      }
    }
  };
  const build = (rings, paths, margin, key) => {
    const bounds = regionBounds([...rings.flatMap((ring) => ring), ...paths], margin);
    return bounds ? { rings, paths, bounds, key } : null;
  };
  for (const feature of city.features.vegetation ?? []) {
    const nature = feature.nature ?? '';
    const key = /forêt|bois|bosquet/i.test(nature)
      ? 'forest'
      : /parc|jardin|verger|espace vert/i.test(nature)
        ? 'park'
        : 'meadow';
    const item = build(polygonRings(feature.geometry), [], 0, key);
    if (item) insert(vegetation, item);
  }
  for (const feature of city.features.waterAreas ?? []) {
    const item = build(polygonRings(feature.geometry), [], WATER_REACH, 'water');
    if (item) insert(hydrology, item);
  }
  let waterwayPaths = 0;
  for (const feature of city.features.waterways ?? []) {
    const paths = linePaths(feature.geometry);
    const item = build([], paths, WATER_REACH, 'water');
    if (!item) continue;
    insert(hydrology, item);
    waterwayPaths += paths.length;
  }
  for (const feature of city.features.buildings ?? []) {
    const item = build(polygonRings(feature.geometry), [], URBAN_REACH, 'urban');
    if (item) insert(urban, item);
  }
  const lookup = (map, x, z) => map.get(`${Math.floor(x / COLOR_BUCKET)}:${Math.floor(z / COLOR_BUCKET)}`) ?? [];
  const regionContains = (item, point) => item.rings.some((polygon) => containsPolygon(point, polygon));
  const regionDistance = (item, point) => {
    if (regionContains(item, point)) return 0;
    let best = Infinity;
    for (const polygon of item.rings)
      if (polygon[0]) best = Math.min(best, nearestPointOnRing(point, polygon[0]).distance);
    for (const path of item.paths)
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i];
        const dx = b[0] - a[0],
          dz = b[1] - a[1],
          lengthSq = dx * dx + dz * dz;
        const t =
          lengthSq > 1e-8 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq)) : 0;
        best = Math.min(best, Math.hypot(a[0] + dx * t - point[0], a[1] + dz * t - point[1]));
      }
    return best;
  };
  return {
    waterwayPaths,
    write(x, z, normalY, out, offset) {
      const point = [x, z];
      const inBounds = (item) => {
        const [minX, minZ, maxX, maxZ] = item.bounds;
        return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
      };
      let base = TERRAIN_COLORS.grass;
      for (const item of lookup(vegetation, x, z)) {
        if (inBounds(item) && regionContains(item, point)) {
          base = TERRAIN_COLORS[item.key];
          break;
        }
      }
      const rgb = [...base];
      const slope = Math.acos(Math.max(0, Math.min(1, normalY))) * (180 / Math.PI);
      if (slope > 35) {
        const t = Math.min(1, (slope - 35) / 20),
          rock = TERRAIN_COLORS.rock;
        for (let i = 0; i < 3; i++) rgb[i] += (rock[i] - rgb[i]) * t;
      }
      for (const item of lookup(urban, x, z)) {
        if (!inBounds(item)) continue;
        const d = regionDistance(item, point);
        if (d >= URBAN_REACH) continue;
        const t = d === 0 ? 0.85 : 0.85 * (1 - d / URBAN_REACH),
          c = TERRAIN_COLORS.urban;
        for (let i = 0; i < 3; i++) rgb[i] += (c[i] - rgb[i]) * t;
      }
      for (const item of lookup(hydrology, x, z)) {
        if (!inBounds(item)) continue;
        const d = regionDistance(item, point);
        if (d === 0) {
          const c = TERRAIN_COLORS.water;
          for (let i = 0; i < 3; i++) rgb[i] = c[i];
          break;
        }
        if (d >= WATER_REACH) continue;
        const t = 0.9 * (1 - d / WATER_REACH),
          c = TERRAIN_COLORS.shore;
        for (let i = 0; i < 3; i++) rgb[i] += (c[i] - rgb[i]) * t;
      }
      out[offset] = rgb[0];
      out[offset + 1] = rgb[1];
      out[offset + 2] = rgb[2];
    },
  };
}
