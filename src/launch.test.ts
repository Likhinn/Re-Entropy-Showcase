import test from 'node:test';
import assert from 'node:assert/strict';
import { rocketState } from './launch.js';

test('rocket launch retracts clamp support before main liftoff', () => {
  const start = rocketState(0);
  assert.equal(start.arm, 0);
  assert.equal(start.lift, 0);
  assert.equal(start.thrust, 0);
  assert.equal(start.done, false);

  const preIgnite = rocketState(0.5);
  assert.ok(preIgnite.arm > 0.9, `expected arm nearly open at t=0.5, got ${preIgnite.arm}`);
  assert.equal(preIgnite.lift, 0);
  assert.ok(preIgnite.thrust > 0.3, `expected ignition thrust at t=0.5, got ${preIgnite.thrust}`);
});

test('rocket climbs smoothly with active nozzle thrust and resets cleanly at end', () => {
  const climb1 = rocketState(1.5);
  const climb2 = rocketState(2.5);
  assert.ok(climb1.thrust > 0.9, 'expected full thrust during ascent');
  assert.ok(climb2.lift > climb1.lift && climb2.lift > 1.0, 'expected upward acceleration');

  const end = rocketState(6.5);
  assert.equal(end.done, true);
  assert.equal(end.arm, 0);
  assert.equal(end.lift, 0);
  assert.equal(end.thrust, 0);
});
