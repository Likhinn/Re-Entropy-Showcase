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
  RESTORE: 6.75,        // camera is pulled back on the fireball, far from the robot: tower goes back in place
  EXPLODE_END: 7.45,    // fireball fades and camera starts panning back down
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

// Quaternions as [x, y, z, w]
const QI = [0, 0, 0, 1];

// the rotation that turns +Y onto the unit vector d
export function quatFromUp(d) {
  const w = 1 + d[1];
  if (w < 1e-6) return [1, 0, 0, 0];
  const q = [d[2], 0, -d[0], w];
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  return q.map((n) => n / len);
}

export function quatFromAxisAngle(axis, angle) {
  const [x, y, z] = norm3(axis), s = Math.sin(angle / 2);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

export function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function rotate3(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}

// Stage 1 (tube) and Stage 2 (camera head) poses. Until MECO the two are one rigid stack turning about the
// tube's centre, so the head stays seated on top of the tube while the rocket pitches over.
function rocketFlight(t, rig) {
  const { LIFTOFF, MECO, IGNITE2, IMPACT } = TIMING;
  const sMeco = 5.1;
  const BURN = 3; // s grows as u^3: it creeps off the pad, and the acceleration keeps building until MECO
  const vMeco = (BURN * sMeco) / (MECO - LIFTOFF); // ~7.4 m/s
  const headImpactDist = rig.impactDist - rig.headOffsetAlong;

  // distance travelled along the flight path
  let sTube = 0;
  if (t >= LIFTOFF && t < MECO) sTube = sMeco * Math.pow((t - LIFTOFF) / (MECO - LIFTOFF), BURN);
  else if (t >= MECO) sTube = sMeco + (vMeco - 1.15) * (t - MECO); // retro kick at separation

  let sHead = sTube;
  if (t >= MECO && t < IGNITE2) {
    const dt = t - MECO;
    sHead = sMeco + vMeco * dt - 1.0 * dt * dt; // coasts, so the spent tube drops clear before Stage 2 fires
  } else if (t >= IGNITE2) {
    const dCoast = IGNITE2 - MECO;
    const sIgn2 = sMeco + vMeco * dCoast - 1.0 * dCoast * dCoast;
    const vIgn2 = Math.max(2.2, vMeco - 2.0 * dCoast);
    const dur2 = IMPACT - IGNITE2;
    const u = clamp01((t - IGNITE2) / dur2);
    const extra = headImpactDist - sIgn2 - vIgn2 * dur2;
    sHead = sIgn2 + vIgn2 * (u * dur2) + extra * Math.pow(u, 2.25);
  }

  // straight up out of the collar, then pitching over onto flightDir
  const tiltK = t < LIFTOFF ? 0 : smoother(ramp(t, LIFTOFF + 0.45, LIFTOFF + 1.5)); // pitches over once it's clear of the robot
  const dir = norm3(lerp3([0, 1, 0], rig.flightDir, tiltK));
  const q = quatFromUp(dir);

  const rumble = t < LIFTOFF ? Math.sin(t * 95) * 0.0022 * smooth(ramp(t, 0.03, LIFTOFF)) : 0;
  const shake = [rumble, 0, -rumble * 0.7];

  // the spent tube falls and tumbles once it lets go
  let tubeQ = q, drop = [0, 0, 0], tubeVisible = true;
  if (t >= MECO) {
    const dt = t - MECO;
    drop = [-0.06 * dt, -0.5 * 9.8 * dt * dt, 0.04 * dt];
    tubeQ = quatMul(q, quatFromAxisAngle([1, 0.35, -0.8], dt * 2.7));
    tubeVisible = dt < 2.8;
  }
  const tubePos = add3(add3(add3(rig.tubeCenter, scale3(dir, sTube)), drop), shake);
  const headPos = add3(add3(add3(rig.tubeCenter, scale3(dir, sHead)), rotate3(q, rig.headOffset)), shake);

  return {
    tubePos,
    tubeQuat: tubeQ,
    tubeVisible,
    headPos,
    headQuat: q,
    headVisible: t < IMPACT + 0.04,
    dir,
    sHead,
  };
}

// Middle support (310-052): snaps cleanly outward in -X (never clipping shooter frame at x = -0.19),
// clears the robot, bounces once on the floor outside the bumper, rests, then fades back on return.
function middleSupportState(t, rig) {
  const { BREAK, CLEAR_AT, IMPACT } = TIMING;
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

  // back in place once the camera is looking at the explosion, far from the robot
  if (t >= TIMING.RESTORE) return { pos: [...rig.middleCenter], rot: [0, 0, 0], alpha: 1 };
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

  // The tower is put back while the camera is still up at the explosion, so Entropy is whole again
  // by the time it comes back into view (launch.js then draws the robot's own parts instead)
  const restored = clampedT >= TIMING.RESTORE;
  let tube = { pos: flight.tubePos, quat: flight.tubeQuat, visible: flight.tubeVisible, alpha: 1 };
  let head = { pos: flight.headPos, quat: flight.headQuat, visible: flight.headVisible, alpha: 1 };
  if (restored) {
    tube = { pos: [...rig.tubeCenter], quat: [...QI], visible: false, alpha: 1 };
    head = { pos: [...rig.headCenter], quat: [...QI], visible: false, alpha: 1 };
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

  // Camera positions & targets across the 5 choreography beats, from the tower's side of the robot (-X)
  const padEye = add3(rig.tubeCenter, [-1.05, 0.36, 1.08]);
  const padTarget = add3(rig.tubeCenter, [0.04, 0.16, -0.02]);

  // Follow target tracks rising stack; after MECO locks cleanly onto Stage 2 head
  const followTarget = clampedT < MECO
    ? lerp3(flight.tubePos, flight.headPos, 0.55)
    : flight.headPos;
  const sideEye = add3(followTarget, [-1.08, -0.18, 1.08]);

  // Chase camera: just behind and below Stage 2, looking up past it at the giant fuel. It stays close
  // to the line of flight and aims only a little past the head, so both the head and the fuel stay in frame.
  const underLerp = smoother(ramp(clampedT, PAN_UNDER_START, PAN_UNDER_END));
  const chase = (tc) => {
    const lag = lerp(1.5, 2.1, ramp(tc, PAN_UNDER_END, IMPACT));
    return {
      eye: add3(sub3(flight.headPos, scale3(rig.flightDir, lag)), [-0.22, -0.1, 0.22]),
      target: lerp3(flight.headPos, rig.fuelCenter, lerp(0.06, 0.12, ramp(tc, PAN_UNDER_END, IMPACT))),
    };
  };
  const underView = chase(clampedT);

  // Impact: pull well back from the fuel, so the whole fireball (up to ~7 m across) fits in frame
  const explodePullbackEye = add3(rig.fuelCenter, [-12.5, -15, 13]);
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
    // the aim lags the swing, so Stage 2 stays in frame while the camera moves underneath it
    camEye = lerp3(sideEye, underView.eye, underLerp);
    camTarget = lerp3(followTarget, underView.target, Math.pow(underLerp, 3));
    // Subtle wide-angle speed punch as Stage 2 screams toward the giant fuel
    camFov = lerp(rig.homeFov, rig.homeFov + 9.5, smoother(ramp(clampedT, PAN_UNDER_END - 0.3, IMPACT)));
  } else if (clampedT < EXPLODE_END) {
    // fast out, slow settle
    const pullK = 1 - Math.pow(1 - ramp(clampedT, IMPACT, IMPACT + 1.1), 3);
    const pre = chase(IMPACT);
    camEye = lerp3(pre.eye, explodePullbackEye, pullK);
    camTarget = lerp3(pre.target, explodeTarget, pullK);
    camFov = lerp(rig.homeFov + 9.5, rig.homeFov + 4.5, pullK);
  } else {
    // tilt down onto the robot first, then fly down to it, so it is in view for the whole descent
    const retK = smoother(ramp(clampedT, EXPLODE_END, RETURN_END));
    const lookK = smoother(ramp(clampedT, EXPLODE_END, EXPLODE_END + 0.7));
    camEye = lerp3(explodePullbackEye, rig.homeEye, retK);
    camTarget = lerp3(explodeTarget, rig.homeTarget, lookK);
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
    restored,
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
