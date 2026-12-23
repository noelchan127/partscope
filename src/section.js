/*
 * Partscope: the cut face of the section view.
 * Copyright (C) 2026 Noel Chan. GPL-3.0-or-later (see LICENSE).
 *
 * cutPart() intersects one part's triangles with an axis-aligned plane and returns the outline of the cut as
 * directed 2D segments with the material on their left. CutFace draws the outlines of many parts as one flat
 * filled face, using the stencil buffer, so no triangulation is needed and touching or overlapping parts,
 * holes and parts inside parts all fill correctly.
 */
import * as THREE from 'three';

/*
 * p: { pos, idx, bbox }, ax: 0 | 1 | 2 (axis the plane is perpendicular to), c: plane position.
 * 2D coordinates are (u, v) = (axis ax+1, axis ax+2), so u x v points along +ax.
 * Returns null when the plane misses the part, otherwise { seg, n, filled, area, box }:
 *   seg     Float64Array of n segments (u0, v0, u1, v1)
 *   filled  true when the outline is closed. Hairline gaps between faces are bridged; surfaces and meshes with
 *           real holes stay open and cannot be filled.
 *   box     [umin, vmin, umax, vmax]
 */
export function cutPart(p, ax, c) {
  const b = p.bbox, lo = b.min.getComponent(ax), hi = b.max.getComponent(ax);
  if (!(lo <= c && hi > c)) return null;
  const P = p.pos, I = p.idx, ua = (ax + 1) % 3, va = (ax + 2) % 3;
  const ntri = I ? I.length / 3 : Math.floor(P.length / 9);
  let seg = new Float64Array(256), n = 0;
  // Every vertex is either above the plane or not, with no "on the plane" case, so closed meshes always give
  // closed outlines. Crossing points are worked out from the lower to the upper vertex, so both triangles
  // sharing an edge get exactly the same point.
  const cross = (low, up, o) => {
    const h = P[low + ax], t = (c - h) / (P[up + ax] - h);
    seg[o] = P[low + ua] + t * (P[up + ua] - P[low + ua]);
    seg[o + 1] = P[low + va] + t * (P[up + va] - P[low + va]);
  };
  for (let t = 0; t < ntri; t++) {
    let i, j, k;
    if (I) { i = I[t * 3] * 3; j = I[t * 3 + 1] * 3; k = I[t * 3 + 2] * 3; } else { i = t * 9; j = i + 3; k = i + 6; }
    const si = P[i + ax] > c, sj = P[j + ax] > c, sk = P[k + ax] > c;
    if (si === sj && sj === sk) continue;
    if (n * 4 + 4 > seg.length) { const s = new Float64Array(seg.length * 2); s.set(seg); seg = s; }
    const o = n * 4;
    // From the edge going down through the plane to the edge going up through it: material on the left.
    if (si !== sj) { if (si) cross(j, i, o); else cross(i, j, o + 2); }
    if (sj !== sk) { if (sj) cross(k, j, o); else cross(j, k, o + 2); }
    if (sk !== si) { if (sk) cross(i, k, o); else cross(k, i, o + 2); }
    n++;
  }
  if (!n) return null;

  // Join the ends. Points closer than a tiny tolerance become one point; ends left over are paired up if they
  // are near each other (hairline gaps between separately meshed faces).
  const size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9), q = size * 2e-6;
  const u0 = b.min.getComponent(ua), v0 = b.min.getComponent(va);
  let cap = 16; while (cap < n * 4) cap <<= 1;
  const mask = cap - 1, table = new Int32Array(cap).fill(-1);
  const qu = new Int32Array(n * 2), qv = new Int32Array(n * 2), at = new Int32Array(n * 2), bal = new Int32Array(n * 2);
  let nu = 0;
  for (let e = 0; e < n * 2; e++) {
    const x = Math.round((seg[e * 2] - u0) / q), y = Math.round((seg[e * 2 + 1] - v0) / q);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & mask, w;
    for (;;) {
      w = table[h];
      if (w < 0) { table[h] = w = nu; qu[nu] = x; qv[nu] = y; at[nu] = e; nu++; break; }
      if (qu[w] === x && qv[w] === y) break;
      h = (h + 1) & mask;
    }
    seg[e * 2] = seg[at[w] * 2]; seg[e * 2 + 1] = seg[at[w] * 2 + 1];
    bal[w] += e & 1 ? 1 : -1; // +1 where a segment ends, -1 where one starts
  }
  const ends = [], starts = [];
  for (let w = 0; w < nu; w++) for (let k = Math.abs(bal[w]); k > 0; k--) (bal[w] > 0 ? ends : starts).push(w);
  let filled = ends.length <= 1000;
  if (filled && ends.length) {
    const near = (size * 2e-5) ** 2, extra = []; // 0.02 mm on a 1 m part: a real slot must stay open
    for (const w of ends) {
      const x = seg[at[w] * 2], y = seg[at[w] * 2 + 1];
      let best = -1, bd = near;
      for (let k = 0; k < starts.length; k++) {
        const d = (seg[at[starts[k]] * 2] - x) ** 2 + (seg[at[starts[k]] * 2 + 1] - y) ** 2;
        if (d <= bd) { bd = d; best = k; }
      }
      if (best < 0) { filled = false; break; }
      const s = starts.splice(best, 1)[0];
      extra.push(x, y, seg[at[s] * 2], seg[at[s] * 2 + 1]);
    }
    if (filled) { const s = new Float64Array(n * 4 + extra.length); s.set(seg.subarray(0, n * 4)); s.set(extra, n * 4); seg = s; n += extra.length / 4; }
  }
  seg = seg.slice(0, n * 4);

  // Material on the left also for inside-out meshes; relative coordinates keep the area accurate.
  let area = 0;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let o = 0; o < n * 4; o += 4) {
    area += (seg[o] - u0) * (seg[o + 3] - v0) - (seg[o + 2] - u0) * (seg[o + 1] - v0);
    for (let k = o; k < o + 4; k += 2) {
      if (seg[k] < box[0]) box[0] = seg[k]; if (seg[k] > box[2]) box[2] = seg[k];
      if (seg[k + 1] < box[1]) box[1] = seg[k + 1]; if (seg[k + 1] > box[3]) box[3] = seg[k + 1];
    }
  }
  if (filled && area < 0) for (let o = 0; o < n * 4; o += 4) { const x = seg[o], y = seg[o + 1]; seg[o] = seg[o + 2]; seg[o + 1] = seg[o + 3]; seg[o + 2] = x; seg[o + 3] = y; }
  return { seg, n, filled, area: filled ? Math.abs(area) / 2 : 0, box, corners: null };
}

