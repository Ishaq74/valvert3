import * as THREE from 'three';

export interface GroundSynthesisInput {
  km: number;
  rr: number;
  blockedMask: Uint8Array;
  buildingCoords: Float32Array;
  treeCoords: Array<{ x: number; z: number; kind: number }>;
  benches: Array<{ x: number; z: number; ry: number }>;
  waypoints: Array<[number, number]>;
  adj: number[][];
  startPos: { x: number; z: number };
  aptDoor: { x: number; z: number; exitX: number; exitZ: number };
  schoolDoor: { x: number; z: number; exitX: number; exitZ: number };
  getHeight: (x: number, z: number) => number;
  worldHalf?: number;
}

export interface SynthesizedGround {
  groundTexture: THREE.CanvasTexture;
  minimapCanvas: HTMLCanvasElement;
}

function hash2d(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function pointInTriXZ(
  px: number,
  pz: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
): boolean {
  const d1 = (px - x1) * (z0 - z1) - (x0 - x1) * (pz - z1);
  const d2 = (px - x2) * (z1 - z2) - (x1 - x2) * (pz - z2);
  const d3 = (px - x0) * (z2 - z0) - (x2 - x0) * (pz - z0);
  return !(((d1 < 0) || (d2 < 0) || (d3 < 0)) && ((d1 > 0) || (d2 > 0) || (d3 > 0)));
}

/**
 * Synthétise la carte détaillée de Seynod & du Parc du Val Vert à partir du relevé.
 * 1536 px sur 1,29 km donnent ~0,84 m/px, avant le micro-détail GPU.
 */
export function synthesizeSeynodGround(input: GroundSynthesisInput): SynthesizedGround {
  const SIZE = 1536;
  const WORLD_HALF = input.worldHalf ?? 80 * input.km; // 224 m par défaut
  const WORLD_SPAN = WORLD_HALF * 2; // 448 m
  const RR = input.rr; // 320 (1,4 m / cellule)
  const mask = input.blockedMask;

  const toCanvasX = (wx: number) => ((wx + WORLD_HALF) / WORLD_SPAN) * SIZE;
  const toCanvasY = (wz: number) => ((wz + WORLD_HALF) / WORLD_SPAN) * SIZE;

  // 1. Rasterisation EXACTE des empreintes de toitures sur la grille RR x RR
  const bldgGrid = new Uint8Array(RR * RR);
  const bCount = (input.buildingCoords.length / 9) | 0;
  for (let t = 0; t < bCount; t++) {
    const base = t * 9;
    const x0 = input.buildingCoords[base];
    const y0 = input.buildingCoords[base + 1];
    const z0 = input.buildingCoords[base + 2];
    const x1 = input.buildingCoords[base + 3];
    const y1 = input.buildingCoords[base + 4];
    const z1 = input.buildingCoords[base + 5];
    const x2 = input.buildingCoords[base + 6];
    const y2 = input.buildingCoords[base + 7];
    const z2 = input.buildingCoords[base + 8];

    const ux = x1 - x0;
    const uy = y1 - y0;
    const uz = z1 - z0;
    const vx = x2 - x0;
    const vy = y2 - y0;
    const vz = z2 - z0;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    if (Math.abs(ny / len) <= 0.32) continue;

    const minX = Math.max(0, Math.floor(((Math.min(x0, x1, x2) + WORLD_HALF) / WORLD_SPAN) * RR));
    const maxX = Math.min(RR - 1, Math.ceil(((Math.max(x0, x1, x2) + WORLD_HALF) / WORLD_SPAN) * RR));
    const minZ = Math.max(0, Math.floor(((Math.min(z0, z1, z2) + WORLD_HALF) / WORLD_SPAN) * RR));
    const maxZ = Math.min(RR - 1, Math.ceil(((Math.max(z0, z1, z2) + WORLD_HALF) / WORLD_SPAN) * RR));

    for (let j = minZ; j <= maxZ; j++) {
      const wz = ((j + 0.5) / RR) * WORLD_SPAN - WORLD_HALF;
      for (let i = minX; i <= maxX; i++) {
        const wx = ((i + 0.5) / RR) * WORLD_SPAN - WORLD_HALF;
        if (pointInTriXZ(wx, wz, x0, z0, x1, z1, x2, z2)) {
          bldgGrid[j * RR + i] = 1;
        }
      }
    }
  }

  // Dilatation d'1 cellule autour des toitures pour filtrer l'aliasing des murs dans BL
  const bldgNear = new Uint8Array(RR * RR);
  for (let j = 0; j < RR; j++) {
    for (let i = 0; i < RR; i++) {
      const idx = j * RR + i;
      if (bldgGrid[idx]) {
        bldgNear[idx] = 1;
        if (i > 0) bldgNear[idx - 1] = 1;
        if (i < RR - 1) bldgNear[idx + 1] = 1;
        if (j > 0) bldgNear[idx - RR] = 1;
        if (j < RR - 1) bldgNear[idx + RR] = 1;
      }
    }
  }

  // 2. Détection des plans et cours d'eau réels (composantes connexes BL && !bldgNear en zone basse)
  // On ignore le cadre périphérique de 2 cellules (i/j < 2 ou >= RR - 2) pour ne pas fusionner des haies au bord.
  const waterGrid = new Uint8Array(RR * RR);
  const visited = new Uint8Array(RR * RR);
  const queue = new Int32Array(RR * RR);

  for (let j = 2; j < RR - 2; j++) {
    for (let i = 2; i < RR - 2; i++) {
      const startIdx = j * RR + i;
      if (mask[startIdx] !== 1 || bldgNear[startIdx] === 1 || visited[startIdx] === 1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;
      let sumH = 0;
      let minZCell = j;

      while (head < tail) {
        const c = queue[head++];
        const ci = c % RR;
        const cj = (c / RR) | 0;
        const wx = ((ci + 0.5) / RR) * WORLD_SPAN - WORLD_HALF;
        const wz = ((cj + 0.5) / RR) * WORLD_SPAN - WORLD_HALF;
        sumH += input.getHeight(wx, wz);
        if (cj < minZCell) minZCell = cj;

        if (ci > 2 && mask[c - 1] === 1 && bldgNear[c - 1] === 0 && visited[c - 1] === 0) {
          visited[c - 1] = 1;
          queue[tail++] = c - 1;
        }
        if (ci < RR - 3 && mask[c + 1] === 1 && bldgNear[c + 1] === 0 && visited[c + 1] === 0) {
          visited[c + 1] = 1;
          queue[tail++] = c + 1;
        }
        if (cj > 2 && mask[c - RR] === 1 && bldgNear[c - RR] === 0 && visited[c - RR] === 0) {
          visited[c - RR] = 1;
          queue[tail++] = c - RR;
        }
        if (cj < RR - 3 && mask[c + RR] === 1 && bldgNear[c + RR] === 0 && visited[c + RR] === 0) {
          visited[c + RR] = 1;
          queue[tail++] = c + RR;
        }
      }

      const avgH = sumH / tail;
      // Le Thiou et les bassins nord/ouest se trouvent à basse altitude (< 4,2 m) avec une vraie surface (>= 80 cellules)
      if (tail >= 80 && avgH < 4.2 && minZCell < 235) {
        for (let k = 0; k < tail; k++) {
          waterGrid[queue[k]] = 1;
        }
      }
    }
  }

  // Prolonge l'eau sur les 2 pixels du cadre nord s'ils touchent directement l'eau détectée
  for (let i = 0; i < RR; i++) {
    if (waterGrid[2 * RR + i]) {
      waterGrid[i] = 1;
      waterGrid[RR + i] = 1;
    }
  }

  // 3. Grille des arbres et distances exactes (bâtiments, arbres, eau) sur RR x RR
  const treeGrid = new Uint8Array(RR * RR);
  for (const tr of input.treeCoords) {
    const gx = Math.floor(((tr.x + WORLD_HALF) / WORLD_SPAN) * RR);
    const gy = Math.floor(((tr.z + WORLD_HALF) / WORLD_SPAN) * RR);
    if (gx >= 0 && gx < RR && gy >= 0 && gy < RR) {
      treeGrid[gy * RR + gx] = 1;
    }
  }

  const distBldg = new Uint8Array(RR * RR);
  const distTree = new Uint8Array(RR * RR);
  const distWater = new Uint8Array(RR * RR);
  distBldg.fill(255);
  distTree.fill(255);
  distWater.fill(255);

  for (let i = 0; i < RR * RR; i++) {
    if (bldgGrid[i]) distBldg[i] = 0;
    if (treeGrid[i]) distTree[i] = 0;
    if (waterGrid[i]) distWater[i] = 0;
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < RR - 1; y++) {
      for (let x = 1; x < RR - 1; x++) {
        const idx = y * RR + x;
        distBldg[idx] = Math.min(distBldg[idx], distBldg[idx - 1] + 1, distBldg[idx - RR] + 1);
        distTree[idx] = Math.min(distTree[idx], distTree[idx - 1] + 1, distTree[idx - RR] + 1);
        distWater[idx] = Math.min(distWater[idx], distWater[idx - 1] + 1, distWater[idx - RR] + 1);
      }
    }
    for (let y = RR - 2; y >= 1; y--) {
      for (let x = RR - 2; x >= 1; x--) {
        const idx = y * RR + x;
        distBldg[idx] = Math.min(distBldg[idx], distBldg[idx + 1] + 1, distBldg[idx + RR] + 1);
        distTree[idx] = Math.min(distTree[idx], distTree[idx + 1] + 1, distTree[idx + RR] + 1);
        distWater[idx] = Math.min(distWater[idx], distWater[idx + 1] + 1, distWater[idx + RR] + 1);
      }
    }
  }

  // 4. Synthèse de la texture haute résolution, avec bruit à plusieurs échelles.
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(SIZE, SIZE);
  const data = imgData.data;

  // Le heightmap physique est bien plus grossier que la texture : on échantillonne
  // les pentes une fois par bloc de 2×2 texels au lieu de refaire 3 hauteurs par pixel.
  const HEIGHT_RES = SIZE / 2;
  const sampledHeight = new Float32Array(HEIGHT_RES * HEIGHT_RES);
  const sampledSlope = new Float32Array(HEIGHT_RES * HEIGHT_RES);
  const sampledShade = new Float32Array(HEIGHT_RES * HEIGHT_RES);
  const sampledLowNoise = new Float32Array(HEIGHT_RES * HEIGHT_RES);
  const sampledMidNoise = new Float32Array(HEIGHT_RES * HEIGHT_RES);
  for (let sy = 0; sy < HEIGHT_RES; sy++) {
    const wz = ((sy + 0.5) / HEIGHT_RES) * WORLD_SPAN - WORLD_HALF;
    for (let sx = 0; sx < HEIGHT_RES; sx++) {
      const wx = ((sx + 0.5) / HEIGHT_RES) * WORLD_SPAN - WORLD_HALF;
      const hC = input.getHeight(wx, wz);
      const hR = input.getHeight(wx + 2.4, wz);
      const hD = input.getHeight(wx, wz + 2.4);
      const at = sy * HEIGHT_RES + sx;
      sampledHeight[at] = hC;
      sampledSlope[at] = Math.abs(hC - hR) + Math.abs(hC - hD);
      sampledShade[at] = 1.0 + Math.max(-0.11, Math.min(0.11, (hC - hR) * 0.065 + (hC - hD) * 0.065));
      sampledLowNoise[at] = valueNoise(wx * 0.04, wz * 0.04);
      sampledMidNoise[at] = valueNoise(wx * 0.19 + 17.3, wz * 0.19 - 9.1);
    }
  }

  for (let py = 0; py < SIZE; py++) {
    const wz = (py / SIZE) * WORLD_SPAN - WORLD_HALF;
    const gy = Math.min(RR - 1, Math.max(0, Math.floor((py / SIZE) * RR)));

    for (let px = 0; px < SIZE; px++) {
      const wx = (px / SIZE) * WORLD_SPAN - WORLD_HALF;
      const gx = Math.min(RR - 1, Math.max(0, Math.floor((px / SIZE) * RR)));

      const idx = gy * RR + gx;
      const isBldg = bldgGrid[idx] === 1;
      const isWater = waterGrid[idx] === 1;
      const db = distBldg[idx];
      const dt = distTree[idx];
      const dw = distWater[idx];
      const blocked = mask[idx] === 1;

      const heightAt =
        Math.min(HEIGHT_RES - 1, Math.floor((py / SIZE) * HEIGHT_RES)) * HEIGHT_RES +
        Math.min(HEIGHT_RES - 1, Math.floor((px / SIZE) * HEIGHT_RES));
      const nLow = sampledLowNoise[heightAt];
      const nMid = sampledMidNoise[heightAt];
      const nFine = hash2d(px, py);
      const hC = sampledHeight[heightAt];
      const slopeMag = sampledSlope[heightAt];
      const slopeShade = isWater ? 1.0 : sampledShade[heightAt];

      let r: number;
      let g: number;
      let b: number;

      if (isWater) {
        // Rivière / bassin du Thiou (#4684be du relevé original avec profondeur)
        const depth = Math.min(1, (dw === 0 ? 0.35 : 0) + (nLow * 0.45 + nMid * 0.25));
        r = 60 + (1 - depth) * 24 + (nFine - 0.5) * 4;
        g = 118 + (1 - depth) * 28 + (nFine - 0.5) * 5;
        b = 176 + (1 - depth) * 22 + (nFine - 0.5) * 6;
      } else if (dw === 1 && !isBldg) {
        // Berge naturelle / gravier humide le long de l'eau
        const grain = (nFine - 0.5) * 10 + (nMid - 0.5) * 12;
        r = 148 + grain;
        g = 146 + grain;
        b = 128 + grain;
      } else if (isBldg) {
        // Sous les bâtiments cuits : sol herbeux tassé, pas une dalle marron
        // (les emprises sans géométrie réelle ne doivent pas ressembler à des immeubles).
        const grain = (nFine - 0.5) * 10 + (nMid - 0.5) * 8;
        r = 112 + grain;
        g = 118 + grain;
        b = 104 + grain;
      } else if (db === 1) {
        // Trottoir / pied d'immeuble étroit (1,4 m autour des bâtiments)
        const grain = (nFine - 0.5) * 10 + (nMid - 0.5) * 8;
        r = 186 + grain;
        g = 181 + grain;
        b = 169 + grain;
      } else if (
        !blocked &&
        db >= 2 &&
        db <= 4 &&
        dt >= 3 &&
        dw >= 3 &&
        slopeMag < 0.42 &&
        (hC < 9.5 || nLow > 0.46)
      ) {
        // Voiries urbaines étroites (#424248 du relevé) longeant les îlots plats hors boisement
        const grain = (nFine - 0.5) * 9 + (nMid - 0.5) * 8;
        r = 72 + grain;
        g = 73 + grain;
        b = 79 + grain;
      } else if (dt <= 2) {
        // Sous-bois du Bois du Val Vert (#367040 / #629e56)
        const mix = nLow * 0.65 + nMid * 0.35;
        r = 56 + mix * 34 + (nFine - 0.5) * 8;
        g = 108 + mix * 40 + (nFine - 0.5) * 10;
        b = 62 + mix * 22 + (nFine - 0.5) * 7;
      } else if (blocked && !bldgNear[idx]) {
        // Haies, talus et murets boisés
        const mix = nLow * 0.6 + nMid * 0.4;
        r = 68 + mix * 26;
        g = 112 + mix * 30;
        b = 64 + mix * 18;
      } else {
        // Transition douce entre prairie de plaine et pelouses du parc : plus de damier.
        const mix = nLow * 0.6 + nMid * 0.4;
        const plainR = 144 + mix * 28;
        const plainG = 160 + mix * 22;
        const plainB = 122 + mix * 24;
        const parkR = 104 + mix * 32;
        const parkG = 158 + mix * 32;
        const parkB = 88 + mix * 22;
        const t = Math.max(0, Math.min(1, (hC - 7.2 + nLow * 1.6) / 1.6));
        r = plainR + (parkR - plainR) * t + (nFine - 0.5) * 8;
        g = plainG + (parkG - plainG) * t + (nFine - 0.5) * 10;
        b = plainB + (parkB - plainB) * t + (nFine - 0.5) * 8;
      }

      const off = (py * SIZE + px) * 4;
      data[off] = Math.max(0, Math.min(255, r * slopeShade));
      data[off + 1] = Math.max(0, Math.min(255, g * slopeShade));
      data[off + 2] = Math.max(0, Math.min(255, b * slopeShade));
      data[off + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // 5. Cheminements stabilisés réels du relevé (uniquement les arêtes adj vérifiées sans collision)
  const drawNaturalPath = (x1: number, z1: number, x2: number, z2: number, widthMeters: number) => {
    const px1 = toCanvasX(x1);
    const py1 = toCanvasY(z1);
    const px2 = toCanvasX(x2);
    const py2 = toCanvasY(z2);
    const wPx = (widthMeters / WORLD_SPAN) * SIZE;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(130, 128, 102, 0.35)';
    ctx.lineWidth = wPx + 3;
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();

    ctx.strokeStyle = '#beb8aa';
    ctx.lineWidth = wPx;
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();
  };

  for (let i = 0; i < input.waypoints.length; i++) {
    const a = input.waypoints[i];
    const neighbors = input.adj[i] || [];
    for (const j of neighbors) {
      if (j > i && input.waypoints[j]) {
        const b = input.waypoints[j];
        drawNaturalPath(a[0], a[1], b[0], b[1], 2.8);
      }
    }
  }

  // Petits seuils d'entrée discrets devant la porte de l'immeuble et du lycée
  drawNaturalPath(input.aptDoor.x, input.aptDoor.z, input.aptDoor.exitX, input.aptDoor.exitZ, 2.4);
  drawNaturalPath(input.schoolDoor.x, input.schoolDoor.z, input.schoolDoor.exitX, input.schoolDoor.exitZ, 3.0);

  const groundTexture = new THREE.CanvasTexture(canvas);
  groundTexture.colorSpace = THREE.SRGBColorSpace;
  groundTexture.anisotropy = 4;
  groundTexture.needsUpdate = true;

  return {
    groundTexture,
    minimapCanvas: canvas,
  };
}

export interface SeasonUniforms {
  uSnowFactor: { value: number };
  uSpringLush: { value: number };
  uSummerWarm: { value: number };
}

/**
 * Micro-détail procédural monde (herbe, gravier, eau, enrobé) + adaptation saisonnière instantanée.
 */
export function attachTerrainMicroDetail(material: THREE.MeshLambertMaterial, seasonUniforms: SeasonUniforms): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowFactor = seasonUniforms.uSnowFactor;
    shader.uniforms.uSpringLush = seasonUniforms.uSpringLush;
    shader.uniforms.uSummerWarm = seasonUniforms.uSummerWarm;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowFactor;
        uniform float uSpringLush;
        uniform float uSummerWarm;
        varying vec3 vTerrainWorldPos;
        float vvHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vvNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = vvHash(i);
          float b = vvHash(i + vec2(1.0, 0.0));
          float c = vvHash(i + vec2(0.0, 1.0));
          float d = vvHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 wp = vTerrainWorldPos.xz;
        float camDist = length(vViewPosition);
        float detailFade = 1.0 - smoothstep(10.0, 42.0, camDist);
        float g1 = detailFade > 0.01 || uSnowFactor > 0.01
          ? vvNoise(wp * 2.4) * 0.52 + vvNoise(wp * 8.0) * 0.33 + vvHash(floor(wp * 22.0)) * 0.15
          : 0.5;
        float waterMask = clamp((diffuseColor.b - max(diffuseColor.r * 1.25, diffuseColor.g * 1.08)) * 6.0, 0.0, 1.0);
        float greenMask = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b) * 0.92) * 7.5, 0.0, 1.0) * (1.0 - waterMask);
        float roadMask = (1.0 - smoothstep(0.32, 0.44, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)))) * (1.0 - waterMask);

        if (uSpringLush > 0.01 || uSummerWarm > 0.01 || uSnowFactor > 0.01) {
          if (uSpringLush > 0.01) {
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.94, 1.12, 0.90), greenMask * uSpringLush * 0.55);
          }
          if (uSummerWarm > 0.01) {
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 1.04, 0.85), greenMask * uSummerWarm * 0.55);
          }
          if (uSnowFactor > 0.01) {
            float snowCover = clamp((1.0 - roadMask * 0.9) * (1.0 - waterMask) * (0.78 + g1 * 0.22), 0.0, 1.0) * uSnowFactor;
            vec3 snowCol = vec3(0.83, 0.89, 0.95) * (0.95 + g1 * 0.07);
            diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowCover);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.80, 0.86), roadMask * uSnowFactor * 0.55);
          }
        }

        if (detailFade > 0.01) {
          float grain = (g1 - 0.5) * 0.18 + (vvNoise(wp * 18.0) - 0.5) * 0.07;
          float surfaceMask = mix(0.72, 1.0, greenMask) * (1.0 - waterMask * 0.88) * (1.0 - roadMask * 0.3);
          diffuseColor.rgb = clamp(diffuseColor.rgb * (1.0 + grain * detailFade * surfaceMask), 0.0, 1.0);
        }`,
      );
  };
}

export function attachRoofSeasonShader(material: THREE.MeshLambertMaterial, seasonUniforms: SeasonUniforms): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowFactor = seasonUniforms.uSnowFactor;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowFactor;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (uSnowFactor > 0.01) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.95), uSnowFactor * 0.72);
        }`,
      );
  };
}
