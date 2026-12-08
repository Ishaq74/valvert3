import * as THREE from 'three';
import { PROTAGONISTS } from '../simulation/storyData';
import type { NarrativeWorldEngine } from '../simulation/worldEngine';
import type { ComfortSettings, DevControlsState, ProtagonistId, SceneId, SeasonId, UiMode } from '../types/game';
import { soundEngine } from './audio';
import { createCharacterRig, type ArticulatedCharacter } from './characterRig';
import { FrameTelemetry, type FrameStats } from './frameTelemetry';
import type { BuiltInterior } from './interiors';
import { minimapCrop } from './minimap';
import {
  initialQualityState,
  nextQualityState,
  QUALITY_TIERS,
  setAutoQuality,
  setManualTier,
  type QualityState,
} from './qualityController';
import { createTwilightSky, type SkySystem } from './skyDome';
import { createDistantHorizon, horizonWorldY } from './distantHorizon';
import { FOG_DENSITY_BASE } from './fogDensity';
import { clampFlyPosition, groundHeightAt, type WorldData } from './worldData';

const SOFTWARE_DPR_CAP = 1.0;
const SOFTWARE_DPR_FLOOR = 0.85;
const LOW_END_DPR_CAP = 0.85;
/** Plan proche prudent : 0,5 m au lieu de 0,1 m, sans reverse-Z ni seconde passe. */
export const NEAR_PLANE_M = 0.5;
/** Un seul FogExp2 pour toutes les couches : facteur et bornes traçés dans l'ADR-0005. */
export const FOG_DENSITY_SCALE = 0.25;
export const FOG_REFERENCE_HAZE = 0.0019;
export const FOG_DENSITY_MIN = 0.00003;
export const FOG_DENSITY_MAX = 0.00013;

export function annecyFogDensity(base: number, haze: number): number {
  return THREE.MathUtils.clamp(
    base * FOG_DENSITY_SCALE * THREE.MathUtils.clamp(haze / FOG_REFERENCE_HAZE, 0.4, 1.4),
    FOG_DENSITY_MIN,
    FOG_DENSITY_MAX,
  );
}

export interface WebGLContextInfo {
  version: string;
  vendor: string;
  renderer: string;
  unmaskedVendor: string | null;
  unmaskedRenderer: string | null;
  depthBits: number;
  nearM: number;
  farM: number;
  debugRendererInfoAvailable: boolean;
}

/**
 * Lit le contexte réel sans exiger d'extension : les champs non masqués
 * restent `null` quand `WEBGL_debug_renderer_info` est absente.
 */
export function readWebGLContextInfo(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  nearM: number,
  farM: number,
): WebGLContextInfo {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    version: String(gl.getParameter(gl.VERSION)),
    vendor: String(gl.getParameter(gl.VENDOR)),
    renderer: String(gl.getParameter(gl.RENDERER)),
    unmaskedVendor: info ? String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL)) : null,
    unmaskedRenderer: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null,
    depthBits: Number(gl.getParameter(gl.DEPTH_BITS)),
    nearM,
    farM,
    debugRendererInfoAvailable: info !== null,
  };
}

export interface RendererCallbacks {
  onPromptChange: (label: string | null) => void;
  onPauseRequest: () => void;
  onWebglError: (msg: string) => void;
  onDevFlySpeedChange?: (speed: number) => void;
  onFpsUpdate?: (fps: number) => void;
  onPerfUpdate?: (stats: FrameStats) => void;
  onQualityUpdate?: (state: QualityState) => void;
  onContextInfo?: (info: WebGLContextInfo) => void;
}

const SKY_INTERIOR = new THREE.Color(0x10141c);

