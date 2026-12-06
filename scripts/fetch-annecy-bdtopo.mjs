#!/usr/bin/env node
/**
 * Extract the full Annecy municipality from the open IGN Géoplateforme WFS.
 *
 * Run: pnpm fetch:annecy
 *
 * The generated city snapshot is versioned in Git and never replaces the legacy world.json.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CITY_CODE = '74010';
export const WFS_URL = 'https://data.geopf.fr/wfs/ows';
export const PAGE_SIZE = 1000;
export const INITIAL_BBOX = [5.9, 45.75, 6.45, 46.05]; // lon/lat, CRS:84
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_FEATURES_PER_LAYER = 250_000;
const MAX_RETRIES = 3;
const FETCH_CACHE_VERSION = 1;
const INTERSECTION_SAMPLE_METRES = 8;
const WFS_CRS = 'urn:ogc:def:crs:EPSG::4326';

export const LAYERS = [
  { key: 'roads', typeName: 'BDTOPO_V3:troncon_de_route', required: true },
  { key: 'namedRoads', typeName: 'BDTOPO_V3:voie_nommee' },
  { key: 'buildings', typeName: 'BDTOPO_V3:batiment', required: true },
  { key: 'vegetation', typeName: 'BDTOPO_V3:zone_de_vegetation' },
  { key: 'waterAreas', typeName: 'BDTOPO_V3:surface_hydrographique' },
  { key: 'waterways', typeName: 'BDTOPO_V3:troncon_hydrographique' },
  { key: 'landmarks', typeName: 'BDTOPO_V3:zone_d_activite_ou_d_interet' },
  { key: 'delegatedCommunes', typeName: 'BDTOPO_V3:commune_associee_ou_deleguee' },
  { key: 'toponyms', typeName: 'BDTOPO_V3:toponymie' },
];

/** Largeurs estimées par nature, jamais présentées comme mesurées. */
export const WATERWAY_WIDTH_ESTIMATES = [
  { pattern: /conduit|buse/i, widthM: 1.5 },
  { pattern: /écoulement|ecoulement|ruisseau|rivière|riviere/i, widthM: 4 },
  { pattern: /retenue|barrage/i, widthM: 8 },
  { pattern: /lac/i, widthM: 12 },
];

export function waterwayWidth(nature, measured) {
  const value = Number(measured);
  if (Number.isFinite(value) && value > 0) return { widthM: value, widthSource: 'measured' };
  const match = WATERWAY_WIDTH_ESTIMATES.find((entry) => entry.pattern.test(String(nature ?? '')));
  return { widthM: match?.widthM ?? 4, widthSource: 'estimated' };
}

/** Complète un snapshot déjà livré sans modifier les valeurs mesurées présentes. */
export function annotateWaterwayWidths(city) {
  let annotated = 0;
  for (const feature of city.features?.waterways ?? []) {
    if (feature.widthM && feature.widthSource) continue;
    Object.assign(feature, waterwayWidth(feature.nature, feature.widthM));
    annotated++;
  }
  return annotated;
}

const radians = (degrees) => (degrees * Math.PI) / 180;
const round = (value) => Math.round(value * 100) / 100;
const roundCoordinate = (value) => Math.round(value * 10_000_000) / 10_000_000;

/** Convert WGS84 lon/lat to RGF93 / Lambert-93 (EPSG:2154), metres. */
export function toLambert93(lon, lat) {
  const a = 6_378_137;
  const e = Math.sqrt(0.0066943800229);
  const phi1 = radians(49);
  const phi2 = radians(44);
  const phi0 = radians(46.5);
  const lambda0 = radians(3);

  const m = (phi) => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
  const t = (phi) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const f = m(phi1) / (n * t(phi1) ** n);
  const rho = (phi) => a * f * t(phi) ** n;
  const rho0 = rho(phi0);
  const pointRho = rho(radians(lat));
  const theta = n * (radians(lon) - lambda0);

  return [700_000 + pointRho * Math.sin(theta), 6_600_000 + rho0 - pointRho * Math.cos(theta)];
}

function allPositions(coordinates, out = []) {
  if (!Array.isArray(coordinates)) return out;
  if (coordinates.length >= 2 && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
    out.push(coordinates);
  } else {
    for (const child of coordinates) allPositions(child, out);
  }
  return out;
}

function geometryPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(geometryPolygons);
  return [];
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses =
      yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

const PREPARED_BOUNDARIES = new WeakMap();

function ringBounds(ring) {
  return {
    minX: Math.min(...ring.map((point) => point[0])),
    minY: Math.min(...ring.map((point) => point[1])),
    maxX: Math.max(...ring.map((point) => point[0])),
    maxY: Math.max(...ring.map((point) => point[1])),
  };
}

