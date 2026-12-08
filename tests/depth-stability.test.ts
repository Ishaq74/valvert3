import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readWebGLContextInfo } from '../src/engine/WorldRenderer';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');

test('la profondeur reste standard avec un plan proche prudent', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /export const NEAR_PLANE_M = 0\.5/);
  assert.match(renderer, /NEAR_PLANE_M,\s*\n\s*this\.world\.farPlane/);
  assert.doesNotMatch(renderer, /logarithmicDepthBuffer/);
  assert.doesNotMatch(renderer, /depthFunc\s*\(\s*THREE\.GreaterDepth/);
  assert.equal((renderer.match(/this\.renderer\.render\(/g) ?? []).length, 1);
});

test('la paroi synthétique est masquée par défaut', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /private ringDebugAllowed = false/);
  assert.match(renderer, /this\.horizon\.visible = isExt && this\.ringDebugAllowed/);
});

test('le repli sans WEBGL_debug_renderer_info reste lisible', () => {
  const gl = {
    VERSION: 1,
    VENDOR: 2,
    RENDERER: 3,
    DEPTH_BITS: 4,
    getExtension: () => null,
    getParameter: (key: number) => ({ 1: 'WebGL 2.0', 2: 'WebKit', 3: 'WebKit WebGL', 4: 24 })[key],
  } as unknown as WebGLRenderingContext;
  const info = readWebGLContextInfo(gl, 0.5, 28000);
  assert.equal(info.debugRendererInfoAvailable, false);
  assert.equal(info.unmaskedVendor, null);
  assert.equal(info.unmaskedRenderer, null);
  assert.equal(info.depthBits, 24);
  assert.equal(info.nearM, 0.5);
});

test('le contexte WebGL est consigné avec un repli sans extension', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  for (const field of ['gl.DEPTH_BITS', 'gl.VERSION', 'gl.VENDOR', 'gl.RENDERER']) {
    assert.match(renderer, new RegExp(`getParameter\\(${field.replace('.', '\\.')}\\)`), `${field} non consigné`);
  }
  assert.match(renderer, /info \? String\(gl\.getParameter\(info\.UNMASKED_VENDOR_WEBGL\)\) : null/);
  assert.match(renderer, /console\.info\('\[vv-webgl\]'/);
  assert.match(renderer, /onContextInfo\?\.\(contextInfo\)/);
  const perf = read('src/components/PerfOverlay.tsx');
  assert.match(perf, /DEPTH_BITS/);
});

test('les surfaces coplanaires portent un biais borné', () => {
  const loader = read('src/engine/annecyWorldLoader.ts');
  for (const key of ['roads:', 'sidewalks:']) {
    assert.match(loader, new RegExp(`${key}[\\s\\S]{0,180}polygonOffset: true`));
    assert.match(loader, new RegExp(`${key}[\\s\\S]{0,220}polygonOffsetFactor: -1`));
  }
  assert.ok(fs.existsSync(path.resolve('docs/adr/0004-profondeur.md')));
});