export class WorldRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: WorldData;
  private interiors: Record<'apartment' | 'classroom' | 'claireHome', BuiltInterior>;
  private engine: NarrativeWorldEngine;
  private settings: ComfortSettings;
  private cb: RendererCallbacks;

  private sky: SkySystem;
  private horizon: THREE.Group;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private lampLightA: THREE.PointLight;

  private snowPoints: THREE.Points;
  private snowGeo: THREE.BufferGeometry;
  private snowMat: THREE.PointsMaterial;
  private snowVelocities: Float32Array;

  private protagonistRigs: Record<ProtagonistId, ArticulatedCharacter>;
  private npcRigs: Record<string, ArticulatedCharacter> = {};
  private actorRoot = new THREE.Group();

  private keys: Record<string, boolean> = {};
  private mode: UiMode = 'menu';
  private devState: DevControlsState = {
    panelOpen: false,
    freeFly: false,
    flySpeed: 18,
    timePaused: false,
    timeScale: 12,
    showStreetNames: false,
    showSectorNames: false,
    debug: {
      relief: true,
      ring: false,
      tileBorders: false,
      roofWireframe: false,
      regionColors: true,
      water: true,
      roads: true,
      vegetation: true,
      collisions: false,
      noData: false,
      lod: true,
    },
  };
  private flyPos = new THREE.Vector3(0, 12, 0);
  private flyYaw = 0;
  private flyPitch = -0.25;
  private appliedSeason: SeasonId | null = null;

  private hadPointerLock = false;
  private pointerLockBlockedUntil = 0;
  private isDragging = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private rafId = 0;
  private lastFrameMs = performance.now();
  private fpsAccumFrames = 0;
  private perfAccumMs = performance.now();
  private frameTelemetry = new FrameTelemetry();
  private qualityState = initialQualityState();
  private treeLodLimit = 55;
  private lastMinimapMs = 0;
  private lastMiniX = 1e9;
  private lastMiniZ = 1e9;
  private lastMiniYaw = 1e9;
  private lastMiniScene: SceneId | null = null;
  private lastPrompt: string | null = null;
  private lowEndGpu = false;
  private softwareRenderer = false;
  private treeImpostors: THREE.InstancedMesh[] = [];
  private treeBaseMatrices: {
    trunks: Float32Array[];
    crowns: Float32Array[];
    zeroTrunks: Float32Array[];
    zeroCrowns: Float32Array[];
  } | null = null;
  private impostorGeo: THREE.PlaneGeometry | null = null;
  private impostorMaterials: THREE.MeshLambertMaterial[] = [];
  private impostorTextures: THREE.CanvasTexture[] = [];
  private lastLodPos = new THREE.Vector3(1e9, 0, 0);
  private lastLodMs = 0;
  private activeRenderedScene: SceneId = 'exterior';
  private snapCameraNextFrame = true;
  private lastDevLabelsMs = 0;
  private lastDevLabelsX = Infinity;
  private lastDevLabelsZ = Infinity;
  private lastDevLabelFlags = '';

  private vx = 0;
  private vz = 0;
  private currentEyeHeight = 1.65;
  private bobTimer = 0;
  private camPosCurrent = new THREE.Vector3();
  private camTargetCurrent = new THREE.Vector3();
  private prevGamepadButtons: boolean[] = [];

  private minimapCanvas: HTMLCanvasElement | null = null;

  constructor(
    container: HTMLElement,
    world: WorldData,
    interiors: Record<'apartment' | 'classroom' | 'claireHome', BuiltInterior>,
    engine: NarrativeWorldEngine,
    initialSettings: ComfortSettings,
    callbacks: RendererCallbacks,
  ) {
    this.container = container;
    this.world = world;
    this.interiors = interiors;
    this.engine = engine;
    this.settings = initialSettings;
    this.cb = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: initialSettings.quality === 'high',
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.enabled = false;
    // Détection matérielle : sur un GPU logiciel / intégré très limité, on
    // descend la résolution interne plutôt que de casser le framerate.
    const gl = this.renderer.getContext();
    const contextInfo = readWebGLContextInfo(gl, NEAR_PLANE_M, this.world.farPlane ?? 600);
    const name = contextInfo.unmaskedRenderer ?? contextInfo.renderer;
    this.softwareRenderer = /SwiftShader|llvmpipe|softpipe|Basic Render|Software/i.test(name);
    this.lowEndGpu = this.softwareRenderer || /Intel|Mali|Adreno|PowerVR/i.test(name);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xda9b72);
    this.scene.fog = new THREE.FogExp2(0xda9b72, 0.0024);

    this.camera = new THREE.PerspectiveCamera(
      initialSettings.fov,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      NEAR_PLANE_M,
      this.world.farPlane ?? 600,
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.updateProjectionMatrix();

    // Profondeur standard : on consigne near/far et le buffer réel plutôt que
    // de présumer un reverse-Z ou un DEPTH_BITS de 24 sur la machine cible.
    console.info('[vv-webgl]', JSON.stringify(contextInfo));
    this.cb.onContextInfo?.(contextInfo);

    this.sky = createTwilightSky();
    this.horizon = createDistantHorizon();
    this.scene.add(this.horizon);

    this.hemi = new THREE.HemisphereLight(0xffe9d4, 0x4b5c6e, 1.32);
    this.sun = new THREE.DirectionalLight(0xffbe82, 1.16);
    this.sun.position.set(-48, 48, -34);

    this.lampLightA = new THREE.PointLight(0xffb96d, 0, 15, 1.6);
    this.lampLightA.visible = false;

    this.scene.add(this.hemi, this.sun, this.lampLightA);

    // Particules hivernales légères (500 flocons recyclés autour de la caméra)
    const snowCount = 500;
    const snowPositions = new Float32Array(snowCount * 3);
    this.snowVelocities = new Float32Array(snowCount * 2);
    for (let i = 0; i < snowCount; i++) {
      snowPositions[i * 3] = (Math.random() - 0.5) * 44;
      snowPositions[i * 3 + 1] = Math.random() * 20;
      snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 44;
      this.snowVelocities[i * 2] = 1.6 + Math.random() * 1.4; // vitesse chute
      this.snowVelocities[i * 2 + 1] = Math.random() * Math.PI * 2; // phase dérive
    }
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    this.snowMat = new THREE.PointsMaterial({
      color: 0xf2f7ff,
      size: 0.14,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;

    // Le ciel a renderOrder -1000 et depthTest désactivé : il est peint en premier, en fond,
    // puis la géométrie opaque le recouvre (il ne peut plus masquer le relief lointain).
    this.scene.add(this.world.exteriorGroup);
    this.scene.add(this.interiors.apartment.group);
    this.scene.add(this.interiors.classroom.group);
    this.scene.add(this.interiors.claireHome.group);
    this.scene.add(this.actorRoot);
    this.scene.add(this.sky.group);
    this.scene.add(this.snowPoints);

    this.protagonistRigs = {
      karim: createCharacterRig({
        coatColor: PROTAGONISTS.karim.coatColor,
        trouserColor: PROTAGONISTS.karim.trouserColor,
        hasBackpack: true,
        shadowTexture: world.shadowTexture,
      }),
      prof: createCharacterRig({
        coatColor: PROTAGONISTS.prof.coatColor,
        trouserColor: PROTAGONISTS.prof.trouserColor,
        hairColor: 0x4b2f21,
        heightScale: 0.97,
        hasScarf: true,
        shadowTexture: world.shadowTexture,
      }),
      pere: createCharacterRig({
        coatColor: PROTAGONISTS.pere.coatColor,
        trouserColor: PROTAGONISTS.pere.trouserColor,
        hairColor: 0x2a2a2d,
        heightScale: 1.03,
        shadowTexture: world.shadowTexture,
      }),
    };
    Object.values(this.protagonistRigs).forEach((rig) => this.actorRoot.add(rig.group));

    Object.values(this.engine.state.npcs).forEach((npc) => {
      const rig = createCharacterRig({
        coatColor: npc.outfitColor,
        trouserColor: 0x282b30,
        hairColor: npc.hairColor,
        shadowTexture: world.shadowTexture,
      });
      this.npcRigs[npc.id] = rig;
      this.actorRoot.add(rig.group);
    });

    this.applySettings(initialSettings);
    this.syncActiveSceneVisibility(this.engine.getActivePose().scene);
    this.initTreeImpostors();
    this.bindEvents();
    this.handleResize();
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  public setMinimapCanvas(canvas: HTMLCanvasElement | null): void {
    this.minimapCanvas = canvas;
    this.lastMiniScene = null;
  }

  public releasePointerLockSilently(): void {
    this.hadPointerLock = false;
    this.isDragging = false;
    try {
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // ignore
    }
  }

  public setMode(mode: UiMode): void {
    this.mode = mode;
    if (mode !== 'play') {
      this.releasePointerLockSilently();
      this.clearHeldInputs();
    }
  }

  private clearHeldInputs(): void {
    this.keys = {};
    this.vx = 0;
    this.vz = 0;
    this.isDragging = false;
    this.prevGamepadButtons = [];
  }

  private debugOverlays = new THREE.Group();
  private debugOverlaysBuilt = false;
  private ringDebugAllowed = false;

  private applyDebugVisuals(): void {
    if (import.meta.env.PROD) return;
    this.buildDebugOverlays();
    this.syncActiveSceneVisibility(this.activeRenderedScene);
    const debug = this.devState.debug;
    this.ringDebugAllowed = debug.ring;
    if (this.world.farRelief) {
      this.world.farRelief.group.visible = debug.relief;
      this.world.farRelief.setCoarseAlways(!debug.lod);
    }
    for (const child of this.world.exteriorGroup.children) {
      if (!child.name.startsWith('overview:') && child.name !== 'debug:vegetation') continue;
      const kind = child.name.slice('overview:'.length);
      if (kind === 'water') child.visible = debug.water;
      if (kind === 'roads') child.visible = debug.roads;
      if (kind === 'vegetation' || child.name === 'debug:vegetation') child.visible = debug.vegetation;
    }
    const buildings = this.world.debugMaterials?.buildings as THREE.MeshStandardMaterial | undefined;
    if (buildings) buildings.wireframe = debug.roofWireframe;
    for (const key of ['terrain', 'terrain-overview']) {
      const material = this.world.debugMaterials?.[key] as THREE.MeshLambertMaterial | undefined;
      if (material) {
        material.vertexColors = debug.regionColors;
        material.needsUpdate = true;
      }
    }
    if (!this.debugOverlaysBuilt) {
      this.scene.add(this.debugOverlays);
      this.debugOverlaysBuilt = true;
    }
    const borderGroup = this.debugOverlays.getObjectByName('debug:tile-borders');
    if (borderGroup) borderGroup.visible = debug.tileBorders;
    const collisionGroup = this.debugOverlays.getObjectByName('debug:collisions');
    if (collisionGroup) collisionGroup.visible = debug.collisions;
    const noDataGroup = this.debugOverlays.getObjectByName('debug:nodata');
    if (noDataGroup) noDataGroup.visible = debug.noData;
  }

  private buildDebugOverlays(): void {
    if (this.debugOverlays.children.length) return;
    const borders: number[] = [];
    for (const tile of this.world.debugTiles ?? []) {
      const y = this.world.getHeight(tile.x * 500 + 250, tile.z * 500 + 250);
      if (y === null) continue;
      const x0 = tile.x * 500,
        x1 = x0 + 500,
        z0 = tile.z * 500,
        z1 = z0 + 500;
      borders.push(x0, y, z0, x1, y, z0, x1, y, z0, x1, y, z1, x1, y, z1, x0, y, z1, x0, y, z1, x0, y, z0);
    }
    const borderGeometry = new THREE.BufferGeometry();
    borderGeometry.setAttribute('position', new THREE.Float32BufferAttribute(borders, 3));
    const borderLines = new THREE.LineSegments(
      borderGeometry,
      new THREE.LineBasicMaterial({ color: 0xffcc00, transparent: true, opacity: 0.55 }),
    );
    borderLines.name = 'debug:tile-borders';
    this.debugOverlays.add(borderLines);

    const collisionPoints: number[] = [];
    this.world.waypoints.forEach((point, index) => {
      if (index % 8 !== 0 || this.world.isBlocked(point[0], point[1], 0.42)) return;
      const y = this.world.getHeight(point[0], point[1]);
      if (y === null) return;
      collisionPoints.push(point[0], y + 1, point[1]);
    });
    const collisionGeometry = new THREE.BufferGeometry();
    collisionGeometry.setAttribute('position', new THREE.Float32BufferAttribute(collisionPoints, 3));
    const collisions = new THREE.Points(
      collisionGeometry,
      new THREE.PointsMaterial({ color: 0xff5555, size: 4, sizeAttenuation: false }),
    );
    collisions.name = 'debug:collisions';
    this.debugOverlays.add(collisions);

    const noDataPositions: number[] = [];
    for (const [x, z] of this.world.debugNoData ?? []) {
      const y = this.world.getHeight(x, z);
      if (y !== null) noDataPositions.push(x, y + 2, z);
    }
    const noDataGeometry = new THREE.BufferGeometry();
    noDataGeometry.setAttribute('position', new THREE.Float32BufferAttribute(noDataPositions, 3));
    const noData = new THREE.Points(
      noDataGeometry,
      new THREE.PointsMaterial({ color: 0xff00ff, size: 6, sizeAttenuation: false }),
    );
    noData.name = 'debug:nodata';
    this.debugOverlays.add(noData);
  }

  public setDevState(next: DevControlsState): void {
    const enteringFly = next.freeFly && !this.devState.freeFly;
    this.devState = next;
    if (enteringFly) {
      const p = clampFlyPosition(
        this.world,
        this.activeRenderedScene,
        this.camera.position.x,
        this.camera.position.y,
        this.camera.position.z,
      );
      this.flyPos.set(p.x, p.y, p.z);
      const pose = this.engine.getActivePose();
      this.flyYaw = pose.yaw;
      this.flyPitch = pose.pitch;
      this.vx = 0;
      this.vz = 0;
    }
    this.applyDebugVisuals();
  }

  public getAtmosphereInfo(): { fogColor: string; fogDensity: number; background: string } {
    const fog = this.scene.fog;
    return {
      fogColor: fog ? `#${fog.color.getHexString()}` : '',
      fogDensity: fog instanceof THREE.FogExp2 ? fog.density : 0,
      background: this.scene.background instanceof THREE.Color ? `#${this.scene.background.getHexString()}` : '',
    };
  }

  public getFlyPose(): { x: number; y: number; z: number; yaw: number } {
    return { x: this.flyPos.x, y: this.flyPos.y, z: this.flyPos.z, yaw: this.flyYaw };
  }

  public moveFlyCameraTo(x: number, y: number, z: number, yaw = 0, pitch = -0.35): void {
    const p = clampFlyPosition(this.world, this.activeRenderedScene, x, y, z);
    this.flyPos.set(p.x, p.y, p.z);
    this.flyYaw = yaw;
    this.flyPitch = pitch;
  }

  public requestPointerLock(): void {
    // Chrome refuse un re-verrouillage juste après Échap : c'est temporaire,
    // pas une incompatibilité définitive avec le navigateur.
    if (
      performance.now() < this.pointerLockBlockedUntil ||
      typeof this.renderer.domElement.requestPointerLock !== 'function'
    ) {
      return;
    }
    try {
      const maybePromise = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => this.blockPointerLockTemporarily());
      }
    } catch {
      this.blockPointerLockTemporarily();
    }
  }

  private blockPointerLockTemporarily(): void {
    this.pointerLockBlockedUntil = performance.now() + 1500;
  }

  public applySettings(next: ComfortSettings): void {
    const viewChanged = next.thirdPerson !== this.settings.thirdPerson;
    this.settings = next;
    this.applyQuality();
    this.camera.fov = next.fov;
    this.camera.updateProjectionMatrix();
    if (viewChanged) {
      this.snapCameraNextFrame = true;
    }
  }

  private applyQuality(): void {
    const dpr = window.devicePixelRatio || 1;
    const presetCap = this.settings.quality === 'low' ? 0.7 : this.settings.quality === 'medium' ? 0.92 : 1.25;
    const tier = QUALITY_TIERS[this.qualityState.tier];
    // Rendu logiciel (sans GPU) : le coût n'est presque pas lié au nombre de pixels
    // (mesuré : 0,7 → 1,0 DPR = +15 % de temps/image), alors que l'image étirée devient floue.
    // On garde donc la pleine résolution (plancher 0,85 même au palier le plus sobre).
    // iGPU (Intel/Mali/Adreno/PowerVR) : plafond 0,85, réduit par les paliers.
    const cap = this.softwareRenderer
      ? Math.min(dpr, SOFTWARE_DPR_CAP, Math.max(SOFTWARE_DPR_FLOOR, tier.dprCap))
      : this.lowEndGpu
        ? Math.min(dpr, LOW_END_DPR_CAP, tier.dprCap)
        : Math.min(dpr, presetCap, tier.dprCap);
    this.renderer.setPixelRatio(Math.max(0.4, cap));
    // Rendu logiciel : le nombre de tuiles chargées ne pèse presque pas sur le temps/image
    // (mesuré), alors que réduire le rayon fait disparaître les bâtiments : rayon plancher 280 m.
    this.world.bakedStreamer?.setRadius(this.softwareRenderer ? Math.max(280, tier.streamRadius) : tier.streamRadius);
    this.treeLodLimit = this.lowEndGpu ? Math.min(32, tier.treeLodDistance) : tier.treeLodDistance;
    this.lastLodMs = 0;
  }

  public setManualQuality(tier: number | null): void {
    this.qualityState = tier === null ? setAutoQuality(this.qualityState) : setManualTier(this.qualityState, tier);
    this.applyQuality();
    this.cb.onQualityUpdate?.(this.qualityState);
  }

  public syncActiveSceneVisibility(sceneId: SceneId): void {
    this.activeRenderedScene = sceneId;
    this.snapCameraNextFrame = true;
    this.lastMiniScene = null;
    const isExt = sceneId === 'exterior';
    this.sky.group.visible = isExt;
    this.horizon.visible = isExt && this.ringDebugAllowed;
    this.world.exteriorGroup.visible = isExt;
    this.interiors.apartment.group.visible = sceneId === 'apartment';
    this.interiors.classroom.group.visible = sceneId === 'classroom';
    this.interiors.claireHome.group.visible = sceneId === 'claireHome';
    this.hemi.visible = isExt;
    this.sun.visible = isExt;
    if (!isExt) {
      this.lampLightA.visible = false;
    }
  }

  /**
   * Imposteurs légers inspirés de SmartImposter : au-delà d'une distance,
   * chaque arbre devient un quad texturé face caméra au lieu de rester en géométrie.
   * Pas de ray tracing : l'atlas est peint une fois sur un canvas au démarrage.
   */
  private initTreeImpostors(): void {
    const spots = this.world.treeSpots ?? [];
    const meshes = this.world.treeMeshes;
    if (!spots.length || !meshes) return;
    const baseTrunks = meshes.trunks.map((mesh) => Float32Array.from(mesh.instanceMatrix.array as Float32Array));
    const baseCrowns = meshes.crowns.map((mesh) => Float32Array.from(mesh.instanceMatrix.array as Float32Array));
    const zeroScaled = (src: Float32Array): Float32Array => {
      const out = Float32Array.from(src);
      for (let i = 0; i < out.length; i += 16) {
        for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) out[i + k] = 0;
      }
      return out;
    };
    this.treeBaseMatrices = {
      trunks: baseTrunks,
      crowns: baseCrowns,
      zeroTrunks: baseTrunks.map(zeroScaled),
      zeroCrowns: baseCrowns.map(zeroScaled),
    };

    this.impostorGeo = new THREE.PlaneGeometry(2.8, 5.6);
    this.impostorGeo.translate(0, 2.8, 0);
    const counts = [0, 0, 0];
    for (const s of spots) counts[s.kind % 3]++;
    for (let kind = 0; kind < 3; kind++) {
      if (counts[kind] === 0) continue;
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const palette =
        kind === 0
          ? ['#b99a52', '#8d7a3a', '#c6ad6a']
          : kind === 1
            ? ['#4f8b49', '#3c7040', '#63a25c']
            : ['#315b3b', '#264c34', '#3d6c48'];
      ctx.fillStyle = '#4b3b2c';
      ctx.fillRect(58, 168, 12, 72);
      if (kind === 0) {
        // Tremble : houppier élancé, en colonne légère.
        const crown: Array<[number, number, number, number]> = [
          [64, 78, 24, 42],
          [64, 119, 29, 48],
          [64, 162, 25, 43],
        ];
        crown.forEach(([x, y, rx, ry], i) => {
          ctx.beginPath();
          ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = palette[i % palette.length];
          ctx.fill();
        });
      } else if (kind === 2) {
        // Pin : étages coniques superposés, silhouette persistante en hiver.
        const tiers: Array<[number, number, number, number]> = [
          [64, 62, 22, 56],
          [64, 105, 31, 59],
          [64, 151, 40, 62],
          [64, 190, 33, 39],
        ];
        tiers.forEach(([x, y, halfWidth, height], i) => {
          ctx.beginPath();
          ctx.moveTo(x, y - height * 0.55);
          ctx.quadraticCurveTo(x + halfWidth * 0.35, y - height * 0.15, x + halfWidth, y + height * 0.45);
          ctx.lineTo(x - halfWidth, y + height * 0.45);
          ctx.quadraticCurveTo(x - halfWidth * 0.35, y - height * 0.15, x, y - height * 0.55);
          ctx.closePath();
          ctx.fillStyle = palette[i % palette.length];
          ctx.fill();
        });
      } else {
        // Chêne : houppier large et irrégulier.
        const blobs: Array<[number, number, number]> = [
          [64, 92, 44],
          [42, 122, 35],
          [88, 118, 34],
          [64, 142, 40],
        ];
        blobs.forEach(([x, y, radius], i) => {
          ctx.beginPath();
          ctx.ellipse(x, y, radius * 0.9, radius * 0.75, 0, 0, Math.PI * 2);
          ctx.fillStyle = palette[i % palette.length];
          ctx.fill();
        });
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshLambertMaterial({
        map: texture,
        transparent: true,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        depthWrite: true,
      });
      const mesh = new THREE.InstancedMesh(this.impostorGeo, material, counts[kind]);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.treeImpostors[kind] = mesh;
      this.impostorMaterials.push(material);
      this.impostorTextures.push(texture);
    }
  }

  private updateTreeLod(now: number): void {
    const spots = this.world.treeSpots;
    const meshes = this.world.treeMeshes;
    const base = this.treeBaseMatrices;
    if (!spots || !meshes || !base) return;
    if (now - this.lastLodMs < 300 && this.camera.position.distanceToSquared(this.lastLodPos) < 4) return;
    this.lastLodMs = now;
    this.lastLodPos.copy(this.camera.position);

    const limit = this.treeLodLimit;
    const trunkArrays = meshes.trunks.map((mesh) => mesh.instanceMatrix.array as Float32Array);
    const crownArrays = meshes.crowns.map((mesh) => mesh.instanceMatrix.array as Float32Array);
    const counters = [0, 0, 0];
    const nearCounters = [0, 0, 0];
    const dummy = new THREE.Object3D();
    const exterior = this.activeRenderedScene === 'exterior';

    // Compactage : seuls les arbres proches restent en géométrie 3D (mesh.count),
    // les lointains passent en imposteur. Avant, tous les arbres étaient dessinés
    // avec une matrice à échelle 0 : le CPU/GPU traitait quand même 7000 x 2 meshes.
    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const far = exterior && Math.hypot(spot.x - this.camera.position.x, spot.z - this.camera.position.z) > limit;
      const kind = ((spot.kind % 3) + 3) % 3;
      const off = meshes.slotsBySpot[i] * 16;
      if (!far) {
        const dst = nearCounters[kind]++ * 16;
        const trunkArr = trunkArrays[kind];
        const crownArr = crownArrays[kind];
        for (let k = 0; k < 16; k++) {
          trunkArr[dst + k] = base.trunks[kind][off + k];
          crownArr[dst + k] = base.crowns[kind][off + k];
        }
      }
      const mesh = this.treeImpostors[kind];
      if (!mesh || !far) continue;
      const idx = counters[kind]++;
      dummy.position.set(spot.x, spot.y, spot.z);
      dummy.rotation.set(0, this.camera.rotation.y, 0);
      dummy.scale.setScalar(spot.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    }
    for (let kind = 0; kind < 3; kind++) {
      meshes.trunks[kind].count = nearCounters[kind];
      meshes.crowns[kind].count = nearCounters[kind];
      meshes.trunks[kind].frustumCulled = false;
      meshes.crowns[kind].frustumCulled = false;
      const imp = this.treeImpostors[kind];
      if (imp) imp.count = counters[kind];
    }
    for (const mesh of meshes.trunks) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of meshes.crowns) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of this.treeImpostors) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = exterior;
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('mousedown', this.handleMouseDown);
    this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('pointerlockerror', this.handlePointerLockError);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private handlePointerLockError = (): void => {
    this.blockPointerLockTemporarily();
  };

  private handleWindowBlur = (): void => {
    this.clearHeldInputs();
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) this.clearHeldInputs();
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.cb.onWebglError('Le contexte WebGL a été interrompu par le navigateur. Tentative de récupération…');
  };

  private handleContextRestored = (): void => {
    this.cb.onWebglError('');
  };

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.keys[e.code] = true;
    if (e.repeat) return;
    if (this.mode === 'play' && !this.devState.freeFly && e.code === 'KeyC') {
      const pose = this.engine.getActivePose();
      if (!pose.seatedId) pose.crouched = !pose.crouched;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.mode !== 'play' || !this.devState.freeFly) return;
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextSpeed = Math.round(THREE.MathUtils.clamp(this.devState.flySpeed * factor, 4, 80));
    if (nextSpeed !== this.devState.flySpeed) {
      // App est propriétaire de devState : elle seule met à jour les deux copies.
      this.cb.onDevFlySpeedChange?.(nextSpeed);
    }
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (this.mode !== 'play') return;
    if (e.button === 0) {
      this.isDragging = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      if (!this.devState.panelOpen && document.pointerLockElement !== this.renderer.domElement) {
        this.requestPointerLock();
      }
    }
  };

  private handleMouseUp = (): void => {
    this.isDragging = false;
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.mode !== 'play') return;
    const locked = document.pointerLockElement === this.renderer.domElement;
    if (locked || (this.isDragging && (e.buttons & 1) !== 0)) {
      const mx = locked ? e.movementX : e.clientX - this.lastDragX;
      const my = locked ? e.movementY : e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      const sens = 0.0021 * this.settings.sensitivity;
      const ySign = this.settings.invertY ? 1 : -1;
      if (this.devState.freeFly) {
        this.flyYaw -= mx * sens;
        this.flyPitch = THREE.MathUtils.clamp(this.flyPitch + my * sens * ySign, -1.5, 1.5);
      } else {
        const pose = this.engine.getActivePose();
        pose.yaw -= mx * sens;
        pose.pitch = THREE.MathUtils.clamp(pose.pitch + my * sens * ySign, -1.38, 1.38);
      }
    }
  };

  private handlePointerLockChange = (): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.hadPointerLock = true;
    } else if (this.hadPointerLock && this.mode === 'play') {
      this.hadPointerLock = false;
      this.cb.onPauseRequest();
    } else {
      this.hadPointerLock = false;
    }
  };

  private isBlockedInScene(sceneId: SceneId, x: number, z: number): boolean {
    if (sceneId === 'exterior') {
      return this.world.isBlocked(x, z);
    }
    const interior = this.interiors[sceneId];
    const r = 0.34;
    if (
      x < interior.bounds.minX + r ||
      x > interior.bounds.maxX - r ||
      z < interior.bounds.minZ + r ||
      z > interior.bounds.maxZ - r
    ) {
      return true;
    }
    for (const box of interior.colliders) {
      if (x + r > box.minX && x - r < box.maxX && z + r > box.minZ && z - r < box.maxZ) {
        return true;
      }
    }
    return false;
  }

  private pollGamepad(dt: number): { moveX: number; moveZ: number; run: boolean } {
    let moveX = 0;
    let moveZ = 0;
    let run = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads?.[0];
    if (!pad) return { moveX, moveZ, run };

    const dz = (v: number) => (Math.abs(v) < 0.16 ? 0 : v);
    moveX = dz(pad.axes[0] ?? 0);
    moveZ = dz(pad.axes[1] ?? 0);
    const lookX = dz(pad.axes[2] ?? 0);
    const lookY = dz(pad.axes[3] ?? 0);

    if (this.mode === 'play' && (lookX !== 0 || lookY !== 0)) {
      const sens = 2.1 * this.settings.sensitivity * dt;
      const ySign = this.settings.invertY ? 1 : -1;
      if (this.devState.freeFly) {
        this.flyYaw -= lookX * sens;
        this.flyPitch = THREE.MathUtils.clamp(this.flyPitch + lookY * sens * ySign, -1.5, 1.5);
      } else {
        const pose = this.engine.getActivePose();
        pose.yaw -= lookX * sens;
        pose.pitch = THREE.MathUtils.clamp(pose.pitch + lookY * sens * ySign, -1.38, 1.38);
      }
    }

    run = Boolean(pad.buttons[4]?.pressed || pad.buttons[6]?.pressed);
    const edge = (idx: number) => Boolean(pad.buttons[idx]?.pressed) && !this.prevGamepadButtons[idx];

    if (this.mode === 'play' && !this.devState.freeFly) {
      if (edge(0)) {
        const pose = this.engine.getActivePose();
        if (pose.seatedId) this.engine.standUp();
        else this.engine.findBestInteraction()?.execute();
      }
      if (edge(1)) {
        const pose = this.engine.getActivePose();
        if (pose.seatedId) this.engine.standUp();
        else pose.crouched = !pose.crouched;
      }
      if (edge(2)) window.dispatchEvent(new CustomEvent('vv-toggle-phone'));
      if (edge(3)) window.dispatchEvent(new CustomEvent('vv-toggle-view'));
    }
    if (edge(9)) {
      this.cb.onPauseRequest();
    }

    this.prevGamepadButtons = pad.buttons.map((b) => b.pressed);
    return { moveX, moveZ, run };
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const frameMs = Math.max(0, now - this.lastFrameMs);
    const dt = Math.min(0.05, Math.max(0.001, frameMs / 1000));
    this.lastFrameMs = now;
    this.fpsAccumFrames += 1;

    const paused = this.mode === 'menu';
    this.engine.stepSimulation(dt, paused, this.devState.timeScale, this.devState.timePaused);

    const activeId = this.engine.state.activeProtagonist;
    const pose = this.engine.getActivePose();
    const season = this.engine.getSeason();

    if (season !== this.appliedSeason) {
      this.appliedSeason = season;
      this.world.applySeason(season);
    }

    if (pose.scene !== this.activeRenderedScene) {
      this.syncActiveSceneVisibility(pose.scene);
    }

    const gp = this.pollGamepad(dt);
    let moveSpeed = 0;

    if (this.mode === 'play' && this.devState.freeFly) {
      const kx = (this.keys.KeyD || this.keys.ArrowRight ? 1 : 0) - (this.keys.KeyA || this.keys.ArrowLeft ? 1 : 0);
      const kz = (this.keys.KeyW || this.keys.ArrowUp ? 1 : 0) - (this.keys.KeyS || this.keys.ArrowDown ? 1 : 0);
      const ky =
        (this.keys.Space || this.keys.KeyR ? 1 : 0) -
        (this.keys.KeyC || this.keys.ControlLeft || this.keys.ControlRight ? 1 : 0);
      const ix = THREE.MathUtils.clamp(kx + gp.moveX, -1, 1);
      const iz = THREE.MathUtils.clamp(kz - gp.moveZ, -1, 1);
      const turbo = this.keys.ShiftLeft || this.keys.ShiftRight || gp.run ? 2.5 : 1.0;
      const speed = this.devState.flySpeed * turbo;

      const cosP = Math.cos(this.flyPitch);
      const sinP = Math.sin(this.flyPitch);
      const sinY = Math.sin(this.flyYaw);
      const cosY = Math.cos(this.flyYaw);

      const fwdX = -sinY * cosP;
      const fwdY = sinP;
      const fwdZ = -cosY * cosP;
      const rightX = cosY;
      const rightZ = -sinY;

      const dx = fwdX * iz + rightX * ix;
      const dy = fwdY * iz + ky;
      const dz = fwdZ * iz + rightZ * ix;
      const len = Math.hypot(dx, dy, dz);
      if (len > 0.01) {
        this.flyPos.x += (dx / len) * speed * dt;
        this.flyPos.y += (dy / len) * speed * dt;
        this.flyPos.z += (dz / len) * speed * dt;
      }
      const p = clampFlyPosition(this.world, this.activeRenderedScene, this.flyPos.x, this.flyPos.y, this.flyPos.z);
      this.flyPos.set(p.x, p.y, p.z);

      this.camera.position.copy(this.flyPos);
      this.camera.rotation.set(this.flyPitch, this.flyYaw, 0);
      this.camPosCurrent.copy(this.flyPos);
    } else if (this.mode === 'play' && !pose.seatedId) {
      const kx = (this.keys.KeyD || this.keys.ArrowRight ? 1 : 0) - (this.keys.KeyA || this.keys.ArrowLeft ? 1 : 0);
      const kz = (this.keys.KeyS || this.keys.ArrowDown ? 1 : 0) - (this.keys.KeyW || this.keys.ArrowUp ? 1 : 0);
      const ix = THREE.MathUtils.clamp(kx + gp.moveX, -1, 1);
      const iz = THREE.MathUtils.clamp(kz + gp.moveZ, -1, 1);
      const len = Math.hypot(ix, iz);
      const running = Boolean(this.keys.ShiftLeft || this.keys.ShiftRight || gp.run) && !pose.crouched;
      const targetSpeed = pose.crouched ? 1.15 : running ? 4.35 : 2.2;

      const sinY = Math.sin(pose.yaw);
      const cosY = Math.cos(pose.yaw);
      const targetVx = len > 0.05 ? ((cosY * ix + sinY * iz) / Math.max(1, len)) * targetSpeed : 0;
      const targetVz = len > 0.05 ? ((-sinY * ix + cosY * iz) / Math.max(1, len)) * targetSpeed : 0;

      const dampFactor = len > 0.05 ? 12 : 16;
      this.vx = THREE.MathUtils.damp(this.vx, targetVx, dampFactor, dt);
      this.vz = THREE.MathUtils.damp(this.vz, targetVz, dampFactor, dt);

      const nextX = pose.x + this.vx * dt;
      const nextZ = pose.z + this.vz * dt;
      if (!this.isBlockedInScene(pose.scene, nextX, pose.z)) pose.x = nextX;
      else this.vx = 0;
      if (!this.isBlockedInScene(pose.scene, pose.x, nextZ)) pose.z = nextZ;
      else this.vz = 0;

      moveSpeed = Math.hypot(this.vx, this.vz);
      if (moveSpeed > 0.5) {
        soundEngine.playFootstep(running, pose.scene !== 'exterior');
      }
    } else {
      this.vx = THREE.MathUtils.damp(this.vx, 0, 12, dt);
      this.vz = THREE.MathUtils.damp(this.vz, 0, 12, dt);
    }

    const focusX = this.devState.freeFly ? this.flyPos.x : pose.x;
    const focusZ = this.devState.freeFly ? this.flyPos.z : pose.z;
    const streetLabelsEnabled = this.devState.panelOpen && this.devState.showStreetNames;
    const sectorLabelsEnabled = this.devState.panelOpen && this.devState.showSectorNames;
    const labelFlags = `${streetLabelsEnabled ? 1 : 0}:${sectorLabelsEnabled ? 1 : 0}`;
    if (
      this.world.updateDevLabels &&
      now - this.lastDevLabelsMs > 420 &&
      (Math.abs(focusX - this.lastDevLabelsX) > 18 ||
        Math.abs(focusZ - this.lastDevLabelsZ) > 18 ||
        labelFlags !== this.lastDevLabelFlags)
    ) {
      this.lastDevLabelsMs = now;
      this.lastDevLabelsX = focusX;
      this.lastDevLabelsZ = focusZ;
      this.lastDevLabelFlags = labelFlags;
      this.world.updateDevLabels(focusX, focusZ, streetLabelsEnabled, sectorLabelsEnabled);
    }
    this.updateAtmosphere(pose.scene, season, focusX, focusZ, dt);

    (['karim', 'prof', 'pere'] as ProtagonistId[]).forEach((pid) => {
      const pState = this.engine.state.characters[pid];
      const rig = this.protagonistRigs[pid];
      const sameScene = pState.scene === pose.scene;
      const isSelfFirstPerson = pid === activeId && !this.settings.thirdPerson && !this.devState.freeFly;
      // En vol libre, la caméra démarre dans la tête du protagoniste actif : son modèle,
      // coupé par le plan proche, apparaissait comme une courbe noire flottante.
      const selfGround = groundHeightAt(this.world, pState.scene, pState.x, pState.z);
      const cameraInsideSelf =
        pid === activeId &&
        this.devState.freeFly &&
        Math.hypot(this.camera.position.x - pState.x, this.camera.position.z - pState.z) < 1.5 &&
        selfGround !== null &&
        Math.abs(this.camera.position.y - selfGround - 1) < 2.5;
      rig.group.visible = sameScene && !isSelfFirstPerson && !cameraInsideSelf;
      if (rig.group.visible) {
        if (selfGround === null) rig.group.visible = false;
        else {
          rig.group.position.set(pState.x, selfGround, pState.z);
          rig.group.rotation.y = pState.yaw;
          rig.updateAnimation(
            dt,
            pid === activeId ? moveSpeed : 0,
            Boolean(pState.seatedId),
            pState.crouched,
            this.engine.state.worldTimeSec,
          );
        }
      }
    });

    Object.values(this.engine.state.npcs).forEach((npc) => {
      const rig = this.npcRigs[npc.id];
      if (!rig) return;
      rig.group.visible = npc.scene === pose.scene;
      if (rig.group.visible) {
        const ny = groundHeightAt(this.world, npc.scene, npc.x, npc.z);
        if (ny === null) rig.group.visible = false;
        else {
          rig.group.position.set(npc.x, ny, npc.z);
          rig.group.rotation.y = npc.yaw + Math.PI;
          const npcMovingSpeed = !npc.talking && npc.wait <= 0 ? 1.3 : 0;
          rig.updateAnimation(dt, npcMovingSpeed, false, false, this.engine.state.worldTimeSec);
        }
      }
    });

    if (!this.devState.freeFly) {
      const targetEye = pose.seatedId ? 1.16 : pose.crouched ? 1.12 : 1.65;
      this.currentEyeHeight = THREE.MathUtils.damp(this.currentEyeHeight, targetEye, 9, dt);
      if (!this.settings.reducedMotion && moveSpeed > 0.3 && !pose.seatedId) {
        this.bobTimer += dt * (moveSpeed * 2.4);
      }
      const bobY = !this.settings.reducedMotion && moveSpeed > 0.3 ? Math.sin(this.bobTimer * 2) * 0.022 : 0;

      const groundY = groundHeightAt(this.world, pose.scene, pose.x, pose.z);
      if (groundY !== null) {
        if (this.settings.thirdPerson) {
          const maxDist = pose.scene === 'exterior' ? 3.3 : 2.15;
          const shoulder = pose.scene === 'exterior' ? 0.28 : 0.16;
          const dirX = Math.sin(pose.yaw);
          const dirZ = Math.cos(pose.yaw);
          const rightX = Math.cos(pose.yaw);
          const rightZ = -Math.sin(pose.yaw);

          let chosenDist = maxDist;
          for (const factor of [1.0, 0.72, 0.45]) {
            const testX = pose.x + dirX * (maxDist * factor) + rightX * shoulder * factor;
            const testZ = pose.z + dirZ * (maxDist * factor) + rightZ * shoulder * factor;
            if (!this.isBlockedInScene(pose.scene, testX, testZ)) {
              chosenDist = maxDist * factor;
              break;
            }
            chosenDist = 0.85;
          }

          const safeX = pose.x + dirX * chosenDist + rightX * shoulder * (chosenDist / maxDist);
          const safeZ = pose.z + dirZ * chosenDist + rightZ * shoulder * (chosenDist / maxDist);
          const camGround = groundHeightAt(this.world, pose.scene, safeX, safeZ);
          const desiredY = Math.max(groundY + 1.72, (camGround ?? groundY) + 1.62) + Math.sin(-pose.pitch) * 0.9;

          if (this.snapCameraNextFrame) {
            this.camPosCurrent.set(safeX, desiredY, safeZ);
            this.snapCameraNextFrame = false;
          } else {
            this.camPosCurrent.set(
              THREE.MathUtils.damp(this.camPosCurrent.x, safeX, 14, dt),
              THREE.MathUtils.damp(this.camPosCurrent.y, desiredY, 14, dt),
              THREE.MathUtils.damp(this.camPosCurrent.z, safeZ, 14, dt),
            );
          }
          this.camTargetCurrent.set(
            pose.x + rightX * (shoulder * 0.45),
            groundY + 1.46,
            pose.z + rightZ * (shoulder * 0.45),
          );
          this.camera.position.copy(this.camPosCurrent);
          this.camera.lookAt(this.camTargetCurrent);
        } else {
          this.snapCameraNextFrame = false;
          this.camera.position.set(pose.x, groundY + this.currentEyeHeight + bobY, pose.z);
          this.camera.rotation.set(pose.pitch, pose.yaw, 0);
          this.camPosCurrent.copy(this.camera.position);
        }
      }
    }

    this.world.farRelief?.update(this.camera);
    this.world.bakedStreamer?.update(this.camera.position);
    this.updateTreeLod(now);

    if (this.mode === 'play' && !this.devState.freeFly) {
      const nextLabel = pose.seatedId ? 'Se lever' : (this.engine.findBestInteraction()?.label ?? null);
      if (nextLabel !== this.lastPrompt) {
        this.lastPrompt = nextLabel;
        this.cb.onPromptChange(nextLabel);
      }
    } else if (this.lastPrompt !== null) {
      this.lastPrompt = null;
      this.cb.onPromptChange(null);
    }

    if (now - this.lastMinimapMs > 120) {
      this.lastMinimapMs = now;
      const miniYaw = this.devState.freeFly ? this.flyYaw : pose.yaw;
      if (
        pose.scene !== this.lastMiniScene ||
        Math.abs(focusX - this.lastMiniX) > 0.15 ||
        Math.abs(focusZ - this.lastMiniZ) > 0.15 ||
        Math.abs(miniYaw - this.lastMiniYaw) > 0.02
      ) {
        this.renderMinimap(focusX, focusZ, miniYaw);
      }
    }

    this.renderer.render(this.scene, this.camera);

    this.frameTelemetry.push(frameMs);
    if (now - this.perfAccumMs >= 600) {
      const elapsedMs = now - this.perfAccumMs;
      this.perfAccumMs = now;
      this.cb.onFpsUpdate?.(Math.round((this.fpsAccumFrames * 1000) / elapsedMs));
      this.fpsAccumFrames = 0;
      const stats = this.frameTelemetry.snapshot({
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        pendingTiles: this.world.bakedStreamer?.pendingCount ?? 0,
      });
      this.cb.onPerfUpdate?.(stats);
      const next = nextQualityState(stats, this.qualityState);
      const tierChanged = next.tier !== this.qualityState.tier || next.mode !== this.qualityState.mode;
      // Toujours conserver l'état : les compteurs d'hystérésis (aboveBudget/belowBudget)
      // doivent s'accumuler d'une fenêtre à l'autre, sinon le palier ne change jamais.
      this.qualityState = next;
      if (tierChanged) this.applyQuality();
      this.cb.onQualityUpdate?.(this.qualityState);
    }
  };

  private updateAtmosphere(sceneId: SceneId, season: SeasonId, px: number, pz: number, dt: number): void {
    if (sceneId !== 'exterior') {
      this.scene.background = SKY_INTERIOR;
      this.snowPoints.visible = false;
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(SKY_INTERIOR);
        this.scene.fog.density = 0.011;
      }
      return;
    }

    const hour = (this.engine.state.worldTimeSec / 3600) % 24;
    const atmo = this.sky.update(hour, season, px, pz);
    // L'anneau est en Y relatif au spectateur : il doit suivre l'altitude
    // absolue du sol, pas Y = 0. Le dôme de ciel, lui, suit la caméra.
    const ground = groundHeightAt(this.world, sceneId, px, pz);
    if (ground !== null) this.horizon.position.set(px, horizonWorldY(ground), pz);
    this.sky.group.position.y = this.camera.position.y;

    this.scene.background = atmo.horizonColor;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(atmo.horizonColor);
      this.scene.fog.density = annecyFogDensity(this.world.fogDensity ?? FOG_DENSITY_BASE, atmo.fogDensity);
    }

    this.hemi.color.copy(atmo.hemiSkyColor);
    this.hemi.groundColor.copy(atmo.hemiGroundColor);
    this.hemi.intensity = atmo.hemiIntensity;

    this.sun.position.copy(atmo.sunDir).multiplyScalar(80);
    this.sun.color.copy(atmo.sunColor);
    this.sun.intensity = atmo.sunIntensity;

    this.world.setLampGlow(atmo.nightLampFactor);

    const lamps = this.world.lamps;
    if (this.settings.quality !== 'low' && lamps.length > 0 && atmo.nightLampFactor > 0.05) {
      let bestA = lamps[0];
      let distA = Infinity;
      for (const lp of lamps) {
        const d2 = (lp.x - px) * (lp.x - px) + (lp.z - pz) * (lp.z - pz);
        if (d2 < distA) {
          distA = d2;
          bestA = lp;
        }
      }
      this.lampLightA.visible = true;
      this.lampLightA.position.set(bestA.x, bestA.y + 3.4, bestA.z);
      this.lampLightA.intensity = atmo.nightLampFactor * 2.3;
    } else {
      this.lampLightA.visible = false;
      this.lampLightA.intensity = 0;
    }

    // Flocons hivernaux légers autour de la caméra
    const showSnow = season === 'winter';
    this.snowPoints.visible = showSnow;
    if (showSnow) {
      const baseY = this.camera.position.y - 6;
      this.snowPoints.position.set(px, baseY, pz);
      const attr = this.snowGeo.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const t = performance.now() * 0.001;
      for (let i = 0; i < arr.length / 3; i++) {
        let sy = arr[i * 3 + 1] - this.snowVelocities[i * 2] * dt;
        if (sy < 0) sy += 20;
        arr[i * 3 + 1] = sy;
        arr[i * 3] += Math.sin(t * 0.9 + this.snowVelocities[i * 2 + 1]) * 0.45 * dt;
        if (arr[i * 3] > 22) arr[i * 3] -= 44;
        if (arr[i * 3] < -22) arr[i * 3] += 44;
      }
      attr.needsUpdate = true;
    }
  }

  private renderMinimap(focusX: number, focusZ: number, focusYaw: number): void {
    const canvas = this.minimapCanvas;
    if (!canvas || this.mode === 'menu') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pose = this.engine.getActivePose();
    this.lastMiniX = focusX;
    this.lastMiniZ = focusZ;
    this.lastMiniYaw = focusYaw;
    this.lastMiniScene = pose.scene;

    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 1, 0, Math.PI * 2);
    ctx.clip();

    if (pose.scene === 'exterior') {
      const src = this.world.minimapCanvas;
      const { px, py, cropR, scale } = minimapCrop(focusX, focusZ, this.world.hw, this.world.km, src.width, 70, w);

      ctx.drawImage(src, px - cropR, py - cropR, cropR * 2, cropR * 2, 0, 0, w, h);
      ctx.fillStyle = 'rgba(14, 19, 27, 0.16)';
      ctx.fillRect(0, 0, w, h);

      const toMini = (wx: number, wz: number) =>
        [w / 2 + (wx - focusX) * scale, h / 2 + (wz - focusZ) * scale] as const;

      const [ax, az] = toMini(this.world.aptDoor.x, this.world.aptDoor.z);
      ctx.fillStyle = '#e9a46b';
      ctx.fillRect(ax - 3.5, az - 3.5, 7, 7);

      const [sx, sz] = toMini(this.world.schoolDoor.x, this.world.schoolDoor.z);
      ctx.fillStyle = '#a9cf8e';
      ctx.fillRect(sx - 3.5, sz - 3.5, 7, 7);
    } else {
      ctx.fillStyle = '#18202b';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(233, 234, 223, 0.3)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(20, 26, w - 40, h - 52);
      const rx = w / 2 + (focusX / 5.5) * (w * 0.34);
      const rz = h / 2 + (focusZ / 4.5) * (h * 0.32);

      ctx.strokeStyle = 'rgba(233, 234, 223, 0.85)';
      ctx.beginPath();
      ctx.moveTo(rx, rz);
      ctx.lineTo(rx - Math.sin(focusYaw) * 14, rz - Math.cos(focusYaw) * 14);
      ctx.stroke();

      ctx.fillStyle = '#e9a46b';
      ctx.beginPath();
      ctx.arc(rx, rz, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.strokeStyle = '#f3f4ec';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2);
    ctx.lineTo(w / 2 - Math.sin(focusYaw) * 16, h / 2 - Math.cos(focusYaw) * 16);
    ctx.stroke();

    ctx.fillStyle = this.devState.freeFly ? '#7cc4ff' : '#e9a46b';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.releasePointerLockSilently();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('mousedown', this.handleMouseDown);
    this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('pointerlockerror', this.handlePointerLockError);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.snowGeo.dispose();
    this.snowMat.dispose();
    this.impostorGeo?.dispose();
    this.impostorMaterials.forEach((m) => m.dispose());
    this.impostorTextures.forEach((t) => t.dispose());
    this.sky.dispose();
    this.scene.remove(this.debugOverlays);
    this.debugOverlays.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments || object instanceof THREE.Points) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
    this.scene.remove(this.horizon);
    (this.horizon.userData.dispose as (() => void) | undefined)?.();
    Object.values(this.protagonistRigs).forEach((r) => r.dispose());
    Object.values(this.npcRigs).forEach((r) => r.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