function boundsOverlap(a, b) {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

function prepareBoundary(geometry) {
  const cached = PREPARED_BOUNDARIES.get(geometry);
  if (cached) return cached;

  const polygons = geometryPolygons(geometry)
    .filter((polygon) => polygon?.[0]?.length >= 4)
    .map((polygon) => ({
      outer: polygon[0],
      outerBounds: ringBounds(polygon[0]),
      holes: polygon
        .slice(1)
        .filter((ring) => ring.length >= 4)
        .map((ring) => ({
          ring,
          bounds: ringBounds(ring),
        })),
    }));

  const positions = allPositions(geometry.coordinates);
  const prepared = {
    polygons,
    bounds: {
      minX: Math.min(...positions.map((point) => point[0])),
      minY: Math.min(...positions.map((point) => point[1])),
      maxX: Math.max(...positions.map((point) => point[0])),
      maxY: Math.max(...positions.map((point) => point[1])),
    },
  };
  PREPARED_BOUNDARIES.set(geometry, prepared);
  return prepared;
}

function pointInPreparedBoundary(point, prepared) {
  if (
    point[0] < prepared.bounds.minX ||
    point[0] > prepared.bounds.maxX ||
    point[1] < prepared.bounds.minY ||
    point[1] > prepared.bounds.maxY
  ) {
    return false;
  }

  return prepared.polygons.some((polygon) => {
    const bounds = polygon.outerBounds;
    if (
      point[0] < bounds.minX ||
      point[0] > bounds.maxX ||
      point[1] < bounds.minY ||
      point[1] > bounds.maxY ||
      !pointInRing(point, polygon.outer)
    ) {
      return false;
    }
    return !polygon.holes.some(
      (hole) =>
        boundsOverlap(hole.bounds, { minX: point[0], maxX: point[0], minY: point[1], maxY: point[1] }) &&
        pointInRing(point, hole.ring),
    );
  });
}

export function pointInBoundary(point, boundaryGeometry) {
  return pointInPreparedBoundary(point, prepareBoundary(boundaryGeometry));
}

function geometryPaths(geometry) {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'Point':
      return [[geometry.coordinates]];
    case 'MultiPoint':
    case 'LineString':
      return [geometry.coordinates];
    case 'MultiLineString':
    case 'Polygon':
      return geometry.coordinates;
    case 'MultiPolygon':
      return geometry.coordinates.flat();
    case 'GeometryCollection':
      return geometry.geometries.flatMap(geometryPaths);
    default:
      return [];
  }
}

function geometryPositions(geometry, out = []) {
  if (!geometry) return out;
  if (geometry.type === 'GeometryCollection') {
    for (const child of geometry.geometries) geometryPositions(child, out);
  } else {
    allPositions(geometry.coordinates, out);
  }
  return out;
}

/** Retain geometries crossing the commune even when no vertex is inside. */
export function geometryIntersectsBoundary(geometry, boundaryGeometry) {
  const prepared = prepareBoundary(boundaryGeometry);
  const positions = geometryPositions(geometry);
  if (!positions.length) return false;

  const featureBounds = {
    minX: Math.min(...positions.map((point) => point[0])),
    minY: Math.min(...positions.map((point) => point[1])),
    maxX: Math.max(...positions.map((point) => point[0])),
    maxY: Math.max(...positions.map((point) => point[1])),
  };
  if (!boundsOverlap(featureBounds, prepared.bounds)) return false;

  for (const line of geometryPaths(geometry)) {
    if (!Array.isArray(line)) continue;
    for (let i = 0; i < line.length; i++) {
      const current = line[i];
      if (!Array.isArray(current) || current.length < 2 || !Number.isFinite(current[0])) continue;
      if (pointInPreparedBoundary(current, prepared)) return true;
      if (i === 0) continue;
      const previous = line[i - 1];
      if (!Array.isArray(previous) || previous.length < 2) continue;

      const meanLat = radians((current[1] + previous[1]) / 2);
      const dx = (current[0] - previous[0]) * Math.cos(meanLat);
      const dy = current[1] - previous[1];
      const metres = Math.hypot(dx, dy) * 111_000;
      const steps = Math.min(4096, Math.max(1, Math.ceil(metres / INTERSECTION_SAMPLE_METRES)));
      for (let step = 1; step < steps; step++) {
        const t = step / steps;
        const sample = [previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t];
        if (pointInPreparedBoundary(sample, prepared)) return true;
      }
    }
  }
  return false;
}

function geographicBounds(geometry) {
  const positions = allPositions(geometry.coordinates);
  if (!positions.length) throw new Error('La limite communale ne contient aucun sommet.');
  return [
    Math.min(...positions.map((point) => point[0])),
    Math.min(...positions.map((point) => point[1])),
    Math.max(...positions.map((point) => point[0])),
    Math.max(...positions.map((point) => point[1])),
  ];
}

function boundsInLambert93(geometry) {
  const points = allPositions(geometry.coordinates).map(([lon, lat]) => toLambert93(lon, lat));
  if (!points.length) throw new Error('Impossible de projeter la limite communale.');
  return [
    Math.min(...points.map((point) => point[0])),
    Math.min(...points.map((point) => point[1])),
    Math.max(...points.map((point) => point[0])),
    Math.max(...points.map((point) => point[1])),
  ];
}

