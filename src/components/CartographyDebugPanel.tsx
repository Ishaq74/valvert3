import React, { useEffect, useRef, useState } from 'react';
import { X, RefreshCw, MapPinned, Box, Map } from 'lucide-react';
import { Annecy3DPreview } from './Annecy3DPreview';

type Point2 = [number, number];

interface CartographyLabel {
  id: string;
  text: string;
  kind: 'street' | 'sector';
  x: number;
  z: number;
  angle?: number;
}

interface CartographyFeature {
  id?: string;
  name?: string | null;
  nature?: string | null;
  widthM?: number | null;
  geometry?: {
    type: string;
    coordinates?: unknown;
    geometries?: Array<{ type: string; coordinates?: unknown }>;
  } | null;
}

interface AnnecyCartography {
  city: { name: string; insee: string };
  areaKm2: number;
  frame: {
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  };
  boundary: { type: string; coordinates?: unknown };
  features: {
    roads?: CartographyFeature[];
    namedRoads?: CartographyFeature[];
    buildings?: CartographyFeature[];
    vegetation?: CartographyFeature[];
    waterAreas?: CartographyFeature[];
    waterways?: CartographyFeature[];
  };
  labels: { streets: CartographyLabel[]; sectors: CartographyLabel[] };
  source?: { counts?: Record<string, number>; retrievedAt?: string };
}

interface CartographyDebugPanelProps {
  onClose: () => void;
}

function isPoint(value: unknown): value is Point2 {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function linePaths(geometry: CartographyFeature['geometry']): Point2[][] {
  if (!geometry) return [];
  const coordinates = geometry.coordinates;
  if (geometry.type === 'LineString' && Array.isArray(coordinates)) {
    return [coordinates.filter(isPoint)];
  }
  if (
    (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') &&
    Array.isArray(coordinates)
  ) {
    return coordinates.map((line) => (Array.isArray(line) ? line.filter(isPoint) : []));
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(coordinates)) {
    return coordinates.flatMap((polygon) =>
      Array.isArray(polygon)
        ? polygon.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : []))
        : [],
    );
  }
  if (geometry.type === 'GeometryCollection') {
    return (geometry.geometries ?? []).flatMap((child) => linePaths(child));
  }
  return [];
}

function polygonGroups(geometry: AnnecyCartography['boundary']): Point2[][][] {
  const coordinates = geometry.coordinates;
  if (geometry.type === 'Polygon' && Array.isArray(coordinates)) {
    return [coordinates.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : []))];
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(coordinates)) {
    return coordinates.map((polygon) =>
      Array.isArray(polygon)
        ? polygon.map((ring) => (Array.isArray(ring) ? ring.filter(isPoint) : []))
        : [],
    );
  }
  return [];
}

function drawPath(
  ctx: CanvasRenderingContext2D,
  points: Point2[],
  project: (point: Point2) => Point2,
  close = false,
): void {
  if (points.length < 2) return;
  const first = project(points[0]);
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < points.length; i++) {
    const point = project(points[i]);
    ctx.lineTo(point[0], point[1]);
  }
  if (close) ctx.closePath();
  ctx.stroke();
}

function drawLabels(
  ctx: CanvasRenderingContext2D,
  labels: CartographyLabel[],
  project: (point: Point2) => Point2,
  sectors: boolean,
  width: number,
): number {
  const occupied = new Set<string>();
  let drawn = 0;
  const sorted = [...labels].sort((a, b) => a.text.length - b.text.length);
  const cellSize = sectors ? 110 : 72;

  for (const label of sorted) {
    const [x, y] = project([label.x, label.z]);
    const cell = `${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`;
    if (occupied.has(cell)) continue;
    occupied.add(cell);

    const angle = label.angle ?? 0;
    ctx.save();
    ctx.translate(x, y);
    let readableAngle = angle;
    if (readableAngle > Math.PI / 2) readableAngle -= Math.PI;
    if (readableAngle < -Math.PI / 2) readableAngle += Math.PI;
    ctx.rotate(readableAngle);
    ctx.font = sectors ? '600 12px system-ui, sans-serif' : '500 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = sectors ? 4 : 3;
    ctx.strokeStyle = 'rgba(7, 12, 18, 0.94)';
    ctx.fillStyle = sectors ? '#f0d7a2' : '#d7e3ed';
    ctx.strokeText(label.text, 0, 0, sectors ? 170 : 115);
    ctx.fillText(label.text, 0, 0, sectors ? 170 : 115);
    ctx.restore();
    drawn++;
    if (drawn >= (sectors ? 140 : Math.max(100, Math.floor(width / 3)))) break;
  }
  return drawn;
}

