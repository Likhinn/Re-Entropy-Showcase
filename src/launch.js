// Camera tower rocket launch easter egg:
// Middle bracket breaks cleanly outward without clipping/turning inside the shooter,
// Stage 1 lifts off while the camera follows, bottom tube separates and tumbles away,
// Stage 2 (camera head) ignites its own engine and accelerates as the camera pans underneath
// to frame a giant FRC Fuel in the distance, then slams into it in a fiery explosion before
// panning smoothly back down to Entropy with cinematic camera shake throughout.
import * as THREE from 'three';
import { buildLaunchRig, evalLaunch, FUEL_RADIUS, TIMING } from './launch-math.js';

const SATURATION = 1.6;
const CLEAR = 0.22;
const FINISH = {
  metal: { metalness: 0.62, roughness: 0.4, envMapIntensity: 0.95 },
  matte: { metalness: 0, roughness: 0.62, envMapIntensity: 0.6 },
  brass: { metalness: 0.85, roughness: 0.32, envMapIntensity: 1.6 },
  clear: { metalness: 0, roughness: 0.18, envMapIntensity: 0.6 },
};

const FUEL_COLOR = 0xf0cc1c;

function makeFuelTextures() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#888';
  x.fillRect(0, 0, 256, 128);
  // Subtle molded dimple pattern and equator seam matching FRC Fuel skin
  for (let py = 10; py < 120; py += 12) {
    const off = (Math.floor(py / 12) % 2) * 8;
    for (let px = 4; px < 256; px += 16) {
      const g = x.createRadialGradient(px + off, py, 0.5, px + off, py, 5);
      g.addColorStop(0, '#5a5a5a');
      g.addColorStop(0.7, '#7e7e7e');
      g.addColorStop(1, '#888');
      x.fillStyle = g;
      x.beginPath();
      x.arc((px + off) % 256, py, 5, 0, Math.PI * 2);
      x.fill();
    }
  }
  x.fillStyle = '#626262';
  x.fillRect(0, 62, 256, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeSoftSpriteTexture(inner, mid, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, outer);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// Classify triangles belonging to the 3 launchable tower components without touching the rest of
// the shooter or the rear ELP USB camera on Albany/DCMP. The tube leaves with its printed base collar (310-049).
function extractTowerGeometry(stage) {
  const shooter = stage.subs.get('shooter');
  const vision = stage.subs.get('vision');
  if (!shooter || !vision) return null;

  const byRole = { middle: [], tube: [], head: [] };
  const roleBox = { middle: new THREE.Box3(), tube: new THREE.Box3(), head: new THREE.Box3() };
  const meshSwaps = [];

  const v = new THREE.Vector3();
  const sz = new THREE.Vector3();
  const center = new THREE.Vector3();

  const inspectSub = (sub, id) => {
    for (const part of sub.parts) {
      const m = part.m;
      const g = m.geometry;
      const c = g.attributes._center;
      const pos = g.attributes.position;
      if (!c || !pos) continue;

      const index = g.index ? g.index.array : null;
      const n = index ? index.length : pos.count;
      const groups = new Map();

      for (let i = 0; i < n; i += 3) {
        const a = index ? index[i] : i;
        const b = index ? index[i + 1] : i + 1;
        const d = index ? index[i + 2] : i + 2;
        const key = `${c.getX(a)},${c.getY(a)},${c.getZ(a)},${c.getW(a)}`;
        let tris = groups.get(key);
        if (!tris) groups.set(key, (tris = []));
        tris.push(a, b, d);
      }

      const restTris = [];
      let touched = false;

      for (const tris of groups.values()) {
        const box = new THREE.Box3();
        for (let k = 0; k < tris.length; k++) {
          box.expandByPoint(v.fromBufferAttribute(pos, tris[k]).applyMatrix4(m.matrixWorld));
        }
        box.getCenter(center);
        box.getSize(sz);

        let role = null;
        if (id === 'shooter') {
          const inTower = center.x < -0.22 && center.x > -0.3 && center.z < -0.05 && center.z > -0.15;
          if (inTower && sz.y > 0.28) {
            role = 'tube';
          } else if (inTower && center.y > 0.11 && center.y < 0.17 && sz.y < 0.05 && sz.x > 0.05) {
            role = 'tube'; // 310-049, the printed collar the tube stands in
          } else if (
            center.x > -0.25 && center.x < -0.20
            && center.y > 0.28 && center.y < 0.36
            && center.z < -0.05 && center.z > -0.15
            && sz.y < 0.06 && sz.x > 0.06
          ) {
            role = 'middle';
          }
        } else if (id === 'vision') {
          if (center.y > 0.45 && center.z > -0.16) {
            role = 'head';
          }
        }

        if (role) {
          touched = true;
          byRole[role].push({ m, fin: part.fin, tris });
          roleBox[role].union(box);
        } else {
          for (let k = 0; k < tris.length; k++) restTris.push(tris[k]);
        }
      }

      if (touched && g.index) {
        const use32 = pos.count > 65535;
        const restArr = use32 ? new Uint32Array(restTris) : new Uint16Array(restTris);
        meshSwaps.push({
          m,
          origIndex: g.index,
          restIndex: new THREE.BufferAttribute(restArr, 1),
        });
      }
    }
  };

  inspectSub(shooter, 'shooter');
  inspectSub(vision, 'vision');

  if (!byRole.tube.length || !byRole.head.length) return null;

  const centers = {
    middle: roleBox.middle.isEmpty() ? new THREE.Vector3(-0.230, 0.324, -0.102) : roleBox.middle.getCenter(new THREE.Vector3()),
    tube: roleBox.tube.getCenter(new THREE.Vector3()),
    head: roleBox.head.getCenter(new THREE.Vector3()),
  };

  const buildRoleGroup = (role) => {
    const group = new THREE.Group();
    const roleCenter = centers[role];
    const mats = [];

    for (const { m, fin, tris } of byRole[role]) {
      const g = m.geometry;
      const srcPos = g.attributes.position;
      const srcNorm = g.attributes.normal;
      const srcCol = g.attributes.color;
      const vertCount = tris.length;
      const outPos = new Float32Array(vertCount * 3);
      const outNorm = new Float32Array(vertCount * 3);
      const outCol = srcCol ? new Float32Array(vertCount * srcCol.itemSize) : null;
      const normMat = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
      const vp = new THREE.Vector3();
      const vn = new THREE.Vector3();

      for (let i = 0; i < vertCount; i++) {
        const idx = tris[i];
        vp.fromBufferAttribute(srcPos, idx).applyMatrix4(m.matrixWorld).sub(roleCenter);
        outPos[i * 3] = vp.x;
        outPos[i * 3 + 1] = vp.y;
        outPos[i * 3 + 2] = vp.z;
        if (srcNorm) {
          vn.fromBufferAttribute(srcNorm, idx).applyMatrix3(normMat).normalize();
          outNorm[i * 3] = vn.x;
          outNorm[i * 3 + 1] = vn.y;
          outNorm[i * 3 + 2] = vn.z;
        }
        if (srcCol && outCol) {
          // getComponent undoes the model's quantization (colors are normalized uint8: 0..255 means 0..1)
          const item = srcCol.itemSize;
          for (let c = 0; c < item; c++) outCol[i * item + c] = srcCol.getComponent(idx, c);
        }
      }

      const detachedGeo = new THREE.BufferGeometry();
      detachedGeo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
      if (srcNorm) detachedGeo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
      if (outCol) detachedGeo.setAttribute('color', new THREE.BufferAttribute(outCol, srcCol.itemSize));
      detachedGeo.computeBoundingSphere();

      const alphaUniform = { value: 1 };
      const clear = fin === 'clear' ? CLEAR.toFixed(2) : '1.00';
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: !!outCol,
        transparent: true,
        side: fin === 'clear' ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: fin !== 'clear',
        ...FINISH[fin],
      });
      mat.onBeforeCompile = (s) => {
        s.uniforms.uLaunchAlpha = alphaUniform;
        s.fragmentShader = s.fragmentShader
          .replace('void main() {', 'uniform float uLaunchAlpha;\nvoid main() {')
          .replace('#include <color_fragment>', `#include <color_fragment>
            float lLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            diffuseColor.rgb = clamp(mix(vec3(lLum), diffuseColor.rgb, ${fin === 'brass' ? '1.0' : SATURATION.toFixed(2)}), 0.0, 1.0);`)
          .replace('#include <opaque_fragment>', `
            float lGf = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
            ${fin === 'clear' ? `diffuseColor.a *= ${clear} * (1.0 + 2.5 * lGf * lGf * lGf);` : ''}
            diffuseColor.a *= uLaunchAlpha;
            #include <opaque_fragment>`);
      };
      mat.customProgramCacheKey = () => `launch-${fin}`;

      const mesh = new THREE.Mesh(detachedGeo, mat);
      mesh.castShadow = fin !== 'clear';
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = fin === 'clear' ? 510 : 14;
      group.add(mesh);
      mats.push({ mat, uAlpha: alphaUniform });
    }

    return { group, center: roleCenter, box: roleBox[role], mats };
  };

  return {
    meshSwaps,
    middle: buildRoleGroup('middle'),
    tube: buildRoleGroup('tube'),
    head: buildRoleGroup('head'),
    centers,
  };
}

