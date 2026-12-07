/** Classe structurelle d'une voie, selon le champ source `position_par_rapport_au_sol`. */
export function roadSurfaceClass(road) {
  const code = String(road?.surfacePosition ?? '0');
  if (code === '1') return 'bridge';
  if (code === '-1') return 'tunnel';
  if (code === '2') return 'upper-level';
  return 'ground';
}

export const ROAD_SURFACE_CLASSES = ['ground', 'bridge', 'tunnel', 'upper-level'];
