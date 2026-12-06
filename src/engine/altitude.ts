/**
 * Échantillonnage d'altitude du MNT Annecy : absence explicite, jamais zéro.
 * Le maillage rendu utilise les triangles a,c,b puis b,c,d (diagonale b↔c) :
 * rendu, collision, routes et objets doivent lire exactement la même surface.
 */
export interface AltitudeTerrain {
  header: {
    grid: {
      width: number;
      height: number;
      stepM: number;
      originX: number;
      originZ: number;
      noData: number;
    };
  };
  mask: Uint8Array;
  heights: Float32Array;
}

export interface AltitudeRejections {
  count: number;
}

const MAX_REJECTION_LOGS = 5;

export function createAltitudeRejections(): AltitudeRejections {
  return { count: 0 };
}

function reject(rejections: AltitudeRejections, x: number, z: number): void {
  rejections.count++;
  if (rejections.count <= MAX_REJECTION_LOGS) {
    console.warn(`[Annecy] altitude absente en (${Math.round(x)}, ${Math.round(z)}) : placement refusé.`);
  }
}

export function sampleAltitude(terrain: AltitudeTerrain, x: number, z: number): number | null {
  const g = terrain.header.grid;
  const fx = (x - g.originX) / g.stepM, fz = (z - g.originZ) / g.stepM;
  if (fx < 0 || fz < 0 || fx > g.width - 1 || fz > g.height - 1) return null;
  const c0 = Math.min(g.width - 1, Math.floor(fx)), r0 = Math.min(g.height - 1, Math.floor(fz));
  const c1 = Math.min(g.width - 1, c0 + 1), r1 = Math.min(g.height - 1, r0 + 1);
  const at = (c: number, r: number) => r * g.width + c;
  const ids = [at(c0, r0), at(c1, r0), at(c0, r1), at(c1, r1)];
  const values = ids.map((i) => terrain.mask[i] === 1 && terrain.heights[i] > g.noData
    ? terrain.heights[i] : NaN);
  // Une cellule NoData n'a aucun triangle rendu : emprunter l'altitude d'une
  // cellule voisine inventerait une surface que le joueur ne voit pas.
  if (!values.every(Number.isFinite)) return null;
  const tx = fx - c0, tz = fz - r0;
  const [a, b, c, d] = values;
  return tx + tz <= 1
    ? a + tx * (b - a) + tz * (c - a)
    : d + (1 - tx) * (c - d) + (1 - tz) * (b - d);
}

/**
 * Surface de lecture unique pour les objets et la physique du monde chargé.
 * Le MNT lointain n'intervient jamais ici : il ne décrit pas la commune rendue.
 */
export function createAltitudeSampler(terrain: AltitudeTerrain): {
  heightAt: (x: number, z: number) => number | null;
  rejections: AltitudeRejections;
} {
  const rejections = createAltitudeRejections();
  return {
    heightAt(x, z) {
      const height = sampleAltitude(terrain, x, z);
      if (height === null) reject(rejections, x, z);
      return height;
    },
    rejections,
  };
}

/** Pose un objet seulement si le MNT communal fournit une altitude à cet endroit. */
export function placeObject<T>(
  heightAt: (x: number, z: number) => number | null,
  x: number,
  z: number,
  build: (y: number) => T,
): T | null {
  const y = heightAt(x, z);
  return y === null ? null : build(y);
}