function polygonArea(geometry) {
  const ringArea = (ring) => {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % ring.length];
      area += x1 * y2 - x2 * y1;
    }
    return Math.abs(area) / 2;
  };
  return geometryPolygons(geometry).reduce(
    (total, polygon) =>
      total +
      (polygon[0] ? ringArea(polygon[0]) : 0) -
      polygon.slice(1).reduce((holes, ring) => holes + ringArea(ring), 0),
    0,
  );
}

function projectGeometry(geometry, origin) {
  if (!geometry) return null;
  const project = (coordinates) => {
    if (
      Array.isArray(coordinates) &&
      coordinates.length >= 2 &&
      typeof coordinates[0] === 'number' &&
      typeof coordinates[1] === 'number'
    ) {
      const [east, north] = toLambert93(coordinates[0], coordinates[1]);
      return [round(east - origin[0]), round(origin[1] - north)];
    }
    return coordinates.map(project);
  };
  if (geometry.type === 'GeometryCollection') {
    return {
      type: geometry.type,
      geometries: geometry.geometries.map((item) => projectGeometry(item, origin)),
    };
  }
  return { type: geometry.type, coordinates: project(geometry.coordinates) };
}

function property(properties, keys) {
  for (const key of keys) {
    const value = properties?.[key] ?? properties?.[key.toUpperCase()];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function featureId(feature, properties) {
  return String(properties.cleabs ?? properties.id ?? properties.objectid ?? feature.id ?? '');
}

function localLabelAnchor(geometry) {
  if (!geometry) return null;
  if (geometry.type === 'Point') {
    return { x: geometry.coordinates[0], z: geometry.coordinates[1], angle: 0 };
  }

  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    let best = null;
    let bestArea = -1;
    for (const polygon of polygons) {
      const ring = polygon?.[0];
      if (!ring || ring.length < 4) continue;
      let twiceArea = 0;
      let cx = 0;
      let cy = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const cross = a[0] * b[1] - b[0] * a[1];
        twiceArea += cross;
        cx += (a[0] + b[0]) * cross;
        cy += (a[1] + b[1]) * cross;
      }
      const area = Math.abs(twiceArea) / 2;
      if (area > bestArea && Math.abs(twiceArea) > 1e-8) {
        bestArea = area;
        best = { x: cx / (3 * twiceArea), z: cy / (3 * twiceArea), angle: 0 };
      }
    }
    if (best) return best;
  }

  const paths = geometryPaths(geometry).filter((line) => line?.length >= 2);
  let best = null;
  let bestLength = -1;
  for (const line of paths) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      if (!a || !b || !Number.isFinite(a[0]) || !Number.isFinite(b[0])) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length > bestLength) {
        bestLength = length;
        best = {
          x: (a[0] + b[0]) / 2,
          z: (a[1] + b[1]) / 2,
          angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
        };
      }
    }
  }
  if (best) return best;
  const positions = allPositions(geometry.coordinates);
  if (!positions.length) return null;
  return {
    x: positions.reduce((sum, point) => sum + point[0], 0) / positions.length,
    z: positions.reduce((sum, point) => sum + point[1], 0) / positions.length,
    angle: 0,
  };
}

function normalizeFeature(feature, layerKey, origin) {
  const properties = feature.properties ?? {};
  const name = property(properties, [
    'nom_voie_ban',
    'nom_collaboratif',
    'nom_normalise',
    'nom_collaboratif_gauche',
    'nom_collaboratif_droite',
    'nom_voie_ban_gauche',
    'nom_voie_ban_droite',
    'graphie_du_toponyme',
    'toponyme',
    'nom_officiel',
    'nom',
    'graphie',
    'alias_gauche',
    'alias_droit',
  ]);
  const localGeometry = projectGeometry(feature.geometry, origin);
  const id = featureId(feature, properties) || layerKey + ':' + JSON.stringify(feature.geometry);
  const result = {
    id,
    layer: layerKey,
    name: name === null ? null : String(name),
    nature: property(properties, [
      'nature_de_l_objet',
      'nature',
      'type_route',
      'nature_detaillee_de_l_objet',
      'nature_detaillee',
      'classe_de_l_objet',
      'classe',
    ]),
    importance: property(properties, ['importance']),
    geometry: localGeometry,
    labelAnchor: name === null ? null : localLabelAnchor(localGeometry),
  };

  if (layerKey === 'roads') {
    result.widthM = property(properties, ['largeur_de_chaussee', 'largeur']);
    result.lanes = property(properties, ['nombre_de_voies', 'nb_voies']);
    result.roadNumber = property(properties, ['cpx_numero', 'numero']);
    result.surfacePosition = property(properties, ['position_par_rapport_au_sol', 'pos_sol']);
    result.pedestrianAccess = property(properties, ['acces_pieton', 'acces_ped']);
    const urbanValue = property(properties, ['urbain']);
    result.urban =
      urbanValue === true || urbanValue === 1 || /^(oui|yes|true|1|urbain)$/i.test(String(urbanValue ?? ''));
    result.sideStreetNameLeft = property(properties, [
      'nom_voie_ban_gauche',
      'nom_collaboratif_gauche',
      'nom_ban_g',
      'nom_coll_g',
    ]);
    result.sideStreetNameRight = property(properties, [
      'nom_voie_ban_droite',
      'nom_collaboratif_droite',
      'nom_ban_d',
      'nom_coll_d',
    ]);
  } else if (layerKey === 'waterways') {
    Object.assign(result, waterwayWidth(result.nature, property(properties, ['largeur', 'width'])));
  } else if (layerKey === 'buildings') {
    result.heightM = property(properties, ['hauteur']);
    result.floorCount = property(properties, ['nombre_d_etages', 'nb_etages']);
    result.usage = property(properties, ['usage_1', 'usage1', 'usage_2', 'usage2']);
    result.groundElevationM = property(properties, ['z_min_sol']);
    result.roofElevationM = property(properties, ['z_max_toit']);
  }
  return result;
}

