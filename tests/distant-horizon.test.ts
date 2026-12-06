import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  ANNECY_SUMMITS,
  createDistantHorizon,
  horizonHeightAt,
  horizonWorldY,
  SCHOOL_ANCHOR,
  SCENE_NORTH,
  summitApparentHeight,
  summitBearing,
  summitDistanceKm,
} from '../src/engine/distantHorizon';

const R = 380;
const VIEWER = 450;

const semnoz = () => ANNECY_SUMMITS.find((s) => s.name.includes('Semnoz'))!;
const veyrier = () => ANNECY_SUMMITS.find((s) => s.name === 'Mont Veyrier')!;
const percee = () => ANNECY_SUMMITS.find((s) => s.name === 'Pointe Percée')!;

test('les huit sommets proviennent de la recherche sur les massifs annéciens', () => {
  assert.equal(SCENE_NORTH, '-Z');
  assert.equal(ANNECY_SUMMITS.length, 8);
  assert.ok(Math.abs(semnoz().bearingDeg - 186.2) < 0.05);
  assert.ok(Math.abs(semnoz().distanceKm - 11.21) < 0.01);
  assert.equal(semnoz().elevationM, 1702);
  assert.ok(Math.abs(percee().bearingDeg - 78.94) < 0.05);
  assert.equal(percee().elevationM, 2750);
});

test('azimuts et distances sont calculés depuis l ancre du lycée (haversine)', () => {
  assert.deepEqual(SCHOOL_ANCHOR, { lat: 45.897406, lon: 6.120247 });
  // Coordonnées OSM du nœud 26863770, voir docs/research/annecy-massifs.md.
  const lat = 45.90062;
  const lon = 6.18262;
  assert.ok(Math.abs(summitBearing(SCHOOL_ANCHOR.lat, SCHOOL_ANCHOR.lon, lat, lon) - veyrier().bearingDeg) < 1e-9);
  assert.ok(Math.abs(summitDistanceKm(SCHOOL_ANCHOR.lat, SCHOOL_ANCHOR.lon, lat, lon) - veyrier().distanceKm) < 1e-9);
  // Nord = 0°, est = 90°, angles ramenés dans [0, 360[
  assert.equal(summitBearing(0, 0, 1, 0), 0);
  assert.ok(Math.abs(summitBearing(0, 0, 0, 1) - 90) < 1e-9);
});

test('la hauteur apparente respecte la distance reelle', () => {
  assert.ok(summitApparentHeight(semnoz(), R) > summitApparentHeight(percee(), R));
});

test('la hauteur apparente diminue quand le spectateur monte', () => {
  const s = semnoz();
  const bas = summitApparentHeight(s, R, 400);
  const defaut = summitApparentHeight(s, R); // appel à 2 arguments conservé
  const haut = summitApparentHeight(s, R, 700);
  assert.equal(defaut, summitApparentHeight(s, R, VIEWER));
  assert.ok(haut < defaut && defaut < bas, `${haut.toFixed(1)} < ${defaut.toFixed(1)} < ${bas.toFixed(1)}`);
  // horizonHeightAt propage aussi l'altitude du spectateur.
  assert.ok(horizonHeightAt(s.bearingDeg, R, 700) < horizonHeightAt(s.bearingDeg, R, VIEWER));
});

test('le profil place les crêtes aux bons azimuts', () => {
  const sud = horizonHeightAt(semnoz().bearingDeg, R);
  const est = horizonHeightAt(percee().bearingDeg, R);
  const nordOuest = horizonHeightAt(315, R);
  assert.ok(sud > 40, `Semnoz devrait dominer au sud (${sud.toFixed(1)} m)`);
  assert.ok(est > 15, `Aravis devrait apparaître à l'est (${est.toFixed(1)} m)`);
  assert.ok(nordOuest < sud && nordOuest < est, "le nord-ouest reste bas");
});