// Is the point (u, v) in the material of a cut part?
export function insideCut(cut, u, v) {
  const { seg: s, n, box } = cut;
  if (!cut.filled || u < box[0] || v < box[1] || u > box[2] || v > box[3]) return false;
  let w = 0;
  for (let o = 0; o < n * 4; o += 4) {
    const a = s[o + 1] > v, b = s[o + 3] > v;
    if (a === b) continue;
    if (s[o] + (v - s[o + 1]) / (s[o + 3] - s[o + 1]) * (s[o + 2] - s[o]) > u) w += b ? 1 : -1;
  }
  return w !== 0;
}

// Corner points of a cut outline (for snapping), as [u, v, u, v, ...]: where the outline changes direction, not
// the points where it merely passes from one triangle of a flat face to the next. Worked out once, when needed.
export function cutCorners(cut) {
  if (cut.corners) return cut.corners;
  const { seg: s, n } = cut, by = new Map(), out = [];
  const visit = (x, y, dx, dy) => {
    const l = Math.hypot(dx, dy);
    if (!l) return;
    const key = x + ',' + y, r = by.get(key);
    if (!r) by.set(key, { x, y, dx: dx / l, dy: dy / l, k: 1, corner: false });
    else { r.k++; if (r.k > 2 || r.dx * dx / l + r.dy * dy / l < 0.9998) r.corner = true; } // more than about 1 degree
  };
  for (let o = 0; o < n * 4; o += 4) { const dx = s[o + 2] - s[o], dy = s[o + 3] - s[o + 1]; visit(s[o], s[o + 1], dx, dy); visit(s[o + 2], s[o + 3], dx, dy); }
  for (const r of by.values()) if (r.corner || r.k === 1) out.push(r.x, r.y);
  return (cut.corners = out);
}

