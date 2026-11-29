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

interface Feature {
  name?: string | null;
  nature?: string | null;
  labelAnchor?: { x: number; z: number } | null;
}
interface CityData extends CityCollisionData {
  city: { insee: string };
  areaKm2: number;
  features: {
    roads: Array<PedestrianRoadFeature & { id: string }>;
    buildings: Array<{ geometry: CityGeometry }>;
    waterAreas: Array<{ geometry: CityGeometry }>;
    landmarks: Feature[];
  };
}

function anchor(feature: Feature): [number, number] {
  if (!feature.labelAnchor) throw new Error(`Point d'ancrage absent pour ${feature.name ?? 'lieu'}.`);
  return [feature.labelAnchor.x, feature.labelAnchor.z];
}

function distance(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

async function main(): Promise<void> {
  const path = new URL('../public/data/annecy-city.json', import.meta.url);
  const city = JSON.parse(await fs.readFile(path, 'utf8')) as CityData;
  if (city.city.insee !== '74010') throw new Error('Le paquet chargé ne correspond pas à Annecy INSEE 74010.');

  const collision = createCityCollisionIndex(city, 100);
  const startedAt = performance.now();
  const graph = buildPedestrianNetwork(city.features.roads, {
    sampleSpacingM: 18,
    snapDistanceM: 8,
    isBlocked: (x, z, radius = 0.18) =>
      isCityPositionBlocked(collision, x, z, radius),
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

  const park = city.features.landmarks.find((feature) => /parc du val vert/i.test(feature.name ?? ''));
  const school = city.features.landmarks.find(
    (feature) =>
      /école de production saint.?éloi/i.test(feature.name ?? '') &&
      /lycée/i.test(feature.nature ?? ''),
  );
  if (!park || !school) throw new Error('Les points de scénario du Parc du Val Vert ou du lycée sont absents.');

  const parkPoint = anchor(park);
  const schoolPoint = anchor(school);
  const parkNode = graph.nearestNode(...parkPoint);
  const schoolNode = graph.nearestNode(...schoolPoint);
  if (parkNode < 0 || schoolNode < 0) throw new Error('Un point de scénario ne trouve aucun nœud piéton.');
  const parkSnap = distance(parkPoint, graph.points[parkNode]);
  const schoolSnap = distance(schoolPoint, graph.points[schoolNode]);
  if (parkSnap > 150 || schoolSnap > 150) {
    throw new Error(`Accroche trop éloignée du réseau : parc ${parkSnap.toFixed(1)} m, lycée ${schoolSnap.toFixed(1)} m.`);
  }

  const route = graph.findPath(parkPoint, schoolPoint);
  if (route.length < 2) throw new Error('Aucun chemin piéton A* ne relie le Parc du Val Vert au lycée.');
  let routeLengthM = 0;
  for (let i = 1; i < route.length; i++) {
    routeLengthM += distance(graph.points[route[i - 1]], graph.points[route[i]]);
  }
  if (routeLengthM > 15_000) {
    throw new Error(`Le trajet parc-lycée est aberrant : ${routeLengthM.toFixed(0)} m.`);
  }

  const reachableRatio = largestComponent / graph.points.length;
  if (reachableRatio < 0.05) {
    throw new Error(`Réseau piéton trop fragmenté : plus grande composante ${(reachableRatio * 100).toFixed(1)} %.`);
  }

  console.log(JSON.stringify({
    municipality: city.city.insee,
    areaKm2: city.areaKm2,
    graph: {
      nodes: graph.points.length,
      edges: edgeCount,
      components: componentCount,
      largestComponentNodes: largestComponent,
      largestComponentRatio: Number(reachableRatio.toFixed(4)),
      buildDurationMs: Math.round(buildDurationMs),
    },
    scenarioRoute: {
      from: park.name,
      to: school.name,
      parkSnapM: Number(parkSnap.toFixed(1)),
      schoolSnapM: Number(schoolSnap.toFixed(1)),
      nodes: route.length,
      lengthM: Math.round(routeLengthM),
    },
  }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
