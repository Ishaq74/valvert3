import * as THREE from 'three';
import type { SeasonId } from '../types/game';

export interface SkyAtmosphereOutput {
  sunDir: THREE.Vector3;
  sunElevation: number;
  dayFactor: number;
  nightLampFactor: number;
  horizonColor: THREE.Color;
  sunColor: THREE.Color;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  sunIntensity: number;
  fogDensity: number;
}

export interface SkySystem {
  group: THREE.Group;
  update: (hour: number, season: SeasonId, playerX: number, playerZ: number) => SkyAtmosphereOutput;
  dispose: () => void;
}

const SEASON_SOLAR: Record<
  SeasonId,
  { sunrise: number; sunset: number; maxElev: number; haze: number; snowRidge: number }
> = {
  spring: { sunrise: 6.5, sunset: 20.3, maxElev: 0.72, haze: 0.0019, snowRidge: 0.25 },
  summer: { sunrise: 5.7, sunset: 21.4, maxElev: 0.88, haze: 0.0015, snowRidge: 0.0 },
  autumn: { sunrise: 7.2, sunset: 19.25, maxElev: 0.56, haze: 0.0021, snowRidge: 0.08 },
  winter: { sunrise: 8.2, sunset: 17.2, maxElev: 0.36, haze: 0.0026, snowRidge: 0.78 },
};

