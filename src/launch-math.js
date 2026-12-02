// Pure trajectory, breakaway physics, camera choreography, and procedural shake math for the
// camera tower rocket launch easter egg (no DOM/WebGL side effects; unit-tested cleanly).

export const FUEL_RADIUS = 2.35;

export const TIMING = {
  BREAK: 0.16,          // middle support snaps cleanly outward
  CLEAR_AT: 0.27,       // middle support is clear of frame upright before turning
  LIFTOFF: 0.34,        // Stage 1 lifts off the bottom pad
  MECO: 2.40,           // Stage 1 engine cutoff + tube separation
  IGNITE2: 2.94,        // Stage 2 (camera head) ignites its own engine
  PAN_UNDER_START: 3.30,// camera begins panning underneath Stage 2
  PAN_UNDER_END: 4.75,  // camera settles underneath looking up at giant fuel
  IMPACT: 6.25,         // Stage 2 slams into the giant fuel and explodes
  EXPLODE_END: 7.75,    // fireball settles and camera starts panning back down
  RETURN_END: 9.60,     // camera finishes panning back down to Entropy
};

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const ramp = (t, a, b) => clamp01((t - a) / (b - a));
export const smooth = (k) => k * k * (3 - 2 * k);
export const smoother = (k) => k * k * k * (k * (k * 6 - 15) + 10);
export const lerp = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a + (b - a) * k);

