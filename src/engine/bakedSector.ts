import * as THREE from 'three';

interface BakedInfo {
  file: string;
  vertices: number;
  triangles: number;
}
interface BakedTile extends BakedInfo {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}
interface BakedManifest {
  version: number;
  world: {
    lods: Record<string, BakedInfo & { tiles?: BakedTile[] }>;
    buildings?: Record<string, BakedInfo & { tiles?: BakedTile[] }>;
  };
}

export interface BakedSector {
  group: THREE.Group;
  triangles: number;
  dispose: () => void;
}

const MAGIC = 0x56564231; // 'VVB1'

const OVERLAY_PALETTE = new Map<number, number>([
  [0x0064ff, 0x467fb0],
  [0x4ea45b, 0x5c9258],
  [0x408b4e, 0x476f4b],
  [0x6cba70, 0x78a06e],
  [0xcdbf68, 0xb9ae7a],
  [0xc4c4be, 0xc0beb4],
  [0x8a8a8a, 0xb8b09f],
  [0x1e1e1e, 0x45464c],
  [0xb9a26a, 0xa99975],
]);

/** Harmonise les anciennes couleurs très saturées des chunks déjà livrés. */
export function harmonizeOverlayPalette(geometry: THREE.BufferGeometry): void {
  const attribute = geometry.getAttribute('color');
  if (!attribute || !(attribute.array instanceof Uint8Array)) return;
  const colors = attribute.array;
  for (let i = 0; i + 2 < colors.length; i += 3) {
    const source = (colors[i] << 16) | (colors[i + 1] << 8) | colors[i + 2];
    const target = OVERLAY_PALETTE.get(source);
    if (target === undefined) continue;
    colors[i] = (target >> 16) & 255;
    colors[i + 1] = (target >> 8) & 255;
    colors[i + 2] = target & 255;
  }
  attribute.needsUpdate = true;
}

/**
 * Charge un chunk binaire cuit hors ligne. Aucun OBJ n'est lu ici :
 * uniquement un manifeste + un fichier .bin quantifié (positions Int16,
 * couleurs Uint8, indices Uint32).
 */
export function decodeChunkBuffer(
  buffer: ArrayBuffer,
  info: BakedInfo,
): {
  geometry: THREE.BufferGeometry;
  triangles: number;
} | null {
  if (buffer.byteLength < 32) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== 1) return null;

  const vertexCount = view.getUint32(8, true);
  const indexCount = view.getUint32(12, true);
  const min = [view.getFloat32(16, true), view.getFloat32(20, true), view.getFloat32(24, true)];
  const scale = view.getFloat32(28, true);
  if (!(scale > 0) || vertexCount !== info.vertices || indexCount / 3 !== info.triangles) return null;
  const expectedBytes = 32 + vertexCount * 9 + indexCount * 4;
  if (buffer.byteLength < expectedBytes) return null;

  const quantized = new Int16Array(buffer, 32, vertexCount * 3);
  const colors = new Uint8Array(buffer, 32 + vertexCount * 6, vertexCount * 3);
  const indexOffset = 32 + vertexCount * 9;
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < positions.length; i++) {
    positions[i] = min[i % 3] + (quantized[i] + 32768) / scale;
  }
  const indices = new Uint32Array(indexCount);
  for (let i = 0; i < indexCount; i++) indices[i] = view.getUint32(indexOffset + i * 4, true);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return { geometry, triangles: indexCount / 3 };
}

async function decodeChunk(info: BakedInfo): Promise<{
  geometry: THREE.BufferGeometry;
  triangles: number;
} | null> {
  const response = await fetch(`/data/baked/${info.file}`);
  if (!response.ok) return null;
  return decodeChunkBuffer(await response.arrayBuffer(), info);
}

async function readManifest(): Promise<BakedManifest | null> {
  const response = await fetch('/data/baked/manifest.json');
  if (!response.ok) return null;
  return (await response.json()) as BakedManifest;
}

const normalMaps = new WeakMap<THREE.Texture, THREE.CanvasTexture>();

