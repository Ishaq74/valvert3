import * as THREE from 'three';

/**
 * Sommets réels autour d'Annecy. Sources et incertitudes :
 * docs/research/annecy-massifs.md. Azimuts et distances sont CALCULÉS en
 * haversine depuis l'ancre réelle du lycée Gabriel Fauré (45,897406 N /
 * 6,120247 E), jamais mesurés sur le terrain exporté.
 */
export interface DistantSummit {
  name: string;
  massif: string;
  bearingDeg: number;
  distanceKm: number;
  elevationM: number;
}

/** Ancre WGS84 du lycée (`storyPlaces.school` de `annecy-city.json`). */
export const SCHOOL_ANCHOR = { lat: 45.897406, lon: 6.120247 } as const;
const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Azimut initial de l'observateur vers le sommet (nord = 0°, sens horaire). */
export function summitBearing(fromLat: number, fromLon: number, toLat: number, toLon: number): number {
  const p1 = fromLat * DEG_TO_RAD;
  const p2 = toLat * DEG_TO_RAD;
  const dLon = (toLon - fromLon) * DEG_TO_RAD;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD_TO_DEG) % 360 + 360) % 360;
}

/** Distance à vol d'oiseau en km (haversine, rayon moyen de WGS84). */
export function summitDistanceKm(fromLat: number, fromLon: number, toLat: number, toLon: number): number {
  const p1 = fromLat * DEG_TO_RAD;
  const p2 = toLat * DEG_TO_RAD;
  const dLat = p2 - p1;
  const dLon = (toLon - fromLon) * DEG_TO_RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface SummitGeo {
  name: string;
  massif: string;
  lat: number;
  lon: number;
  elevationM: number;
}

/** Coordonnées source du tableau de docs/research/annecy-massifs.md. */
const SUMMIT_GEO: readonly SummitGeo[] = [
  { name: 'Crêt de Châtillon (Semnoz)', massif: 'Semnoz', lat: 45.79718, lon: 6.10462, elevationM: 1702 },
  { name: 'Mont Veyrier', massif: 'Bornes', lat: 45.90062, lon: 6.18262, elevationM: 1291 },
  { name: 'La Tournette', massif: 'Bornes', lat: 45.82709, lon: 6.28615, elevationM: 2351 },
  { name: 'Tête du Parmelan', massif: 'Bornes', lat: 45.94820, lon: 6.23809, elevationM: 1834 },
  { name: 'Grand Bargy', massif: 'Bargy', lat: 46.01575, lon: 6.49322, elevationM: 2301 },
  { name: 'Pointe Blanche', massif: 'Bargy', lat: 45.99889, lon: 6.46010, elevationM: 2438 },
  { name: 'Pointe Percée', massif: 'Aravis', lat: 45.95576, lon: 6.55595, elevationM: 2750 },
  { name: "Pointe d'Arcalod", massif: 'Bauges', lat: 45.68171, lon: 6.22814, elevationM: 2217 },
];

/** Table dérivée de l'ancre : une seule source de vérité pour la géométrie et les tests. */
export const ANNECY_SUMMITS: readonly DistantSummit[] = SUMMIT_GEO.map((s) => ({
  name: s.name,
  massif: s.massif,
  elevationM: s.elevationM,
  bearingDeg: summitBearing(SCHOOL_ANCHOR.lat, SCHOOL_ANCHOR.lon, s.lat, s.lon),
  distanceKm: summitDistanceKm(SCHOOL_ANCHOR.lat, SCHOOL_ANCHOR.lon, s.lat, s.lon),
}));

/** Nord de scène explicite : +X = est, -Z = nord (les OBJ n'ont pas d'axe nord). */
export const SCENE_NORTH = '-Z';
const BASE_RIDGE_M = 6;

function angularDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Y monde de l'anneau : la géométrie est construite en Y RELATIF au point de
 * vue, donc le groupe doit être placé à l'altitude ABSOLUE du sol sous le
 * joueur. `WorldRenderer.updateAtmosphere` utilise :
 *   this.horizon.position.set(px, horizonWorldY(groundHeightAt(this.world, sceneId, px, pz)), pz)
 * et laisse le dôme de ciel suivre `camera.position.y`. Jamais Y = 0.
 */
export function horizonWorldY(groundAltitude: number): number {
  return groundAltitude;
}

/** Hauteur apparente d'un sommet, ramenée au rayon de l'anneau d'horizon. */
export function summitApparentHeight(summit: DistantSummit, radius: number, viewerElevation = 450): number {
  const rise = Math.max(0, summit.elevationM - viewerElevation);
  const angle = Math.atan2(rise, summit.distanceKm * 1000);
  return radius * Math.tan(angle);
}

/** Profil continu : le sommet dominant gagne, avec une largeur de crête de 14°. */
export function horizonHeightAt(
  bearingDeg: number,
  radius: number,
  viewerElevation = 450,
  summits: readonly DistantSummit[] = ANNECY_SUMMITS,
): number {
  let height = BASE_RIDGE_M;
  for (const summit of summits) {
    const delta = angularDistance(bearingDeg, summit.bearingDeg);
    const peak = summitApparentHeight(summit, radius, viewerElevation) * Math.exp(-((delta / 14) ** 2));
    if (peak > height) height = peak;
  }
  return height;
}

/** Anneau de crêtes lointaines, faible coût : une seule géométrie, pas de texture. */
export function createDistantHorizon(radius = 380, segments = 192, viewerElevation = 450): THREE.Group {
  const group = new THREE.Group();
  group.name = 'horizon-lointain';
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const bearing = (i / segments) * 360;
    const r = bearing * DEG_TO_RAD;
    const x = Math.sin(r) * radius;
    const z = -Math.cos(r) * radius;
    const h = horizonHeightAt(bearing % 360, radius, viewerElevation);
    // Y local relatif au spectateur : -40 sous ses pieds, h au sommet apparent.
    pos.push(x, -40, z, x, h, z);
    const low = new THREE.Color(0x4b5566);
    const high = h > 35 ? new THREE.Color(0x9aa6ad) : new THREE.Color(0x74818c);
    col.push(low.r, low.g, low.b, high.r, high.g, high.b);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  group.add(mesh);
  group.userData.dispose = () => {
    geo.dispose();
    mat.dispose();
  };
  return group;
}
