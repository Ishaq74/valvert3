import * as THREE from 'three';

export interface InteriorSeat {
  id: string;
  label: string;
  x: number;
  z: number;
  ry: number;
}

export interface InteriorProp {
  id: string;
  label: string;
  x: number;
  z: number;
  maxDist?: number;
}

export interface Aabb2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltInterior {
  group: THREE.Group;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: Aabb2D[];
  seats: InteriorSeat[];
  props: InteriorProp[];
  spawn: { x: number; z: number; yaw: number };
  exitDoor: { x: number; z: number };
  dispose: () => void;
}

function makeWoodFloorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#8b6d4d';
  ctx.fillRect(0, 0, 256, 256);
  const plankH = 32;
  for (let y = 0; y < 256; y += plankH) {
    ctx.fillStyle = y % 64 === 0 ? 'rgba(60,40,20,0.12)' : 'rgba(255,230,200,0.06)';
    ctx.fillRect(0, y, 256, plankH);
    ctx.fillStyle = 'rgba(40,25,12,0.32)';
    ctx.fillRect(0, y, 256, 1.5);
    const offset = ((y / plankH) % 2) * 110 + 40;
    ctx.fillRect(offset % 256, y, 1.5, plankH);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLinoleumTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9aa09a';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 64) {
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = (x + y) % 128 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(x, y, 64, 64);
      ctx.strokeStyle = 'rgba(40,44,42,0.18)';
      ctx.strokeRect(x, y, 64, 64);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRugTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#6f5547';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#9a7b67';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 18, 220, 220);
  ctx.strokeStyle = 'rgba(240,228,210,0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, 192, 192);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBlackboardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#213a2f';
  ctx.fillRect(0, 0, 512, 192);
  ctx.fillStyle = 'rgba(242, 240, 232, 0.86)';
  ctx.font = 'italic 22px Georgia, serif';
  ctx.fillText('Séance 4 — L’espace quotidien', 34, 54);
  ctx.font = '16px Georgia, serif';
  ctx.fillStyle = 'rgba(242, 240, 232, 0.68)';
  ctx.fillText('1. Observer le lieu sans artifice', 42, 98);
  ctx.fillText('2. Commentaire pour vendredi (2nde 4)', 42, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  disposables: Array<{ dispose: () => void }>,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  parent.add(mesh);
  disposables.push(geo);
  return mesh;
}

export function buildApartmentInterior(): BuiltInterior {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const colliders: Aabb2D[] = [];

  const floorTex = makeWoodFloorTexture();
  const rugTex = makeRugTexture();
  const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xd9d4c9 });
  const trimMat = new THREE.MeshLambertMaterial({ color: 0x3b3630 });
  const sofaMat = new THREE.MeshLambertMaterial({ color: 0x4b5c58 });
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x6c4c34 });
  const counterMat = new THREE.MeshLambertMaterial({ color: 0xcfcac0 });
  const paperMat = new THREE.MeshLambertMaterial({ color: 0xf4efe4 });
  const bedMat = new THREE.MeshLambertMaterial({ color: 0x515d70 });
  const rugMat = new THREE.MeshLambertMaterial({ map: rugTex });
  const curtainMat = new THREE.MeshLambertMaterial({ color: 0x8b7e72 });
  const windowMat = new THREE.MeshBasicMaterial({ color: 0x26395c });
  const lampShadeMat = new THREE.MeshBasicMaterial({ color: 0xffd7a1 });

  disposables.push(
    floorTex,
    rugTex,
    floorMat,
    wallMat,
    trimMat,
    sofaMat,
    woodMat,
    counterMat,
    paperMat,
    bedMat,
    rugMat,
    curtainMat,
    windowMat,
    lampShadeMat,
  );

  const W = 10.4;
  const D = 8.4;
  const H = 2.85;

  addBox(group, W, 0.14, D, 0, -0.07, 0, floorMat, disposables);
  addBox(group, W, 0.12, D, 0, H + 0.06, 0, wallMat, disposables);

  addBox(group, W, H, 0.2, 0, H / 2, -4.2, wallMat, disposables);
  addBox(group, W, H, 0.2, 0, H / 2, 4.2, wallMat, disposables);
  addBox(group, 0.2, H, D, -5.2, H / 2, 0, wallMat, disposables);
  addBox(group, 0.2, H, D, 5.2, H / 2, 0, wallMat, disposables);

  // Plinthes
  addBox(group, W, 0.1, 0.04, 0, 0.05, -4.09, trimMat, disposables);
  addBox(group, W, 0.1, 0.04, 0, 0.05, 4.09, trimMat, disposables);

  // Cloison séparant salon et chambre
  addBox(group, 0.18, H, 3.6, 1.3, H / 2, -2.4, wallMat, disposables);
  addBox(group, 0.18, H, 3.1, 1.3, H / 2, 2.65, wallMat, disposables);
  addBox(group, 0.18, 0.65, 1.4, 1.3, H - 0.325, 0.2, wallMat, disposables);
  colliders.push({ minX: 1.12, maxX: 1.48, minZ: -4.2, maxZ: -0.6 });
  colliders.push({ minX: 1.12, maxX: 1.48, minZ: 1.05, maxZ: 4.2 });

  // Fenêtres crépusculaires + rideaux
  addBox(group, 2.4, 1.45, 0.08, -2.2, 1.55, -4.08, windowMat, disposables);
  addBox(group, 0.3, 1.85, 0.12, -3.45, 1.5, -4.02, curtainMat, disposables);
  addBox(group, 0.3, 1.85, 0.12, -0.95, 1.5, -4.02, curtainMat, disposables);
  addBox(group, 1.6, 1.45, 0.08, 3.3, 1.55, -4.08, windowMat, disposables);

  // Porte d'entrée
  addBox(group, 1.15, 2.15, 0.1, -3.4, 1.08, 4.06, woodMat, disposables);
  addBox(group, 1.28, 2.22, 0.08, -3.4, 1.11, 4.1, trimMat, disposables);

  // Salon : tapis + canapé avec accoudoirs + table
  addBox(group, 3.2, 0.02, 2.4, -2.2, 0.01, -0.8, rugMat, disposables);
  addBox(group, 2.2, 0.4, 0.9, -2.2, 0.2, -2.1, sofaMat, disposables);
  addBox(group, 2.2, 0.48, 0.22, -2.2, 0.6, -2.45, sofaMat, disposables);
  addBox(group, 0.18, 0.56, 0.9, -3.22, 0.32, -2.1, sofaMat, disposables);
  addBox(group, 0.18, 0.56, 0.9, -1.18, 0.32, -2.1, sofaMat, disposables);
  colliders.push({ minX: -3.45, maxX: -0.95, minZ: -2.65, maxZ: -1.55 });

  // Table de repas + factures & courrier
  addBox(group, 1.65, 0.06, 0.95, -2.1, 0.74, 0.3, woodMat, disposables);
  addBox(group, 0.07, 0.72, 0.07, -2.8, 0.36, -0.08, woodMat, disposables);
  addBox(group, 0.07, 0.72, 0.07, -1.4, 0.36, -0.08, woodMat, disposables);
  addBox(group, 0.07, 0.72, 0.07, -2.8, 0.36, 0.68, woodMat, disposables);
  addBox(group, 0.07, 0.72, 0.07, -1.4, 0.36, 0.68, woodMat, disposables);
  addBox(group, 0.3, 0.02, 0.22, -2.0, 0.78, 0.32, paperMat, disposables);
  addBox(group, 0.26, 0.02, 0.18, -1.82, 0.79, 0.25, paperMat, disposables);
  colliders.push({ minX: -3.05, maxX: -1.15, minZ: -0.25, maxZ: 0.85 });

  // Lampadaire chaud du salon
  addBox(group, 0.07, 1.65, 0.07, -4.45, 0.82, -2.9, trimMat, disposables);
  addBox(group, 0.34, 0.26, 0.34, -4.45, 1.72, -2.9, lampShadeMat, disposables);

  // Coin cuisine : comptoir + bouilloire + mot manuscrit
  addBox(group, 2.3, 0.88, 0.72, -0.35, 0.44, -3.72, counterMat, disposables);
  addBox(group, 0.22, 0.24, 0.22, -0.8, 1.0, -3.7, trimMat, disposables);
  addBox(group, 0.24, 0.015, 0.18, -0.15, 0.9, -3.65, paperMat, disposables);
  colliders.push({ minX: -1.65, maxX: 0.95, minZ: -4.15, maxZ: -3.25 });

  // Chambre de Karim : lit + bureau + chaise
  addBox(group, 1.35, 0.45, 2.1, 4.15, 0.225, -2.4, bedMat, disposables);
  addBox(group, 0.7, 0.14, 0.45, 4.15, 0.5, -3.15, paperMat, disposables);
  colliders.push({ minX: 3.35, maxX: 4.95, minZ: -3.6, maxZ: -1.25 });

  addBox(group, 1.35, 0.06, 0.72, 4.2, 0.74, 2.2, woodMat, disposables);
  addBox(group, 0.06, 0.72, 0.65, 3.58, 0.36, 2.2, trimMat, disposables);
  addBox(group, 0.06, 0.72, 0.65, 4.82, 0.36, 2.2, trimMat, disposables);
  addBox(group, 0.32, 0.03, 0.24, 4.15, 0.78, 2.18, paperMat, disposables);
  colliders.push({ minX: 3.4, maxX: 4.98, minZ: 1.72, maxZ: 2.68 });

  // Chaise devant le bureau de Karim
  addBox(group, 0.44, 0.05, 0.44, 3.85, 0.45, 1.35, woodMat, disposables);
  addBox(group, 0.44, 0.44, 0.05, 3.85, 0.68, 1.15, woodMat, disposables);

  // Éclairage intérieur optimisé
  const hemi = new THREE.HemisphereLight(0xd2d9e8, 0x564638, 0.95);
  const salonLamp = new THREE.PointLight(0xffc37d, 2.2, 13, 1.4);
  salonLamp.position.set(-2.4, 2.35, -0.8);
  const roomLamp = new THREE.PointLight(0xffd092, 1.8, 10, 1.4);
  roomLamp.position.set(3.2, 2.35, 0.4);
  group.add(hemi, salonLamp, roomLamp);

  return {
    group,
    bounds: { minX: -4.85, maxX: 4.85, minZ: -3.85, maxZ: 3.85 },
    colliders,
    seats: [
      { id: 'apt-sofa', label: 'S’asseoir sur le canapé', x: -2.2, z: -1.9, ry: 0 },
      { id: 'apt-desk-chair', label: 'S’asseoir au bureau de Karim', x: 3.85, z: 1.35, ry: 0 },
    ],
    props: [
      { id: 'apt-bills', label: 'Examiner le courrier et les factures', x: -1.95, z: 0.3, maxDist: 2.3 },
      { id: 'apt-note', label: 'Lire le mot sur le comptoir', x: -0.15, z: -3.4, maxDist: 2.2 },
      { id: 'apt-desk', label: 'Regarder le bureau de Karim', x: 4.15, z: 2.15, maxDist: 2.3 },
      { id: 'apt-exit', label: 'Sortir dans le quartier', x: -3.4, z: 3.85, maxDist: 2.2 },
    ],
    spawn: { x: -3.4, z: 3.2, yaw: 0 },
    exitDoor: { x: -3.4, z: 3.9 },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export function buildClassroomInterior(): BuiltInterior {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const colliders: Aabb2D[] = [];

  const floorTex = makeLinoleumTexture();
  const boardTex = makeBlackboardTexture();
  const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xdedbd2 });
  const boardMat = new THREE.MeshLambertMaterial({ map: boardTex });
  const woodMat = new THREE.MeshLambertMaterial({ color: 0xa47c51 });
  const metalMat = new THREE.MeshLambertMaterial({ color: 0x3b4248 });
  const paperMat = new THREE.MeshLambertMaterial({ color: 0xf4f0e6 });
  const windowMat = new THREE.MeshBasicMaterial({ color: 0x2b4166 });
  const lightStripMat = new THREE.MeshBasicMaterial({ color: 0xffe8c2 });

  disposables.push(
    floorTex,
    boardTex,
    floorMat,
    wallMat,
    boardMat,
    woodMat,
    metalMat,
    paperMat,
    windowMat,
    lightStripMat,
  );

  const W = 10.4;
  const D = 8.8;
  const H = 3.1;

  addBox(group, W, 0.14, D, 0, -0.07, 0, floorMat, disposables);
  addBox(group, W, 0.12, D, 0, H + 0.06, 0, wallMat, disposables);

  addBox(group, W, H, 0.2, 0, H / 2, -4.4, wallMat, disposables);
  addBox(group, W, H, 0.2, 0, H / 2, 4.4, wallMat, disposables);
  addBox(group, 0.2, H, D, -5.2, H / 2, 0, wallMat, disposables);
  addBox(group, 0.2, H, D, 5.2, H / 2, 0, wallMat, disposables);

  // Tableau vert texturé
  addBox(group, 4.6, 1.45, 0.06, 0, 1.68, -4.27, boardMat, disposables);
  addBox(group, 4.7, 0.08, 0.12, 0, 0.94, -4.22, metalMat, disposables);

  // Fenêtres donnant sur le crépuscule
  addBox(group, 0.08, 1.7, 2.8, -5.08, 1.65, -1.8, windowMat, disposables);
  addBox(group, 0.08, 1.7, 2.8, -5.08, 1.65, 1.8, windowMat, disposables);

  // Porte vers le lycée/quartier
  addBox(group, 0.1, 2.2, 1.15, 5.06, 1.1, 3.1, woodMat, disposables);
  addBox(group, 0.08, 2.28, 1.28, 5.1, 1.14, 3.1, metalMat, disposables);

  // Bureau professoral + chaise (tournée vers les élèves +Z!)
  addBox(group, 1.8, 0.06, 0.85, -1.4, 0.76, -2.7, woodMat, disposables);
  addBox(group, 0.07, 0.74, 0.75, -2.22, 0.37, -2.7, metalMat, disposables);
  addBox(group, 0.07, 0.74, 0.75, -0.58, 0.37, -2.7, metalMat, disposables);
  addBox(group, 0.32, 0.09, 0.24, -1.75, 0.83, -2.65, paperMat, disposables);
  addBox(group, 0.28, 0.04, 0.22, -1.05, 0.81, -2.72, paperMat, disposables);
  // Chaise professorale
  addBox(group, 0.46, 0.05, 0.46, -1.4, 0.45, -3.45, metalMat, disposables);
  addBox(group, 0.46, 0.45, 0.05, -1.4, 0.68, -3.66, metalMat, disposables);
  colliders.push({ minX: -2.42, maxX: -0.38, minZ: -3.22, maxZ: -2.18 });

  // 6 tables élèves en 2 rangées + chaises
  const rowZ = [-0.5, 1.55];
  const colX = [-2.5, 0, 2.5];
  for (const rz of rowZ) {
    for (const cx of colX) {
      addBox(group, 1.3, 0.05, 0.62, cx, 0.74, rz, woodMat, disposables);
      addBox(group, 0.05, 0.72, 0.55, cx - 0.58, 0.36, rz, metalMat, disposables);
      addBox(group, 0.05, 0.72, 0.55, cx + 0.58, 0.36, rz, metalMat, disposables);
      addBox(group, 0.42, 0.04, 0.42, cx, 0.44, rz + 0.58, woodMat, disposables);
      colliders.push({ minX: cx - 0.75, maxX: cx + 0.75, minZ: rz - 0.36, maxZ: rz + 0.36 });
    }
  }

  addBox(group, 2.2, 0.08, 0.32, -2.0, H - 0.05, -0.8, lightStripMat, disposables);
  addBox(group, 2.2, 0.08, 0.32, 2.0, H - 0.05, 1.0, lightStripMat, disposables);

  const hemi = new THREE.HemisphereLight(0xdbe3f2, 0x5c5c55, 1.05);
  const deskLight = new THREE.PointLight(0xffdfb0, 2.1, 13, 1.4);
  deskLight.position.set(-1.4, 2.6, -2.2);
  const roomLight = new THREE.PointLight(0xffe7c4, 1.7, 13, 1.4);
  roomLight.position.set(1.8, 2.6, 1.0);
  group.add(hemi, deskLight, roomLight);

  return {
    group,
    bounds: { minX: -4.85, maxX: 4.85, minZ: -4.05, maxZ: 4.05 },
    colliders,
    seats: [
      // ry: 0 => pose.yaw = Math.PI => face +Z vers les tables élèves !
      { id: 'class-teacher-chair', label: 'S’asseoir au bureau professoral', x: -1.4, z: -3.45, ry: 0 },
      // ry: Math.PI => pose.yaw = 2*PI => face -Z vers le tableau !
      { id: 'class-student-chair', label: 'S’asseoir à une table d’élève', x: 0, z: 0.38, ry: Math.PI },
    ],
    props: [
      { id: 'class-copies', label: 'Corriger le paquet de copies (2nde 4)', x: -1.75, z: -2.65, maxDist: 2.3 },
      { id: 'class-dossier', label: 'Consulter le dossier d’orientation de Karim', x: -1.05, z: -2.72, maxDist: 2.3 },
      { id: 'class-board', label: 'Relire le plan de séance au tableau', x: 0, z: -4.0, maxDist: 2.5 },
      { id: 'class-exit', label: 'Sortir vers le parc et le quartier', x: 4.9, z: 3.1, maxDist: 2.3 },
    ],
    spawn: { x: -1.4, z: -3.45, yaw: Math.PI },
    exitDoor: { x: 4.9, z: 3.1 },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}


