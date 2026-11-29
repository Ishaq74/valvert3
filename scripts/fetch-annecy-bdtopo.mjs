#!/usr/bin/env node
/**
 * Extract the full Annecy municipality from the IGN BD TOPO FeatureServer.
 *
 * Run: pnpm fetch:annecy
 *
 * The generated JSON is ignored by git and never replaces the legacy world.json.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CITY_CODE = '74010';
export const PAGE_SIZE = 1000;
export const FEATURE_SERVER =
  'https://services.esrifrance.fr/arcgis/rest/services/IGN/France_BDTopo/FeatureServer';
const COMMUNE_LAYER = 50;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_FEATURES_PER_LAYER = 250_000;
const MAX_RETRIES = 4;
const INTERSECTION_SAMPLE_METRES = 8;

export const LAYERS = [
  { key: 'roads', id: 2, required: true },
  { key: 'namedRoads', id: 3 },
  { key: 'buildings', id: 0, required: true },
  { key: 'vegetation', id: 46 },
  { key: 'waterAreas', id: 26 },
  { key: 'waterways', id: 23 },
  { key: 'localities', id: 32 },
  { key: 'landmarks', id: 39 },
  { key: 'delegatedCommunes', id: 59 },
  { key: 'toponyms', id: 63 },
];

const radians = (degrees) => (degrees * Math.PI) / 180;
const round = (value) => Math.round(value * 100) / 100;

/** Convert WGS84 lon/lat to RGF93 / Lambert-93 (EPSG:2154), metres. */
export function toLambert93(lon, lat) {
  const a = 6_378_137;
  const e = Math.sqrt(0.0066943800229);
  const phi1 = radians(49);
  const phi2 = radians(44);
  const phi0 = radians(46.5);
  const lambda0 = radians(3);

  const m = (phi) => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
  const t = (phi) =>
    Math.tan(Math.PI / 4 - phi / 2) /
    ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const f = m(phi1) / (n * t(phi1) ** n);
  const rho = (phi) => a * f * t(phi) ** n;
  const rho0 = rho(phi0);
  const pointRho = rho(radians(lat));
  const theta = n * (radians(lon) - lambda0);

  return [
    700_000 + pointRho * Math.sin(theta),
    6_600_000 + rho0 - pointRho * Math.cos(theta),
  ];
}

