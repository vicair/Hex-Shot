import * as THREE from 'three';

interface Shard {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
}

interface ActiveBurst {
  group: THREE.Group;
  shards: Shard[];
  ring: THREE.Mesh;
  shardMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  age: number;
  lifetime: number;
}

/**
 * Lightweight hexagonal shard burst & shockwave ring pool for tactile hit feedback.
 */
export class ParticleBurstManager {
  private readonly scene: THREE.Scene;
  private readonly shardGeo: THREE.OctahedronGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly bursts: ActiveBurst[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.shardGeo = new THREE.OctahedronGeometry(0.12, 0);
    this.ringGeo = new THREE.RingGeometry(0.32, 0.48, 6);
  }

  public spawnBurst(origin: THREE.Vector3, colorHex: number, count: number = 14): void {
    const group = new THREE.Group();
    group.position.copy(origin);

    const shardMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.7,
      roughness: 0.3,
      metalness: 0.2,
      transparent: true,
      opacity: 1,
    });

    const shards: Shard[] = [];
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.shardGeo, shardMat);
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 2.6 + Math.random() * 4.4;
      const up = 2.0 + Math.random() * 4.0;
      const scale = 0.65 + Math.random() * 0.9;
      mesh.scale.setScalar(scale);
      group.add(mesh);

      shards.push({
        mesh,
        velocity: new THREE.Vector3(Math.cos(angle) * speed, up, Math.sin(angle) * speed),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
        ),
      });
    }

    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    group.add(ring);

    this.scene.add(group);
    this.bursts.push({
      group,
      shards,
      ring,
      shardMat,
      ringMat,
      age: 0,
      lifetime: 0.55,
    });
  }

  public update(dt: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.age += dt;
      const progress = Math.min(1, burst.age / burst.lifetime);

      for (const shard of burst.shards) {
        shard.velocity.y -= 14 * dt;
        shard.mesh.position.addScaledVector(shard.velocity, dt);
        shard.mesh.rotation.x += shard.spin.x * dt;
        shard.mesh.rotation.y += shard.spin.y * dt;
        shard.mesh.rotation.z += shard.spin.z * dt;
        shard.mesh.scale.setScalar(Math.max(0.01, 1 - progress * 0.85));
      }

      const ringScale = 1 + progress * 3.4;
      burst.ring.scale.setScalar(ringScale);
      burst.shardMat.opacity = 1 - progress;
      burst.ringMat.opacity = (1 - progress) * 0.85;

      if (burst.age >= burst.lifetime) {
        this.removeBurstAt(i);
      }
    }
  }

  public clear(): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      this.removeBurstAt(i);
    }
  }

  public dispose(): void {
    this.clear();
    this.shardGeo.dispose();
    this.ringGeo.dispose();
  }

  private removeBurstAt(index: number): void {
    const [burst] = this.bursts.splice(index, 1);
    if (!burst) return;
    this.scene.remove(burst.group);
    burst.shardMat.dispose();
    burst.ringMat.dispose();
  }
}
