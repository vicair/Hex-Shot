export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GameConfig {
  gravity: number;
  launchOrigin: Vec3;
  minPullDistance: number;
  maxPullDistance: number;
  screenMinPullPx: number;
  screenPullHeightRatio: number;
  screenMinFullPullPx: number;
  screenMaxFullPullPx: number;
  screenBottomMarginPx: number;
  minHorizontalSpeed: number;
  maxHorizontalSpeed: number;
  launchAngleBias: number;
  launchBaseUpSpeed: number;
  maxYawRadians: number;
  projectileRadius: number;
  floorY: number;
  initialAmmo: number;
  waveClearBonusAmmo: number;
  maxDt: number;
  trajectorySteps: number;
  trajectoryStepDt: number;
}

export const GAME_CONFIG: GameConfig = {
  gravity: 18,
  launchOrigin: { x: 0, y: 1.15, z: 7.2 },
  minPullDistance: 0.5,
  maxPullDistance: 7.2,
  screenMinPullPx: 14,
  screenPullHeightRatio: 0.26,
  screenMinFullPullPx: 85,
  screenMaxFullPullPx: 210,
  screenBottomMarginPx: 16,
  minHorizontalSpeed: 6.2,
  maxHorizontalSpeed: 18.5,
  launchAngleBias: 0.56,
  launchBaseUpSpeed: 2.3,
  maxYawRadians: Math.PI * 0.36,
  projectileRadius: 0.28,
  floorY: 0,
  initialAmmo: 10,
  waveClearBonusAmmo: 6,
  maxDt: 0.05,
  trajectorySteps: 34,
  trajectoryStepDt: 0.048,
};

export interface LaunchSolution {
  valid: boolean;
  powerRatio: number;
  yaw: number;
  clampedPull: number;
  velocity: Vec3;
}

export interface TargetCollider {
  id: string;
  position: Vec3;
  radius: number;
}

export interface TrajectoryPreview {
  points: Vec3[];
  impactPoint: Vec3 | null;
  lockedTargetId: string | null;
}

export type TargetArchetype = 'standard' | 'moving' | 'crystal';

export interface TargetBlueprint {
  id: string;
  archetype: TargetArchetype;
  basePosition: Vec3;
  radius: number;
  points: number;
  color: number;
  emissive: number;
  moveAmplitudeX: number;
  moveSpeed: number;
  bobAmplitudeY: number;
  phaseOffset: number;
}

export interface GameSnapshot {
  score: number;
  combo: number;
  maxCombo: number;
  ammo: number;
  hits: number;
  shotsFired: number;
  wave: number;
  remainingTargets: number;
  inFlightProjectiles: number;
  isAiming: boolean;
  aimPower: number;
  isLockedOnTarget: boolean;
  isGameOver: boolean;
  lastEventText: string;
}