/**
 * Logement distinct de Claire, au 5 rue du Val Vert.
 * Il ne réutilise ni la géométrie ni les interactions de l'appartement Benali.
 */
export function buildClaireHomeInterior(): BuiltInterior {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const colliders: Aabb2D[] = [];

  const floorTex = makeWoodFloorTexture();
  const rugTex = makeRugTexture();
  const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xd8d9d0 });
  const trimMat = new THREE.MeshLambertMaterial({ color: 0x46433e });
  const sageMat = new THREE.MeshLambertMaterial({ color: 0x788b78 });
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x876b50 });
  const paleWoodMat = new THREE.MeshLambertMaterial({ color: 0xb69b78 });
  const paperMat = new THREE.MeshLambertMaterial({ color: 0xf2eee4 });
  const fabricMat = new THREE.MeshLambertMaterial({ color: 0x6a6674 });
  const curtainMat = new THREE.MeshLambertMaterial({ color: 0xaaa19a });
  const windowMat = new THREE.MeshBasicMaterial({ color: 0x293d5d });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffdfb1 });
  const rugMat = new THREE.MeshLambertMaterial({ map: rugTex });

  disposables.push(
    floorTex,
    rugTex,
    floorMat,
    wallMat,
    trimMat,
    sageMat,
    woodMat,
    paleWoodMat,
    paperMat,
    fabricMat,
    curtainMat,
    windowMat,
    lampMat,
    rugMat,
  );

  const W = 10.4;
  const D = 8.4;
  const H = 2.85;
  addBox(group, W, 0.14, D, 0, -0.07, 0, floorMat, disposables);
  addBox(group, W, 0.12, D, 0, H + 0.06, 0, wallMat, disposables);
  addBox(group, W, H, 0.2, 0, H / 2, -4.2, wallMat, disposables);
  addBox(group, W, H, 0.2, 0, H / 2, 4.2, wallMat, disposables);
  addBox(group, 0.2, H, D, -5.2, H / 2, 0, wallMat, disposables);
  addBox(group, 0.2, H, D, 5.2, H / 2, 0, wallMat, disposables);

  // Entrée et petit vestibule séparé du séjour.
  addBox(group, 1.18, 2.2, 0.1, 4.96, 1.1, 3.05, woodMat, disposables);
  addBox(group, 1.3, 2.28, 0.08, 5.02, 1.14, 3.05, trimMat, disposables);
  addBox(group, 0.12, H, 2.5, 2.9, H / 2, 2.95, wallMat, disposables);
  addBox(group, 0.12, 1.05, 1.45, 2.9, 2.32, 1.05, wallMat, disposables);
  colliders.push({ minX: 2.72, maxX: 3.08, minZ: 1.7, maxZ: 4.2 });

  // Fenêtre, voilages et bibliothèque côté séjour.
  addBox(group, 2.45, 1.45, 0.08, -1.65, 1.58, -4.08, windowMat, disposables);
  addBox(group, 0.28, 1.85, 0.12, -2.95, 1.5, -4.01, curtainMat, disposables);
  addBox(group, 0.28, 1.85, 0.12, -0.35, 1.5, -4.01, curtainMat, disposables);

  addBox(group, 1.65, 2.05, 0.38, 4.25, 1.03, -2.95, sageMat, disposables);
  for (const y of [0.55, 1.12, 1.68]) {
    addBox(group, 1.52, 0.06, 0.42, 4.25, y, -2.72, paleWoodMat, disposables);
  }
  for (let i = 0; i < 9; i++) {
    const x = 3.62 + (i % 5) * 0.28;
    const y = 0.83 + Math.floor(i / 5) * 0.57;
    const h = 0.38 + (i % 3) * 0.06;
    addBox(group, 0.19, h, 0.17, x, y, -2.92, i % 2 ? fabricMat : woodMat, disposables);
  }
  colliders.push({ minX: 3.32, maxX: 5.05, minZ: -3.2, maxZ: -2.48 });

  // Canapé et tapis du séjour.
  addBox(group, 3.2, 0.02, 2.25, -2.35, 0.01, -0.6, rugMat, disposables);
  addBox(group, 2.35, 0.42, 0.92, -2.25, 0.22, -1.72, fabricMat, disposables);
  addBox(group, 2.35, 0.45, 0.2, -2.25, 0.62, -2.08, fabricMat, disposables);
  addBox(group, 0.18, 0.55, 0.92, -3.34, 0.34, -1.72, fabricMat, disposables);
  addBox(group, 0.18, 0.55, 0.92, -1.16, 0.34, -1.72, fabricMat, disposables);
  colliders.push({ minX: -3.55, maxX: -0.95, minZ: -2.2, maxZ: -1.2 });

  // Table basse et tasse.
  addBox(group, 1.35, 0.06, 0.78, -2.15, 0.42, 0.05, paleWoodMat, disposables);
  addBox(group, 0.07, 0.4, 0.07, -2.72, 0.2, -0.22, woodMat, disposables);
  addBox(group, 0.07, 0.4, 0.07, -1.58, 0.2, -0.22, woodMat, disposables);
  addBox(group, 0.07, 0.4, 0.07, -2.72, 0.2, 0.32, woodMat, disposables);
  addBox(group, 0.07, 0.4, 0.07, -1.58, 0.2, 0.32, woodMat, disposables);
  colliders.push({ minX: -2.92, maxX: -1.38, minZ: -0.42, maxZ: 0.52 });

  // Bureau de travail de Claire : copies, livres et lampe.
  addBox(group, 1.85, 0.07, 0.82, -0.15, 0.76, 2.78, paleWoodMat, disposables);
  addBox(group, 0.08, 0.72, 0.72, -0.98, 0.36, 2.78, woodMat, disposables);
  addBox(group, 0.08, 0.72, 0.72, 0.68, 0.36, 2.78, woodMat, disposables);
  addBox(group, 0.42, 0.025, 0.3, -0.42, 0.81, 2.7, paperMat, disposables);
  addBox(group, 0.37, 0.025, 0.28, 0.06, 0.84, 2.74, paperMat, disposables);
  addBox(group, 0.28, 0.025, 0.22, -0.1, 0.87, 2.8, sageMat, disposables);
  addBox(group, 0.08, 1.35, 0.08, 0.95, 0.68, 2.4, trimMat, disposables);
  addBox(group, 0.38, 0.18, 0.38, 0.95, 1.39, 2.4, lampMat, disposables);
  colliders.push({ minX: -1.2, maxX: 0.85, minZ: 2.32, maxZ: 3.23 });

  // Petite chambre indépendante, séparée par une cloison.
  addBox(group, 0.14, H, 3.25, -4.05, H / 2, 2.55, wallMat, disposables);
  addBox(group, 0.14, 0.85, 1.45, -4.05, 2.42, -0.15, wallMat, disposables);
  colliders.push({ minX: -4.23, maxX: -3.87, minZ: -4.2, maxZ: 0.85 });
  addBox(group, 2.45, 0.3, 1.72, -2.42, 0.3, 2.95, fabricMat, disposables);
  addBox(group, 2.45, 0.64, 0.22, -2.42, 0.68, 3.68, fabricMat, disposables);
  addBox(group, 2.55, 0.08, 1.82, -2.42, 0.49, 2.96, paperMat, disposables);
  colliders.push({ minX: -3.78, maxX: -1.05, minZ: 2.05, maxZ: 3.88 });

  // Éclairage feutré et végétal décoratif.
  addBox(group, 0.07, 1.65, 0.07, 1.65, 0.82, -1.0, trimMat, disposables);
  addBox(group, 0.34, 0.26, 0.34, 1.65, 1.72, -1.0, lampMat, disposables);
  const hemi = new THREE.HemisphereLight(0xdce5df, 0x554b47, 0.98);
  const deskLight = new THREE.PointLight(0xffdcae, 1.7, 10, 1.4);
  deskLight.position.set(-0.15, 2.35, 2.6);
  const livingLight = new THREE.PointLight(0xffd3a0, 1.45, 12, 1.4);
  livingLight.position.set(-2.2, 2.25, -0.8);
  group.add(hemi, deskLight, livingLight);

  return {
    group,
    bounds: { minX: -4.85, maxX: 4.85, minZ: -3.85, maxZ: 3.85 },
    colliders,
    seats: [
      { id: 'claire-home-sofa', label: 'S’asseoir dans le séjour', x: -2.25, z: -1.0, ry: 0 },
      { id: 'claire-home-desk-chair', label: 'S’asseoir au bureau de Claire', x: -0.15, z: 1.75, ry: Math.PI },
    ],
    props: [
      { id: 'claire-home-grades', label: 'Ranger les copies du lycée Gabriel Fauré', x: -0.25, z: 2.7, maxDist: 2.2 },
      { id: 'claire-home-books', label: 'Consulter la bibliothèque de Claire', x: 4.05, z: -2.6, maxDist: 2.4 },
      { id: 'claire-home-exit', label: 'Sortir au 5 rue du Val Vert', x: 4.75, z: 3.05, maxDist: 2.2 },
    ],
    spawn: { x: 3.55, z: 3.05, yaw: Math.PI / 2 },
    exitDoor: { x: 4.75, z: 3.05 },
    dispose: () => {
      disposables.forEach((disposable) => disposable.dispose());
    },
  };
}
