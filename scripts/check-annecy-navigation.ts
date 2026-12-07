import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import {
  buildPedestrianNetwork,
  createCityCollisionIndex,
  isCityPositionBlocked,
  type CityCollisionData,
  type CityGeometry,
  type PedestrianRoadFeature,
} from '../src/engine/cityNavigation';

interface StoryPlace {
  id: 'karimHome' | 'claireHome' | 'school';
  label: string;
  source: string;
  score: number;
  x: number;
  z: number;
}
interface CityData extends CityCollisionData {
  city: { insee: string };
  areaKm2: number;
  storyPlaces?: {
    karimHome: StoryPlace;
    claireHome: StoryPlace;
    school: StoryPlace;
  };
  features: {
    roads: Array<PedestrianRoadFeature & { id: string }>;
    buildings: Array<{ id: string; geometry: CityGeometry }>;
  };
}

function distance(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

async function main(): Promise<void> {
  const path = new URL('../public/data/annecy-city.json', import.meta.url);
  const city = JSON.parse(await fs.readFile(path, 'utf8')) as CityData;
  if (city.city.insee !== '74010') throw new Error('Le paquet chargé ne correspond pas à Annecy INSEE 74010.');
  const places = city.storyPlaces;
  if (!places?.karimHome || !places?.claireHome || !places?.school) {
    throw new Error('Les trois adresses narratives BAN (9 rue, 5 rue et lycée Gabriel Fauré) ne sont pas présentes.');
  }

  for (const place of Object.values(places)) {
    if (place.source !== 'Géoplateforme Géocodage / Base Adresse Nationale' || place.score < 0.55) {
      throw new Error(`Adresse BAN non fiable : ${place.label}, score ${place.score}.`);
    }
  }

  const collision = createCityCollisionIndex(city, 100);
  const startedAt = performance.now();
  const graph = buildPedestrianNetwork(city.features.roads, {
    sampleSpacingM: 18,
    snapDistanceM: 8,
    isBlocked: (x, z, radius = 0.18, level = 'ground') => isCityPositionBlocked(collision, x, z, radius, level),
  });
  const buildDurationMs = performance.now() - startedAt;
  const edgeCount = graph.adjacency.reduce((sum, neighbours) => sum + neighbours.length, 0) / 2;

  const seen = new Uint8Array(graph.points.length);
  let largestComponent = 0;
  let componentCount = 0;
  for (let start = 0; start < graph.points.length; start++) {
    if (seen[start]) continue;
    componentCount++;
    let componentSize = 0;
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head];
      componentSize++;
      for (const next of graph.adjacency[current]) {
        if (seen[next]) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    largestComponent = Math.max(largestComponent, componentSize);
  }

  const snap = (place: StoryPlace) => {
    const node = graph.nearestNode(place.x, place.z);
    if (node < 0) throw new Error(`Aucun nœud piéton pour ${place.label}.`);
    const point = graph.points[node];
    const distanceM = distance([place.x, place.z], point);
    if (distanceM > 150) {
      throw new Error(`Accroche piéton trop éloignée de ${place.label} : ${distanceM.toFixed(1)} m.`);
    }
    return { node, point, distanceM };
  };
  const karimHome = snap(places.karimHome);
  const claireHome = snap(places.claireHome);
  const school = snap(places.school);

  const route = (from: StoryPlace, to: StoryPlace) => {
    let path: number[] = [];
    for (const level of ['ground', 'bridge', 'upper-level', 'tunnel'] as const) {
      path = graph.findPath([from.x, from.z], [to.x, to.z], level);
      if (path.length >= 2) break;
    }
    if (path.length < 2) throw new Error(`Aucun itinéraire piéton A* entre ${from.label} et ${to.label}.`);
    let lengthM = 0;
    for (let i = 1; i < path.length; i++) {
      lengthM += distance(graph.points[path[i - 1]], graph.points[path[i]]);
    }
    if (lengthM > 15_000) {
      throw new Error(`Itinéraire aberrant (${lengthM.toFixed(0)} m) entre ${from.label} et ${to.label}.`);
    }
    const walkMinutes = lengthM / 1.3 / 60;
    if (walkMinutes > 15) {
      throw new Error(
        `Temps de marche narratif dépassé (${walkMinutes.toFixed(1)} min) entre ${from.label} et ${to.label}.`,
      );
    }
    return { nodes: path.length, lengthM: Math.round(lengthM), walkMinutes: Math.round(walkMinutes) };
  };

  const toKarimHome = route(places.school, places.karimHome);
  const toClaireHome = route(places.school, places.claireHome);
  const reachableRatio = largestComponent / graph.points.length;
  if (reachableRatio < 0.05) {
    throw new Error(`Réseau piéton trop fragmenté : plus grande composante ${(reachableRatio * 100).toFixed(1)} %.`);
  }

  console.log(
    JSON.stringify(
      {
        municipality: city.city.insee,
        areaKm2: city.areaKm2,
        addresses: {
          karimHome: {
            label: places.karimHome.label,
            score: places.karimHome.score,
            snapM: Number(karimHome.distanceM.toFixed(1)),
            buildingFootprints: city.features.buildings.length,
          },
          claireHome: {
            label: places.claireHome.label,
            score: places.claireHome.score,
            snapM: Number(claireHome.distanceM.toFixed(1)),
          },
          school: {
            label: places.school.label,
            score: places.school.score,
            snapM: Number(school.distanceM.toFixed(1)),
          },
        },
        graph: {
          nodes: graph.points.length,
          edges: edgeCount,
          components: componentCount,
          largestComponentNodes: largestComponent,
          largestComponentRatio: Number(reachableRatio.toFixed(4)),
          buildDurationMs: Math.round(buildDurationMs),
        },
        scenarioRoutes: {
          schoolToKarimHome: { from: places.school.label, to: places.karimHome.label, ...toKarimHome },
          schoolToClaireHome: { from: places.school.label, to: places.claireHome.label, ...toClaireHome },
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