function findAnnecyFeature(collection) {
  return collection.features.find((feature) => {
    const properties = feature.properties ?? {};
    const code = property(properties, ['insee_com', 'code_insee', 'code_insee_commune', 'insee']);
    const name = property(properties, ['nom', 'toponyme']);
    return String(code ?? '') === CITY_CODE || String(name ?? '').toLowerCase() === 'annecy';
  });
}

async function fetchResponse(
  url,
  label,
  accept = 'application/json, application/geo+json, application/xml, text/xml',
  requestOptions = {},
  limits = {},
) {
  const timeoutMs = limits.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxRetries = limits.maxRetries ?? MAX_RETRIES;
  const stopStatuses = limits.stopStatuses ?? [];
  let lastError;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...requestOptions,
        signal: controller.signal,
        headers: {
          Accept: accept,
          ...(requestOptions.headers ?? {}),
        },
      });
      const body = await response.text();
      if (!response.ok) {
        const error = new Error(`${label}: HTTP ${response.status} — ${body.slice(0, 240)}`);
        error.status = response.status;
        error.retryable =
          !stopStatuses.includes(response.status) &&
          (response.status === 408 || response.status === 429 || response.status >= 500);
        const retryAfter = response.headers.get('retry-after');
        if (retryAfter) error.retryAfter = retryAfter;
        throw error;
      }
      return body;
    } catch (error) {
      lastError = error;
      if (error?.retryable === false) throw error;
      if (attempt + 1 < maxRetries) {
        const retryDelay =
          error?.retryAfter && /^\\d+$/.test(error.retryAfter) ? Number(error.retryAfter) * 1000 : 600 * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

function wfsUrl(params) {
  const url = new URL(WFS_URL);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

function wfsBbox(bbox) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  // WFS 2.0 honours the EPSG:4326 latitude/longitude axis order.
  return [minLat, minLon, maxLat, maxLon, WFS_CRS].join(',');
}

async function fetchWfsPage(typeName, bbox, startIndex = 0, count = PAGE_SIZE) {
  const url = wfsUrl({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: typeName,
    SRSNAME: WFS_CRS,
    BBOX: wfsBbox(bbox),
    COUNT: count,
    STARTINDEX: startIndex,
    OUTPUTFORMAT: 'application/json',
  });
  const body = await fetchResponse(url, `IGN WFS ${typeName}`);
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`IGN WFS ${typeName}: réponse non-JSON — ${body.slice(0, 240)}`);
  }
  if (!Array.isArray(parsed.features)) {
    throw new Error(`IGN WFS ${typeName}: FeatureCollection sans tableau features.`);
  }
  return parsed;
}

async function fetchLayer(layer, bbox, firstPage = null) {
  const features = [];
  const seen = new Set();
  for (let offset = 0; offset < MAX_FEATURES_PER_LAYER; offset += PAGE_SIZE) {
    const page = offset === 0 && firstPage ? firstPage : await fetchWfsPage(layer.typeName, bbox, offset, PAGE_SIZE);
    let added = 0;
    for (const feature of page.features) {
      const id = featureId(feature, feature.properties ?? {});
      const key = id || JSON.stringify(feature.geometry?.coordinates?.[0] ?? feature.geometry);
      if (seen.has(key)) continue;
      seen.add(key);
      features.push(feature);
      added++;
    }
    if (page.features.length < PAGE_SIZE || added === 0) break;
  }
  if (features.length >= MAX_FEATURES_PER_LAYER) {
    throw new Error(`IGN WFS ${layer.typeName}: plafond de sécurité (${MAX_FEATURES_PER_LAYER}) atteint.`);
  }
  return features;
}

