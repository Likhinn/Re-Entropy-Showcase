import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLaunchRig, evalLaunch, rotate3, TIMING } from './launch-math.js';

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

  // During staging, tube falls below head and tumbles away from the head's attitude
  assert.ok(justAfterSep.tube.pos[1] < justAfterSep.head.pos[1]);
  assert.notDeepEqual(justAfterSep.tube.quat, justAfterSep.head.quat);

  // Stage 2 ignites and head accelerates strongly upward toward giant fuel
  assert.ok(midStage2.flame2 > 0.8);
  assert.ok(lateStage2.head.pos[1] > midStage2.head.pos[1] + 10);
});

test('Stage 1 lifts off slowly and keeps accelerating harder until MECO', () => {
  const h = (t) => evalLaunch(t, rig).tube.pos[1];
  const dt = 0.05;
  let lastAcc = -Infinity;
  for (let t = TIMING.LIFTOFF + dt; t < TIMING.MECO - dt; t += 0.1) {
    const acc = (h(t + dt) - 2 * h(t) + h(t - dt)) / (dt * dt);
    assert.ok(acc > lastAcc - 1e-3, `acceleration dropped at t=${t.toFixed(2)}`);
    lastAcc = acc;
  }
  // barely moving in its first half second
  assert.ok(h(TIMING.LIFTOFF + 0.5) - rig.tubeCenter[1] < 0.15);
});

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
// degrees between where the camera looks and the direction to p
function offAxis(st, p) {
  const f = sub(st.camTarget, st.camEye), d = sub(p, st.camEye);
  const c = (f[0] * d[0] + f[1] * d[1] + f[2] * d[2]) / (Math.hypot(...f) * Math.hypot(...d));
  return (Math.acos(Math.min(1, c)) * 180) / Math.PI;
}

test('head stays seated on the tube, turning with it, until separation', () => {
  for (let t = 0; t < TIMING.MECO; t += 0.05) {
    const st = evalLaunch(t, rig);
    const want = rotate3(st.tube.quat, rig.headOffset);
    const got = sub(st.head.pos, st.tube.pos);
    assert.ok(dist(want, got) < 1e-6, `head drifted off the tube at t=${t.toFixed(2)}`);
    assert.deepEqual(st.head.quat, st.tube.quat);
  }
});

test('chase camera keeps both Stage 2 and the giant fuel in frame', () => {
  for (let t = TIMING.PAN_UNDER_START; t < TIMING.IMPACT; t += 0.05) {
    const st = evalLaunch(t, rig);
    const half = st.camFov / 2 - 1;
    assert.ok(offAxis(st, st.head.pos) < half, `head out of frame at t=${t.toFixed(2)}`);
    if (t >= TIMING.PAN_UNDER_END) assert.ok(offAxis(st, rig.fuelCenter) < half, `fuel out of frame at t=${t.toFixed(2)}`);
  }
});

test('camera stays outside the fireball and comes back to a whole robot in view', () => {
  for (let t = TIMING.IMPACT + 0.6; t < TIMING.EXPLODE_END; t += 0.05) {
    assert.ok(dist(evalLaunch(t, rig).camEye, rig.fuelCenter) > 12, `camera inside the explosion at t=${t.toFixed(2)}`);
  }
  // the tower is back before the camera turns toward the robot
  const turn = evalLaunch(TIMING.RESTORE, rig);
  assert.equal(turn.restored, true);
  assert.deepEqual(turn.middle.pos, rig.middleCenter);
  assert.ok(offAxis(turn, rig.homeTarget) > turn.camFov, 'the robot is in view when the tower snaps back');
  // and once it has turned, the robot stays in frame all the way down
  for (let t = TIMING.EXPLODE_END + 0.7; t <= TIMING.RETURN_END; t += 0.05) {
    const st = evalLaunch(t, rig);
    assert.ok(offAxis(st, rig.homeTarget) < st.camFov / 2, `robot out of frame at t=${t.toFixed(2)}`);
  }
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
