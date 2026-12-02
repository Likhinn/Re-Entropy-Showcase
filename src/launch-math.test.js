import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLaunchRig, evalLaunch, TIMING } from './launch-math.js';

const rig = buildLaunchRig({
  middleCenter: [-0.230, 0.324, -0.102],
  tubeCenter: [-0.260, 0.305, -0.102],
  headCenter: [-0.258, 0.515, -0.075],
  floor: 0,
  homeEye: [2.0, 1.35, 2.3],
  homeTarget: [0, 0.32, 0],
  homeFov: 28,
});

test('middle support breaks outward without clipping upright or turning inside shooter', () => {
  // Middle support right face at rest is center.x + 0.0495 = -0.1805; upright tube is at x = -0.190 (min -0.203)
  const HALF_X = 0.0495;
  const UPRIGHT_MIN_X = -0.203;
  const clearSample = evalLaunch(TIMING.CLEAR_AT - 0.005, rig);
  // While exiting [BREAK..CLEAR_AT], rotation stays zero so it doesn't swing into the plate
  assert.deepEqual(clearSample.middle.rot, [0, 0, 0]);
  // By CLEAR_AT its inner (+X) edge has cleared the shooter vertical upright completely
  const atClear = evalLaunch(TIMING.CLEAR_AT, rig);
  assert.ok(atClear.middle.pos[0] + HALF_X < UPRIGHT_MIN_X, `expected inner edge ${atClear.middle.pos[0] + HALF_X} < ${UPRIGHT_MIN_X}`);

  // Once falling, it settles cleanly above floor height and well outside the robot
  const settled = evalLaunch(1.4, rig);
  assert.ok(settled.middle.pos[1] >= rig.floor);
  assert.ok(settled.middle.pos[0] < -0.5);
});

test('Stage 1 tube separates and falls away while Stage 2 head ignites and accelerates', () => {
  const preStage = evalLaunch(TIMING.MECO - 0.05, rig);
  const justAfterSep = evalLaunch(TIMING.MECO + 0.45, rig);
  const midStage2 = evalLaunch(TIMING.IGNITE2 + 0.8, rig);
  const lateStage2 = evalLaunch(TIMING.IMPACT - 0.25, rig);

  assert.ok(preStage.flame1 > 0.5);
  assert.equal(preStage.flame2, 0);

  // During staging, tube falls below head and tumbles
  assert.ok(justAfterSep.tube.pos[1] < justAfterSep.head.pos[1]);
  assert.notDeepEqual(justAfterSep.tube.rot, [0, 0, 0]);

  // Stage 2 ignites and head accelerates strongly upward toward giant fuel
  assert.ok(midStage2.flame2 > 0.8);
  assert.ok(lateStage2.head.pos[1] > midStage2.head.pos[1] + 10);
});

test('camera pans underneath Stage 2 showing giant fuel ahead, then impacts and pans back to Entropy', () => {
  const bottomUp = evalLaunch(TIMING.PAN_UNDER_END + 0.3, rig);
  // Camera eye sits below the rocket head, looking upward toward giant fuel
  assert.ok(bottomUp.camEye[1] < bottomUp.head.pos[1]);
  assert.ok(bottomUp.camTarget[1] > bottomUp.head.pos[1]);
  assert.equal(bottomUp.fuel.visible, true);

  const atImpact = evalLaunch(TIMING.IMPACT + 0.02, rig);
  const distToFuel = Math.hypot(
    atImpact.head.pos[0] - rig.fuelCenter[0],
    atImpact.head.pos[1] - rig.fuelCenter[1],
    atImpact.head.pos[2] - rig.fuelCenter[2],
  );
  assert.ok(distToFuel < 3.0, `expected head near giant fuel at impact, got ${distToFuel}`);
  assert.ok(atImpact.shake > 0.9, 'expected peak camera shake on impact');

  const postImpact = evalLaunch(TIMING.IMPACT + 0.4, rig);
  assert.equal(postImpact.fuel.visible, false);
  assert.equal(postImpact.head.visible, false);

  const end = evalLaunch(TIMING.RETURN_END, rig);
  assert.equal(end.done, true);
  assert.equal(end.shake, 0);
  assert.deepEqual(end.camEye, rig.homeEye);
  assert.deepEqual(end.camTarget, rig.homeTarget);
  assert.equal(end.camFov, rig.homeFov);
});