export function buildAnnecyCityPackage(communeFeature, layerFeatures, retrievedAt = new Date().toISOString()) {
  if (!communeFeature?.geometry) throw new Error('Géométrie de la commune d’Annecy absente.');
  const projectedBounds = boundsInLambert93(communeFeature.geometry);
  const origin = [(projectedBounds[0] + projectedBounds[2]) / 2, (projectedBounds[1] + projectedBounds[3]) / 2];
  const boundaryLocal = projectGeometry(communeFeature.geometry, origin);
  const areaKm2 = polygonArea(boundaryLocal) / 1_000_000;
  if (areaKm2 < 45 || areaKm2 > 90) {
    throw new Error(
      `Emprise inattendue pour Annecy: ${areaKm2.toFixed(2)} km² (attendu environ 66,94 km²). Vérifier le code INSEE et le WFS.`,
    );
  }

  const features = {};
  const counts = {};
  const rejectedOutside = {};
  for (const layer of LAYERS) {
    const source = layerFeatures[layer.key] ?? [];
    const inside = source.filter((feature) => geometryIntersectsBoundary(feature.geometry, communeFeature.geometry));
    features[layer.key] = inside.map((feature) => normalizeFeature(feature, layer.key, origin));
    counts[layer.key] = features[layer.key].length;
    rejectedOutside[layer.key] = source.length - inside.length;
    if (layer.required && !features[layer.key].length) {
      throw new Error(`La couche obligatoire ${layer.key} est vide dans la commune.`);
    }
  }

  annotateWaterwayWidths({ features });

  const roadLabels = [...features.namedRoads, ...features.roads.filter((road) => road.name)]
    .filter((feature) => feature.name && feature.labelAnchor)
    .map((feature) => ({ id: feature.id, text: feature.name, kind: 'street', ...feature.labelAnchor }));
  const sectorLabels = [...features.landmarks, ...features.delegatedCommunes, ...features.toponyms]
    .filter((feature) => feature.name && feature.labelAnchor)
    .map((feature) => ({ id: feature.id, text: feature.name, kind: 'sector', ...feature.labelAnchor }));

  const localBoundaryPositions = allPositions(boundaryLocal.coordinates);
  const xs = localBoundaryPositions.map((point) => point[0]);
  const zs = localBoundaryPositions.map((point) => point[1]);
  return {
    schemaVersion: 2,
    city: { name: 'Annecy', insee: CITY_CODE },
    frame: {
      crs: 'EPSG:2154',
      units: 'metres',
      originLambert93: origin.map(round),
      axis: 'x=east, z=south',
      bounds: {
        minX: round(Math.min(...xs)),
        maxX: round(Math.max(...xs)),
        minZ: round(Math.min(...zs)),
        maxZ: round(Math.max(...zs)),
      },
    },
    boundary: boundaryLocal,
    areaKm2: round(areaKm2),
    features,
    labels: { streets: roadLabels, sectors: sectorLabels },
    source: {
      provider: 'IGN — BD TOPO® / Géoplateforme WFS',
      service: WFS_URL,
      datasetVersion: 'BD TOPO® V3.5, édition disponible via WFS',
      retrievedAt,
      attribution: 'Source : IGN — BD TOPO®.',
      license: 'Licence Ouverte Etalab 2.0 (LO-2.0)',
      counts,
      candidatesFetched: Object.fromEntries(
        LAYERS.map((layer) => [layer.key, (layerFeatures[layer.key] ?? []).length]),
      ),
      candidatesRejectedOutside: rejectedOutside,
      note: 'Les géométries sont reprojetées en EPSG:2154 local. Les objets intersectant la frontière sont conservés entiers ; le clipping visuel se fera au rendu sur la limite communale.',
    },
  };
}

function normalizeAddressText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function geocodeStoryAddress(place) {
  const url = new URL('https://data.geopf.fr/geocodage/search');
  url.searchParams.set('q', place.query);
  url.searchParams.set('index', 'address');
  url.searchParams.set('limit', '10');
  url.searchParams.set('citycode', CITY_CODE);

  const raw = await fetchResponse(url.toString(), 'Géocodeur Géoplateforme / BAN', 'application/json');
  const payload = JSON.parse(raw);
  const candidates = Array.isArray(payload.features)
    ? payload.features
    : Array.isArray(payload.results)
      ? payload.results
      : [];
  const wantedStreet = normalizeAddressText(place.street);
  const matching = candidates
    .map((feature) => {
      const properties = feature.properties ?? feature;
      const label = String(properties.label ?? properties.name ?? '');
      const number = String(properties.housenumber ?? properties.house_number ?? properties.number ?? '').trim();
      const street = normalizeAddressText(properties.street ?? properties.road ?? properties.placename ?? label);
      const citycode = String(properties.citycode ?? properties.city_code ?? properties.insee ?? '');
      const labelText = normalizeAddressText(label);
      const coordinates =
        feature.geometry?.coordinates ??
        (Number.isFinite(Number(properties.lon)) && Number.isFinite(Number(properties.lat))
          ? [Number(properties.lon), Number(properties.lat)]
          : Number.isFinite(Number(properties.x)) && Number.isFinite(Number(properties.y))
            ? [Number(properties.x), Number(properties.y)]
            : null);
      const numberMatches = number === place.number || labelText.split(' ').includes(place.number);
      const streetMatches = street.includes(wantedStreet) || labelText.includes(wantedStreet);
      const cityMatches =
        citycode === CITY_CODE || normalizeAddressText(properties.city ?? properties.municipality).includes('annecy');
      return {
        label,
        number,
        street,
        citycode,
        score: Number(properties.score ?? 0),
        coordinates,
        properties,
        exact: numberMatches && streetMatches && cityMatches,
      };
    })
    .filter((candidate) => candidate.exact && Array.isArray(candidate.coordinates) && candidate.coordinates.length >= 2)
    .sort((a, b) => b.score - a.score);

  if (!matching.length) {
    const preview = candidates.slice(0, 5).map((feature) => {
      const p = feature.properties ?? feature;
      return {
        label: p.label ?? p.name ?? null,
        housenumber: p.housenumber ?? p.number ?? null,
        street: p.street ?? null,
        citycode: p.citycode ?? null,
        score: p.score ?? null,
      };
    });
    throw new Error(
      `Adresse non géocodée de façon exacte : ${place.query}. Candidats retournés : ${JSON.stringify(preview)}`,
    );
  }

  return matching[0];
}

