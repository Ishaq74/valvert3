// Génère des arbres EZ-Tree (MIT, sources vendorisées dans tools/eztree) au
// format d'assets cuits du jeu. Aucun appel à EZ-Tree n'est fait au runtime.
import { Tree } from '../tools/eztree/tree.js';
import { Billboard } from '../tools/eztree/enums.js';

const DETAIL = {
  sectionStride: 7,
  segmentFactor: 0.35,
  leafStride: 6,
  leafScale: 1.8,
  billboard: Billboard.Single,
};

const SPECS = [
  { name: 'aspen', preset: 'Aspen Small', seed: 1101, heightM: 10 },
  { name: 'oak', preset: 'Oak Small', seed: 1102, heightM: 12 },
  { name: 'pine', preset: 'Pine Small', seed: 1103, heightM: 13 },
];

const BARK = [0x6b / 255, 0x51 / 255, 0x36 / 255];
const LEAF = [0x5f / 255, 0x8f / 255, 0x4a / 255];

const encode = (array) => {
  const view =
    array instanceof Float32Array || array instanceof Uint16Array || array instanceof Uint32Array
      ? Buffer.from(array.buffer, array.byteOffset, array.byteLength)
      : Buffer.from(array);
  return view.toString('base64');
};

function packPart(geometry, color, scale, ground) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const indices = geometry.getIndex();
  const positions = new Float32Array(position.count * 3);
  const normals = new Float32Array(normal.count * 3);
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    positions[i * 3] = position.getX(i) * scale;
    positions[i * 3 + 1] = position.getY(i) * scale - ground;
    positions[i * 3 + 2] = position.getZ(i) * scale;
    normals[i * 3] = normal.getX(i);
    normals[i * 3 + 1] = normal.getY(i);
    normals[i * 3 + 2] = normal.getZ(i);
    colors[i * 3] = color[0];
    colors[i * 3 + 1] = color[1];
    colors[i * 3 + 2] = color[2];
  }
  return {
    p: encode(positions),
    n: encode(normals),
    c: encode(colors),
    uv: uv ? encode(new Float32Array(uv.array)) : null,
    i: encode(new Uint16Array(indices.array)),
    vertices: position.count,
    triangles: indices.count / 3,
  };
}

export function generateTreeAssets() {
  return SPECS.map((spec) => {
    const tree = new Tree();
    tree.loadPreset(spec.preset);
    tree.options.seed = spec.seed;
    const { branches, leaves } = tree.createGeometry(DETAIL);
    branches.computeBoundingBox();
    leaves.computeBoundingBox();
    const minY = Math.min(branches.boundingBox.min.y, leaves.boundingBox.min.y);
    const maxY = Math.max(branches.boundingBox.max.y, leaves.boundingBox.max.y);
    const scale = spec.heightM / (maxY - minY);
    return {
      name: spec.name,
      heightM: spec.heightM,
      branches: packPart(branches, BARK, scale, minY * scale),
      leaves: packPart(leaves, LEAF, scale, minY * scale),
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const assets = generateTreeAssets();
  console.log(assets.map((a) => `${a.name}: ${a.branches.triangles}+${a.leaves.triangles} tris`).join('\n'));
}