export function lerp3(a, b, k) {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

export function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function norm3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// Precompute flight corridor and giant fuel placement from the robot's CAD rest centers
export function buildLaunchRig({
  middleCenter = [-0.230, 0.324, -0.102],
  tubeCenter = [-0.260, 0.305, -0.102],
  headCenter = [-0.258, 0.515, -0.075],
  floor = 0,
  homeEye = [2.0, 1.35, 2.3],
  homeTarget = [0, 0.32, 0],
  homeFov = 28,
} = {}) {
  const flightDir = norm3([-0.16, 0.975, -0.15]);
  const fuelDist = 36.5;
  const fuelCenter = add3(tubeCenter, scale3(flightDir, fuelDist));
  const impactDist = fuelDist - FUEL_RADIUS * 0.84;
  const impactPoint = add3(tubeCenter, scale3(flightDir, impactDist));
  const headOffset = sub3(headCenter, tubeCenter);
  const headOffsetAlong = dot3(headOffset, flightDir);

  return {
    middleCenter: [...middleCenter],
    tubeCenter: [...tubeCenter],
    headCenter: [...headCenter],
    headOffset,
    headOffsetAlong,
    floor,
    homeEye: [...homeEye],
    homeTarget: [...homeTarget],
    homeFov,
    flightDir,
    fuelDist,
    fuelCenter,
    impactDist,
    impactPoint,
  };
}

// Compute Stage 1 displacement along flightDir, Stage 2 displacement, and lateral lift curve
function rocketFlight(t, rig) {
  const { LIFTOFF, MECO, IGNITE2, IMPACT } = TIMING;
  const sMeco = 5.1;
  const vMeco = (1.85 * sMeco) / (MECO - LIFTOFF); // ~4.58 m/s
  const headImpactDist = rig.impactDist - rig.headOffsetAlong;

  // How much the rocket still climbs vertically along +Y before easing onto tilted flightDir
  let sTube = 0;
  let tiltK = 0;
  let tubeVisible = true;
  let tubeRot = [0, 0, 0];
  let tubeDropOffset = [0, 0, 0];

  if (t >= LIFTOFF && t < MECO) {
    const u = (t - LIFTOFF) / (MECO - LIFTOFF);
    sTube = sMeco * Math.pow(u, 1.85);
    tiltK = smoother(ramp(t, LIFTOFF + 0.16, LIFTOFF + 1.05));
  } else if (t >= MECO) {
    tiltK = 1;
    const dt = t - MECO;
    // Bottom tube gets a clean separation retro kick and tumbles downward under gravity
    const vSep = vMeco - 1.15;
    sTube = sMeco + vSep * dt;
    tubeDropOffset = [
      -0.06 * dt,
      -0.5 * 9.8 * dt * dt,
      0.04 * dt,
    ];
    tubeRot = [dt * 2.1, dt * 0.8, -dt * 1.65];
    tubeVisible = dt < 2.8;
  }

  let sHead = sTube;
  if (t >= MECO && t < IGNITE2) {
    const dt = t - MECO;
    // Slight drag while coasting so tube drops cleanly below it before Stage 2 fires
    sHead = sMeco + vMeco * dt - 1.0 * dt * dt;
  } else if (t >= IGNITE2) {
    const dCoast = IGNITE2 - MECO;
    const sIgn2 = sMeco + vMeco * dCoast - 1.0 * dCoast * dCoast;
    const vIgn2 = Math.max(2.2, vMeco - 2.0 * dCoast);
    const dur2 = IMPACT - IGNITE2;
    const u = clamp01((t - IGNITE2) / dur2);
    const extra = headImpactDist - sIgn2 - vIgn2 * dur2;
    sHead = sIgn2 + vIgn2 * (u * dur2) + extra * Math.pow(u, 2.25);
  }

  // Blend initial vertical launch vector (+Y) into flightDir so tube clears bottom collar straight
  const dirTube = t < LIFTOFF + 1.05
    ? norm3(lerp3([0, 1, 0], rig.flightDir, tiltK))
    : rig.flightDir;

  // Pitch angle matching dirTube relative to +Y (rotates nose cleanly into flightDir)
  const pitchX = Math.atan2(-dirTube[2], dirTube[1]);
  const pitchZ = Math.atan2(dirTube[0], Math.hypot(dirTube[1], dirTube[2]));

  const rumble = t < LIFTOFF
    ? Math.sin(t * 95) * 0.0022 * smooth(ramp(t, 0.03, LIFTOFF))
    : 0;

  const tubePos = t < LIFTOFF
    ? [rig.tubeCenter[0] + rumble, rig.tubeCenter[1], rig.tubeCenter[2] - rumble * 0.7]
    : add3(add3(rig.tubeCenter, scale3(dirTube, sTube)), tubeDropOffset);

  const headAnchorAtTube = add3(rig.tubeCenter, scale3(dirTube, sHead));
  // Align head offset smoothly with rocket pitch
  const rotatedHeadOffset = [
    rig.headOffset[0] + dirTube[0] * rig.headOffset[1] * 0.2,
    rig.headOffset[1],
    rig.headOffset[2] + dirTube[2] * rig.headOffset[1] * 0.2,
  ];
  const headPos = t < LIFTOFF
    ? [rig.headCenter[0] + rumble, rig.headCenter[1], rig.headCenter[2] - rumble * 0.7]
    : add3(headAnchorAtTube, t < MECO ? rig.headOffset : rotatedHeadOffset);

  const headVisible = t < IMPACT + 0.04;
  const headRot = t < LIFTOFF ? [0, 0, 0] : [pitchX, 0, -pitchZ];
  const finalTubeRot = t < MECO ? [pitchX, 0, -pitchZ] : [pitchX + tubeRot[0], tubeRot[1], -pitchZ + tubeRot[2]];

  return {
    tubePos,
    tubeRot: finalTubeRot,
    tubeVisible,
    headPos,
    headRot,
    headVisible,
    dir: dirTube,
    sHead,
  };
}

// Middle support (310-052): snaps cleanly outward in -X (never clipping shooter frame at x = -0.19),
// clears the robot, bounces once on the floor outside the bumper, rests, then fades back on return.
function middleSupportState(t, rig) {
  const { BREAK, CLEAR_AT, IMPACT, RETURN_END } = TIMING;
  const [mx, my, mz] = rig.middleCenter;
  const restFloorY = rig.floor + 0.018;

  if (t < BREAK) {
    const j = smooth(ramp(t, 0.03, BREAK)) * 0.0022;
    return {
      pos: [mx + Math.sin(t * 110) * j, my + Math.cos(t * 97) * j * 0.5, mz],
      rot: [0, 0, 0],
      alpha: 1,
    };
  }

  // Phase A (BREAK -> CLEAR_AT): pure outward -X pop (+ tiny upward lift) with ZERO rotation so
  // the inner flange cleanly exits the shooter vertical upright at x = -0.190 without clipping.
  const clearX = mx - 0.145; // -0.375m -> right face at -0.325m, well outside tube (-0.276) & upright (-0.203)
  const clearY = my + 0.032;
  const clearZ = mz + 0.014;
  if (t < CLEAR_AT) {
    const k = smooth(ramp(t, BREAK, CLEAR_AT));
    return {
      pos: [lerp(mx, clearX, k), lerp(my, clearY, k), lerp(mz, clearZ, k)],
      rot: [0, 0, 0],
      alpha: 1,
    };
  }

  // Phase B (CLEAR_AT -> ~1.15s): free fall outward past the bumpers (-0.43m) and floor bounce
  const dt = t - CLEAR_AT;
  const tGround1 = 0.31; // hits floor at ~0.58s
  const tApex = 0.43;
  const tGround2 = 0.56;
  const vx = -0.95;
  const vz = 0.18;

  let x, y, z, rx, ry, rz;
  if (dt < tGround1) {
    const u = dt / tGround1;
    x = clearX + vx * dt;
    // gentle parabolic arc upward then down onto the floor
    y = clearY + 0.35 * dt - 0.5 * 9.8 * dt * dt * 0.85;
    if (y < restFloorY) y = restFloorY;
    z = clearZ + vz * dt;
    rx = u * 0.45;
    ry = u * 0.55;
    rz = u * 1.45; // rolls outward away from robot
  } else if (dt < tGround2) {
    const u = (dt - tGround1) / (tGround2 - tGround1);
    const bounceH = 0.065 * Math.sin(Math.PI * u);
    x = clearX + vx * tGround1 - 0.12 * u;
    y = restFloorY + bounceH;
    z = clearZ + vz * tGround1 + 0.04 * u;
    rx = lerp(0.45, 0.0, u);
    ry = lerp(0.55, 0.72, u);
    rz = lerp(1.45, Math.PI * 0.5, u);
  } else {
    x = clearX + vx * tGround1 - 0.12;
    y = restFloorY;
    z = clearZ + vz * tGround1 + 0.04;
    rx = 0;
    ry = 0.72;
    rz = Math.PI * 0.5;
  }

  // Re-appear cleanly in place right at the very end of the return pan
  if (t >= RETURN_END - 0.55) {
    const a = smooth(ramp(t, RETURN_END - 0.45, RETURN_END));
    return { pos: [...rig.middleCenter], rot: [0, 0, 0], alpha: a };
  }
  if (t >= IMPACT + 0.6) {
    const fade = 1 - smooth(ramp(t, IMPACT + 0.6, IMPACT + 1.1));
    return { pos: [x, y, z], rot: [rx, ry, rz], alpha: fade };
  }

  return { pos: [x, y, z], rot: [rx, ry, rz], alpha: 1 };
}

export function evalLaunch(t, rig) {
  const {
    BREAK, LIFTOFF, MECO, IGNITE2,
    PAN_UNDER_START, PAN_UNDER_END,
    IMPACT, EXPLODE_END, RETURN_END,
  } = TIMING;

  const done = t >= RETURN_END;
  const clampedT = Math.max(0, Math.min(RETURN_END, t));
  const flight = rocketFlight(clampedT, rig);
  const middle = middleSupportState(clampedT, rig);

  // Restore tube & head cleanly near the end of the return pan so Entropy looks whole again
  let tube = { pos: flight.tubePos, rot: flight.tubeRot, visible: flight.tubeVisible, alpha: 1 };
  let head = { pos: flight.headPos, rot: flight.headRot, visible: flight.headVisible, alpha: 1 };
  if (clampedT >= RETURN_END - 0.55) {
    const a = smooth(ramp(clampedT, RETURN_END - 0.45, RETURN_END));
    tube = { pos: [...rig.tubeCenter], rot: [0, 0, 0], visible: true, alpha: a };
    head = { pos: [...rig.headCenter], rot: [0, 0, 0], visible: true, alpha: a };
  }

  // Stage 1 and Stage 2 engine intensities
  const flame1 = clampedT < 0.04
    ? ramp(clampedT, 0, 0.04) * 0.35
    : clampedT < LIFTOFF
      ? lerp(0.35, 1.0, ramp(clampedT, 0.04, LIFTOFF))
      : clampedT < MECO
        ? 1.0 + 0.1 * Math.sin(clampedT * 43)
        : clampedT < MECO + 0.14
          ? 1 - ramp(clampedT, MECO, MECO + 0.14)
          : 0;

  const flame2 = clampedT < IGNITE2
    ? 0
    : clampedT < IGNITE2 + 0.16
      ? ramp(clampedT, IGNITE2, IGNITE2 + 0.16) * 1.15
      : clampedT < IMPACT
        ? lerp(1.05, 1.45, ramp(clampedT, IGNITE2 + 0.16, IMPACT)) + 0.08 * Math.sin(clampedT * 57)
        : 0;

  // Giant yellow fuel state (visible well ahead in the sky, squashes slightly on hit, vanishes into burst)
  const impactK = ramp(clampedT, IMPACT, EXPLODE_END);
  const fuelPreHide = clampedT < IMPACT + 0.06;
  const squash = clampedT >= IMPACT && clampedT < IMPACT + 0.08
    ? 1 - 0.14 * Math.sin(ramp(clampedT, IMPACT, IMPACT + 0.08) * Math.PI)
    : 1;
  const fuel = {
    pos: [...rig.fuelCenter],
    scale: [1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash)],
    flash: clampedT >= IMPACT ? Math.exp(-(clampedT - IMPACT) * 14) : 0,
    visible: fuelPreHide && clampedT > 0.25,
  };

  // Camera positions & targets across the 5 choreography beats
  const padEye = add3(rig.tubeCenter, [1.05, 0.36, 1.08]);
  const padTarget = add3(rig.tubeCenter, [-0.04, 0.16, -0.02]);

  // Follow target tracks rising stack; after MECO locks cleanly onto Stage 2 head
  const followTarget = clampedT < MECO
    ? lerp3(flight.tubePos, flight.headPos, 0.55)
    : flight.headPos;
  const sideEye = add3(followTarget, [1.08, -0.18, 1.08]);

  // Bottom-up camera: positioned underneath & slightly to the side-front of Stage 2 nozzle,
  // looking past Stage 2 upward straight at the Giant Fuel in the distance!
  const underLerp = smoother(ramp(clampedT, PAN_UNDER_START, PAN_UNDER_END));
  const chaseLag = lerp(1.38, 2.55, ramp(clampedT, PAN_UNDER_END, IMPACT));
  const underEye = add3(
    sub3(flight.headPos, scale3(rig.flightDir, chaseLag)),
    [0.36, -0.14, 0.38]
  );
  const skyLookTarget = lerp3(
    flight.headPos,
    rig.fuelCenter,
    lerp(0.28, 0.42, ramp(clampedT, PAN_UNDER_END, IMPACT))
  );

  // Impact pullback view centered right on the exploding Giant Fuel
  const explodePullbackEye = add3(rig.fuelCenter, [4.6, -5.8, 4.9]);
  const explodeTarget = [...rig.fuelCenter];

  let camEye, camTarget, camFov = rig.homeFov;

  if (clampedT < LIFTOFF) {
    const k = smoother(ramp(clampedT, 0, LIFTOFF));
    camEye = lerp3(rig.homeEye, padEye, k);
    camTarget = lerp3(rig.homeTarget, padTarget, k);
  } else if (clampedT < PAN_UNDER_START) {
    const settleK = smooth(ramp(clampedT, LIFTOFF, LIFTOFF + 0.45));
    camEye = lerp3(padEye, sideEye, settleK);
    camTarget = lerp3(padTarget, followTarget, settleK);
  } else if (clampedT < IMPACT) {
    camEye = lerp3(sideEye, underEye, underLerp);
    camTarget = lerp3(followTarget, skyLookTarget, underLerp);
    // Subtle wide-angle speed punch as Stage 2 screams toward the giant fuel
    camFov = lerp(rig.homeFov, rig.homeFov + 9.5, smoother(ramp(clampedT, PAN_UNDER_END - 0.3, IMPACT)));
  } else if (clampedT < EXPLODE_END) {
    const pullK = smoother(ramp(clampedT, IMPACT, IMPACT + 0.95));
    const preEye = add3(sub3(flight.headPos, scale3(rig.flightDir, 2.55)), [0.36, -0.14, 0.38]);
    const preTgt = lerp3(flight.headPos, rig.fuelCenter, 0.42);
    camEye = lerp3(preEye, explodePullbackEye, pullK);
    camTarget = lerp3(preTgt, explodeTarget, pullK);
    camFov = lerp(rig.homeFov + 9.5, rig.homeFov + 4.5, pullK);
  } else {
    const retK = smoother(ramp(clampedT, EXPLODE_END, RETURN_END));
    camEye = lerp3(explodePullbackEye, rig.homeEye, retK);
    camTarget = lerp3(explodeTarget, rig.homeTarget, retK);
    camFov = lerp(rig.homeFov + 4.5, rig.homeFov, retK);
  }

  // Procedural camera shake trauma (0..1)
  let shake = 0;
  if (clampedT < LIFTOFF) {
    shake = 0.25 * smooth(ramp(clampedT, 0.04, LIFTOFF));
    if (clampedT >= BREAK && clampedT < BREAK + 0.14) shake = Math.max(shake, 0.34);
  } else if (clampedT < MECO) {
    shake = lerp(0.32, 0.20, ramp(clampedT, LIFTOFF, LIFTOFF + 0.7));
  } else if (clampedT < IGNITE2) {
    shake = 0.28 * Math.exp(-(clampedT - MECO) * 4.5);
  } else if (clampedT < IMPACT) {
    const ignSpike = 0.55 * Math.exp(-(clampedT - IGNITE2) * 3.8);
    const accelRumble = lerp(0.24, 0.62, Math.pow(ramp(clampedT, IGNITE2, IMPACT), 1.4));
    shake = Math.max(ignSpike, accelRumble);
  } else if (clampedT < EXPLODE_END) {
    shake = Math.exp(-(clampedT - IMPACT) * 2.45);
  }

  const phase = done
    ? 'done'
    : clampedT < LIFTOFF
      ? 'ignition'
      : clampedT < MECO
        ? 'stage1'
        : clampedT < PAN_UNDER_START
          ? 'staging'
          : clampedT < IMPACT
            ? 'stage2'
            : clampedT < EXPLODE_END
              ? 'impact'
              : 'return';

  return {
    t: clampedT,
    phase,
    done,
    middle,
    tube,
    head,
    fuel,
    flame1,
    flame2,
    sepPulse: clampedT >= MECO ? Math.exp(-(clampedT - MECO) * 6.5) : 0,
    impactK,
    camEye,
    camTarget,
    camFov,
    shake,
  };
}