async function fetchStoryPlaces(originLambert93) {
  const requests = [
    {
      id: 'karimHome',
      query: '9 rue du Val Vert 74600 Seynod',
      number: '9',
      street: 'rue du Val Vert',
      label: '9 rue du Val Vert, Seynod, Annecy',
      resident: 'Karim',
    },
    {
      id: 'claireHome',
      query: '5 rue du Val Vert 74600 Seynod',
      number: '5',
      street: 'rue du Val Vert',
      label: '5 rue du Val Vert, Seynod, Annecy',
      resident: 'Claire',
    },
    {
      id: 'school',
      query: '2 avenue du Rhône 74000 Annecy',
      number: '2',
      street: 'avenue du Rhône',
      label: 'Lycée Gabriel Fauré · 2 avenue du Rhône, Annecy',
      name: 'Lycée Gabriel Fauré',
    },
  ];

  const places = {};
  for (const request of requests) {
    console.log(`Géocodage exact : ${request.label}…`);
    const match = await geocodeStoryAddress(request);
    const [lon, lat] = match.coordinates.map(Number);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      throw new Error(`Coordonnées WGS84 invalides pour ${request.label}.`);
    }
    const [east, north] = toLambert93(lon, lat);
    places[request.id] = {
      id: request.id,
      label: request.label,
      resident: request.resident ?? null,
      name: request.name ?? null,
      number: request.number,
      street: request.street,
      citycode: CITY_CODE,
      source: 'Géoplateforme Géocodage / Base Adresse Nationale',
      score: match.score,
      longitude: roundCoordinate(lon),
      latitude: roundCoordinate(lat),
      x: round(east - originLambert93[0]),
      z: round(originLambert93[1] - north),
      geocoderLabel: match.label,
    };
  }
  return places;
}

async function fetchOsmFurniture(communeGeometry, origin, bbox) {
  const [west, south, east, north] = bbox;
  const query = `[out:json][timeout:60];(
    node["amenity"~"^(bench|bus_stop|shelter|waste_basket|bicycle_parking|drinking_water)$"](${south},${west},${north},${east});
    way["amenity"~"^(bus_stop|shelter|bicycle_parking)$"](${south},${west},${north},${east});
    node["highway"="street_lamp"](${south},${west},${north},${east});
    way["highway"="street_lamp"](${south},${west},${north},${east});
    node["natural"="tree"](${south},${west},${north},${east});
  );out center tags;`;

  // Sequential failover only: never parallelize or spray the same query across
  // public instances. VK Maps is listed by the OSM wiki as a global instance.
  const endpoints = [
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];
  const failures = [];
  let payload = null;

  for (const endpoint of endpoints) {
    const host = new URL(endpoint).host;
    console.log(`  Interrogation Overpass : ${host} (une requête, délai client 75 s)…`);
    try {
      const responseBody = await fetchResponse(
        endpoint,
        `OpenStreetMap Overpass (${host})`,
        'application/json',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'ValVertII/0.0.0 (+https://github.com/Ishaq74/valvert3)',
          },
          body: new URLSearchParams({ data: query }),
        },
        {
          timeoutMs: 75_000,
          maxRetries: 1,
          stopStatuses: [429],
        },
      );

      const candidate = JSON.parse(responseBody);
      if (!Array.isArray(candidate.elements)) {
        throw new Error('Réponse Overpass sans tableau elements.');
      }
      if (candidate.remark) {
        throw new Error(`Réponse Overpass incomplète : ${candidate.remark}`);
      }
      payload = candidate;
      console.log(`  Réponse complète reçue de ${host} : ${payload.elements.length} éléments bruts.`);
      break;
    } catch (error) {
      const detail = `${host}: ${error.message}`;
      failures.push(detail);

      // A 429 is an explicit rate-limit response. Respect it; do not retry on
      // another public endpoint or risk turning the same block into more load.
      if (error?.status === 429) {
        throw new Error(
          `Overpass a renvoyé HTTP 429 (limite de requêtes). Arrêt sans bascule vers un autre serveur. Détail : ${detail}`,
        );
      }

      console.warn(`  Échec Overpass sur ${host} : ${error.message}`);
      if (endpoints.indexOf(endpoint) < endpoints.length - 1) {
        console.log('  Bascule séquentielle vers l’instance suivante après indisponibilité du serveur.');
      }
    }
  }

  if (!payload) {
    throw new Error(`Aucune instance Overpass n’a fourni une réponse complète. ${failures.join(' | ')}`);
  }

  console.log(`  ${payload.elements.length} éléments OSM reçus avant contrôle de l'emprise.`);
  const extras = [];
  for (const element of payload.elements) {
    const tags = element.tags ?? {};
    const lon = Number(element.lon ?? element.center?.lon);
    const lat = Number(element.lat ?? element.center?.lat);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (!pointInBoundary([lon, lat], communeGeometry)) continue;

    const amenity = String(tags.amenity ?? '').toLowerCase();
    const highway = String(tags.highway ?? '').toLowerCase();
    const natural = String(tags.natural ?? '').toLowerCase();
    let kind = null;
    if (amenity === 'bench') kind = 'bench';
    else if (amenity === 'bus_stop' || tags.highway === 'bus_stop') kind = 'bus-stop';
    else if (amenity === 'shelter') kind = 'shelter';
    else if (amenity === 'waste_basket') kind = 'waste-basket';
    else if (amenity === 'bicycle_parking') kind = 'bicycle-parking';
    else if (amenity === 'drinking_water') kind = 'drinking-water';
    else if (highway === 'street_lamp') kind = 'street-lamp';
    else if (natural === 'tree') kind = 'tree';
    if (!kind) continue;

    const [eastLocal, northLocal] = toLambert93(lon, lat);
    const tagsForOutput = {};
    for (const key of [
      'name',
      'ref',
      'lit',
      'material',
      'colour',
      'operator',
      'shelter',
      'seats',
      'height',
      'direction',
      'genus',
      'species',
      'leaf_type',
      'leaf_cycle',
    ]) {
      const value = tags[key];
      if (typeof value === 'string' && value.trim()) tagsForOutput[key] = value.trim();
    }
    extras.push({
      id: `osm-${element.type}-${element.id}`,
      source: 'OpenStreetMap',
      kind,
      x: round(eastLocal - origin[0]),
      z: round(origin[1] - northLocal),
      name: tags.name ?? null,
      tags: tagsForOutput,
      estimated: false,
    });
  }
  return extras;
}

