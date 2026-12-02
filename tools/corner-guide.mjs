// Solid 1/8 in polycarbonate diagonal corner guides at the back corners of the hopper.
// Replaces Worlds' 1/4 in pocketed Part 1 on DCMP and adds the same guides to Albany.
// CAD mm in, metres out (same convention as push-block.mjs).
import { ExtrudeGeometry, Shape } from 'three';
import { weightedNormals } from './normals.mjs';

const IN = 25.4;
const THICKNESS = IN / 8; // 3.175 mm (1/8 in)
const D_MID = 173.37; // midplane distance (x + y) / sqrt(2) in CAD mm
const U0 = 75.6, U1 = 304.0, U2 = 278.6; // along-plate bounds (mm)
const Z0 = 170.9, Z_STEP = 208.8, Z1 = 259.6; // vertical bounds (mm)
const R = 2.0; // outer corner fillet radius (mm)
const S = Math.SQRT1_2;
const POLY_COLOR = [0.3, 0.3, 0.3, 0.87];

let extruded;
function plateGeometry() {
  if (extruded) return extruded;
  const m = (v) => v / 1000;
  const s = new Shape();
  s.moveTo(m(U0 + R), m(Z0));
  s.lineTo(m(U1 - R), m(Z0));
  s.absarc(m(U1 - R), m(Z0 + R), m(R), -Math.PI / 2, 0, false);
  s.lineTo(m(U1), m(Z_STEP - R));
  s.absarc(m(U1 - R), m(Z_STEP - R), m(R), 0, Math.PI / 2, false);
  s.lineTo(m(U2 + R), m(Z_STEP));
  s.quadraticCurveTo(m(U2), m(Z_STEP), m(U2), m(Z_STEP + R));
  s.lineTo(m(U2), m(Z1 - R));
  s.absarc(m(U2 - R), m(Z1 - R), m(R), 0, Math.PI / 2, false);
  s.lineTo(m(U0 + R), m(Z1));
  s.absarc(m(U0 + R), m(Z1 - R), m(R), Math.PI / 2, Math.PI, false);
  s.lineTo(m(U0), m(Z0 + R));
  s.absarc(m(U0 + R), m(Z0 + R), m(R), Math.PI, (3 * Math.PI) / 2, false);
  const g = new ExtrudeGeometry(s, { depth: m(THICKNESS), bevelEnabled: false, curveSegments: 8 });
  return (extruded = g.attributes.position.array);
}

// side: -1 (left, -X) or +1 (right, +X), returned in CAD coordinates (metres)
export function cornerGuide(side) {
  const src = plateGeometry();
  const p = [], c = [], idx = [];
  const dBack = (D_MID + THICKNESS / 2) / 1000;
  for (let v = 0; v < src.length; v += 3) {
    const u = src[v], z = src[v + 1], d = dBack - src[v + 2];
    p.push(side * (u + d) * S, (d - u) * S, z);
    c.push(...POLY_COLOR);
  }
  for (let k = 0; k < src.length / 3; k += 3) {
    if (side > 0) idx.push(k, k + 1, k + 2);
    else idx.push(k, k + 2, k + 1);
  }
  return { clear: weightedNormals(p, c, idx) };
}

export const CORNER_GUIDES = new Set(['entropy-albany', 'entropy-dcmp']);