function facadeNormalMap(source: THREE.Texture): THREE.CanvasTexture {
  const cached = normalMaps.get(source);
  if (cached) return cached;
  const image = source.image as HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const out = ctx.createImageData(canvas.width, canvas.height);
  const lum = (x: number, y: number) => {
    const i = ((y + canvas.height) % canvas.height) * canvas.width + ((x + canvas.width) % canvas.width);
    return (src.data[i * 4] * 0.3 + src.data[i * 4 + 1] * 0.59 + src.data[i * 4 + 2] * 0.11) / 255;
  };
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const dx = lum(x + 1, y) - lum(x - 1, y);
      const dy = lum(x, y + 1) - lum(x, y - 1);
      const nx = -dx * 3,
        ny = -dy * 3;
      const len = Math.hypot(nx, ny, 1);
      const i = (y * canvas.width + x) * 4;
      out.data[i] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      out.data[i + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      out.data[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  normalMaps.set(source, texture);
  return texture;
}

function buildingMaterial(facadeTexture: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: facadeTexture,
    normalMap: facadeNormalMap(facadeTexture),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
}

function addFacadeUvs(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const nor = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    // Les toits pointaient vers v=0,05, c'est-à-dire la bande sombre en bas de
    // la texture de façade (un fil sur chaque toit). On sample une zone d'enduit
    // plain, loin des fenêtres et des bandeaux.
    if (Math.abs(nor.getY(i)) > 0.5) {
      uv[i * 2] = 0.02;
      uv[i * 2 + 1] = 0.5;
      continue;
    }
    const horizontal = Math.abs(nor.getX(i)) > Math.abs(nor.getZ(i)) ? pos.getZ(i) : pos.getX(i);
    uv[i * 2] = horizontal / 8.8;
    uv[i * 2 + 1] = pos.getY(i) / 3.1;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function wrap(geometry: THREE.BufferGeometry, material: THREE.Material, triangles: number): BakedSector {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(mesh);
  return {
    group,
    triangles,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Overlays de sol : routes, parcs, eau, urbain. */
export async function loadBakedSector(lod = 'lod1'): Promise<BakedSector | null> {
  const manifest = await readManifest();
  const info = manifest?.world.lods[lod];
  if (!info || info.vertices === 0) return null;
  const decoded = await decodeChunk(info);
  if (!decoded) return null;
  harmonizeOverlayPalette(decoded.geometry);
  return wrap(
    decoded.geometry,
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    decoded.triangles,
  );
}

/** Bâtiments cuits : UV monde cohérents avec la texture de façade. */
export async function loadBakedBuildings(lod: string, facadeTexture: THREE.Texture): Promise<BakedSector | null> {
  const manifest = await readManifest();
  const info = manifest?.world.buildings?.[lod];
  if (!info || info.vertices === 0) return null;
  const decoded = await decodeChunk(info);
  if (!decoded) return null;
  addFacadeUvs(decoded.geometry);
  return wrap(decoded.geometry, buildingMaterial(facadeTexture), decoded.triangles);
}

/** Streaming : charge seulement les tuiles proches de la caméra. */
export class BakedStreamer {
  readonly group = new THREE.Group();
  private manifest: BakedManifest | null = null;
  private active = new Map<string, { mesh: THREE.Mesh; geometry: THREE.BufferGeometry; material: THREE.Material }>();
  private pending = new Set<string>();
  private requested = new Map<string, number>();
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly lod: string,
    private readonly facadeTexture: THREE.Texture | null,
    private radius = 280,
    private readonly buildingRadius = 1e6,
  ) {}

  get pendingCount(): number {
    return this.pending.size;
  }

  setRadius(radius: number): void {
    this.radius = radius;
  }

  async init(): Promise<boolean> {
    this.manifest = await readManifest();
    const world = this.manifest?.world;
    if (!world) return false;
    const tiles = [
      ...(world.lods[this.lod]?.tiles ?? []),
      ...(this.buildingRadius > 0 ? (world.buildings?.[this.lod]?.tiles ?? []) : []),
    ];
    // Un manifeste incomplet (ex. champ `vertices` absent) doit activer le fallback.
    const valid =
      tiles.length > 0 &&
      tiles.every(
        (t) =>
          typeof t.file === 'string' &&
          Number.isInteger(t.vertices) &&
          t.vertices > 0 &&
          Number.isInteger(t.triangles) &&
          t.triangles > 0 &&
          t.bounds &&
          [t.bounds.minX, t.bounds.maxX, t.bounds.minZ, t.bounds.maxZ].every(Number.isFinite),
      );
    if (!valid) return false;
    // Vérifie réellement le format binaire : un chunk corrompu doit activer le fallback.
    const probe = await decodeChunk(tiles[0]);
    if (!probe) return false;
    probe.geometry.dispose();
    return true;
  }

  update(position: THREE.Vector3): void {
    if (this.disposed) return;
    const world = this.manifest?.world;
    if (!world) return;
    const entries = [
      ...(world.lods[this.lod]?.tiles ?? []).map((tile) => ({ tile, building: false })),
      ...(this.buildingRadius > 0
        ? (world.buildings?.[this.lod]?.tiles ?? []).map((tile) => ({ tile, building: true }))
        : []),
    ];
    for (const { tile, building } of entries) {
      const b = tile.bounds;
      const dx = Math.max(b.minX - position.x, 0, position.x - b.maxX);
      const dz = Math.max(b.minZ - position.z, 0, position.z - b.maxZ);
      const near = Math.hypot(dx, dz) <= (building ? this.buildingRadius : this.radius);
      if (near) {
        if (!this.active.has(tile.file) && !this.pending.has(tile.file) && this.pending.size < 4) {
          this.pending.add(tile.file);
          const token = ++this.generation;
          this.requested.set(tile.file, token);
          void this.loadTile(tile, building, token);
        }
      } else {
        this.requested.delete(tile.file); // invalide un chargement en vol
        if (this.active.has(tile.file)) {
          const item = this.active.get(tile.file)!;
          this.group.remove(item.mesh);
          item.geometry.dispose();
          item.material.dispose();
          this.active.delete(tile.file);
        }
      }
    }
  }

  private async loadTile(tile: BakedTile, building: boolean, token: number): Promise<void> {
    try {
      if (this.disposed || this.active.has(tile.file)) return;
      const decoded = await decodeChunk(tile);
      // La tuile peut avoir quitté la zone pendant la requête : on ne l'ajoute pas.
      if (!decoded || this.disposed || this.requested.get(tile.file) !== token) {
        decoded?.geometry.dispose();
        return;
      }
      if (building) addFacadeUvs(decoded.geometry);
      else harmonizeOverlayPalette(decoded.geometry);
      const material =
        building && this.facadeTexture
          ? buildingMaterial(this.facadeTexture)
          : new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(decoded.geometry, material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.active.set(tile.file, { mesh, geometry: decoded.geometry, material });
    } finally {
      this.pending.delete(tile.file);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.requested.clear();
    this.pending.clear();
    for (const item of this.active.values()) {
      item.geometry.dispose();
      item.material.dispose();
    }
    this.active.clear();
    this.group.clear();
  }
}