/*
 * Draws the filled outlines of a list of cuts in one colour. For every segment a triangle to a common point is
 * drawn into the stencil buffer only, adding 1 when it faces the viewer and subtracting 1 when it faces away;
 * what is left is non-zero exactly where there is material. One rectangle then paints those pixels and clears
 * the stencil again. The passes run in renderOrder: order, order + 0.1, order + 0.2.
 */
export class CutFace {
  constructor(parent, material, order) {
    const count = (side, op) => new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false, depthTest: false,
      stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op });
    Object.assign(material, { side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp });
    this.material = material;
    this.meshes = [count(THREE.FrontSide, THREE.IncrementWrapStencilOp), count(THREE.BackSide, THREE.DecrementWrapStencilOp), material].map((m, i) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
      mesh.renderOrder = order + i / 10;
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
      mesh.raycast = () => {};
      parent.add(mesh);
      return mesh;
    });
    this.setTransparent(material.transparent);
  }
  // Transparent objects are drawn after all opaque ones, so the three passes must move together.
  setTransparent(on) { for (const m of this.meshes) m.material.transparent = on; }
  set(cuts, ax, c) {
    for (const m of this.meshes) { m.geometry.dispose(); m.visible = false; }
    let n = 0;
    for (const k of cuts) if (k.filled) n += k.n;
    if (!n) { this.meshes.forEach((m) => { m.geometry = new THREE.BufferGeometry(); }); return; }
    const ua = (ax + 1) % 3, va = (ax + 2) % 3, pos = new Float32Array(n * 9);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    let o = 0;
    const put = (arr, u, v) => { arr[o + ax] = c; arr[o + ua] = u; arr[o + va] = v; o += 3; };
    for (const { seg: s, n: k, filled, box: b } of cuts) {
      if (!filled) continue;
      const mu = (b[0] + b[2]) / 2, mv = (b[1] + b[3]) / 2; // a point near the outline keeps the triangles small
      for (let i = 0; i < k * 4; i += 4) { put(pos, mu, mv); put(pos, s[i], s[i + 1]); put(pos, s[i + 2], s[i + 3]); }
      box[0] = Math.min(box[0], b[0]); box[1] = Math.min(box[1], b[1]); box[2] = Math.max(box[2], b[2]); box[3] = Math.max(box[3], b[3]);
    }
    const fan = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = Math.max(box[2] - box[0], box[3] - box[1]) * 0.01, quad = new Float32Array(18);
    o = 0;
    for (const [i, j] of [[0, 1], [2, 1], [2, 3], [0, 1], [2, 3], [0, 3]]) put(quad, box[i] + (i ? m : -m), box[j] + (j === 3 ? m : -m));
    this.meshes[0].geometry = this.meshes[1].geometry = fan;
    this.meshes[2].geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(quad, 3));
    for (const x of this.meshes) x.visible = true;
  }
}

// The outlines of a list of cuts as line segments in 3D (positions for THREE.LineSegments).
export function cutLines(cuts, ax, c) {
  let n = 0;
  for (const k of cuts) n += k.n;
  const ua = (ax + 1) % 3, va = (ax + 2) % 3, pos = new Float32Array(n * 6);
  let o = 0;
  for (const { seg: s, n: k } of cuts) for (let i = 0; i < k * 4; i += 2) { pos[o + ax] = c; pos[o + ua] = s[i]; pos[o + va] = s[i + 1]; o += 3; }
  return pos;
}
