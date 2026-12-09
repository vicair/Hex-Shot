import {
  GAME_CONFIG,
  type GameConfig,
  type LaunchSolution,
  type TargetCollider,
  type TrajectoryPreview,
  type Vec2,
  type Vec3,
} from './types.ts';

/**
 * Clamp frame delta time to prevent physics tunneling when tab resumes from background.
 */
export function clampDeltaTime(rawDt: number, maxDt: number = GAME_CONFIG.maxDt): number {
  if (!Number.isFinite(rawDt) || rawDt <= 0) {
    return 0;
  }
  return Math.min(rawDt, maxDt);
}

/**
 * Convert world-space slingshot drag endpoints on the aim plane into a 3D launch velocity.
 * Pulling back (+Z toward camera) launches forward (-Z into the target arena).
 */
export function computeLaunchSolution(
  dragStart: Vec3,
  dragCurrent: Vec3,
  config: GameConfig = GAME_CONFIG,
): LaunchSolution {
  const dirX = dragStart.x - dragCurrent.x;
  const dirZ = dragStart.z - dragCurrent.z;
  const rawDist = Math.hypot(dirX, dirZ);

  // Require backward pull (dirZ < 0 means aiming forward along -Z) and minimum pull threshold.
  if (dirZ >= -0.15 || rawDist < config.minPullDistance) {
    return {
      valid: false,
      powerRatio: 0,
      yaw: 0,
      clampedPull: 0,
      velocity: { x: 0, y: 0, z: 0 },
    };
  }

  const rawYaw = Math.atan2(dirX, -dirZ);
  const yaw = Math.max(-config.maxYawRadians, Math.min(config.maxYawRadians, rawYaw));

  const clampedPull = Math.min(rawDist, config.maxPullDistance);
  const pullSpan = Math.max(0.001, config.maxPullDistance - config.minPullDistance);
  const powerRatio = Math.max(0, Math.min(1, (clampedPull - config.minPullDistance) / pullSpan));

  const horizontalSpeed =
    config.minHorizontalSpeed +
    powerRatio * (config.maxHorizontalSpeed - config.minHorizontalSpeed);

  const vx = Math.sin(yaw) * horizontalSpeed;
  const vz = -Math.cos(yaw) * horizontalSpeed;
  const vy = horizontalSpeed * config.launchAngleBias + config.launchBaseUpSpeed;

  return {
    valid: true,
    powerRatio,
    yaw,
    clampedPull,
    velocity: { x: vx, y: vy, z: vz },
  };
}

/**
 * Convert viewport-space slingshot drag into a 3D launch velocity.
 * Normalizes pull distance against viewport height and available room below dragStart.y
 * so PC windows, high-DPI monitors, and mobile screens all smoothly reach 0%..100% power.
 */
export function computeScreenLaunchSolution(
  dragStart: Vec2,
  dragCurrent: Vec2,
  viewportHeight: number,
  config: GameConfig = GAME_CONFIG,
): LaunchSolution {
  // Slingshot feel: pulling right (+X) aims left (-X); pulling down (+Y) aims forward (-Z).
  const aimX = dragStart.x - dragCurrent.x;
  const aimForward = dragCurrent.y - dragStart.y;
  const rawDist = Math.hypot(aimX, aimForward);

  if (aimForward < config.screenMinPullPx * 0.4 || rawDist < config.screenMinPullPx) {
    return {
      valid: false,
      powerRatio: 0,
      yaw: 0,
      clampedPull: 0,
      velocity: { x: 0, y: 0, z: 0 },
    };
  }

  const safeHeight = Math.max(config.screenMinFullPullPx, viewportHeight);
  const baseFullPullPx = Math.max(
    config.screenMinFullPullPx,
    Math.min(config.screenMaxFullPullPx, safeHeight * config.screenPullHeightRatio),
  );
  const availableDownPx = Math.max(
    config.screenMinFullPullPx,
    safeHeight - dragStart.y - config.screenBottomMarginPx,
  );
  const effectiveFullPullPx = Math.min(baseFullPullPx, availableDownPx);

  const clampedPull = Math.min(rawDist, effectiveFullPullPx);
  const pullSpan = Math.max(1, effectiveFullPullPx - config.screenMinPullPx);
  const powerRatio = Math.max(0, Math.min(1, (clampedPull - config.screenMinPullPx) / pullSpan));

  const rawYaw = Math.atan2(aimX, aimForward);
  const yaw = Math.max(-config.maxYawRadians, Math.min(config.maxYawRadians, rawYaw));

  const horizontalSpeed =
    config.minHorizontalSpeed +
    powerRatio * (config.maxHorizontalSpeed - config.minHorizontalSpeed);

  const vx = Math.sin(yaw) * horizontalSpeed;
  const vz = -Math.cos(yaw) * horizontalSpeed;
  const vy = horizontalSpeed * config.launchAngleBias + config.launchBaseUpSpeed;

  return {
    valid: true,
    powerRatio,
    yaw,
    clampedPull,
    velocity: { x: vx, y: vy, z: vz },
  };
}