export class Launch {
  constructor(stage) {
    this.stage = stage;
    this.t = undefined;
    this.extracted = extractTowerGeometry(stage);
    this.group = new THREE.Group();
    this.group.visible = false;
    stage.scene.add(this.group);

    this.smokeTex = makeSoftSpriteTexture('rgba(235,230,220,0.65)', 'rgba(180,175,170,0.28)', 'rgba(120,120,130,0)');
    this.glowTex = makeSoftSpriteTexture('rgba(255,250,220,1)', 'rgba(255,155,40,0.45)', 'rgba(255,80,10,0)');
    this.shadowTex = makeSoftSpriteTexture('rgba(0,0,0,0.55)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0)');

    if (this.extracted) {
      this.group.add(this.extracted.middle.group, this.extracted.tube.group, this.extracted.head.group);
      this.buildEffects();
    }

    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._eye = new THREE.Vector3();
  }

  get running() {
    return this.t !== undefined;
  }

  buildEffects() {
    // Contact shadow for middle bracket on floor
    this.middleShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.18, 0.14).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0 }),
    );
    this.middleShadow.renderOrder = 4;
    this.group.add(this.middleShadow);

    // Exhaust plumes: Stage 1 out of the bottom of the tube's collar, Stage 2 out of the bottom of the camera
    // mount, on the tube's axis
    const { tube, head } = this.extracted;
    this.plumeTime = { value: 0 };
    this.nozzle1 = tube.box.min.y - tube.center.y;
    this.flame1Group = this.makePlume({ hot: 0xfff4d6, mid: 0xffa63d, tail: 0xff4a12, r: 0.03, len: 0.4 });
    this.flame1Group.position.set(0, this.nozzle1, 0);
    tube.group.add(this.flame1Group);

    this.nozzle2 = head.box.min.y - head.center.y;
    this.flame2Group = this.makePlume({ hot: 0xf0fdff, mid: 0x7dd3fc, tail: 0x2563eb, r: 0.026, len: 0.46 });
    this.flame2Group.position.set(tube.center.x - head.center.x, this.nozzle2, tube.center.z - head.center.z);
    head.group.add(this.flame2Group);

    // Giant Fuel target in the sky: sphere with subtle dimple bump + seam band + golden halo
    this.fuelGroup = new THREE.Group();
    const fuelTex = makeFuelTextures();
    this.fuelMat = new THREE.MeshStandardMaterial({
      color: FUEL_COLOR,
      roughness: 0.78,
      metalness: 0.05,
      envMapIntensity: 0.75,
      bumpMap: fuelTex,
      bumpScale: 0.06,
      emissive: new THREE.Color(0x3a2a00),
      emissiveIntensity: 0.35,
    });
    const fuelSphere = new THREE.Mesh(new THREE.SphereGeometry(FUEL_RADIUS, 48, 36), this.fuelMat);
    const fuelSeam = new THREE.Mesh(
      new THREE.TorusGeometry(FUEL_RADIUS * 0.996, 0.035, 10, 64),
      new THREE.MeshStandardMaterial({ color: 0xd9b310, roughness: 0.85, metalness: 0.02 }),
    );
    fuelSeam.rotation.x = Math.PI * 0.42;
    fuelSeam.rotation.y = 0.3;
    const fuelHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0xfacc15,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    fuelHalo.scale.setScalar(FUEL_RADIUS * 3.4);
    this.fuelGroup.add(fuelSphere, fuelSeam, fuelHalo);
    this.group.add(this.fuelGroup);

    // Pooled smoke & flame puffs
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    this.puffs = Array.from({ length: 56 }, () => {
      const mat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0, depthWrite: false });
      const m = new THREE.Mesh(puffGeo, mat);
      m.visible = false;
      m.frustumCulled = false;
      this.group.add(m);
      return { m, mat, pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 0, life: 1, s0: 0.1, s1: 0.4, c0: new THREE.Color(), c1: new THREE.Color(), active: false };
    });
    this.puffCursor = 0;

    // Pooled debris & spark shards (used for launch embers + fuel/mount explosion chunks)
    const shardGeo = new THREE.BoxGeometry(1, 0.6, 0.8);
    this.shards = Array.from({ length: 54 }, () => {
      const mat = new THREE.MeshStandardMaterial({ color: FUEL_COLOR, roughness: 0.6, metalness: 0.2, transparent: true, opacity: 0, emissive: 0xff6600, emissiveIntensity: 0 });
      const m = new THREE.Mesh(shardGeo, mat);
      m.visible = false;
      m.frustumCulled = false;
      this.group.add(m);
      return { m, mat, pos: new THREE.Vector3(), vel: new THREE.Vector3(), spin: new THREE.Vector3(), age: 0, life: 1, active: false, baseScale: new THREE.Vector3(1, 1, 1) };
    });
    this.shardCursor = 0;

    // Explosion fireball layers & expanding shockwave ring
    this.explosionGroup = new THREE.Group();
    this.explosionGroup.visible = false;
    this.flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    this.shockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 1.0, 48),
      new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.fireballs = [
      [0, 0, 0, 1.0, 0xfff3b0],
      [0.45, 0.25, -0.2, 0.85, 0xff922b],
      [-0.4, -0.2, 0.3, 0.82, 0xff6b2b],
      [0.2, -0.45, 0.35, 0.78, 0xe8481c],
      [-0.3, 0.4, -0.35, 0.75, 0xffae34],
    ].map(([ox, oy, oz, rad, col]) => {
      const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false });
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), mat);
      m.userData = { off: new THREE.Vector3(ox, oy, oz), rad, baseColor: new THREE.Color(col) };
      this.explosionGroup.add(m);
      return m;
    });
    this.explosionGroup.add(this.flashSprite, this.shockRing);
    this.group.add(this.explosionGroup);
  }

  // An exhaust plume hanging down from y = 0: a glowing shell, white-hot at the nozzle and fading through
  // mid to tail colors into a soft tip, plus a brighter inner core and a glow at the nozzle. Additive, so
  // it lights whatever is behind it; brightest where it faces the camera, so its edges stay soft.
  makePlume({ hot, mid, tail, r, len }) {
    const g = new THREE.Group();
    g.visible = false;
    const strength = { value: 0 };
    const shape = (k, l) => new THREE.LatheGeometry([
      [0.7, 0], [1.05, -0.06], [1.2, -0.18], [1.05, -0.42], [0.62, -0.7], [0.22, -0.9], [0.001, -1],
    ].map(([x, y]) => new THREE.Vector2(x * r * k, y * len * l)), 20);
    const shell = (geo, hotHex, midHex, tailHex, gain) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.plumeTime, uStrength: strength, uGain: { value: gain },
          uHot: { value: new THREE.Color(hotHex) }, uMid: { value: new THREE.Color(midHex) }, uTail: { value: new THREE.Color(tailHex) },
        },
        vertexShader: `
          varying vec2 vUv; varying vec3 vN, vV;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform float uTime, uStrength, uGain;
          uniform vec3 uHot, uMid, uTail;
          varying vec2 vUv; varying vec3 vN, vV;
          void main() {
            float v = vUv.y; // 0 at the nozzle, 1 at the tip
            float facing = pow(abs(dot(normalize(vN), normalize(vV))), 1.4);
            float flicker = 0.78 + 0.22 * sin(v * 26.0 - uTime * 60.0 + vUv.x * 12.566) * sin(v * 9.0 - uTime * 23.0);
            vec3 col = mix(uHot, uMid, smoothstep(0.0, 0.3, v));
            col = mix(col, uTail, smoothstep(0.3, 0.85, v));
            float a = facing * (1.0 - smoothstep(0.25, 1.0, v)) * flicker * uStrength * uGain;
            gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = 520;
      return m;
    };
    const outer = shell(shape(1, 1), hot, mid, tail, 0.9);
    const core = shell(shape(0.5, 0.55), 0xffffff, hot, mid, 1.3);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex,
      color: mid,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    halo.scale.setScalar(r * 6);
    halo.position.y = -r * 0.6;
    g.add(outer, core, halo);
    g.userData = { halo, strength, len };
    return g;
  }

  spawnPuff(pos, vel, s0, s1, life, c0, c1) {
    const p = this.puffs[this.puffCursor++ % this.puffs.length];
    p.active = true;
    p.age = 0;
    p.life = life;
    p.s0 = s0;
    p.s1 = s1;
    p.c0.setHex(c0);
    p.c1.setHex(c1);
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.m.visible = true;
    p.m.position.copy(pos);
    p.m.scale.setScalar(s0);
    p.mat.color.copy(p.c0);
    p.mat.opacity = 0.75;
  }

  spawnShard(pos, vel, spin, scaleVec, life, colorHex, emissiveHex = 0x000000, emissiveIntensity = 0) {
    const s = this.shards[this.shardCursor++ % this.shards.length];
    s.active = true;
    s.age = 0;
    s.life = life;
    s.pos.copy(pos);
    s.vel.copy(vel);
    s.spin.copy(spin);
    s.baseScale.copy(scaleVec);
    s.m.visible = true;
    s.m.position.copy(pos);
    s.m.scale.copy(scaleVec);
    s.mat.color.setHex(colorHex);
    s.mat.emissive.setHex(emissiveHex);
    s.mat.emissiveIntensity = emissiveIntensity;
    s.mat.opacity = 1;
  }

  start() {
    if (!this.extracted) return false;
    this.stop();

    for (const swap of this.extracted.meshSwaps) {
      swap.m.geometry.setIndex(swap.restIndex);
    }

    const { centers } = this.extracted;
    const cam = this.stage.camera;
    this.savedFar = cam.far;
    this.savedFov = cam.fov;
    this.savedEye = cam.position.clone();
    this.savedTarget = this.stage.controls.target.clone();
    this.savedAutoRotate = this.stage.controls.autoRotate;

    this.rig = buildLaunchRig({
      middleCenter: centers.middle.toArray(),
      tubeCenter: centers.tube.toArray(),
      headCenter: centers.head.toArray(),
      floor: this.stage.box.min.y,
      homeEye: this.savedEye.toArray(),
      homeTarget: this.savedTarget.toArray(),
      homeFov: this.savedFov,
    });

    cam.far = 180;
    cam.updateProjectionMatrix();

    this.group.visible = true;
    this.savedControls = this.stage.controls.enabled;
    this.stage.controls.enabled = false; // the flight drives the camera
    this.restored = false;
    this.t = 0;
    this.emitAccum = 0;
    this.explodedBurst = false;
    this.sepBurst = false;
    for (const p of this.puffs) { p.active = false; p.m.visible = false; }
    for (const s of this.shards) { s.active = false; s.m.visible = false; }
    this.explosionGroup.visible = false;

    this.step(0);
    return true;
  }

  stop() {
    if (!this.running) return;
    this.t = undefined;
    this.group.visible = false;
    this.restoreTower();
    this.stage.controls.enabled = this.savedControls ?? true;
    const cam = this.stage.camera;
    if (this.savedFov) cam.fov = this.savedFov;
    if (this.savedFar) cam.far = this.savedFar;
    cam.updateProjectionMatrix();
    if (this.savedEye && this.savedTarget) {
      cam.position.copy(this.savedEye);
      this.stage.controls.target.copy(this.savedTarget);
      cam.lookAt(this.stage.controls.target);
    }
    this.stage.controls.autoRotate = !!this.savedAutoRotate;
    this.stage.renderer.shadowMap.needsUpdate = true;
    this.stage.dirty = true;
  }

  // the robot draws its own tower parts again
  restoreTower() {
    if (!this.extracted) return;
    for (const swap of this.extracted.meshSwaps) swap.m.geometry.setIndex(swap.origIndex);
    this.stage.renderer.shadowMap.needsUpdate = true;
  }

  setRolePose(roleKey, state) {
    const entry = this.extracted[roleKey];
    entry.group.visible = !this.restored && state.visible !== false && state.alpha > 0.005;
    entry.group.position.set(state.pos[0], state.pos[1], state.pos[2]);
    if (state.quat) entry.group.quaternion.fromArray(state.quat);
    else entry.group.rotation.set(state.rot[0], state.rot[1], state.rot[2], 'XYZ');
    for (const { uAlpha } of entry.mats) uAlpha.value = state.alpha;
  }

  updatePlume(plumeGroup, strength, t) {
    plumeGroup.visible = strength > 0.02;
    if (!plumeGroup.visible) return;
    const flicker = 0.88 + 0.18 * Math.sin(t * 78) * Math.cos(t * 53);
    const sx = (0.7 + 0.45 * strength) * (0.94 + 0.08 * flicker);
    const sy = Math.max(0.15, strength * (0.85 + 0.25 * flicker));
    plumeGroup.scale.set(sx, sy, sx);
    plumeGroup.userData.strength.value = Math.min(1.2, strength);
    plumeGroup.userData.halo.material.opacity = Math.min(1, strength * 0.9);
  }

  step(dt) {
    if (!this.running) return false;
    this.t += dt;
    const st = evalLaunch(this.t, this.rig);
    if (st.restored && !this.restored) {
      this.restored = true;
      this.restoreTower();
    }
    // the falling bracket's shadow
    if (this.t < TIMING.IMPACT) this.stage.renderer.shadowMap.needsUpdate = true;

    this.setRolePose('middle', st.middle);
    this.setRolePose('tube', st.tube);
    this.setRolePose('head', st.head);

    // Contact shadow on floor beneath falling middle support
    const floorY = this.rig.floor;
    const midHigh = Math.max(0, st.middle.pos[1] - floorY - 0.02);
    this.middleShadow.visible = this.t >= TIMING.BREAK && this.t < TIMING.IMPACT + 1.1 && st.middle.alpha > 0.05;
    this.middleShadow.position.set(st.middle.pos[0], floorY + 0.002, st.middle.pos[2]);
    this.middleShadow.material.opacity = st.middle.alpha * 0.65 * Math.max(0, 1 - midHigh / 0.45);

    // Plumes
    this.plumeTime.value = this.t;
    this.updatePlume(this.flame1Group, st.flame1, this.t);
    this.updatePlume(this.flame2Group, st.flame2, this.t);

    // Giant Fuel placement + hit-flash
    this.fuelGroup.visible = st.fuel.visible;
    this.fuelGroup.position.set(st.fuel.pos[0], st.fuel.pos[1], st.fuel.pos[2]);
    this.fuelGroup.scale.set(st.fuel.scale[0], st.fuel.scale[1], st.fuel.scale[2]);
    this.fuelMat.emissive.setHex(st.fuel.flash > 0.15 ? 0xffffff : 0x3a2a00);
    this.fuelMat.emissiveIntensity = 0.35 + st.fuel.flash * 2.5;

    // Emit smoke & exhaust sparks continuously during burns
    if (dt > 0) {
      this.emitAccum += dt;
      while (this.emitAccum >= 0.022) {
        this.emitAccum -= 0.022;
        if (st.flame1 > 0.15) {
          const dir = this.rig.flightDir;
          const p = new THREE.Vector3(
            st.tube.pos[0] + dir[0] * (this.nozzle1 - 0.05) + (Math.random() - 0.5) * 0.03,
            st.tube.pos[1] + dir[1] * (this.nozzle1 - 0.05),
            st.tube.pos[2] + dir[2] * (this.nozzle1 - 0.05) + (Math.random() - 0.5) * 0.03,
          );
          const v = new THREE.Vector3(
            (Math.random() - 0.5) * 0.6 - dir[0] * 2.4,
            (this.t < TIMING.LIFTOFF ? 0.35 : -dir[1] * 2.4) + (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 0.6 - dir[2] * 2.4,
          );
          this.spawnPuff(p, v, 0.055, 0.32, 0.9, 0xffd27d, 0x94a3b8);
        }
        // none once the chase camera is behind Stage 2: it would fly straight through them
        if (st.flame2 > 0.15 && this.t < TIMING.PAN_UNDER_START + 0.5) {
          const dir = this.rig.flightDir;
          const p = new THREE.Vector3(
            st.head.pos[0] - dir[0] * 0.12 + (Math.random() - 0.5) * 0.03,
            st.head.pos[1] - dir[1] * 0.12,
            st.head.pos[2] - dir[2] * 0.12 + (Math.random() - 0.5) * 0.03,
          );
          const v = new THREE.Vector3(
            (Math.random() - 0.5) * 0.9 - dir[0] * 4.2,
            -dir[1] * 4.2 + (Math.random() - 0.5) * 0.6,
            (Math.random() - 0.5) * 0.9 - dir[2] * 4.2,
          );
          this.spawnPuff(p, v, 0.04, 0.18, 0.4, 0xbae6fd, 0xfbbf24); // small and short-lived: the chase camera flies through them
        }
      }
    }

    // One-shot staging separation puff ring
    if (!this.sepBurst && this.t >= TIMING.MECO) {
      this.sepBurst = true;
      const p = new THREE.Vector3(...st.head.pos).add(new THREE.Vector3(0, -0.08, 0));
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        this.spawnPuff(
          p,
          new THREE.Vector3(Math.cos(ang) * 0.75, -0.25, Math.sin(ang) * 0.75),
          0.04,
          0.22,
          0.65,
          0xf8fafc,
          0x94a3b8,
        );
      }
    }

    // One-shot impact explosion shards & smoke burst
    if (!this.explodedBurst && this.t >= TIMING.IMPACT + 0.03) {
      this.explodedBurst = true;
      const center = new THREE.Vector3(...this.rig.fuelCenter);
      for (let i = 0; i < 42; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const dir = new THREE.Vector3(
          Math.sin(phi) * Math.cos(theta),
          Math.cos(phi),
          Math.sin(phi) * Math.sin(theta),
        );
        const isFuelChunk = i < 28;
        const speed = isFuelChunk ? 7 + Math.random() * 11 : 10 + Math.random() * 14;
        const sc = isFuelChunk
          ? new THREE.Vector3(0.32 + Math.random() * 0.42, 0.16 + Math.random() * 0.25, 0.32 + Math.random() * 0.42)
          : new THREE.Vector3(0.08 + Math.random() * 0.12, 0.06 + Math.random() * 0.1, 0.12 + Math.random() * 0.18);
        this.spawnShard(
          center.clone().addScaledVector(dir, FUEL_RADIUS * 0.55),
          dir.multiplyScalar(speed),
          new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
          sc,
          1.4 + Math.random() * 0.8,
          isFuelChunk ? FUEL_COLOR : 0xff7b1a,
          0xff6600,
          isFuelChunk ? 0.45 : 1.4,
        );
      }
      for (let i = 0; i < 16; i++) {
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        this.spawnPuff(
          center.clone().addScaledVector(dir, 0.8),
          dir.multiplyScalar(2.4 + Math.random() * 3.8),
          0.6,
          2.6,
          1.7,
          0xff8822,
          0x334155,
        );
      }
    }

    // Advance explosion fireball & shockwave
    if (this.t >= TIMING.IMPACT && this.t < TIMING.EXPLODE_END + 0.6) {
      this.explosionGroup.visible = true;
      this.explosionGroup.position.set(...this.rig.fuelCenter);
      const k = Math.min(1, Math.max(0, (this.t - TIMING.IMPACT) / (TIMING.EXPLODE_END - TIMING.IMPACT)));
      const grow = 1 - Math.pow(1 - Math.min(1, k * 1.45), 3);
      const fade = Math.max(0, 1 - Math.pow(k, 1.55));
      for (const fb of this.fireballs) {
        const { off, rad, baseColor } = fb.userData;
        const r = (0.6 + grow * 4.4) * rad;
        fb.position.copy(off).multiplyScalar(0.5 + grow * 2.2);
        fb.scale.setScalar(r);
        fb.material.color.copy(baseColor).lerp(new THREE.Color(0x2d333d), Math.min(1, k * 1.15));
        fb.material.opacity = fade * 0.88;
      }
      this.flashSprite.scale.setScalar(4.0 + grow * 14.0);
      this.flashSprite.material.opacity = Math.max(0, 1 - k * 3.4);

      const ringGrow = Math.min(1, k * 1.9);
      this.shockRing.scale.setScalar(FUEL_RADIUS * 0.7 + ringGrow * 11.5);
      this.shockRing.lookAt(this.stage.camera.position);
      this.shockRing.material.opacity = Math.max(0, (1 - ringGrow) * 0.9);
    } else {
      this.explosionGroup.visible = false;
    }

    // Step pooled puffs & shards
    for (const p of this.puffs) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.m.visible = false;
        continue;
      }
      const k = p.age / p.life;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.4));
      p.m.position.copy(p.pos);
      p.m.scale.setScalar(p.s0 + (p.s1 - p.s0) * k);
      p.mat.color.copy(p.c0).lerp(p.c1, Math.min(1, k * 1.4));
      p.mat.opacity = 0.72 * (1 - k) * (1 - k);
    }

    for (const s of this.shards) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.m.visible = false;
        continue;
      }
      const k = s.age / s.life;
      s.vel.y -= 5.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.m.position.copy(s.pos);
      s.m.rotation.x += s.spin.x * dt;
      s.m.rotation.y += s.spin.y * dt;
      s.m.rotation.z += s.spin.z * dt;
      s.mat.opacity = Math.max(0, 1 - Math.pow(k, 2.2));
      s.mat.emissiveIntensity = Math.max(0, 1 - k * 1.8);
    }

    // Apply camera tracking + procedural camera shake
    const cam = this.stage.camera;
    this._eye.set(st.camEye[0], st.camEye[1], st.camEye[2]);
    this._target.set(st.camTarget[0], st.camTarget[1], st.camTarget[2]);
    this._fwd.subVectors(this._target, this._eye).normalize();
    this._right.crossVectors(this._fwd, THREE.Object3D.DEFAULT_UP).normalize();
    this._up.crossVectors(this._right, this._fwd).normalize();

    if (st.shake > 0.001) {
      const sq = st.shake * st.shake;
      const dist = this._eye.distanceTo(this._target);
      const amp = sq * Math.min(0.45, Math.max(0.025, dist * 0.045));
      const nx = Math.sin(this.t * 53.1) * 0.52 + Math.sin(this.t * 97.7) * 0.34 + Math.sin(this.t * 149.3) * 0.14;
      const ny = Math.cos(this.t * 61.3) * 0.50 + Math.cos(this.t * 107.9) * 0.35 + Math.sin(this.t * 163.1) * 0.15;
      const nr = Math.sin(this.t * 47.2) * 0.6 + Math.cos(this.t * 89.4) * 0.4;
      this._eye.addScaledVector(this._right, nx * amp).addScaledVector(this._up, ny * amp);
      this._target.addScaledVector(this._right, nx * amp * 0.55).addScaledVector(this._up, ny * amp * 0.55);
      cam.position.copy(this._eye);
      cam.lookAt(this._target);
      cam.rotateZ(nr * sq * 0.024);
    } else {
      cam.position.copy(this._eye);
      cam.lookAt(this._target);
    }

    if (Math.abs(cam.fov - st.camFov) > 0.01) {
      cam.fov = st.camFov;
      cam.updateProjectionMatrix();
    }
    this.stage.controls.target.copy(this._target);

    if (!st.done) return true;
    this.stop();
    return false;
  }
}