test('le profil est continu et borné sur tout le cercle', () => {
  let previous = horizonHeightAt(0, R);
  for (let a = 1; a <= 360; a++) {
    const h = horizonHeightAt(a % 360, R);
    assert.ok(Number.isFinite(h) && h > 0);
    assert.ok(Math.abs(h - previous) < 12, `saut brutal à ${a}°`);
    previous = h;
  }
});

test('createDistantHorizon place la crête au sommet apparent relatif au spectateur', () => {
  const segments = 192;
  const group = createDistantHorizon(R, segments, VIEWER);
  const mesh = group.children[0] as THREE.Mesh;
  const material = mesh.material as THREE.MeshLambertMaterial;
  assert.equal(material.vertexColors, true);
  assert.equal(material.side, THREE.DoubleSide);
  assert.equal(mesh.frustumCulled, false);

  const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  assert.ok(Math.abs(minY + 40) < 1e-4, `base devrait être à -40 m, obtenu ${minY}`);

  // Plus haute crête échantillonnée : Veyrier, le sommet le plus proche.
  let expected = 0;
  for (let i = 0; i <= segments; i++) {
    expected = Math.max(expected, horizonHeightAt(((i / segments) * 360) % 360, R, VIEWER));
  }
  const highest = ANNECY_SUMMITS.reduce((a, b) =>
    summitApparentHeight(a, R, VIEWER) >= summitApparentHeight(b, R, VIEWER) ? a : b,
  );
  assert.equal(highest.name, 'Mont Veyrier');
  assert.ok(Math.abs(maxY - expected) < 0.01, `crête ${maxY.toFixed(3)} m vs ${expected.toFixed(3)} m attendu`);
  assert.ok(Math.abs(expected - summitApparentHeight(highest, R, VIEWER)) < 0.2);
  assert.ok(maxY > summitApparentHeight(semnoz(), R, VIEWER));

  // Un spectateur plus haut abaisse toute la géométrie.
  const higher = createDistantHorizon(R, segments, 700);
  const higherPos = (higher.children[0] as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute;
  let higherMaxY = -Infinity;
  for (let i = 0; i < higherPos.count; i++) higherMaxY = Math.max(higherMaxY, higherPos.getY(i));
  assert.ok(higherMaxY < maxY);

  let disposed = 0;
  mesh.geometry.addEventListener('dispose', () => disposed++);
  (group.userData.dispose as () => void)();
  assert.equal(disposed, 1);
});

test('horizonWorldY donne l altitude absolue du sol au groupe (WorldRenderer)', () => {
  // WorldRenderer.updateAtmosphere :
  //   this.horizon.position.set(px, horizonWorldY(groundHeightAt(this.world, sceneId, px, pz)), pz)
  // Le dôme de ciel reste sur camera.position.y ; l'anneau ne doit jamais être à Y = 0.
  assert.equal(horizonWorldY(0), 0);
  assert.equal(horizonWorldY(451.37), 451.37);
  assert.notEqual(horizonWorldY(451.37), 0);
  assert.ok(Number.isFinite(horizonWorldY(-12.5)));
});

test('la parallaxe décale l azimut d un sommet proche de plus de 0,5° sur 200 m', () => {
  const sommet = veyrier();
  const avant = summitBearing(SCHOOL_ANCHOR.lat, SCHOOL_ANCHOR.lon, 45.90062, 6.18262);
  // 200 m vers le nord ≈ 0,001809° de latitude (1° de latitude ≈ 110,54 km).
  const apres = summitBearing(SCHOOL_ANCHOR.lat + 200 / 110540, SCHOOL_ANCHOR.lon, 45.90062, 6.18262);
  const delta = Math.abs(apres - avant);
  assert.ok(delta > 0.5, `décalage attendu > 0,5°, obtenu ${delta.toFixed(2)}°`);
  assert.ok(Math.abs(avant - sommet.bearingDeg) < 1e-9);
});
