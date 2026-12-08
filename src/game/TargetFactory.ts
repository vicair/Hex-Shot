import * as THREE from 'three';
import type { TargetBlueprint, TargetCollider } from './types.ts';

export interface ActiveTarget {
  blueprint: TargetBlueprint;
  group: THREE.Group;
  haloMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  materialsToDispose: THREE.Material[];
  currentPosition: THREE.Vector3;
  elapsed: number;
  locked: boolean;
}

/**
 * Generates wave target layouts with escalating movement and depth variety.
 */
export function buildWaveBlueprints(wave: number): TargetBlueprint[] {
  const speedScale = 1 + (wave - 1) * 0.16;

  if (wave === 1) {
    return [
      {
        id: `w${wave}-t1`,
        archetype: 'standard',
        basePosition: { x: -3.1, y: 1.5, z: -1.8 },
        radius: 0.72,
        points: 100,
        color: 0x38bdf8,
        emissive: 0x0c4a6e,
        moveAmplitudeX: 0,
        moveSpeed: 0,
        bobAmplitudeY: 0.16,
        phaseOffset: 0.2,
      },
      {
        id: `w${wave}-t2`,
        archetype: 'standard',
        basePosition: { x: 0, y: 1.85, z: -3.8 },
        radius: 0.74,
        points: 100,
        color: 0x60a5fa,
        emissive: 0x1e3a8a,
        moveAmplitudeX: 0,
        moveSpeed: 0,
        bobAmplitudeY: 0.2,
        phaseOffset: 1.4,
      },
      {
        id: `w${wave}-t3`,
        archetype: 'standard',
        basePosition: { x: 3.2, y: 1.5, z: -1.9 },
        radius: 0.72,
        points: 100,
        color: 0x38bdf8,
        emissive: 0x0c4a6e,
        moveAmplitudeX: 0,
        moveSpeed: 0,
        bobAmplitudeY: 0.16,
        phaseOffset: 2.6,
      },
      {
        id: `w${wave}-t4`,
        archetype: 'crystal',
        basePosition: { x: -2.0, y: 2.75, z: -6.2 },
        radius: 0.68,
        points: 150,
        color: 0xf472b6,
        emissive: 0x831843,
        moveAmplitudeX: 0,
        moveSpeed: 0,
        bobAmplitudeY: 0.26,
        phaseOffset: 3.7,
      },
      {
        id: `w${wave}-t5`,
        archetype: 'moving',
        basePosition: { x: 1.4, y: 2.35, z: -6.8 },
        radius: 0.72,
        points: 200,
        color: 0xfbbf24,
        emissive: 0x78350f,
        moveAmplitudeX: 2.3,
        moveSpeed: 1.15,
        bobAmplitudeY: 0.14,
        phaseOffset: 0.9,
      },
    ];
  }

  // Wave 2+: dynamic formation with more moving drones & high-value crystals
  const layouts: Array<{
    archetype: TargetBlueprint['archetype'];
    x: number;
    y: number;
    z: number;
    ampX: number;
    speed: number;
  }> = [
    { archetype: 'standard', x: -3.5, y: 1.6, z: -1.6, ampX: 0.6, speed: 0.9 },
    { archetype: 'crystal', x: 0, y: 2.9, z: -4.2, ampX: 1.4, speed: 1.1 },
    { archetype: 'standard', x: 3.5, y: 1.6, z: -1.8, ampX: 0.6, speed: 0.9 },
    { archetype: 'moving', x: -1.8, y: 2.1, z: -6.4, ampX: 2.4, speed: 1.35 },
    { archetype: 'moving', x: 1.8, y: 2.8, z: -7.8, ampX: 2.7, speed: 1.5 },
  ];

  return layouts.map((item, idx) => {
    const isCrystal = item.archetype === 'crystal';
    const isMoving = item.archetype === 'moving';
    return {
      id: `w${wave}-t${idx + 1}`,
      archetype: item.archetype,
      basePosition: { x: item.x, y: item.y, z: item.z },
      radius: isCrystal ? 0.65 : 0.7,
      points: isMoving ? 200 : isCrystal ? 150 : 100,
      color: isMoving ? 0xfbbf24 : isCrystal ? 0xf472b6 : 0x38bdf8,
      emissive: isMoving ? 0x78350f : isCrystal ? 0x831843 : 0x0c4a6e,
      moveAmplitudeX: item.ampX,
      moveSpeed: item.speed * speedScale,
      bobAmplitudeY: isCrystal ? 0.26 : 0.16,
      phaseOffset: idx * 1.25 + wave * 0.7,
    };
  });
}

/**
 * Owns shared placeholder geometries and spawns target visual instances.
 * [Slice 2 Hook] Replace placeholder geometries here with Blender .glb loaded via GLTFLoader.
 */
export class TargetFactory {
  private readonly hexBodyGeo: THREE.CylinderGeometry;
  private readonly hexEdgesGeo: THREE.EdgesGeometry;
  private readonly crystalGeo: THREE.OctahedronGeometry;
  private readonly crystalEdgesGeo: THREE.EdgesGeometry;
  private readonly droneGeo: THREE.DodecahedronGeometry;
  private readonly haloGeo: THREE.RingGeometry;
  private readonly coreGeo: THREE.OctahedronGeometry;

