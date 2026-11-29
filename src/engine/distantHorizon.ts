import * as THREE from 'three';

/**
 * Sommets réels autour d'Annecy. Sources et incertitudes :
 * docs/research/annecy-massifs.md. Les azimuts sont calculés depuis le centre
 * approximatif d'Annecy (45,90 N / 6,13 E), pas mesurés sur le terrain exporté.
 */
export interface DistantSummit {
  name: string;
  massif: string;
  bearingDeg: number;
  distanceKm: number;
  elevationM: number;
}

export const ANNECY_SUMMITS: readonly DistantSummit[] = [
  { name: 'Crêt de Châtillon (Semnoz)', massif: 'Semnoz', bearingDeg: 190, distanceKm: 8.4, elevationM: 1702 },
  { name: 'Mont Veyrier', massif: 'Bornes', bearingDeg: 89, distanceKm: 5.9, elevationM: 1291 },
  { name: 'La Tournette', massif: 'Bornes', bearingDeg: 124, distanceKm: 18.3, elevationM: 2351 },
  { name: 'Tête du Parmelan', massif: 'Bornes', bearingDeg: 57, distanceKm: 12.6, elevationM: 1834 },
  { name: 'Grand Bargy', massif: 'Bargy', bearingDeg: 65, distanceKm: 41.4, elevationM: 2301 },
  { name: 'Pointe Blanche', massif: 'Bargy', bearingDeg: 67, distanceKm: 37.5, elevationM: 2438 },
  { name: 'Pointe Percée', massif: 'Aravis', bearingDeg: 79, distanceKm: 47.6, elevationM: 2750 },
  { name: "Pointe d'Arcalod", massif: 'Bauges', bearingDeg: 163, distanceKm: 20.1, elevationM: 2217 },
];

/** Nord de scène explicite : +X = est, -Z = nord (les OBJ n'ont pas d'axe nord). */
export const SCENE_NORTH = '-Z';
const VIEWER_ELEVATION_M = 450;
const BASE_RIDGE_M = 6;

function angularDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Hauteur apparente d'un sommet, ramenée au rayon de l'anneau d'horizon. */
export function summitApparentHeight(summit: DistantSummit, radius: number): number {
  const rise = Math.max(0, summit.elevationM - VIEWER_ELEVATION_M);
  const angle = Math.atan2(rise, summit.distanceKm * 1000);
  return radius * Math.tan(angle);
}

/** Profil continu : le sommet dominant gagne, avec une largeur de crête de 14°. */
export function horizonHeightAt(
  bearingDeg: number,
  radius: number,
  summits: readonly DistantSummit[] = ANNECY_SUMMITS,
): number {
  let height = BASE_RIDGE_M;
  for (const summit of summits) {
    const delta = angularDistance(bearingDeg, summit.bearingDeg);
    const peak = summitApparentHeight(summit, radius) * Math.exp(-((delta / 14) ** 2));
    if (peak > height) height = peak;
  }
  return height;
}

/** Anneau de crêtes lointaines, faible coût : une seule géométrie, pas de texture. */
export function createDistantHorizon(radius = 380, segments = 192): THREE.Group {
  const group = new THREE.Group();
  group.name = 'horizon-lointain';
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const bearing = (i / segments) * 360;
    const r = (bearing * Math.PI) / 180;
    const x = Math.sin(r) * radius;
    const z = -Math.cos(r) * radius;
    const h = horizonHeightAt(bearing % 360, radius);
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
