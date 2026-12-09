import * as THREE from 'three';
import {
  buildTrajectoryPreview,
  clampDeltaTime,
  computeScreenLaunchSolution,
  findEarliestTargetHit,
  stepBallisticBody,
} from './physics.ts';
import { ParticleBurstManager } from './ParticleBurst.ts';
import { buildWaveBlueprints, TargetFactory, type ActiveTarget } from './TargetFactory.ts';
import {
  GAME_CONFIG,
  type GameSnapshot,
  type LaunchSolution,
  type Vec2,
  type Vec3,
} from './types.ts';

interface ActiveProjectile {
  mesh: THREE.Mesh;
  trailMeshes: THREE.Mesh[];
  history: Vec3[];
  position: Vec3;
  velocity: Vec3;
  age: number;
  hitSomething: boolean;
}

export type SnapshotListener = (snapshot: GameSnapshot) => void;

/**
 * Core Three.js controller for Hex-Shot.
 * Manages scene setup, Raycaster slingshot aiming, ballistic projectiles, targets, and cleanup.
 */
export class HexShotGame {
  private readonly container: HTMLElement;
  private readonly onSnapshot: SnapshotListener;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  private readonly targetFactory = new TargetFactory();
  private readonly burstManager: ParticleBurstManager;

  // Shared disposable assets owned by HexShotGame
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  // Launcher visuals
  private readonly readyOrbMesh: THREE.Mesh;
  private readonly leftBandLine: THREE.Line;
  private readonly rightBandLine: THREE.Line;
  private readonly leftForkTip = new THREE.Vector3(-0.62, GAME_CONFIG.launchOrigin.y + 0.28, GAME_CONFIG.launchOrigin.z);
  private readonly rightForkTip = new THREE.Vector3(0.62, GAME_CONFIG.launchOrigin.y + 0.28, GAME_CONFIG.launchOrigin.z);

  // Trajectory preview pool
  private readonly trajectoryDots: THREE.Mesh[] = [];
  private readonly trajectoryDotMat: THREE.MeshBasicMaterial;
  private readonly landingReticle: THREE.Mesh;
  private readonly landingReticleMat: THREE.MeshBasicMaterial;

  // Shared projectile assets
  private readonly projectileGeo: THREE.SphereGeometry;
  private readonly projectileMat: THREE.MeshStandardMaterial;
  private readonly trailGeo: THREE.SphereGeometry;
  private readonly trailMat: THREE.MeshBasicMaterial;

  // Active gameplay entities
  private readonly targets: ActiveTarget[] = [];
  private readonly projectiles: ActiveProjectile[] = [];

  // Camera base & shake
  private readonly baseCameraPos = new THREE.Vector3(0, 6.5, 14.9);
  private readonly cameraLookTarget = new THREE.Vector3(0, 1.05, -1.8);
  private shakeIntensity = 0;

  // Aiming & Raycaster hover state
  private activePointerId: number | null = null;
  private dragStartScreen: Vec2 | null = null;
  private dragViewportHeight = 720;
  private isAiming = false;
  private currentSolution: LaunchSolution | null = null;
  private isLockedOnTarget = false;
  private hoveredTargetId: string | null = null;

  // Game state
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private ammo = GAME_CONFIG.initialAmmo;
  private hits = 0;
  private shotsFired = 0;
  private wave = 1;
  private nextWaveDelay = 0;
  private isGameOver = false;
  private lastEventText = '';
  private idleClock = 0;

  // Loop lifecycle
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private disposed = false;

  constructor(container: HTMLElement, onSnapshot: SnapshotListener) {
    this.container = container;
    this.onSnapshot = onSnapshot;

    // 1. Scene & fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090e1c);
    this.scene.fog = new THREE.FogExp2(0x090e1c, 0.022);

    // 2. Camera
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 100);
    this.updateCameraProjection(width, height);

    // 3. Renderer (cap pixelRatio <= 2 for mobile thermal & FPS hygiene)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.burstManager = new ParticleBurstManager(this.scene);

    // 4. Lighting & stylized hex arena
    this.buildLights();
    this.buildArena();

    // 5. Launcher slingshot pedestal
    const launcher = this.buildLauncher();
    this.readyOrbMesh = launcher.readyOrbMesh;
    this.leftBandLine = launcher.leftBandLine;
    this.rightBandLine = launcher.rightBandLine;

