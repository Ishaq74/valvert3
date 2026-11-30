import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  createCityCollisionIndex,
  findCityWalkStart,
  isCityPositionBlocked,
  type CityCollisionData,
  type CityCollisionIndex,
} from '../engine/cityNavigation';

interface CityLabel {
  id: string;
  text: string;
  kind: 'street' | 'sector';
  x: number;
  z: number;
  angle?: number;
}

interface CityData extends CityCollisionData {
  labels: { streets: CityLabel[]; sectors: CityLabel[] };
}

interface TileManifest {
  x: number;
  z: number;
  id: string;
  files: Partial<Record<'terrain' | 'roads' | 'sidewalks' | 'buildings', string>>;
}

interface CityManifest {
  schemaVersion: number;
  tileSizeM: number;
  frame: CityData['frame'];
  overviewFiles: Partial<
    Record<'terrain' | 'roads' | 'buildings' | 'boundary' | 'water' | 'vegetation' | 'waterways', string>
  >;
  tiles: TileManifest[];
}

interface TerrainData {
  width: number;
  height: number;
  stepM: number;
  originX: number;
  originZ: number;
  mask: Uint8Array;
  heights: Float32Array;
}

interface MeshPayload {
  header: { vertexCount: number; indexCount: number; kind: string };
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

interface Annecy3DPreviewProps {
  city: CityData;
  showStreetNames: boolean;
  showSectorNames: boolean;
}

const TILE_RADIUS_MIN = 650;
const TILE_RADIUS_MAX = 1_800;
const TILE_CACHE_LIMIT = 42;
const MAX_STREET_LABELS = 280;
const MAX_SECTOR_LABELS = 90;

function parseTerrain(buffer: ArrayBuffer): TerrainData {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const magic = new TextDecoder().decode(bytes.subarray(0, 8));
  if (magic !== 'VVTERRA1') throw new Error('Signature du MNT invalide.');
  const headerLength = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + headerLength)));
  const grid = header.grid;
  const count = grid.width * grid.height;
  const maskStart = 12 + headerLength;
  const heightStart = maskStart + count;
  if (heightStart + count * 4 !== buffer.byteLength) {
    throw new Error('Longueur du MNT incompatible avec son manifeste.');
  }
  const mask = bytes.slice(maskStart, heightStart);
  const heights = new Float32Array(count);
  const data = new DataView(buffer, heightStart);
  for (let i = 0; i < count; i++) heights[i] = data.getFloat32(i * 4, true);
  return {
    width: grid.width,
    height: grid.height,
    stepM: grid.stepM,
    originX: grid.originX,
    originZ: grid.originZ,
    mask,
    heights,
  };
}

function sampleTerrain(terrain: TerrainData, x: number, z: number): number {
  const fx = (x - terrain.originX) / terrain.stepM;
  const fz = (z - terrain.originZ) / terrain.stepM;
  if (fx < 0 || fz < 0 || fx > terrain.width - 1 || fz > terrain.height - 1) return 0;

  const col0 = Math.min(terrain.width - 1, Math.floor(fx));
  const row0 = Math.min(terrain.height - 1, Math.floor(fz));
  const col1 = Math.min(terrain.width - 1, col0 + 1);
  const row1 = Math.min(terrain.height - 1, row0 + 1);
  const indices = [
    row0 * terrain.width + col0,
    row0 * terrain.width + col1,
    row1 * terrain.width + col0,
    row1 * terrain.width + col1,
  ];
  const values = indices.map((index) =>
    terrain.mask[index] === 1 && terrain.heights[index] > -99999 ? terrain.heights[index] : NaN,
  );
  if (values.every(Number.isFinite)) {
    const tx = fx - col0;
    const tz = fz - row0;
    return (
      values[0] * (1 - tx) * (1 - tz) +
      values[1] * tx * (1 - tz) +
      values[2] * (1 - tx) * tz +
      values[3] * tx * tz
    );
  }

  let best = 0;
  let bestDistance = Infinity;
  for (let row = Math.max(0, row0 - 3); row <= Math.min(terrain.height - 1, row0 + 3); row++) {
    for (let col = Math.max(0, col0 - 3); col <= Math.min(terrain.width - 1, col0 + 3); col++) {
      const index = row * terrain.width + col;
      const value = terrain.heights[index];
      if (terrain.mask[index] !== 1 || !Number.isFinite(value) || value <= -99999) continue;
      const d = (col - fx) ** 2 + (row - fz) ** 2;
      if (d < bestDistance) {
        bestDistance = d;
        best = value;
      }
    }
  }
  return best;
}