function createTileableCloudTexture(): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  const hash = (x: number, y: number) => {
    const xi = ((x % S) + S) % S;
    const yi = ((y % S) + S) % S;
    let n = Math.imul(xi, 374761393) + Math.imul(yi, 668265263);
    n = (n ^ (n >>> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const samplePeriodic = (x: number, y: number, period: number) => {
    const px = (x / S) * period;
    const py = (y / S) * period;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const wrap = (k: number) => ((k % period) + period) % period;
    const a = hash(wrap(ix), wrap(iy));
    const b = hash(wrap(ix + 1), wrap(iy));
    const c = hash(wrap(ix), wrap(iy + 1));
    const d = hash(wrap(ix + 1), wrap(iy + 1));
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const val = samplePeriodic(x, y, 4) * 0.52 + samplePeriodic(x, y, 8) * 0.3 + samplePeriodic(x, y, 16) * 0.18;
      const c = Math.max(0, Math.min(255, Math.round(val * 255)));
      const off = (y * S + x) * 4;
      data[off] = c;
      data[off + 1] = c;
      data[off + 2] = c;
      data[off + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createTwilightSky(): SkySystem {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const cloudTex = createTileableCloudTexture();
  disposables.push(cloudTex);

  const uniforms = {
    uTopColor: { value: new THREE.Color(0x28436e) },
    uMidColor: { value: new THREE.Color(0x886b82) },
    uHorizonColor: { value: new THREE.Color(0xeda776) },
    uCloudTint: { value: new THREE.Color(1.0, 0.76, 0.54) },
    uSunDir: { value: new THREE.Vector3(-0.7, 0.16, -0.68).normalize() },
    uSunIntensity: { value: 0.9 },
    uNightFactor: { value: 0.0 },
    uCloudCoverage: { value: 0.48 },
    uCloudTex: { value: cloudTex },
  };

  const skyGeo = new THREE.SphereGeometry(480, 24, 14);
  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uCloudTint;
      uniform vec3 uSunDir;
      uniform float uSunIntensity;
      uniform float uNightFactor;
      uniform float uCloudCoverage;
      uniform sampler2D uCloudTex;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.27, h));
        col = mix(col, uTopColor, smoothstep(0.22, 0.82, h));

        float sunDot = max(dot(dir, uSunDir), 0.0);
        float halo = pow(sunDot, 10.0) * 0.42 * uSunIntensity;
        float wideGlow = pow(sunDot, 2.8) * 0.16 * uSunIntensity;
        float disk = smoothstep(0.9964, 0.9988, sunDot) * 0.85 * uSunIntensity;
        col += uCloudTint * (halo + wideGlow + disk);

        // Nuages pré-calculés en texture (1 seule lecture GPU, 60 FPS)
        if (h > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.2) * 0.22 + vec2(0.15, -0.08);
          float c = texture2D(uCloudTex, cloudUv).r;
          float wisps = smoothstep(0.45, 0.78, c) * smoothstep(0.03, 0.24, h) * (1.0 - smoothstep(0.66, 0.98, h));
          vec3 cloudBase = mix(vec3(0.94, 0.96, 1.0), uCloudTint, pow(sunDot, 1.6) * 0.62 + (1.0 - smoothstep(0.0, 0.5, uSunDir.y)) * 0.42);
          cloudBase = mix(cloudBase, vec3(0.14, 0.18, 0.28), uNightFactor * 0.88);
          col = mix(col, cloudBase, wisps * uCloudCoverage);
        }

        // Étoiles nocturnes légères
        if (uNightFactor > 0.28 && h > 0.16) {
          vec2 sc = fract(dir.xz / (dir.y + 0.3) * 78.0);
          float starDot = step(0.975, sc.x) * step(0.975, sc.y);
          float twinkle = fract(sin(dot(floor(dir.xz / (dir.y + 0.3) * 78.0), vec2(12.9898, 78.233))) * 43758.5453);
          col += vec3(0.88, 0.92, 1.0) * starDot * step(0.65, twinkle) * smoothstep(0.28, 0.95, uNightFactor) * smoothstep(0.16, 0.4, h) * 0.75;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = 50;
  group.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  const buildRidge = (
    radius: number,
    heightBase: number,
    amp: number,
    phase: number,
    colorHex: number,
    order: number,
  ) => {
    const segs = 64;
    const ridgeGeo = new THREE.CylinderGeometry(radius, radius, 54, segs, 1, true);
    const posAttr = ridgeGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      if (y > 0) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        const ang = Math.atan2(z, x);
        const ridge =
          Math.sin(ang * 3.0 + phase) * amp +
          Math.sin(ang * 7.0 - phase * 1.8) * (amp * 0.48) +
          Math.cos(ang * 13.0 + phase * 0.5) * (amp * 0.22);
        posAttr.setY(i, heightBase + ridge);
      } else {
        posAttr.setY(i, -28);
      }
    }
    ridgeGeo.computeVertexNormals();
    const ridgeMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const ridgeMesh = new THREE.Mesh(ridgeGeo, ridgeMat);
    ridgeMesh.frustumCulled = false;
    ridgeMesh.renderOrder = order;
    group.add(ridgeMesh);
    disposables.push(ridgeGeo, ridgeMat);
    return ridgeMat;
  };

  const farRidgeMat = buildRidge(325, 19, 13, 0.2, 0x6b6782, 51);
  const nearRidgeMat = buildRidge(295, 9, 8.5, 1.7, 0x3b4056, 52);

  const topNight = new THREE.Color(0x090f1d);
  const topTwi = new THREE.Color(0x1b2b4d);
  const topGold = new THREE.Color(0x284776);
  const topDay = new THREE.Color(0x235fa2);

  const midNight = new THREE.Color(0x12192b);
  const midTwi = new THREE.Color(0x524c72);
  const midGold = new THREE.Color(0xc9b5a8);
  const midDay = new THREE.Color(0x669fd4);

  const horNight = new THREE.Color(0x192338);
  const horTwi = new THREE.Color(0x886479);
  const horGold = new THREE.Color(0xefa978);
  const horDay = new THREE.Color(0xc2dcf0);
  const horWinterDay = new THREE.Color(0xcddae6);

  const farNight = new THREE.Color(0x161d30);
  const farTwi = new THREE.Color(0x474561);
  const farGold = new THREE.Color(0xa8a2a0);
  const farDay = new THREE.Color(0x8ca6c4);
  const farSnow = new THREE.Color(0xc7d6e6);

  const nearNight = new THREE.Color(0x101625);
  const nearTwi = new THREE.Color(0x2b3046);
  const nearGold = new THREE.Color(0x4a4a62);
  const nearDay = new THREE.Color(0x516a7c);
  const nearSnow = new THREE.Color(0x7c8e9e);

  const sunWarm = new THREE.Color(0xffb470);
  const sunDay = new THREE.Color(0xfff1dc);
  const moonCool = new THREE.Color(0x7b98cf);

  const hemiSkyNight = new THREE.Color(0x3a4d78);
  const hemiSkyGold = new THREE.Color(0xffe9d2);
  const hemiSkyDay = new THREE.Color(0xdcf0ff);

  const hemiGndNight = new THREE.Color(0x283448);
  const hemiGndGold = new THREE.Color(0x63736a);
  const hemiGndDay = new THREE.Color(0x6d7d69);
  const hemiGndWinter = new THREE.Color(0x9aa8ba);

  const out: SkyAtmosphereOutput = {
    sunDir: new THREE.Vector3(-0.7, 0.16, -0.68),
    sunElevation: 0.15,
    dayFactor: 0.5,
    nightLampFactor: 0.5,
    horizonColor: new THREE.Color(),
    sunColor: new THREE.Color(),
    hemiSkyColor: new THREE.Color(),
    hemiGroundColor: new THREE.Color(),
    hemiIntensity: 1.0,
    sunIntensity: 1.0,
    fogDensity: 0.0024,
  };

  const update = (hour: number, season: SeasonId, playerX: number, playerZ: number): SkyAtmosphereOutput => {
    group.position.set(playerX, 0, playerZ);
    const solar = SEASON_SOLAR[season];
    const hWrap = ((hour % 24) + 24) % 24;
    const daySpan = solar.sunset - solar.sunrise;

    let sunElev: number;
    let azimuth: number;
    if (hWrap >= solar.sunrise && hWrap <= solar.sunset) {
      const p = (hWrap - solar.sunrise) / daySpan;
      sunElev = Math.sin(p * Math.PI) * solar.maxElev;
      azimuth = THREE.MathUtils.lerp(Math.PI * 0.42, -Math.PI * 0.42, p);
    } else {
      const nightLen = 24 - daySpan;
      const intoNight = hWrap > solar.sunset ? hWrap - solar.sunset : hWrap + (24 - solar.sunset);
      const np = intoNight / nightLen;
      sunElev = -Math.sin(np * Math.PI) * 0.55;
      azimuth = THREE.MathUtils.lerp(-Math.PI * 0.42, -Math.PI * 1.58, np);
    }

    const horizR = Math.cos(Math.asin(THREE.MathUtils.clamp(sunElev, -0.95, 0.95)));
    const sx = Math.sin(azimuth) * horizR;
    const sz = -Math.cos(azimuth) * horizR;
    uniforms.uSunDir.value.set(sx, sunElev, sz).normalize();
    out.sunDir.copy(uniforms.uSunDir.value);
    out.sunElevation = sunElev;

    const nightMix = THREE.MathUtils.clamp((-sunElev - 0.02) / 0.16, 0, 1);
    const goldenBand = THREE.MathUtils.clamp(1 - Math.abs(sunElev - 0.06) / 0.16, 0, 1);
    const dayMix = THREE.MathUtils.clamp((sunElev - 0.05) / 0.28, 0, 1);

    uniforms.uTopColor.value.copy(topTwi).lerp(topGold, goldenBand).lerp(topDay, dayMix).lerp(topNight, nightMix);

    uniforms.uMidColor.value.copy(midTwi).lerp(midGold, goldenBand).lerp(midDay, dayMix).lerp(midNight, nightMix);

    const targetDayHor = season === 'winter' ? horWinterDay : horDay;
    uniforms.uHorizonColor.value
      .copy(horTwi)
      .lerp(horGold, goldenBand)
      .lerp(targetDayHor, dayMix)
      .lerp(horNight, nightMix);

    farRidgeMat.color
      .copy(farTwi)
      .lerp(farGold, goldenBand)
      .lerp(farDay, dayMix)
      .lerp(farSnow, solar.snowRidge * dayMix * 0.72)
      .lerp(farNight, nightMix);

    nearRidgeMat.color
      .copy(nearTwi)
      .lerp(nearGold, goldenBand)
      .lerp(nearDay, dayMix)
      .lerp(nearSnow, solar.snowRidge * dayMix * 0.45)
      .lerp(nearNight, nightMix);

    uniforms.uSunIntensity.value = THREE.MathUtils.clamp((sunElev + 0.06) / 0.18, 0, 1);
    uniforms.uNightFactor.value = nightMix;
    uniforms.uCloudCoverage.value = season === 'summer' ? 0.34 : season === 'winter' ? 0.62 : 0.48;
    uniforms.uCloudTint.value.copy(sunWarm).lerp(sunDay, dayMix);

    out.horizonColor.copy(uniforms.uHorizonColor.value);
    out.dayFactor = dayMix;
    out.nightLampFactor = THREE.MathUtils.clamp(1 - (sunElev - 0.01) / 0.14, 0, 1);

    if (sunElev > -0.02) {
      out.sunColor.copy(sunWarm).lerp(sunDay, dayMix);
      out.sunIntensity = THREE.MathUtils.lerp(0.84, 1.52, dayMix);
    } else {
      out.sunDir.set(-0.45, 0.55, 0.65).normalize();
      out.sunColor.copy(moonCool);
      out.sunIntensity = 0.46;
    }

    out.hemiSkyColor.copy(hemiSkyGold).lerp(hemiSkyDay, dayMix).lerp(hemiSkyNight, nightMix);
    out.hemiGroundColor
      .copy(hemiGndGold)
      .lerp(season === 'winter' ? hemiGndWinter : hemiGndDay, dayMix)
      .lerp(hemiGndNight, nightMix);

    out.hemiIntensity = THREE.MathUtils.lerp(1.36, 1.54, dayMix) * (1 - nightMix * 0.42);
    out.fogDensity = solar.haze * THREE.MathUtils.lerp(1.1, 0.82, dayMix) + nightMix * 0.001;

    return out;
  };

  return {
    group,
    update,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

export function createSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 14, 18, 0.42)');
  grad.addColorStop(0.55, 'rgba(10, 14, 18, 0.16)');
  grad.addColorStop(1, 'rgba(10, 14, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Texture de façade 1 étage répétable (U = 4 fenêtres, V = 1 étage complet).
 * Les bandes haute et basse (0..22% et 78..100%) sont en enduit plein afin que
 * les fenêtres ne soient jamais coupées au sol ni sous les corniches.
 */
export function createBuildingFacadeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f2efe7';
  ctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 3200; i++) {
    const x = (i * 97 + (i >> 4) * 13) % 512;
    const y = (i * 193 + (i >> 5) * 7) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.022)' : 'rgba(255,255,255,0.032)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Discret bandeau de dalle d'étage tout en bas
  ctx.fillStyle = 'rgba(116, 112, 104, 0.16)';
  ctx.fillRect(0, 248, 512, 8);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(0, 0, 512, 4);

  const cols = 4;
  const cellW = 512 / cols;
  const ww = 54;
  const wh = 124;
  const wy = 58;

  for (let col = 0; col < cols; col++) {
    const wx = col * cellW + (cellW - ww) / 2;
    const hash = (col * 31 + 7) % 11;
    const lit = hash === 1 || hash === 6;

    // Embrasure douce
    ctx.fillStyle = 'rgba(54, 52, 48, 0.24)';
    ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

    // Appui de fenêtre pierre
    ctx.fillStyle = '#dad4c8';
    ctx.fillRect(wx - 6, wy + wh + 1, ww + 12, 6);

    // Châssis sombre
    ctx.fillStyle = '#3d444d';
    ctx.fillRect(wx, wy, ww, wh);

    const glassGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
    if (lit) {
      glassGrad.addColorStop(0, '#efd098');
      glassGrad.addColorStop(0.65, '#cfa062');
      glassGrad.addColorStop(1, '#9b7348');
    } else {
      glassGrad.addColorStop(0, '#5a7088');
      glassGrad.addColorStop(0.55, '#435366');
      glassGrad.addColorStop(1, '#323e4d');
    }
    ctx.fillStyle = glassGrad;
    ctx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);

    if (!lit && col % 2 === 0) {
      ctx.fillStyle = 'rgba(235, 232, 224, 0.18)';
      ctx.fillRect(wx + 3, wy + 3, 14, wh - 6);
    }

    // Meneaux menuiserie
    ctx.fillStyle = '#3d444d';
    ctx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
    ctx.fillRect(wx, wy + 36, ww, 3);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}

/** Feuille unique alpha-testée, partagée par tous les arbres cuits. */
export function createLeafTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(32, 32, 21, 12, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(12, 40);
  ctx.lineTo(52, 24);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Enduit minéral savoyard sans fenêtres pour annexes, garages, murets et cheminées.
 */
export function createPlasterWallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#eeeae0';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 3600; i++) {
    const x = (i * 89 + (i >> 4) * 17) % 256;
    const y = (i * 157 + (i >> 5) * 11) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.035)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}

export function createRoofTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#dfd9cf';
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = y % 32 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, y, 256, 16);
    ctx.fillStyle = 'rgba(0,0,0,0.09)';
    ctx.fillRect(0, y, 256, 1.5);
  }
  for (let i = 0; i < 3200; i++) {
    const x = (i * 83) % 256;
    const y = (i * 149) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}
