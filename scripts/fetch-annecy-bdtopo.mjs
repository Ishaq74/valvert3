#!/usr/bin/env node
/**
 * Build a georeferenced, city-wide cartography package for Annecy (INSEE 74010).
 *
 * Source: IGN Géoplateforme WFS / BD TOPO V3. Run with:
 *   pnpm fetch:annecy
 *
 * The generated public/data/annecy-city.json is a build artifact and is not
 * committed automatically. It is intentionally kept separate from world.json:
 * the runtime migration to the city-wide coordinate frame is a later step.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const WFS_URL = 'https://data.geopf.fr/wfs/ows';
export const CITY_CODE = '74010';
export const INITIAL_BBOX = [5.9, 45.75, 6.45, 46.05];
export const PAGE_SIZE = 1000;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_FEATURES_PER_LAYER = 200_000;
const MAX_RETRIES = 4;

const LAYERS = [
  { key: 'roads', name: 'BDTOPO_V3:troncon_de_route', required: true },
  { key: 'namedRoads', name: 'BDTOPO_V3:voie_nommee' },
  { key: 'buildings', name: 'BDTOPO_V3:batiment', required: true },
  { key: 'vegetation', name: 'BDTOPO_V3:zone_de_vegetation' },
  { key: 'waterAreas', name: 'BDTOPO_V3:surface_hydrographique' },
  { key: 'waterways', name: 'BDTOPO_V3:troncon_hydrographique' },
  { key: 'places', name: 'BDTOPO_V3:toponymie_lieux_nommes' },
  { key: 'landmarks', name: 'BDTOPO_V3:zone_d_activite_ou_d_interet' },
  { key: 'localities', name: 'BDTOPO_V3:lieu_dit_non_habite' },
  { key: 'delegatedCommunes', name: 'BDTOPO_V3:commune_associee_ou_deleguee' },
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
  const rho = (phi) => (a * f * t(phi) ** n);
  const rho0 = rho(phi0);
  const pointRho = rho(radians(lat));
  const theta = n * (radians(lon) - lambda0);

  return [
    700_000 + pointRho * Math.sin(theta),
    6_600_000 + rho0 - pointRho * Math.cos(theta),
  ];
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

/** Includes line segments crossing the administrative boundary, even if both endpoints are outside. */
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

      const dx = (current[0] - previous[0]) * Math.cos(radians((current[1] + previous[1]) / 2));
      const dy = current[1] - previous[1];
      const steps = Math.min(256, Math.max(1, Math.ceil(Math.hypot(dx, dy) * 111_000 / 60)));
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

function allPositions(coordinates, out = []) {
  if (!Array.isArray(coordinates)) return out;
  if (coordinates.length >= 2 && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
    out.push(coordinates);
  } else {
    for (const child of coordinates) allPositions(child, out);
  }
  return out;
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
    (total, polygon) => total + (polygon[0] ? ringArea(polygon[0]) : 0) -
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
    return { type: geometry.type, geometries: geometry.geometries.map((item) => projectGeometry(item, origin)) };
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
  return String(feature.id ?? properties.cleabs ?? properties.id ?? properties.gid ?? '');
}

function localLabelAnchor(geometry) {
  const paths = geometryPaths(geometry).filter((path) => path?.length >= 2);
  let best = null;
  let bestLength = -1;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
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
    x: positions.reduce((sum, p) => sum + p[0], 0) / positions.length,
    z: positions.reduce((sum, p) => sum + p[1], 0) / positions.length,
    angle: 0,
  };
}