async function fetchMesh(url: string): Promise<MeshPayload> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Tuile ${url} : HTTP ${response.status}`);
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== 'VVTILE01') {
    throw new Error(`Signature de tuile invalide : ${url}`);
  }
  const headerLength = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + headerLength)));
  const vertices = header.vertexCount;
  const indicesCount = header.indexCount;
  const positionStart = 12 + headerLength;
  const normalStart = positionStart + vertices * 3 * 4;
  const indexStart = normalStart + vertices * 3 * 4;
  if (indexStart + indicesCount * 4 !== buffer.byteLength) {
    throw new Error(`Longueur de géométrie invalide : ${url}`);
  }

  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const indices = new Uint32Array(indicesCount);
  for (let i = 0; i < vertices * 3; i++) {
    positions[i] = view.getFloat32(positionStart + i * 4, true);
    normals[i] = view.getFloat32(normalStart + i * 4, true);
  }
  for (let i = 0; i < indicesCount; i++) indices[i] = view.getUint32(indexStart + i * 4, true);
  if (indices.some((index) => index >= vertices)) throw new Error(`Index hors géométrie : ${url}`);
  return { header, positions, normals, indices };
}

function geometryFromPayload(payload: MeshPayload): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(payload.positions, 3));
  if (payload.normals.length) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(payload.normals, 3));
  }
  if (payload.indices.length) geometry.setIndex(new THREE.BufferAttribute(payload.indices, 1));
  if (!geometry.getAttribute('normal') && payload.indices.length) geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function makeLabelSprite(label: CityLabel, y: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const sector = label.kind === 'sector';
    ctx.fillStyle = sector ? 'rgba(25, 30, 36, 0.90)' : 'rgba(18, 28, 38, 0.86)';
    ctx.strokeStyle = sector ? 'rgba(238, 204, 148, 0.95)' : 'rgba(180, 214, 237, 0.88)';
    ctx.lineWidth = 6;
    const radius = 24;
    ctx.beginPath();
    ctx.roundRect(6, 6, 756, 132, radius);
    ctx.fill();
    ctx.stroke();
    ctx.font = sector ? 'bold 58px system-ui, sans-serif' : '600 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(0,0,0,0.82)';
    ctx.fillStyle = sector ? '#f5dcae' : '#e5f1fb';
    ctx.strokeText(label.text, 384, 74, 710);
    ctx.fillText(label.text, 384, 74, 710);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.position.set(label.x, y, label.z);
  sprite.material.rotation = -(label.angle ?? 0);
  const isSector = label.kind === 'sector';
  sprite.scale.set(isSector ? 190 : 130, isSector ? 35 : 24, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function disposeObject(object: THREE.Object3D, disposeMaterials = false): void {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      if (disposeMaterials) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((material) => {
          const map = (material as THREE.Material & { map?: THREE.Texture }).map;
          map?.dispose();
          material.dispose();
        });
      }
      return;
    }
    if (child instanceof THREE.Sprite && disposeMaterials) {
      child.material.map?.dispose();
      child.material.dispose();
    }
  });
}

export const Annecy3DPreview: React.FC<Annecy3DPreviewProps> = ({
  city,
  showStreetNames,
  showSectorNames,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState('Chargement du terrain et des tuiles…');
  const [error, setError] = useState<string | null>(null);
  const [detailStatus, setDetailStatus] = useState('Détails proches : en attente');
  const [ready, setReady] = useState(false);
  const [walkMode, setWalkMode] = useState(false);
  const [walkHint, setWalkHint] = useState('Exploration libre désactivée');
  const walkModeRef = useRef(walkMode);
  walkModeRef.current = walkMode;
  const showStreetNamesRef = useRef(showStreetNames);
  const showSectorNamesRef = useRef(showSectorNames);
  showStreetNamesRef.current = showStreetNames;
  showSectorNamesRef.current = showSectorNames;
  const refreshLabelsRef = useRef<(() => void) | null>(null);
  const walkStateRef = useRef({ x: 0, z: 0, yaw: 0, pitch: -0.05 });
  const heldKeysRef = useRef<Record<string, boolean>>({});
  const collisionIndexRef = useRef<CityCollisionIndex | null>(null);
  const terrainRef = useRef<TerrainData | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  useEffect(() => {
    setReady(false);
    const host = hostRef.current;
    if (!host) return undefined;
    let cancelled = false;
    let raf = 0;
    let updateTimer = 0;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101923);
    scene.fog = new THREE.Fog(0x101923, 10_000, 32_000);

    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(renderer.domElement);

    const camera = new THREE.PerspectiveCamera(48, width / height, 1, 100_000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controlsRef.current = controls;
    cameraRef.current = camera;
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.enablePan = true;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 150;
    controls.maxDistance = 35_000;

    const hemisphere = new THREE.HemisphereLight(0xe9f3ff, 0x4c5547, 2.0);
    const sun = new THREE.DirectionalLight(0xffe6c6, 2.3);
    sun.position.set(-6000, 10_000, -4000);
    scene.add(hemisphere, sun);

    let detailGroup = new THREE.Group();
    let overviewGroup = new THREE.Group();
    let labelGroup = new THREE.Group();
    scene.add(overviewGroup, detailGroup, labelGroup);

    const materials: Record<string, THREE.Material> = {
      terrain: new THREE.MeshStandardMaterial({ color: 0x81916f, roughness: 1, metalness: 0 }),
      roads: new THREE.MeshStandardMaterial({ color: 0x3f454b, roughness: 0.96, metalness: 0 }),
      sidewalks: new THREE.MeshStandardMaterial({ color: 0xb9b7aa, roughness: 1, metalness: 0 }),
      buildings: new THREE.MeshStandardMaterial({ color: 0xc3b9a5, roughness: 0.92, metalness: 0 }),
      'roads-overview': new THREE.LineBasicMaterial({ color: 0xc9a879, transparent: true, opacity: 0.72 }),
      'buildings-overview': new THREE.LineBasicMaterial({ color: 0x4f5656, transparent: true, opacity: 0.68 }),
      'boundary-overview': new THREE.LineBasicMaterial({ color: 0xf2d6a5, transparent: true, opacity: 0.96 }),
      'water-overview': new THREE.MeshStandardMaterial({ color: 0x397f9d, roughness: 0.55, metalness: 0.05, transparent: true, opacity: 0.9 }),
      'vegetation-overview': new THREE.MeshStandardMaterial({ color: 0x507d50, roughness: 1, metalness: 0, transparent: true, opacity: 0.85 }),
      'waterways-overview': new THREE.LineBasicMaterial({ color: 0x73c2df, transparent: true, opacity: 0.9 }),
    };
    const loadedTiles = new Map<string, THREE.Group>();
    const pendingTiles = new Set<string>();
    const activeLabels = new Map<string, THREE.Sprite>();
    let controlsTarget = new THREE.Vector3(1e9, 0, 1e9);
    let lastCameraDistance = -1;
    let currentManifest: CityManifest | null = null;
    let terrain: TerrainData | null = null;

    const createTileGroup = async (tile: TileManifest): Promise<THREE.Group> => {
      const group = new THREE.Group();
      const entries = Object.entries(tile.files) as Array<[string, string]>;
      for (const [kind, file] of entries) {
        const payload = await fetchMesh(`/data/annecy-tiles/${file}`);
        const geometry = geometryFromPayload(payload);
        const object = kind === 'roads' || kind === 'sidewalks'
          ? new THREE.Mesh(geometry, materials[kind])
          : new THREE.Mesh(geometry, materials[kind] ?? materials.terrain);
        object.frustumCulled = true;
        group.add(object);
      }
      return group;
    };

    const loadTile = async (tile: TileManifest) => {
      if (loadedTiles.has(tile.id) || pendingTiles.has(tile.id) || cancelled) return;
      pendingTiles.add(tile.id);
      try {
        const group = await createTileGroup(tile);
        if (cancelled) {
          disposeObject(group);
          return;
        }
        loadedTiles.set(tile.id, group);
        detailGroup.add(group);
        while (loadedTiles.size > TILE_CACHE_LIMIT) {
          const first = loadedTiles.entries().next().value as [string, THREE.Group] | undefined;
          if (!first) break;
          detailGroup.remove(first[1]);
          disposeObject(first[1]);
          loadedTiles.delete(first[0]);
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'Une tuile cartographique ne peut pas être chargée.');
        }
      } finally {
        pendingTiles.delete(tile.id);
      }
    };

    const updateDetailTiles = () => {
      if (!currentManifest) return;
      const distance = camera.position.distanceTo(controls.target);
      const radius = THREE.MathUtils.clamp(distance * 0.55, TILE_RADIUS_MIN, TILE_RADIUS_MAX);
      const radiusSq = radius * radius;
      const nearby = currentManifest.tiles
        .map((tile) => ({
          tile,
          d2: (tile.x * currentManifest!.tileSizeM + currentManifest!.tileSizeM / 2 - controls.target.x) ** 2 +
            (tile.z * currentManifest!.tileSizeM + currentManifest!.tileSizeM / 2 - controls.target.z) ** 2,
        }))
        .filter((entry) => entry.d2 <= radiusSq)
        .sort((a, b) => a.d2 - b.d2);

      const desired = new Set(nearby.map((entry) => entry.tile.id));
      for (const [id, group] of loadedTiles) {
        if (desired.has(id)) continue;
        detailGroup.remove(group);
        disposeObject(group);
        loadedTiles.delete(id);
      }

      const queue = nearby
        .map((entry) => entry.tile)
        .filter((tile) => !loadedTiles.has(tile.id) && !pendingTiles.has(tile.id));
      let cursor = 0;
      const pump = () => {
        if (cancelled || cursor >= queue.length || pendingTiles.size >= 4) return;
        const tile = queue[cursor++];
        void loadTile(tile).finally(pump);
      };
      for (let i = 0; i < 4; i++) pump();
      setDetailStatus(`Détails proches : ${loadedTiles.size} tuiles actives · ${pendingTiles.size} en cours`);
    };

    const updateLabels = () => {
      if (!currentManifest || !terrain) return;
      const distance = camera.position.distanceTo(controls.target);
      const radius = THREE.MathUtils.clamp(distance * 0.45, 600, 5_000);
      const radiusSq = radius * radius;
      const next = new Map<string, CityLabel>();

      const choose = (labels: CityLabel[], enabled: boolean, maximum: number) => {
        if (!enabled) return;
        const close = labels
          .map((label) => ({
            label,
            d2: (label.x - controls.target.x) ** 2 + (label.z - controls.target.z) ** 2,
          }))
          .filter((entry) => entry.d2 <= radiusSq)
          .sort((a, b) => a.d2 - b.d2)
          .slice(0, maximum);
        for (const entry of close) next.set(entry.label.id, entry.label);
      };
      choose(city.labels.streets ?? [], showStreetNamesRef.current, MAX_STREET_LABELS);
      choose(city.labels.sectors ?? [], showSectorNamesRef.current, MAX_SECTOR_LABELS);

      for (const [id, sprite] of activeLabels) {
        if (next.has(id)) continue;
        labelGroup.remove(sprite);
        disposeObject(sprite, true);
        activeLabels.delete(id);
      }
      for (const [id, label] of next) {
        if (activeLabels.has(id)) continue;
        const ground = sampleTerrain(terrain, label.x, label.z);
        const lift = label.kind === 'sector' ? 42 : 13;
        const sprite = makeLabelSprite(label, ground + lift);
        activeLabels.set(id, sprite);
        labelGroup.add(sprite);
      }
    };

    let lastWalkFrame = performance.now();
    refreshLabelsRef.current = updateLabels;

    const animate = () => {
      if (cancelled) return;
      raf = requestAnimationFrame(animate);
      const now = performance.now();
      const walkDt = Math.min(0.05, Math.max(0, (now - lastWalkFrame) / 1000));
      lastWalkFrame = now;

      if (walkModeRef.current && collisionIndexRef.current && terrainRef.current) {
        const keys = heldKeysRef.current;
        const forward = Number(Boolean(keys.KeyW || keys.ArrowUp)) - Number(Boolean(keys.KeyS || keys.ArrowDown));
        const right = Number(Boolean(keys.KeyD || keys.ArrowRight)) - Number(Boolean(keys.KeyA || keys.ArrowLeft));
        const length = Math.hypot(forward, right);
        if (length > 0) {
          const state = walkStateRef.current;
          const speed = keys.ShiftLeft || keys.ShiftRight ? 9 : 4.2;
          const cosYaw = Math.cos(state.yaw);
          const sinYaw = Math.sin(state.yaw);
          const dx = ((-sinYaw * forward) + (cosYaw * right)) / Math.max(1, length) * speed * walkDt;
          const dz = ((-cosYaw * forward) - (sinYaw * right)) / Math.max(1, length) * speed * walkDt;
          const index = collisionIndexRef.current;
          if (!isCityPositionBlocked(index, state.x + dx, state.z, 0.42)) state.x += dx;
          if (!isCityPositionBlocked(index, state.x, state.z + dz, 0.42)) state.z += dz;
        }

        const state = walkStateRef.current;
        const eyeY = sampleTerrain(terrainRef.current, state.x, state.z) + 1.65;
        camera.position.set(state.x, eyeY, state.z);
        camera.rotation.order = 'YXZ';
        camera.rotation.set(state.pitch, state.yaw, 0);
        controls.target.set(
          state.x - Math.sin(state.yaw) * 20,
          eyeY + Math.sin(state.pitch) * 20,
          state.z - Math.cos(state.yaw) * 20,
        );
      } else {
        controls.update();
      }
      renderer.render(scene, camera);
      if (now - updateTimer > 450) {
        updateTimer = now;
        const cameraDistance = camera.position.distanceTo(controls.target);
        const moved = controls.target.distanceToSquared(controlsTarget) > 2500;
        const zoomed = Math.abs(cameraDistance - lastCameraDistance) > 250;
        if (moved || zoomed || loadedTiles.size === 0) {
          controlsTarget.copy(controls.target);
          lastCameraDistance = cameraDistance;
          updateDetailTiles();
          updateLabels();
        }
      }
    };

    const onResize = () => {
      if (!host) return;
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(host);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!walkModeRef.current) return;
      if (
        [
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'ShiftLeft',
          'ShiftRight',
        ].includes(event.code)
      ) {
        event.preventDefault();
        heldKeysRef.current[event.code] = true;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      delete heldKeysRef.current[event.code];
    };
    const onWindowBlur = () => {
      heldKeysRef.current = {};
    };
    const onMouseMove = (event: MouseEvent) => {
      if (!walkModeRef.current || document.pointerLockElement !== renderer.domElement) return;
      const state = walkStateRef.current;
      state.yaw -= event.movementX * 0.0024;
      state.pitch = THREE.MathUtils.clamp(state.pitch - event.movementY * 0.0022, -1.35, 1.35);
    };
    const onCanvasClick = () => {
      if (walkModeRef.current && document.pointerLockElement !== renderer.domElement) {
        void renderer.domElement.requestPointerLock?.();
      }
    };
    const onPointerLockChange = () => {
      if (!walkModeRef.current) return;
      setWalkHint(
        document.pointerLockElement === renderer.domElement
          ? 'Marche : ZQSD/flèches · Maj courir · souris regarder · Échap libérer la souris'
          : 'Clique dans la vue pour reprendre la souris · ZQSD/flèches pour marcher',
      );
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    renderer.domElement.addEventListener('mousemove', onMouseMove);
    renderer.domElement.addEventListener('click', onCanvasClick);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    const load = async () => {
      try {
        const [manifestResponse, terrainResponse] = await Promise.all([
          fetch('/data/annecy-tiles/manifest.json', { cache: 'no-store' }),
          fetch('/data/annecy-terrain.bin', { cache: 'no-store' }),
        ]);
        if (!manifestResponse.ok) {
          throw new Error('Tuiles 3D absentes. Exécute pnpm fetch:annecy, pnpm fetch:annecy:terrain puis pnpm bake:annecy.');
        }
        if (!terrainResponse.ok) {
          throw new Error('MNT absent. Exécute pnpm fetch:annecy:terrain avant la scène 3D.');
        }
        const [manifest, terrainBuffer] = await Promise.all([
          manifestResponse.json() as Promise<CityManifest>,
          terrainResponse.arrayBuffer(),
        ]);
        terrain = parseTerrain(terrainBuffer);
        terrainRef.current = terrain;
        collisionIndexRef.current = createCityCollisionIndex(city);
        currentManifest = manifest;
        const bounds = manifest.frame.bounds;
        const centerX = (bounds.minX + bounds.maxX) / 2;
        const centerZ = (bounds.minZ + bounds.maxZ) / 2;
        const spanX = bounds.maxX - bounds.minX;
        const spanZ = bounds.maxZ - bounds.minZ;
        const distance = Math.max(spanX, spanZ) * 0.9;
        controls.target.set(centerX, 450, centerZ);
        camera.position.set(centerX + distance * 0.62, distance * 0.72, centerZ + distance * 0.68);
        camera.lookAt(controls.target);
        controls.update();

        const overviewFiles = manifest.overviewFiles ?? {};
        for (const [kind, file] of Object.entries(overviewFiles)) {
          if (!file) continue;
          const payload = await fetchMesh(`/data/annecy-tiles/${file}`);
          const geometry = geometryFromPayload(payload);
          let object: THREE.Object3D;
          if (kind === 'terrain' || kind === 'water' || kind === 'vegetation') {
            object = new THREE.Mesh(
              geometry,
              materials[kind === 'terrain' ? 'terrain' : `${kind}-overview`],
            );
          } else {
            object = new THREE.LineSegments(
              geometry,
              materials[`${kind}-overview`] ?? materials['roads-overview'],
            );
          }
          object.frustumCulled = true;
          overviewGroup.add(object);
        }
        setStatus(
          `Annecy chargé · ${manifest.tiles.length} tuiles potentielles · relief 50 m + réseau global · détails à proximité`,
        );
        setReady(true);
        updateDetailTiles();
        updateLabels();
        animate();
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'Chargement 3D impossible.');
          setStatus('Carte 3D indisponible');
          setWalkMode(false);
        }
      }
    };
    void load();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      renderer.domElement.removeEventListener('mousemove', onMouseMove);
      renderer.domElement.removeEventListener('click', onCanvasClick);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
      controlsRef.current = null;
      cameraRef.current = null;
      refreshLabelsRef.current = null;
      collisionIndexRef.current = null;
      terrainRef.current = null;
      heldKeysRef.current = {};
      controls.dispose();
      for (const group of loadedTiles.values()) disposeObject(group);
      for (const sprite of activeLabels.values()) disposeObject(sprite, true);
      disposeObject(overviewGroup);
      disposeObject(detailGroup);
      disposeObject(labelGroup);
      Object.values(materials).forEach((material) => material.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [city]);

  useEffect(() => {
    refreshLabelsRef.current?.();
  }, [showStreetNames, showSectorNames]);

  useEffect(() => {
    const controls = controlsRef.current;
    const camera = cameraRef.current;
    const terrain = terrainRef.current;
    const collision = collisionIndexRef.current;
    if (!controls || !camera) return;
    controls.enabled = !walkMode;
    heldKeysRef.current = {};
    if (walkMode) {
      if (!terrain || !collision) {
        setWalkMode(false);
        return;
      }
      try {
        const [x, z] = findCityWalkStart(city, collision);
        walkStateRef.current = { x, z, yaw: 0, pitch: -0.05 };
        const y = sampleTerrain(terrain, x, z) + 1.65;
        camera.position.set(x, y, z);
        camera.rotation.order = 'YXZ';
        camera.rotation.set(-0.05, 0, 0);
        controls.target.set(x, y, z - 20);
        setWalkHint('Marche : ZQSD/flèches · Maj courir · souris regarder · clique dans la vue pour capturer la souris');
      } catch (cause) {
        setWalkMode(false);
        setWalkHint(cause instanceof Error ? cause.message : 'Aucun départ de promenade disponible.');
      }
    } else {
      document.exitPointerLock?.();
      const state = walkStateRef.current;
      const ground = terrainRef.current ? sampleTerrain(terrainRef.current, state.x, state.z) : 0;
      const targetY = ground + 8;
      controls.target.set(state.x, targetY, state.z);
      camera.position.set(state.x + 260, targetY + 190, state.z + 260);
      camera.lookAt(controls.target);
      controls.update();
      setWalkHint('Exploration libre désactivée');
    }
  }, [walkMode, city]);

  return (
    <div className="relative flex h-full min-h-[360px] flex-col overflow-hidden rounded-lg border border-[#e9eadf]/10 bg-[#101923]">
      <div className="absolute left-2 top-2 z-10 flex items-center gap-2 rounded bg-[#0b1118]/90 px-2 py-1 text-[10px] text-[#dce6ee]">
        <span>{status}</span>
        <button
          type="button"
          disabled={!ready}
          onClick={() => setWalkMode((active) => !active)}
          className={`rounded px-2 py-0.5 font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${walkMode ? 'bg-[#6b4935] text-[#ffe2bf]' : 'bg-[#25445a] text-[#d0edff]'}`}
        >
          {walkMode ? 'Quitter la marche' : 'Explorer à pied'}
        </button>
      </div>
      <div className="absolute right-2 top-2 z-10 rounded bg-[#0b1118]/90 px-2 py-1 text-[10px] text-[#aebdca]">
        {walkMode ? walkHint : detailStatus}
      </div>
      <div ref={hostRef} className="min-h-0 flex-1" />
      {error && (
        <div className="absolute inset-0 grid place-items-center bg-[#0b1118]/95 p-6 text-center">
          <div className="max-w-lg">
            <p className="font-semibold text-[#f0c58f]">La scène 3D n’est pas encore prête</p>
            <p className="mt-2 text-[11px] leading-relaxed text-[#c5d0d9]">{error}</p>
          </div>
        </div>
      )}
      <div className="border-t border-[#e9eadf]/10 px-3 py-1.5 text-[10px] text-[#8295a5]">
        {walkMode ? 'Mode marche : les empreintes des bâtiments, l’eau et le bord communal bloquent le déplacement.' : 'Clic gauche : orbiter · molette : zoom · clic droit : déplacer · Explorer à pied : déplacement WASD/les flèches.'}
      </div>
    </div>
  );
};