/**
 * Advance a projectile position & velocity by dt under constant downward gravity.
 * Uses exact constant-acceleration integration for parity with analytic trajectory sampling.
 */
export function stepBallisticBody(
  position: Vec3,
  velocity: Vec3,
  dt: number,
  gravity: number = GAME_CONFIG.gravity,
): { nextPosition: Vec3; nextVelocity: Vec3 } {
  const halfGdt2 = 0.5 * gravity * dt * dt;
  return {
    nextPosition: {
      x: position.x + velocity.x * dt,
      y: position.y + velocity.y * dt - halfGdt2,
      z: position.z + velocity.z * dt,
    },
    nextVelocity: {
      x: velocity.x,
      y: velocity.y - gravity * dt,
      z: velocity.z,
    },
  };
}

/**
 * Exact analytic position at time t along a ballistic arc.
 */
export function sampleBallisticPoint(
  origin: Vec3,
  velocity: Vec3,
  t: number,
  gravity: number = GAME_CONFIG.gravity,
): Vec3 {
  return {
    x: origin.x + velocity.x * t,
    y: origin.y + velocity.y * t - 0.5 * gravity * t * t,
    z: origin.z + velocity.z * t,
  };
}

/**
 * Swept line-segment [p0 -> p1] vs sphere (center, radius) intersection.
 * Returns earliest hit parameter t in [0, 1], or null if no intersection.
 * Prevents fast projectiles from tunneling through targets between frames.
 */
export function intersectSegmentSphere(
  p0: Vec3,
  p1: Vec3,
  center: Vec3,
  radius: number,
): number | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  const fx = p0.x - center.x;
  const fy = p0.y - center.y;
  const fz = p0.z - center.z;

  const rSq = radius * radius;
  const c = fx * fx + fy * fy + fz * fz - rSq;
  if (c <= 0) {
    return 0;
  }

  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-10) {
    return null;
  }

  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return null;
  }

  const sqrtDisc = Math.sqrt(discriminant);
  const t = (-b - sqrtDisc) / (2 * a);
  if (t >= 0 && t <= 1) {
    return t;
  }

  return null;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/**
 * Find the earliest target hit along segment [p0 -> p1] using combined sphere radii.
 */
export function findEarliestTargetHit(
  p0: Vec3,
  p1: Vec3,
  projectileRadius: number,
  targets: readonly TargetCollider[],
): { target: TargetCollider; t: number; hitPoint: Vec3 } | null {
  let bestTarget: TargetCollider | null = null;
  let bestT = Infinity;

  for (const target of targets) {
    const t = intersectSegmentSphere(
      p0,
      p1,
      target.position,
      target.radius + projectileRadius,
    );
    if (t !== null && t < bestT) {
      bestT = t;
      bestTarget = target;
    }
  }

  if (!bestTarget) {
    return null;
  }

  return {
    target: bestTarget,
    t: bestT,
    hitPoint: lerpVec3(p0, p1, bestT),
  };
}

/**
 * Sample predicted trajectory arc points, stopping early on target lock or floor hit.
 */
export function buildTrajectoryPreview(
  origin: Vec3,
  velocity: Vec3,
  targets: readonly TargetCollider[],
  config: GameConfig = GAME_CONFIG,
): TrajectoryPreview {
  const points: Vec3[] = [{ ...origin }];
  let prev = origin;

  for (let i = 1; i <= config.trajectorySteps; i++) {
    const t = i * config.trajectoryStepDt;
    const curr = sampleBallisticPoint(origin, velocity, t, config.gravity);

    // Check target lock along this segment first
    const hit = findEarliestTargetHit(prev, curr, config.projectileRadius, targets);
    if (hit) {
      points.push(hit.hitPoint);
      return {
        points,
        impactPoint: hit.hitPoint,
        lockedTargetId: hit.target.id,
      };
    }

    // Check floor impact
    if (curr.y <= config.floorY + config.projectileRadius) {
      const floorY = config.floorY + config.projectileRadius;
      const denom = prev.y - curr.y;
      const frac = denom > 1e-6 ? Math.max(0, Math.min(1, (prev.y - floorY) / denom)) : 1;
      const landing = lerpVec3(prev, curr, frac);
      points.push(landing);
      return {
        points,
        impactPoint: landing,
        lockedTargetId: null,
      };
    }

    points.push(curr);
    prev = curr;
  }

  return {
    points,
    impactPoint: points[points.length - 1] ?? null,
    lockedTargetId: null,
  };
}