async function readCheckpoint(cacheDir, name) {
  const file = path.join(cacheDir, `${name}.json`);
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    console.warn(`  Point de reprise ${name} illisible : ${error.message}. Il sera retéléchargé.`);
    await fs.rm(file, { force: true });
    return null;
  }
}

async function writeCheckpoint(cacheDir, name, value) {
  await fs.mkdir(cacheDir, { recursive: true });
  const file = path.join(cacheDir, `${name}.json`);
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value));
  await fs.rename(temporary, file);
}

async function run() {
  const output = path.resolve(process.cwd(), 'public/data/annecy-city.json');
  const forceRefresh = process.env.ANNECY_FETCH_FORCE === '1';

  // Once a complete snapshot has been generated, normal runs must reuse it.
  // Refreshes are explicit so terrain baking never redownloads city source layers.
  if (!forceRefresh) {
    try {
      const current = JSON.parse(await fs.readFile(output, 'utf8'));
      const hasAllLayers = LAYERS.every((layer) => Number.isFinite(current.source?.candidatesFetched?.[layer.key]));
      if (
        current.city?.insee === CITY_CODE &&
        current.source?.extractionComplete === true &&
        Array.isArray(current.osmExtras) &&
        hasAllLayers
      ) {
        console.log('Snapshot vectoriel complet déjà présent : ' + output);
        console.log(
          'Annecy : ' +
            Object.values(current.source.counts ?? {}).reduce((sum, count) => sum + count, 0) +
            ' objets IGN retenus ; ' +
            current.osmExtras.length +
            ' objets OSM.',
        );
        console.log(
          'Aucun téléchargement IGN ou Overpass relancé. Pour actualiser les sources, définis ANNECY_FETCH_FORCE=1.',
        );
        return;
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn('Snapshot vectoriel existant non réutilisable : ' + error.message);
      }
    }
  }

  const cacheDir = path.resolve(process.cwd(), `.cache/annecy-fetch-v${FETCH_CACHE_VERSION}`);
  if (forceRefresh) {
    console.log('ANNECY_FETCH_FORCE=1 : suppression du cache de reprise avant actualisation complète.');
    await fs.rm(cacheDir, { recursive: true, force: true });
  }
  await fs.mkdir(cacheDir, { recursive: true });
  console.log(`Cache de reprise local : ${cacheDir}`);
  console.log('En cas d’échec, les couches déjà téléchargées seront conservées pour la prochaine tentative.');

  let commune = await readCheckpoint(cacheDir, 'commune');
  if (commune?.geometry) {
    console.log('Limite communale reprise depuis le cache local.');
  } else {
    console.log(`Recherche de la commune INSEE ${CITY_CODE} dans la couche BDTOPO_V3:commune…`);
    const communes = await fetchWfsPage('BDTOPO_V3:commune', INITIAL_BBOX, 0, 500);
    commune = findAnnecyFeature(communes);
    if (!commune) {
      throw new Error(
        `La commune INSEE ${CITY_CODE} n’a pas été trouvée dans le WFS. Réponse : ${communes.features.length} communes.`,
      );
    }
    await writeCheckpoint(cacheDir, 'commune', commune);
  }

  const bbox = geographicBounds(commune.geometry);
  const areaKm2 = polygonArea(projectGeometry(commune.geometry, [0, 0])) / 1_000_000;
  console.log(
    `Limite trouvée : ${property(commune.properties, ['nom']) ?? 'Annecy'} ; emprise ${bbox.map((v) => v.toFixed(6)).join(', ')} ; surface ${areaKm2.toFixed(2)} km².`,
  );

  // Resolve narrative anchors before the large downloads, so a BAN failure
  // cannot waste a full BD TOPO extraction.
  const projectedBounds = boundsInLambert93(commune.geometry);
  const originLambert93 = [
    (projectedBounds[0] + projectedBounds[2]) / 2,
    (projectedBounds[1] + projectedBounds[3]) / 2,
  ];
  let storyPlaces = await readCheckpoint(cacheDir, 'story-places');
  if (storyPlaces?.karimHome && storyPlaces?.claireHome && storyPlaces?.school) {
    console.log('Adresses BAN reprises depuis le cache local.');
  } else {
    console.log('Géocodage des trois adresses narratives via la BAN…');
    storyPlaces = await fetchStoryPlaces(originLambert93);
    await writeCheckpoint(cacheDir, 'story-places', storyPlaces);
  }

  // Every configured BD TOPO layer belongs to the complete city snapshot.
  // Never publish a partial package by silently dropping a failed source layer.
  const layerFeatures = {};
  for (const layer of LAYERS) {
    const cachedLayer = await readCheckpoint(cacheDir, `layer-${layer.key}`);
    if (Array.isArray(cachedLayer)) {
      layerFeatures[layer.key] = cachedLayer;
      console.log(`Reprise de ${layer.typeName} depuis le cache : ${cachedLayer.length} objets candidats.`);
      continue;
    }
    console.log(`Téléchargement de ${layer.typeName}…`);
    layerFeatures[layer.key] = await fetchLayer(layer, bbox);
    await writeCheckpoint(cacheDir, `layer-${layer.key}`, layerFeatures[layer.key]);
    console.log(`  ${layerFeatures[layer.key].length} objets candidats enregistrés dans le cache de reprise.`);
  }

  // OSM is also checkpointed separately: an Overpass outage must not force a
  // second download of the nine complete IGN layers on the next attempt.
  let osmExtras = await readCheckpoint(cacheDir, 'osm-extras');
  if (Array.isArray(osmExtras)) {
    console.log(`Reprise du mobilier et des arbres OSM depuis le cache : ${osmExtras.length} objets.`);
  } else {
    console.log('Téléchargement obligatoire du mobilier urbain et des arbres OpenStreetMap…');
    osmExtras = await fetchOsmFurniture(commune.geometry, originLambert93, bbox);
    await writeCheckpoint(cacheDir, 'osm-extras', osmExtras);
    console.log(`  ${osmExtras.length} objets OSM conservés et enregistrés dans le cache.`);
  }

  console.log('Construction du paquet vectoriel complet depuis les neuf couches IGN…');
  const dataset = buildAnnecyCityPackage(commune, layerFeatures);
  dataset.storyPlaces = storyPlaces;
  dataset.osmExtras = osmExtras;
  dataset.source.extractionComplete = true;
  dataset.source.extractionCacheVersion = FETCH_CACHE_VERSION;
  dataset.source.osm = {
    provider: 'OpenStreetMap contributors',
    attribution: '© OpenStreetMap contributors',
    license: 'Open Database License (ODbL) 1.0',
    count: osmExtras.length,
    note: 'Mobilier et arbres OSM présents dans les catégories interrogées. Aucun objet absent de la source n’est inventé.',
  };
  const totals = Object.values(dataset.source.counts).reduce((sum, count) => sum + count, 0);
  console.log(
    `Carte Annecy préparée : ${dataset.areaKm2} km² ; ${totals} objets IGN retenus ; ${osmExtras.length} objets OSM ; ${dataset.labels.streets.length} labels de rues ; ${dataset.labels.sectors.length} labels de secteurs.`,
  );
  await fs.mkdir(path.dirname(output), { recursive: true });
  const temporaryOutput = `${output}.tmp`;
  await fs.writeFile(temporaryOutput, JSON.stringify(dataset));
  await fs.rename(temporaryOutput, output);
  console.log(`Fichier : ${output}`);
  console.log('Le monde jouable world.json n’a pas été modifié.');
  await fs.rm(cacheDir, { recursive: true, force: true }).catch((error) => {
    console.warn(`  Cache de reprise conservé (nettoyage impossible) : ${error.message}`);
  });
  console.log('Extraction complète : cache de reprise nettoyé.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