  constructor() {
    this.hexBodyGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.78, 6);
    this.hexEdgesGeo = new THREE.EdgesGeometry(this.hexBodyGeo);
    this.crystalGeo = new THREE.OctahedronGeometry(0.68, 0);
    this.crystalEdgesGeo = new THREE.EdgesGeometry(this.crystalGeo);
    this.droneGeo = new THREE.DodecahedronGeometry(0.62, 0);
    this.haloGeo = new THREE.RingGeometry(0.76, 0.9, 6);
    this.coreGeo = new THREE.OctahedronGeometry(0.24, 0);
  }

  public createTarget(blueprint: TargetBlueprint): ActiveTarget {
    const group = new THREE.Group();
    const materialsToDispose: THREE.Material[] = [];

    const bodyMat = new THREE.MeshStandardMaterial({
      color: blueprint.color,
      emissive: blueprint.emissive,
      emissiveIntensity: 0.65,
      roughness: 0.28,
      metalness: 0.35,
    });
    materialsToDispose.push(bodyMat);

    const wireMat = new THREE.LineBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.55,
    });
    materialsToDispose.push(wireMat);

    const haloMat = new THREE.MeshBasicMaterial({
      color: blueprint.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.38,
    });
    materialsToDispose.push(haloMat);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    materialsToDispose.push(coreMat);

    let mainMesh: THREE.Mesh;
    if (blueprint.archetype === 'crystal') {
      mainMesh = new THREE.Mesh(this.crystalGeo, bodyMat);
      const edges = new THREE.LineSegments(this.crystalEdgesGeo, wireMat);
      mainMesh.add(edges);
    } else if (blueprint.archetype === 'moving') {
      mainMesh = new THREE.Mesh(this.droneGeo, bodyMat);
    } else {
      mainMesh = new THREE.Mesh(this.hexBodyGeo, bodyMat);
      mainMesh.rotation.x = Math.PI * 0.5;
      const edges = new THREE.LineSegments(this.hexEdgesGeo, wireMat);
      mainMesh.add(edges);
    }
    mainMesh.castShadow = true;
    mainMesh.receiveShadow = true;
    group.add(mainMesh);

    const coreMesh = new THREE.Mesh(this.coreGeo, coreMat);
    coreMesh.position.set(0, 0, 0.42);
    group.add(coreMesh);

    const haloMesh = new THREE.Mesh(this.haloGeo, haloMat);
    group.add(haloMesh);

    const currentPosition = new THREE.Vector3(
      blueprint.basePosition.x,
      blueprint.basePosition.y,
      blueprint.basePosition.z,
    );
    group.position.copy(currentPosition);

    return {
      blueprint,
      group,
      haloMesh,
      coreMesh,
      materialsToDispose,
      currentPosition,
      elapsed: 0,
      locked: false,
    };
  }

  public updateTarget(target: ActiveTarget, dt: number): void {
    target.elapsed += dt;
    const t = target.elapsed;
    const bp = target.blueprint;

    const offsetX =
      bp.moveAmplitudeX > 0 ? Math.sin(t * bp.moveSpeed + bp.phaseOffset) * bp.moveAmplitudeX : 0;
    const offsetY = Math.sin(t * 2.1 + bp.phaseOffset) * bp.bobAmplitudeY;

    target.currentPosition.set(
      bp.basePosition.x + offsetX,
      bp.basePosition.y + offsetY,
      bp.basePosition.z,
    );
    target.group.position.copy(target.currentPosition);

    // Subtle idle animation for visual life
    const body = target.group.children[0];
    if (body) {
      if (bp.archetype === 'crystal') {
        body.rotation.y += dt * 1.45;
        body.rotation.x = Math.sin(t * 1.2 + bp.phaseOffset) * 0.25;
      } else if (bp.archetype === 'moving') {
        body.rotation.y += dt * 1.8;
        body.rotation.z += dt * 0.9;
      } else {
        body.rotation.y += dt * 0.95;
      }
    }

    target.haloMesh.rotation.z -= dt * (target.locked ? 2.8 : 0.7);
    const targetScale = target.locked ? 1.24 + Math.sin(t * 10) * 0.06 : 1.0;
    target.haloMesh.scale.lerp(new THREE.Vector3(targetScale, targetScale, 1), Math.min(1, dt * 14));
  }

  public setTargetLocked(target: ActiveTarget, locked: boolean): void {
    if (target.locked === locked) {
      return;
    }
    target.locked = locked;
    const haloMat = target.haloMesh.material as THREE.MeshBasicMaterial;
    haloMat.color.setHex(locked ? 0x34d399 : target.blueprint.color);
    haloMat.opacity = locked ? 0.9 : 0.38;
  }

  public toCollider(target: ActiveTarget): TargetCollider {
    return {
      id: target.blueprint.id,
      position: {
        x: target.currentPosition.x,
        y: target.currentPosition.y,
        z: target.currentPosition.z,
      },
      radius: target.blueprint.radius,
    };
  }

  public disposeTarget(target: ActiveTarget): void {
    for (const mat of target.materialsToDispose) {
      mat.dispose();
    }
    target.materialsToDispose.length = 0;
  }

  public dispose(): void {
    this.hexBodyGeo.dispose();
    this.hexEdgesGeo.dispose();
    this.crystalGeo.dispose();
    this.crystalEdgesGeo.dispose();
    this.droneGeo.dispose();
    this.haloGeo.dispose();
    this.coreGeo.dispose();
  }
}