export const CartographyDebugPanel: React.FC<CartographyDebugPanelProps> = ({ onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [city, setCity] = useState<AnnecyCartography | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showStreetNames, setShowStreetNames] = useState(true);
  const [showSectorNames, setShowSectorNames] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('3d');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch('/data/annecy-city.json', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? 'Carte locale absente. Lance pnpm fetch:annecy depuis la branche cartographique.'
              : `Chargement cartographique impossible (HTTP ${response.status}).`,
          );
        }
        return (await response.json()) as AnnecyCartography;
      })
      .then((dataset) => {
        if (!controller.signal.aborted) setCity(dataset);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Erreur de chargement des données.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadToken]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !city) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(280, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#0b1118';
      ctx.fillRect(0, 0, width, height);

      const bounds = city.frame.bounds;
      const spanX = Math.max(1, bounds.maxX - bounds.minX);
      const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
      const margin = 30;
      const scale = Math.min(
        (width - margin * 2) / spanX,
        (height - margin * 2) / spanZ,
      );
      const drawnWidth = spanX * scale;
      const drawnHeight = spanZ * scale;
      const offsetX = (width - drawnWidth) / 2;
      const offsetY = (height - drawnHeight) / 2;
      const project = (point: Point2): Point2 => [
        offsetX + (point[0] - bounds.minX) * scale,
        offsetY + (point[1] - bounds.minZ) * scale,
      ];

      // Subtle 500 m grid helps inspect the metric reference frame.
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
      ctx.lineWidth = 1;
      const gridStep = 500;
      const firstX = Math.ceil(bounds.minX / gridStep) * gridStep;
      const firstZ = Math.ceil(bounds.minZ / gridStep) * gridStep;
      for (let x = firstX; x <= bounds.maxX; x += gridStep) {
        const px = project([x, bounds.minZ])[0];
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }
      for (let z = firstZ; z <= bounds.maxZ; z += gridStep) {
        const py = project([bounds.minX, z])[1];
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(width, py);
        ctx.stroke();
      }

      // Water and vegetation are drawn before the road network.
      for (const feature of city.features.waterAreas ?? []) {
        for (const ring of linePaths(feature.geometry)) {
          ctx.fillStyle = 'rgba(55, 121, 160, 0.42)';
          ctx.beginPath();
          ring.forEach((point, index) => {
            const p = project(point);
            if (index === 0) ctx.moveTo(p[0], p[1]);
            else ctx.lineTo(p[0], p[1]);
          });
          ctx.closePath();
          ctx.fill();
        }
      }

      for (const feature of city.features.vegetation ?? []) {
        for (const ring of linePaths(feature.geometry)) {
          ctx.fillStyle = 'rgba(85, 125, 86, 0.14)';
          ctx.beginPath();
          ring.forEach((point, index) => {
            const p = project(point);
            if (index === 0) ctx.moveTo(p[0], p[1]);
            else ctx.lineTo(p[0], p[1]);
          });
          ctx.closePath();
          ctx.fill();
        }
      }

      for (const road of city.features.roads ?? []) {
        const nature = String(road.nature ?? '').toLowerCase();
        const isFootpath = nature.includes('sentier') || nature.includes('chemin');
        const isMajor =
          nature.includes('autoroutier') ||
          nature.includes('2 chaussées') ||
          nature.includes('principale');
        ctx.strokeStyle = isMajor ? '#d89d60' : isFootpath ? '#9aaf83' : '#687987';
        ctx.lineWidth = isFootpath ? 0.65 : isMajor ? 1.8 : 1.05;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const line of linePaths(road.geometry)) drawPath(ctx, line, project);
      }

      // A boundary line makes the exact municipal coverage obvious.
      ctx.strokeStyle = '#e8d5ae';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 3]);
      for (const polygon of polygonGroups(city.boundary)) {
        for (const ring of polygon) drawPath(ctx, ring, project, true);
      }
      ctx.setLineDash([]);

      let streetCount = 0;
      let sectorCount = 0;
      if (showStreetNames) {
        streetCount = drawLabels(ctx, city.labels.streets ?? [], project, false, width);
      }
      if (showSectorNames) {
        sectorCount = drawLabels(ctx, city.labels.sectors ?? [], project, true, width);
      }

      ctx.fillStyle = 'rgba(4, 8, 13, 0.85)';
      ctx.fillRect(10, 10, 225, 46);
      ctx.fillStyle = '#edf2f7';
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText(`Annecy · ${city.areaKm2.toFixed(2)} km²`, 20, 28);
      ctx.fillStyle = '#9fb1bf';
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillText(
        `Rues ${streetCount} affichées · secteurs ${sectorCount} affichés · grille ${gridStep} m`,
        20,
        45,
      );
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [city, showStreetNames, showSectorNames, viewMode]);

  return (
    <section className="pointer-events-auto fixed inset-y-14 right-4 z-40 flex w-[min(900px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-[#e9eadf]/20 bg-[#10161f]/[0.97] p-3 text-xs text-[#e9eadf] shadow-2xl">
      <header className="mb-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-semibold text-[#e9eadf]">
            <MapPinned className="h-4 w-4 text-[#7cc4ff]" />
            Cartographie développeur · Annecy
          </div>
          <div className="mt-0.5 text-[10px] text-[#9fb1bf]">
            Réseau BD TOPO · repère local Lambert-93 · lecture des labels et de la couverture communale
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
            className="rounded border border-[#e9eadf]/20 p-1.5 text-[#b9c9d4] hover:bg-[#1a2631]"
            aria-label="Recharger les données cartographiques"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#e9eadf]/20 p-1.5 text-[#b9c9d4] hover:bg-[#1a2631]"
            aria-label="Fermer la cartographie développeur"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <div className="mb-2 flex flex-wrap items-center gap-3 border-y border-[#e9eadf]/10 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode('3d')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[10px] transition-colors ${viewMode === '3d' ? 'bg-[#203448] text-[#c5e6ff]' : 'text-[#91a4b2] hover:bg-[#18232e]'}`}
          >
            <Box className="h-3 w-3" />
            Vue 3D
          </button>
          <button
            type="button"
            onClick={() => setViewMode('2d')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[10px] transition-colors ${viewMode === '2d' ? 'bg-[#203448] text-[#c5e6ff]' : 'text-[#91a4b2] hover:bg-[#18232e]'}`}
          >
            <Map className="h-3 w-3" />
            Plan 2D
          </button>
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-[#cbd6de]">
          <input
            type="checkbox"
            checked={showStreetNames}
            onChange={(event) => setShowStreetNames(event.target.checked)}
            className="accent-[#7cc4ff]"
          />
          Noms des rues
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-[#cbd6de]">
          <input
            type="checkbox"
            checked={showSectorNames}
            onChange={(event) => setShowSectorNames(event.target.checked)}
            className="accent-[#e7c68b]"
          />
          Secteurs et lieux-dits
        </label>
        <span className="ml-auto text-[10px] text-[#8fa2b1]">
          {loading ? 'Chargement…' : city ? `${city.source?.counts?.roads ?? 0} tronçons · ${city.source?.counts?.buildings ?? 0} bâtiments` : 'Données non chargées'}
        </span>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-[#e9eadf]/10 bg-[#0b1118]">
        {loading && (
          <div className="absolute inset-0 grid place-items-center text-[#9fb1bf]">
            Chargement de la carte communale…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
            <p className="max-w-md text-[#f0c58f]">{error}</p>
            <p className="max-w-md text-[10px] leading-relaxed text-[#8fa2b1]">
              Le fichier est volontairement généré localement pour ne pas versionner plusieurs dizaines de mégaoctets de données brutes.
            </p>
          </div>
        )}
        {viewMode === '3d' && city && !loading && !error ? (
          <Annecy3DPreview
            city={city}
            showStreetNames={showStreetNames}
            showSectorNames={showSectorNames}
          />
        ) : (
          <canvas
            ref={canvasRef}
            className="h-full w-full"
            style={{ display: city && !loading && !error && viewMode === '2d' ? 'block' : 'none' }}
          />
        )}
      </div>
      <footer className="mt-2 text-[10px] text-[#8396a5]">
        Source : IGN · BD TOPO® / Géoplateforme. Les noms visibles ici servent au diagnostic ; ils ne sont pas encore des panneaux 3D dans le monde jouable.
      </footer>
    </section>
  );
};