    // 6. Trajectory preview pool
    this.trajectoryDotMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.85,
      }),
    );
    const dotGeo = this.trackGeo(new THREE.SphereGeometry(0.085, 10, 10));
    for (let i = 0; i <= GAME_CONFIG.trajectorySteps; i++) {
      const dot = new THREE.Mesh(dotGeo, this.trajectoryDotMat);
      dot.visible = false;
      this.scene.add(dot);
      this.trajectoryDots.push(dot);
    }

    const reticleGeo = this.trackGeo(new THREE.RingGeometry(0.36, 0.54, 6));
    this.landingReticleMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.landingReticle = new THREE.Mesh(reticleGeo, this.landingReticleMat);
    this.landingReticle.rotation.x = -Math.PI * 0.5;
    this.landingReticle.visible = false;
    this.scene.add(this.landingReticle);

    // 7. Shared projectile geometry & material
    this.projectileGeo = this.trackGeo(
      new THREE.SphereGeometry(GAME_CONFIG.projectileRadius, 20, 20),
    );
    this.projectileMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x0284c7,
        emissiveIntensity: 1.2,
        roughness: 0.2,
        metalness: 0.3,
      }),
    );
    this.trailGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 8));
    this.trailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
      }),
    );

    // 8. Spawn Wave 1 & wire events
    this.spawnWave(1);
    this.bindEvents();
    this.emitSnapshot();

    // 9. Start frame loop
    this.lastFrameMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.animate);
  }

  public getSnapshot(): GameSnapshot {
    return {
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      ammo: this.ammo,
      hits: this.hits,
      shotsFired: this.shotsFired,
      wave: this.wave,
      remainingTargets: this.targets.length,
      inFlightProjectiles: this.projectiles.length,
      isAiming: this.isAiming,
      aimPower: this.currentSolution?.valid ? this.currentSolution.powerRatio : 0,
      isLockedOnTarget: this.isLockedOnTarget,
      isGameOver: this.isGameOver,
      lastEventText: this.lastEventText,
    };
  }

  public restart(): void {
    this.cancelAiming();
    this.clearProjectiles();
    this.clearTargets();
    this.burstManager.clear();

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.ammo = GAME_CONFIG.initialAmmo;
    this.hits = 0;
    this.shotsFired = 0;
    this.wave = 1;
    this.nextWaveDelay = 0;
    this.isGameOver = false;
    this.shakeIntensity = 0;
    this.lastEventText = '已重置，开始第 1 波！';

    this.spawnWave(1);
    this.resetLauncherVisuals();
    this.emitSnapshot();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.unbindEvents();
    this.clearProjectiles();
    this.clearTargets();
    this.burstManager.dispose();
    this.targetFactory.dispose();

    for (const geo of this.ownedGeometries) {
      geo.dispose();
    }
    this.ownedGeometries.length = 0;

    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.ownedGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.ownedMaterials.push(mat);
    return mat;
  }

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.9);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.85);
    keyLight.position.set(8, 15, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-10, 7, -12);
    this.scene.add(rimLight);

    const launcherGlow = new THREE.PointLight(0x38bdf8, 1.4, 8);
    launcherGlow.position.set(
      GAME_CONFIG.launchOrigin.x,
      GAME_CONFIG.launchOrigin.y + 0.6,
      GAME_CONFIG.launchOrigin.z,
    );
    this.scene.add(launcherGlow);
  }

  private buildArena(): void {
    // Hexagonal stage deck
    const deckGeo = this.trackGeo(new THREE.CylinderGeometry(13.5, 14.2, 0.5, 6));
    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x111a2e,
        roughness: 0.78,
        metalness: 0.22,
      }),
    );
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.set(0, -0.25, -1.2);
    deck.receiveShadow = true;
    this.scene.add(deck);

    // Glowing hex rim border
    const deckEdgesGeo = this.trackGeo(new THREE.EdgesGeometry(deckGeo));
    const deckEdgesMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: 0x1d4ed8,
        transparent: true,
        opacity: 0.65,
      }),
    );
    const deckRim = new THREE.LineSegments(deckEdgesGeo, deckEdgesMat);
    deckRim.position.copy(deck.position);
    this.scene.add(deckRim);

    // Subtle distance guide strips & grid for crisp 3D spatial depth perception
    const grid = new THREE.GridHelper(20, 20, 0x1e3a8a, 0x172554);
    grid.position.set(0, 0.01, -1.2);
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const m of gridMaterials) {
      this.trackMat(m);
    }
    this.trackGeo(grid.geometry);
    this.scene.add(grid);

    // Lane side pylons for visual framing
    const pylonGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.28, 2.6, 6));
    const pylonMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x0f172a,
        roughness: 0.5,
        metalness: 0.6,
      }),
    );
    const capGeo = this.trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 6));
    const capMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
      }),
    );

    const pylonCoords: Array<[number, number]> = [
      [-6.2, -1.2],
      [6.2, -1.2],
      [-6.8, -6.8],
      [6.8, -6.8],
    ];
    for (const [px, pz] of pylonCoords) {
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.set(px, 1.3, pz);
      pylon.castShadow = true;
      this.scene.add(pylon);

      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(px, 2.66, pz);
      this.scene.add(cap);
    }
  }

  private buildLauncher(): {
    readyOrbMesh: THREE.Mesh;
    leftBandLine: THREE.Line;
    rightBandLine: THREE.Line;
  } {
    const ox = GAME_CONFIG.launchOrigin.x;
    const oz = GAME_CONFIG.launchOrigin.z;

    // Hex pedestal base
    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(1.05, 1.25, 0.32, 6));
    const baseMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.4,
        metalness: 0.65,
      }),
    );
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(ox, 0.16, oz);
    base.receiveShadow = true;
    base.castShadow = true;
    this.scene.add(base);

    // Twin slingshot forks
    const forkGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 1.35, 6));
    const forkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.4,
        roughness: 0.35,
        metalness: 0.7,
      }),
    );

    const leftFork = new THREE.Mesh(forkGeo, forkMat);
    leftFork.position.set(ox - 0.56, 0.85, oz);
    leftFork.rotation.z = 0.16;
    leftFork.castShadow = true;
    this.scene.add(leftFork);

    const rightFork = new THREE.Mesh(forkGeo, forkMat);
    rightFork.position.set(ox + 0.56, 0.85, oz);
    rightFork.rotation.z = -0.16;
    rightFork.castShadow = true;
    this.scene.add(rightFork);

    // Ready orb in cradle
    const readyOrbGeo = this.trackGeo(
      new THREE.SphereGeometry(GAME_CONFIG.projectileRadius, 20, 20),
    );
    const readyOrbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x0284c7,
        emissiveIntensity: 1.0,
        roughness: 0.2,
        metalness: 0.3,
      }),
    );
    const readyOrbMesh = new THREE.Mesh(readyOrbGeo, readyOrbMat);
    readyOrbMesh.position.set(ox, GAME_CONFIG.launchOrigin.y, oz);
    readyOrbMesh.castShadow = true;
    this.scene.add(readyOrbMesh);

    // Elastic slingshot bands
    const bandMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.9,
      }),
    );

    const leftBandGeo = this.trackGeo(
      new THREE.BufferGeometry().setFromPoints([this.leftForkTip, readyOrbMesh.position]),
    );
    const rightBandGeo = this.trackGeo(
      new THREE.BufferGeometry().setFromPoints([this.rightForkTip, readyOrbMesh.position]),
    );

    const leftBandLine = new THREE.Line(leftBandGeo, bandMat);
    const rightBandLine = new THREE.Line(rightBandGeo, bandMat);
    this.scene.add(leftBandLine);
    this.scene.add(rightBandLine);

    return { readyOrbMesh, leftBandLine, rightBandLine };
  }

  private spawnWave(waveNumber: number): void {
    this.clearTargets();
    const blueprints = buildWaveBlueprints(waveNumber);
    for (const bp of blueprints) {
      const target = this.targetFactory.createTarget(bp);
      this.scene.add(target.group);
      this.targets.push(target);
    }
  }

  private clearTargets(): void {
    for (const target of this.targets) {
      this.scene.remove(target.group);
      this.targetFactory.disposeTarget(target);
    }
    this.targets.length = 0;
  }

  private clearProjectiles(): void {
    for (const proj of this.projectiles) {
      this.scene.remove(proj.mesh);
      for (const dot of proj.trailMeshes) {
        this.scene.remove(dot);
      }
    }
    this.projectiles.length = 0;
  }

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.handlePointerDown);
    el.addEventListener('pointermove', this.handlePointerMove);
    el.addEventListener('pointerup', this.handlePointerUp);
    el.addEventListener('pointercancel', this.handlePointerCancel);
    el.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private unbindEvents(): void {
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.handlePointerDown);
    el.removeEventListener('pointermove', this.handlePointerMove);
    el.removeEventListener('pointerup', this.handlePointerUp);
    el.removeEventListener('pointercancel', this.handlePointerCancel);
    el.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
  }

  private getLocalPointer(clientX: number, clientY: number): { point: Vec2; rect: DOMRect } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return {
      rect,
      point: {
        x: clientX - rect.left,
        y: clientY - rect.top,
      },
    };
  }

  private updateHoverTarget(clientX: number, clientY: number): void {
    const local = this.getLocalPointer(clientX, clientY);
    if (!local || this.isGameOver || this.targets.length === 0) {
      this.setHoveredTarget(null);
      return;
    }

    // Raycaster screen-to-3D target hover highlight
    this.pointerNdc.x = (local.point.x / local.rect.width) * 2 - 1;
    this.pointerNdc.y = -(local.point.y / local.rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const groups = this.targets.map((t) => t.group);
    const hits = this.raycaster.intersectObjects(groups, true);
    if (hits.length === 0) {
      this.setHoveredTarget(null);
      return;
    }

    let obj: THREE.Object3D | null = hits[0].object;
    while (obj && obj.parent && obj.parent !== this.scene) {
      obj = obj.parent;
    }
    const matched = this.targets.find((t) => t.group === obj);
    this.setHoveredTarget(matched ? matched.blueprint.id : null);
  }

  private setHoveredTarget(targetId: string | null): void {
    if (this.hoveredTargetId === targetId) return;
    this.hoveredTargetId = targetId;
    this.renderer.domElement.style.cursor = targetId ? 'pointer' : 'crosshair';
    for (const target of this.targets) {
      if (target.locked) continue;
      const haloMat = target.haloMesh.material as THREE.MeshBasicMaterial;
      haloMat.opacity = target.blueprint.id === targetId ? 0.72 : 0.38;
    }
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    // Right-click cancels aiming
    if (event.button === 2) {
      this.cancelAiming();
      return;
    }
    if (event.button !== 0 || this.isGameOver || this.ammo <= 0 || this.nextWaveDelay > 0) {
      return;
    }

    const local = this.getLocalPointer(event.clientX, event.clientY);
    if (!local) return;

    this.setHoveredTarget(null);
    this.activePointerId = event.pointerId;
    this.dragStartScreen = local.point;
    this.dragViewportHeight = local.rect.height;
    this.isAiming = true;
    this.currentSolution = null;
    this.isLockedOnTarget = false;

    try {
      this.renderer.domElement.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without active capture target
    }

    this.emitSnapshot();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.isAiming) {
      this.updateHoverTarget(event.clientX, event.clientY);
      return;
    }
    if (event.pointerId !== this.activePointerId || !this.dragStartScreen) {
      return;
    }

    const local = this.getLocalPointer(event.clientX, event.clientY);
    if (!local) return;

    this.currentSolution = computeScreenLaunchSolution(
      this.dragStartScreen,
      local.point,
      this.dragViewportHeight,
      GAME_CONFIG,
    );
    this.refreshAimingVisuals();
    this.emitSnapshot();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.isAiming || event.pointerId !== this.activePointerId) {
      return;
    }

    try {
      this.renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }

    const solution = this.currentSolution;
    this.cancelAiming();

    if (solution?.valid && this.ammo > 0 && !this.isGameOver && this.nextWaveDelay <= 0) {
      this.fireProjectile(solution.velocity);
    }
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.activePointerId) {
      this.cancelAiming();
    }
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (this.isAiming) {
      this.cancelAiming();
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.isAiming) {
      this.cancelAiming();
    } else if (event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey) {
      this.restart();
    }
  };

  private readonly handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.updateCameraProjection(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
  };

  private updateCameraProjection(width: number, height: number): void {
    const aspect = width / height;
    const isPortrait = aspect < 0.85;
    this.camera.fov = isPortrait ? 60 : 48;
    this.camera.aspect = aspect;
    this.baseCameraPos.set(0, isPortrait ? 7.4 : 6.5, isPortrait ? 16.4 : 14.9);
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.cameraLookTarget);
    this.camera.updateProjectionMatrix();
  }

  private cancelAiming(): void {
    this.isAiming = false;
    this.activePointerId = null;
    this.dragStartScreen = null;
    this.currentSolution = null;
    this.isLockedOnTarget = false;
    this.hideTrajectoryPreview();
    this.clearTargetLocks();
    this.resetLauncherVisuals();
    this.emitSnapshot();
  }

  private resetLauncherVisuals(): void {
    const canShowOrb = this.ammo > 0 && !this.isGameOver;
    this.readyOrbMesh.visible = canShowOrb;
    this.readyOrbMesh.position.set(
      GAME_CONFIG.launchOrigin.x,
      GAME_CONFIG.launchOrigin.y,
      GAME_CONFIG.launchOrigin.z,
    );
    this.updateSlingshotBands(this.readyOrbMesh.position, canShowOrb);
  }

  private updateSlingshotBands(orbPos: THREE.Vector3, visible: boolean): void {
    this.leftBandLine.visible = visible;
    this.rightBandLine.visible = visible;
    if (!visible) return;

    const leftAttr = this.leftBandLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    leftAttr.setXYZ(0, this.leftForkTip.x, this.leftForkTip.y, this.leftForkTip.z);
    leftAttr.setXYZ(1, orbPos.x, orbPos.y, orbPos.z);
    leftAttr.needsUpdate = true;

    const rightAttr = this.rightBandLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    rightAttr.setXYZ(0, this.rightForkTip.x, this.rightForkTip.y, this.rightForkTip.z);
    rightAttr.setXYZ(1, orbPos.x, orbPos.y, orbPos.z);
    rightAttr.needsUpdate = true;
  }

  private refreshAimingVisuals(): void {
    const sol = this.currentSolution;
    if (!this.isAiming || !sol?.valid) {
      this.hideTrajectoryPreview();
      this.clearTargetLocks();
      this.resetLauncherVisuals();
      this.isLockedOnTarget = false;
      return;
    }

    // Pull the cradle orb visually opposite the launch direction
    const pullVisualDist = 0.25 + sol.powerRatio * 1.15;
    const orbX = GAME_CONFIG.launchOrigin.x - Math.sin(sol.yaw) * pullVisualDist;
    const orbY = GAME_CONFIG.launchOrigin.y - sol.powerRatio * 0.14;
    const orbZ = GAME_CONFIG.launchOrigin.z + Math.cos(sol.yaw) * pullVisualDist;

    this.readyOrbMesh.visible = true;
    this.readyOrbMesh.position.set(orbX, orbY, orbZ);
    this.updateSlingshotBands(this.readyOrbMesh.position, true);

    // Compute live trajectory preview against current target positions
    const colliders = this.targets.map((t) => this.targetFactory.toCollider(t));
    const preview = buildTrajectoryPreview(
      GAME_CONFIG.launchOrigin,
      sol.velocity,
      colliders,
      GAME_CONFIG,
    );

    const locked = preview.lockedTargetId !== null;
    this.isLockedOnTarget = locked;
    const previewColor = locked ? 0x34d399 : 0x38bdf8;
    this.trajectoryDotMat.color.setHex(previewColor);
    this.landingReticleMat.color.setHex(previewColor);

    for (let i = 0; i < this.trajectoryDots.length; i++) {
      const dot = this.trajectoryDots[i];
      const pt = preview.points[i];
      if (pt) {
        dot.visible = true;
        dot.position.set(pt.x, pt.y, pt.z);
        const taper = 1 - (i / Math.max(1, preview.points.length)) * 0.42;
        dot.scale.setScalar(taper);
      } else {
        dot.visible = false;
      }
    }

    if (preview.impactPoint) {
      this.landingReticle.visible = true;
      this.landingReticle.position.set(
        preview.impactPoint.x,
        locked ? preview.impactPoint.y : GAME_CONFIG.floorY + 0.04,
        preview.impactPoint.z,
      );
      if (locked) {
        this.landingReticle.lookAt(this.camera.position);
      } else {
        this.landingReticle.rotation.set(-Math.PI * 0.5, 0, 0);
      }
    } else {
      this.landingReticle.visible = false;
    }

    for (const target of this.targets) {
      this.targetFactory.setTargetLocked(target, target.blueprint.id === preview.lockedTargetId);
    }
  }

  private hideTrajectoryPreview(): void {
    for (const dot of this.trajectoryDots) {
      dot.visible = false;
    }
    this.landingReticle.visible = false;
  }

  private clearTargetLocks(): void {
    for (const target of this.targets) {
      this.targetFactory.setTargetLocked(target, false);
    }
  }

  private fireProjectile(velocity: Vec3): void {
    this.ammo = Math.max(0, this.ammo - 1);
    this.shotsFired += 1;

    const mesh = new THREE.Mesh(this.projectileGeo, this.projectileMat);
    mesh.position.set(
      GAME_CONFIG.launchOrigin.x,
      GAME_CONFIG.launchOrigin.y,
      GAME_CONFIG.launchOrigin.z,
    );
    mesh.castShadow = true;
    this.scene.add(mesh);

    const trailMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const tMesh = new THREE.Mesh(this.trailGeo, this.trailMat);
      tMesh.position.copy(mesh.position);
      tMesh.scale.setScalar(0.82 - i * 0.13);
      this.scene.add(tMesh);
      trailMeshes.push(tMesh);
    }

    this.projectiles.push({
      mesh,
      trailMeshes,
      history: [{ ...GAME_CONFIG.launchOrigin }],
      position: { ...GAME_CONFIG.launchOrigin },
      velocity: { ...velocity },
      age: 0,
      hitSomething: false,
    });

    this.lastEventText = '';
    this.resetLauncherVisuals();
    this.emitSnapshot();
  }

  private updateProjectiles(dt: number): void {
    let stateChanged = false;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.age += dt;

      const prevPos = proj.position;
      const { nextPosition, nextVelocity } = stepBallisticBody(
        prevPos,
        proj.velocity,
        dt,
        GAME_CONFIG.gravity,
      );

      // Swept segment-sphere hit check prevents high-speed tunneling
      const colliders = this.targets.map((t) => this.targetFactory.toCollider(t));
      const hit = findEarliestTargetHit(
        prevPos,
        nextPosition,
        GAME_CONFIG.projectileRadius,
        colliders,
      );

      if (hit) {
        proj.hitSomething = true;
        this.handleTargetHit(hit.target.id, hit.hitPoint);
        this.removeProjectileAt(i);
        stateChanged = true;
        continue;
      }

      proj.position = nextPosition;
      proj.velocity = nextVelocity;
      proj.mesh.position.set(nextPosition.x, nextPosition.y, nextPosition.z);

      // Update short trailing dots
      proj.history.unshift({ ...nextPosition });
      if (proj.history.length > proj.trailMeshes.length + 1) {
        proj.history.pop();
      }
      for (let tIdx = 0; tIdx < proj.trailMeshes.length; tIdx++) {
        const sample = proj.history[Math.min(tIdx + 1, proj.history.length - 1)];
        proj.trailMeshes[tIdx].position.set(sample.x, sample.y, sample.z);
      }

      // Check floor impact or out-of-bounds expiry
      const hitFloor = nextPosition.y <= GAME_CONFIG.floorY + GAME_CONFIG.projectileRadius;
      const outOfBounds =
        proj.age > 4.0 ||
        Math.abs(nextPosition.x) > 22 ||
        nextPosition.z < -26 ||
        nextPosition.z > 18;

      if (hitFloor || outOfBounds) {
        if (hitFloor) {
          this.burstManager.spawnBurst(
            new THREE.Vector3(nextPosition.x, GAME_CONFIG.floorY + 0.15, nextPosition.z),
            0x64748b,
            7,
          );
        }
        if (!proj.hitSomething && this.combo > 0) {
          this.combo = 0;
          this.lastEventText = '未命中，连击归零';
        }
        this.removeProjectileAt(i);
        stateChanged = true;
      }
    }

    if (stateChanged) {
      this.checkRoundProgression();
      this.emitSnapshot();
    }
  }

  private handleTargetHit(targetId: string, hitPoint: Vec3): void {
    const idx = this.targets.findIndex((t) => t.blueprint.id === targetId);
    if (idx === -1) return;

    const [target] = this.targets.splice(idx, 1);
    this.scene.remove(target.group);
    this.targetFactory.disposeTarget(target);

    this.combo += 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.hits += 1;
    const gained = target.blueprint.points * this.combo;
    this.score += gained;
    this.shakeIntensity = Math.min(0.28, 0.14 + this.combo * 0.03);

    this.burstManager.spawnBurst(
      new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z),
      target.blueprint.color,
      16,
    );

    this.lastEventText =
      this.combo > 1 ? `命中 +${gained} · COMBO x${this.combo}!` : `命中 +${gained}`;
  }

  private checkRoundProgression(): void {
    // Wave clear: award bonus ammo and queue next wave
    if (this.targets.length === 0 && this.nextWaveDelay <= 0 && !this.isGameOver) {
      this.wave += 1;
      this.ammo += GAME_CONFIG.waveClearBonusAmmo;
      this.nextWaveDelay = 0.7;
      this.lastEventText = `清场成功！进入 WAVE ${this.wave}（弹药 +${GAME_CONFIG.waveClearBonusAmmo}）`;
      this.resetLauncherVisuals();
      return;
    }

    // Game over: out of ammo with no active projectiles left and targets still standing
    if (
      this.ammo === 0 &&
      this.projectiles.length === 0 &&
      this.targets.length > 0 &&
      this.nextWaveDelay <= 0
    ) {
      this.isGameOver = true;
      this.cancelAiming();
      this.lastEventText = '弹药耗尽，本轮结束';
    }
  }

  private removeProjectileAt(index: number): void {
    const [proj] = this.projectiles.splice(index, 1);
    if (!proj) return;
    this.scene.remove(proj.mesh);
    for (const dot of proj.trailMeshes) {
      this.scene.remove(dot);
    }
  }

  private readonly animate = (nowMs: number): void => {
    if (this.disposed) return;

    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const dt = clampDeltaTime(rawDt, GAME_CONFIG.maxDt);

    this.idleClock += dt;

    // 1. Delayed next-wave spawn (handled inside game loop, zero leaked timers)
    if (this.nextWaveDelay > 0) {
      this.nextWaveDelay -= dt;
      if (this.nextWaveDelay <= 0) {
        this.nextWaveDelay = 0;
        this.spawnWave(this.wave);
        this.resetLauncherVisuals();
        this.emitSnapshot();
      }
    }

    // 2. Update targets
    for (const target of this.targets) {
      this.targetFactory.updateTarget(target, dt);
    }

    // 3. Keep ready orb subtly bobbing when idle, or refresh live trajectory while aiming
    if (this.isAiming && this.currentSolution?.valid) {
      const prevLocked = this.isLockedOnTarget;
      this.refreshAimingVisuals();
      if (prevLocked !== this.isLockedOnTarget) {
        this.emitSnapshot();
      }
    } else if (this.readyOrbMesh.visible) {
      this.readyOrbMesh.position.y =
        GAME_CONFIG.launchOrigin.y + Math.sin(this.idleClock * 3.2) * 0.05;
      this.updateSlingshotBands(this.readyOrbMesh.position, true);
    }

    // 4. Advance projectiles & hit particles
    this.updateProjectiles(dt);
    this.burstManager.update(dt);

    // 5. Camera hit-shake decay
    if (this.shakeIntensity > 0.001) {
      const sx = (Math.random() - 0.5) * this.shakeIntensity;
      const sy = (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.set(
        this.baseCameraPos.x + sx,
        this.baseCameraPos.y + sy,
        this.baseCameraPos.z,
      );
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.5);
    } else {
      this.camera.position.copy(this.baseCameraPos);
    }
    this.camera.lookAt(this.cameraLookTarget);

    this.renderer.render(this.scene, this.camera);
    this.rafId = window.requestAnimationFrame(this.animate);
  };

  private emitSnapshot(): void {
    this.onSnapshot(this.getSnapshot());
  }
}
