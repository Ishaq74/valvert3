/** Promesse géographique partagée entre le runtime et le bake (ADR-0003). */
export const FAR_PLANE_M = 28_000;

/** Quatre sommets proches couverts par le MNT paysager livré. */
export const COVERAGE_SUMMITS = [
  {
    id: 'cret-de-chatillon',
    name: 'Crêt de Châtillon (Semnoz)',
    massif: 'Semnoz',
    altitudeM: 1702,
    azimuthDeg: 186.2,
    distanceKm: 11.21,
  },
  { id: 'mont-veyier', name: 'Mont Veyrier', massif: 'Bornes', altitudeM: 1291, azimuthDeg: 85.7, distanceKm: 4.84 },
  { id: 'la-tournette', name: 'La Tournette', massif: 'Bornes', altitudeM: 2351, azimuthDeg: 121.3, distanceKm: 15.04 },
  {
    id: 'tete-du-parmelan',
    name: 'Tête du Parmelan',
    massif: 'Bornes',
    altitudeM: 1834,
    azimuthDeg: 58.2,
    distanceKm: 10.72,
  },
];

/** Sommets lointains exclus de la promesse de cette version. */
export const DEFERRED_SUMMITS = [
  { id: 'grand-bargy', name: 'Grand Bargy', distanceKm: 31.69 },
  { id: 'pointe-blanche', name: 'Pointe Blanche', distanceKm: 28.6 },
  { id: 'pointe-percee', name: 'Pointe Percée', distanceKm: 34.32 },
  { id: 'pointe-d-arcalod', name: "Pointe d'Arcalod", distanceKm: 25.4 },
];