function normalizeFeature(feature, layerKey, origin) {
  const properties = feature.properties ?? {};
  const name = property(properties, [
    'toponyme', 'nom_voie', 'nom_officiel', 'nom', 'libelle', 'name', 'appellation',
  ]);
  const [east, north] = allPositions(feature.geometry?.coordinates)[0] ?? [0, 0];
  const localGeometry = projectGeometry(feature.geometry, origin);
  const labelAnchor = localLabelAnchor(localGeometry);
  const result = {
    id: featureId(feature, properties),
    layer: layerKey,
    name: name === null ? null : String(name),
    nature: property(properties, ['nature', 'nature_detaillee', 'categorie']),
    importance: property(properties, ['importance']),
    geometry: localGeometry,
  };

  if (layerKey === 'roads') {
    result.widthM = property(properties, ['largeur_de_chaussee', 'largeur']);
    result.roadNumber = property(properties, ['numero']);
    result.oneWay = property(properties, ['sens_de_circulation']);
  } else if (layerKey === 'buildings') {
    result.heightM = property(properties, ['hauteur']);
    result.floors = property(properties, ['nombre_d_etages']);
    result.usage = property(properties, ['usage_1', 'usage']);
  }

  // Keep the source position only for a safe fallback anchor; all runtime geometry is local metres.
  if (!result.id) {
    const [x, y] = toLambert93(east, north);
    result.id = layerKey + ':' + round(x) + ':' + round(y);
  }
  result.labelAnchor = name === null ? null : labelAnchor;
  return result;
}

function findAnnecyFeature(collection) {
  return collection.features.find((feature) => {
    const values = Object.values(feature.properties ?? {}).map((value) => String(value).trim().toLowerCase());
    return values.includes(CITY_CODE) || values.includes('annecy');
  });
}

async function fetchWfsPage(typeName, bbox, startIndex = 0, count = PAGE_SIZE) {
  const url = new URL(WFS_URL);
  const params = {
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: typeName,
    SRSNAME: 'CRS:84',
    BBOX: bbox.join(',') + ',CRS:84',
    COUNT: String(count),
    STARTINDEX: String(startIndex),
    OUTPUTFORMAT: 'application/json',
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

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
      if (!response.ok) throw new Error(`WFS ${typeName}: HTTP ${response.status} — ${body.slice(0, 240)}`);
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new Error(`WFS ${typeName}: réponse non-JSON — ${body.slice(0, 240)}`);
      }
      if (!Array.isArray(parsed.features)) {
        throw new Error(`WFS ${typeName}: FeatureCollection sans tableau features.`);
      }
      return parsed;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

async function fetchLayer(typeName, bbox) {
  const features = [];
  const seen = new Set();
  for (let startIndex = 0; startIndex < MAX_FEATURES_PER_LAYER; startIndex += PAGE_SIZE) {
    const page = await fetchWfsPage(typeName, bbox, startIndex, PAGE_SIZE);
    if (!page.features.length) break;
    let newCount = 0;
    for (const feature of page.features) {
      const properties = feature.properties ?? {};
      const id = featureId(feature, properties);
      const key = id || JSON.stringify(feature.geometry?.coordinates?.[0] ?? feature.geometry);
      if (seen.has(key)) continue;
      seen.add(key);
      features.push(feature);
      newCount++;
    }
    if (page.features.length < PAGE_SIZE || newCount === 0) break;
  }
  if (features.length >= MAX_FEATURES_PER_LAYER) {
    throw new Error(`WFS ${typeName}: plafond de sécurité atteint (${MAX_FEATURES_PER_LAYER}).`);
  }
  return features;
}

function featureCollection(features) {
  return { type: 'FeatureCollection', features };
}

export function buildAnnecyCityPackage(communeFeature, layerFeatures, retrievedAt = new Date().toISOString()) {
  if (!communeFeature?.geometry) throw new Error('Géométrie de la commune d’Annecy absente.');
  const geographicBoundsBox = geographicBounds(communeFeature.geometry);
  const projectedBoundary = allPositions(communeFeature.geometry.coordinates).map((point) =>
    toLambert93(point[0], point[1]),
  );
  const origin = [
    (Math.min(...projectedBoundary.map((p) => p[0])) + Math.max(...projectedBoundary.map((p) => p[0]))) / 2,
    (Math.min(...projectedBoundary.map((p) => p[1])) + Math.max(...projectedBoundary.map((p) => p[1]))) / 2,
  ];
  const boundaryLocal = projectGeometry(communeFeature.geometry, origin);
  const areaKm2 = polygonArea(boundaryLocal) / 1_000_000;
  if (areaKm2 < 45 || areaKm2 > 90) {
    throw new Error(
      `Emprise inattendue pour Annecy: ${areaKm2.toFixed(2)} km² (attendu environ 66,94 km²). Vérifier le code INSEE et le WFS.`,
    );
  }

  const features = {};
  const counts = {};
  for (const layer of LAYERS) {
    const source = layerFeatures[layer.key] ?? [];
    const inside = source.filter((feature) => geometryIntersectsBoundary(feature.geometry, communeFeature.geometry));
    features[layer.key] = inside.map((feature) => normalizeFeature(feature, layer.key, origin));
    counts[layer.key] = features[layer.key].length;
  }

  const roadsForLabels = [
    ...features.namedRoads,
    ...features.roads.filter((road) => road.name),
  ];
  const roadLabels = roadsForLabels
    .filter((feature) => feature.name && feature.labelAnchor)
    .map((feature) => ({ id: feature.id, text: feature.name, kind: 'street', ...feature.labelAnchor }));
  const sectorLabels = [
    ...features.places,
    ...features.localities,
    ...features.delegatedCommunes,
  ]
    .filter((feature) => feature.name && feature.labelAnchor)
    .map((feature) => ({ id: feature.id, text: feature.name, kind: 'sector', ...feature.labelAnchor }));

  const localBoundaryPositions = allPositions(boundaryLocal.coordinates);
  const xs = localBoundaryPositions.map((point) => point[0]);
  const zs = localBoundaryPositions.map((point) => point[1]);
  return {
    schemaVersion: 1,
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
      provider: 'IGN — Géoplateforme / BD TOPO V3',
      service: WFS_URL,
      layers: LAYERS.map((layer) => layer.name),
      retrievedAt,
      attribution: 'Source : IGN — BD TOPO®. Données issues de la Géoplateforme.',
      license: 'Licence Ouverte Etalab 2.0 — vérifier les mentions de chaque millésime distribué.',
      counts,
      note: 'Les géométries sont filtrées à l’emprise de la commune et reprojetées en EPSG:2154 local. Les labels sont des données de diagnostic, pas encore activés dans le moteur 3D.',
    },
  };
}

