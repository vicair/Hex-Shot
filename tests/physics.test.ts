import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrajectoryPreview,
  clampDeltaTime,
  computeLaunchSolution,
  findEarliestTargetHit,
  intersectSegmentSphere,
  sampleBallisticPoint,
  stepBallisticBody,
} from '../src/game/physics.ts';
import { GAME_CONFIG } from '../src/game/types.ts';

test('clampDeltaTime caps tab-switch spikes and sanitizes invalid values', () => {
  assert.equal(clampDeltaTime(0.016), 0.016);
  assert.equal(clampDeltaTime(2.5), GAME_CONFIG.maxDt);
  assert.equal(clampDeltaTime(-0.1), 0);
  assert.equal(clampDeltaTime(Number.NaN), 0);
});

test('computeLaunchSolution converts backward slingshot pull to forward (-Z) velocity', () => {
  const start = { x: 0, y: 1.15, z: 2.0 };
  const pulledBack = { x: 0, y: 1.15, z: 5.85 }; // pulled +3.85m toward camera (~50% power)
  const sol = computeLaunchSolution(start, pulledBack);

  assert.equal(sol.valid, true);
  assert.ok(sol.powerRatio > 0.45 && sol.powerRatio < 0.55);
  assert.ok(Math.abs(sol.velocity.x) < 1e-6);
  assert.ok(sol.velocity.y > 0);
  assert.ok(sol.velocity.z < 0, 'launch must fly forward along -Z');
});

test('computeLaunchSolution rejects tiny pulls and forward drags', () => {
  const start = { x: 0, y: 1.15, z: 2.0 };
  const tinyPull = { x: 0, y: 1.15, z: 2.1 };
  const forwardDrag = { x: 0, y: 1.15, z: 0.0 };

  assert.equal(computeLaunchSolution(start, tinyPull).valid, false);
  assert.equal(computeLaunchSolution(start, forwardDrag).valid, false);
});

test('stepBallisticBody matches analytic sampleBallisticPoint after multi-step integration', () => {
  let pos = { ...GAME_CONFIG.launchOrigin };
  let vel = { x: 2.5, y: 9.2, z: -12.0 };
  const dt = 0.02;
  const steps = 25;

  for (let i = 0; i < steps; i++) {
    const next = stepBallisticBody(pos, vel, dt, GAME_CONFIG.gravity);
    pos = next.nextPosition;
    vel = next.nextVelocity;
  }

  const analytic = sampleBallisticPoint(
    GAME_CONFIG.launchOrigin,
    { x: 2.5, y: 9.2, z: -12.0 },
    dt * steps,
    GAME_CONFIG.gravity,
  );

  assert.ok(Math.abs(pos.x - analytic.x) < 1e-6);
  assert.ok(Math.abs(pos.y - analytic.y) < 1e-6);
  assert.ok(Math.abs(pos.z - analytic.z) < 1e-6);
});

test('intersectSegmentSphere detects high-speed swept hit without tunneling', () => {
  // Fast projectile crosses target center in a single frame step
  const p0 = { x: 0, y: 2, z: 5 };
  const p1 = { x: 0, y: 2, z: -5 };
  const target = { x: 0, y: 2, z: 0 };

  const t = intersectSegmentSphere(p0, p1, target, 0.8);
  assert.notEqual(t, null);
  assert.ok(t !== null && Math.abs(t - 0.42) < 1e-6);

  // Far miss returns null
  assert.equal(intersectSegmentSphere(p0, p1, { x: 3, y: 2, z: 0 }, 0.8), null);
});

test('buildTrajectoryPreview detects target lock along predicted arc', () => {
  const velocity = { x: 0, y: 9.5, z: -12.5 };
  // Put a target directly on the arc at t = 0.6s
  const pointOnArc = sampleBallisticPoint(GAME_CONFIG.launchOrigin, velocity, 0.6);
  const targets = [
    { id: 'far-miss', position: { x: 4, y: 2, z: -4 }, radius: 0.7 },
    { id: 'bullseye', position: pointOnArc, radius: 0.7 },
  ];

  const preview = buildTrajectoryPreview(GAME_CONFIG.launchOrigin, velocity, targets);
  assert.equal(preview.lockedTargetId, 'bullseye');
  assert.ok(preview.impactPoint !== null);

  // Sanity check earliest hit helper directly
  const earliest = findEarliestTargetHit(
    { x: 0, y: 2, z: 2 },
    { x: 0, y: 2, z: -8 },
    0.28,
    [
      { id: 'back', position: { x: 0, y: 2, z: -6 }, radius: 0.6 },
      { id: 'front', position: { x: 0, y: 2, z: -2 }, radius: 0.6 },
    ],
  );
  assert.equal(earliest?.target.id, 'front');
});