function allPositions(coordinates, out = []) {
  if (!Array.isArray(coordinates)) return out;
  if (
    coordinates.length >= 2 &&
    typeof coordinates[0] === 'number' &&
    typeof coordinates[1] === 'number'
  ) {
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
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function pointInBoundary(point, boundaryGeometry) {
  return geometryPolygons(boundaryGeometry).some((polygon) => {
    if (!polygon.length || !pointInRing(point, polygon[0])) return false;
    return !polygon.slice(1).some((hole) => pointInRing(point, hole));
  });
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

/** Retain lines crossing the commune even when both segment endpoints are outside. */
export function geometryIntersectsBoundary(geometry, boundaryGeometry) {
  for (const path of geometryPaths(geometry)) {
    if (!Array.isArray(path)) continue;
    for (let i = 0; i < path.length; i++) {
      const current = path[i];
      if (!Array.isArray(current) || current.length < 2) continue;
      if (pointInBoundary(current, boundaryGeometry)) return true;
      if (i === 0) continue;
      const previous = path[i - 1];
      if (!Array.isArray(previous) || previous.length < 2) continue;

      const meanLat = radians((current[1] + previous[1]) / 2);
      const dx = (current[0] - previous[0]) * Math.cos(meanLat);
      const dy = current[1] - previous[1];
      const metres = Math.hypot(dx, dy) * 111_000;
      const steps = Math.min(4096, Math.max(1, Math.ceil(metres / INTERSECTION_SAMPLE_METRES)));
      for (let step = 1; step < steps; step++) {
        const t = step / steps;
        const sample = [
          previous[0] + (current[0] - previous[0]) * t,
          previous[1] + (current[1] - previous[1]) * t,
        ];
        if (pointInBoundary(sample, boundaryGeometry)) return true;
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
    const value = properties?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function featureId(feature, properties) {
  return String(properties.id ?? properties.objectid ?? feature.id ?? '');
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

  const paths = geometryPaths(geometry).filter((path) => path?.length >= 2);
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
    'toponyme',
    'nom',
    'graphie',
    'nom_coll_g',
    'nom_coll_d',
    'nom_ban_g',
    'nom_ban_d',
    'ld_ban_g',
    'ld_ban_d',
    'alias_g',
    'alias_d',
  ]);
  const localGeometry = projectGeometry(feature.geometry, origin);
  const id = featureId(feature, properties) || layerKey + ':' + JSON.stringify(feature.geometry);
  const result = {
    id,
    layer: layerKey,
    name: name === null ? null : String(name),
    nature: property(properties, ['nature', 'type_route', 'classe']),
    importance: property(properties, ['importance']),
    geometry: localGeometry,
  };

  if (layerKey === 'roads') {
    result.widthM = property(properties, ['largeur']);
    result.lanes = property(properties, ['nb_voies']);
    result.roadNumber = property(properties, ['numero']);
    result.surfacePosition = property(properties, ['pos_sol']);
    result.pedestrianAccess = property(properties, ['acces_ped']);
  } else if (layerKey === 'buildings') {
    result.heightM = property(properties, ['hauteur', 'z_max_toit']);
    result.floorCount = property(properties, ['nb_etages']);
    result.usage = property(properties, ['usage1', 'usage2']);
    result.roofBaseM = property(properties, ['z_min_sol']);
    result.roofTopM = property(properties, ['z_max_toit']);
  }
  const labelAnchor = name === null ? null : localLabelAnchor(localGeometry);
  result.labelAnchor = labelAnchor;
  return result;
}

function findAnnecyFeature(collection) {
  return collection.features.find((feature) => {
    const properties = feature.properties ?? {};
    return String(properties.insee_com ?? properties.INSEE_COM ?? '') === CITY_CODE;
  });
}

async function fetchJson(url, label) {
  let lastError;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/geo+json, application/json' },
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`${label}: HTTP ${response.status} — ${body.slice(0, 240)}`);
      }
      const parsed = JSON.parse(body);
      if (parsed.error) {
        throw new Error(`${label}: ${parsed.error.message ?? JSON.stringify(parsed.error)}`);
      }
      return parsed;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < MAX_RETRIES) await new Promise((resolve) => setTimeout(resolve, 600 * 2 ** attempt));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

function queryUrl(layerId, params) {
  const url = new URL(`${FEATURE_SERVER}/${layerId}/query`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
  }
  return url;
}

async function fetchLayerPage(layerId, params) {
  const url = queryUrl(layerId, { ...params, f: 'geojson' });
  const result = await fetchJson(url, `BD TOPO layer ${layerId}`);
  if (!Array.isArray(result.features)) {
    throw new Error(`BD TOPO layer ${layerId}: la réponse ne contient pas de FeatureCollection.`);
  }
  return result;
}

async function fetchLayer(layer, projectedBounds) {
  const [minEast, minNorth, maxEast, maxNorth] = projectedBounds;
  const envelope = {
    xmin: minEast,
    ymin: minNorth,
    xmax: maxEast,
    ymax: maxNorth,
    spatialReference: { wkid: 2154 },
  };
  const features = [];
  const seen = new Set();

  for (let offset = 0; offset < MAX_FEATURES_PER_LAYER; offset += PAGE_SIZE) {
    const page = await fetchLayerPage(layer.id, {
      where: '1=1',
      outFields: '*',
      returnGeometry: 'true',
      outSR: '4326',
      geometry: envelope,
      geometryType: 'esriGeometryEnvelope',
      inSR: '2154',
      spatialRel: 'esriSpatialRelIntersects',
      resultOffset: String(offset),
      resultRecordCount: String(PAGE_SIZE),
      orderByFields: 'OBJECTID ASC',
    });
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
    throw new Error(`BD TOPO layer ${layer.id}: plafond de sécurité (${MAX_FEATURES_PER_LAYER}) atteint.`);
  }
  return features;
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

export function buildAnnecyCityPackage(communeFeature, layerFeatures, retrievedAt = new Date().toISOString()) {
  if (!communeFeature?.geometry) throw new Error('Géométrie de la commune d’Annecy absente.');
  const projectedBounds = boundsInLambert93(communeFeature.geometry);
  const origin = [
    (projectedBounds[0] + projectedBounds[2]) / 2,
    (projectedBounds[1] + projectedBounds[3]) / 2,
  ];
  const boundaryLocal = projectGeometry(communeFeature.geometry, origin);
  const areaKm2 = polygonArea(boundaryLocal) / 1_000_000;
  if (areaKm2 < 45 || areaKm2 > 90) {
    throw new Error(
      `Emprise inattendue pour Annecy: ${areaKm2.toFixed(2)} km² (attendu environ 66,94 km²). Vérifier le code INSEE et le service.`,
    );
  }

  const features = {};
  const counts = {};
  const rejectedOutside = {};
  for (const layer of LAYERS) {
    const source = layerFeatures[layer.key] ?? [];
    const inside = source.filter((feature) =>
      geometryIntersectsBoundary(feature.geometry, communeFeature.geometry),
    );
    features[layer.key] = inside.map((feature) => normalizeFeature(feature, layer.key, origin));
    counts[layer.key] = features[layer.key].length;
    rejectedOutside[layer.key] = source.length - inside.length;
    if (layer.required && !features[layer.key].length) {
      throw new Error(`La couche obligatoire ${layer.key} est vide dans la commune.`);
    }
  }

  const roadLabels = [
    ...features.namedRoads,
    ...features.roads.filter((road) => road.name),
  ]
    .filter((feature) => feature.name && feature.labelAnchor)
    .map((feature) => ({ id: feature.id, text: feature.name, kind: 'street', ...feature.labelAnchor }));
  const sectorLabels = [
    ...features.localities,
    ...features.landmarks,
    ...features.delegatedCommunes,
    ...features.toponyms,
  ]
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
      provider: 'IGN — BD TOPO®, diffusion Esri France',
      service: FEATURE_SERVER,
      datasetVersion: 'BD TOPO® version 3 — données de mars 2026',
      retrievedAt,
      attribution: 'Source : IGN — BD TOPO®. Diffusion du service : Esri France.',
      license: 'Licence Ouverte / Open Licence 2.0 — IGN',
      counts,
      candidatesFetched: Object.fromEntries(
        LAYERS.map((layer) => [layer.key, (layerFeatures[layer.key] ?? []).length]),
      ),
      candidatesRejectedOutside: rejectedOutside,
      note: 'Les géométries sont projetées en EPSG:2154 local. Les objets intersectant la frontière sont conservés entiers ; le clipping visuel se fera au rendu sur la limite communale.',
    },
  };
}

async function run() {
  const output = path.resolve(process.cwd(), 'public/data/annecy-city.json');
  console.log(`Recherche de la commune INSEE ${CITY_CODE} dans la couche IGN COMMUNE…`);
  const communes = await fetchLayerPage(COMMUNE_LAYER, {
    where: `insee_com = '${CITY_CODE}'`,
    outFields: 'insee_com,nom,superf_cad',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '5',
  });
  const commune = findAnnecyFeature(communes);
  if (!commune) throw new Error(`La commune INSEE ${CITY_CODE} n’a pas été trouvée dans la BD TOPO.`);

  const areaSourceKm2 = Number(commune.properties?.superf_cad ?? 0) / 100;
  const projectedBounds = boundsInLambert93(commune.geometry);
  console.log(
    `Limite trouvée : ${commune.properties?.nom ?? 'Annecy'} ; surface cadastrale source ${areaSourceKm2 || 'non renseignée'} km².`,
  );

  const layerFeatures = {};
  for (const layer of LAYERS) {
    try {
      console.log(`Téléchargement de la couche ${layer.key} (ID ${layer.id})…`);
      layerFeatures[layer.key] = await fetchLayer(layer, projectedBounds);
      console.log(`  ${layerFeatures[layer.key].length} objets candidats dans la boîte englobante.`);
    } catch (error) {
      if (layer.required) throw error;
      console.warn(`  Couche facultative ignorée : ${error.message}`);
      layerFeatures[layer.key] = [];
    }
  }

  const dataset = buildAnnecyCityPackage(commune, layerFeatures);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(dataset));
  const totals = Object.values(dataset.source.counts).reduce((sum, count) => sum + count, 0);
  console.log(
    `Carte Annecy préparée : ${dataset.areaKm2} km² ; ${totals} objets retenus ; ${dataset.labels.streets.length} labels de rues ; ${dataset.labels.sectors.length} labels de secteurs.`,
  );
  console.log(`Fichier : ${output}`);
  console.log('Le monde jouable world.json n’a pas été modifié.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