async function run() {
  const output = path.resolve(process.cwd(), 'public/data/annecy-city.json');
  console.log(`Recherche de la commune INSEE ${CITY_CODE} sur la Géoplateforme IGN…`);
  const communes = await fetchWfsPage('BDTOPO_V3:commune', INITIAL_BBOX, 0, 500);
  const commune = findAnnecyFeature(communes);
  if (!commune) {
    throw new Error(
      `La commune ${CITY_CODE} n’a pas été trouvée dans la réponse WFS. Réponse: ${communes.features.length} communes.`,
    );
  }
  const bbox = geographicBounds(commune.geometry);
  console.log(`Limite trouvée. BBOX: ${bbox.map((value) => value.toFixed(6)).join(', ')}`);

  const layerFeatures = {};
  for (const layer of LAYERS) {
    try {
      console.log(`Téléchargement ${layer.name}…`);
      layerFeatures[layer.key] = await fetchLayer(layer.name, bbox);
      console.log(`  ${layerFeatures[layer.key].length} objets reçus.`);
    } catch (error) {
      if (layer.required) throw error;
      console.warn(`  Couche facultative ignorée: ${error.message}`);
      layerFeatures[layer.key] = [];
    }
  }

  const dataset = buildAnnecyCityPackage(commune, layerFeatures);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(dataset));
  console.log(
    `Carte Annecy préparée: ${dataset.areaKm2} km², ${Object.values(dataset.source.counts).reduce((a, b) => a + b, 0)} objets, ${output}`,
  );
  console.log('Le fichier est un artefact local. Ne pas supprimer world.json avant intégration et validation du nouveau moteur.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
