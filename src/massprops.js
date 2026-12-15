/*
 * Partscope: volume, area, centre of mass and enclosed-air volume from triangle meshes.
 * Copyright (C) 2026 Noel Chan. GPL-3.0-or-later (see LICENSE).
 *
 * Everything here works on the displayed (tessellated) mesh, so curved surfaces read very slightly low
 * (chords cut inside arcs). Parts are expected to be closed solids; partProps() reports open edges so the
 * interface can warn when that is not the case.
 */

// Number of triangles of a part, and their corner coordinates (written into out[0..8]).
function triCount(p) { return p.idx ? p.idx.length / 3 : Math.floor(p.pos.length / 9); }
function triAt(p, t, out) {
  const P = p.pos, I = p.idx;
  let a, b, c;
  if (I) { a = I[t * 3] * 3; b = I[t * 3 + 1] * 3; c = I[t * 3 + 2] * 3; } else { a = t * 9; b = a + 3; c = a + 6; }
  out[0] = P[a]; out[1] = P[a + 1]; out[2] = P[a + 2];
  out[3] = P[b]; out[4] = P[b + 1]; out[5] = P[b + 2];
  out[6] = P[c]; out[7] = P[c + 1]; out[8] = P[c + 2];
}

// Open-addressing hash table with integer-triple keys (no string keys: fast on big meshes).
// Sized for at most n distinct keys, so it can never fill up.
class TripleIndex {
  constructor(n) {
    let cap = 16; while (cap < n * 2) cap <<= 1;
    this.mask = cap - 1; this.k = new Int32Array(cap * 3); this.v = new Int32Array(cap).fill(-1); this.n = 0;
  }
  id(x, y, z) {
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & this.mask;
    for (;;) {
      const v = this.v[h];
      if (v < 0) { this.v[h] = this.n; this.k[h * 3] = x; this.k[h * 3 + 1] = y; this.k[h * 3 + 2] = z; return this.n++; }
      if (this.k[h * 3] === x && this.k[h * 3 + 1] === y && this.k[h * 3 + 2] === z) return v;
      h = (h + 1) & this.mask;
    }
  }
}
class EdgeCount {
  constructor(n) {
    let cap = 16; while (cap < n * 2) cap <<= 1;
    this.mask = cap - 1; this.a = new Int32Array(cap).fill(-1); this.b = new Int32Array(cap); this.c = new Int32Array(cap);
  }
  // Directed edge a->b adds +1 to the undirected edge {min,max} when a<b, else -1.
  add(a, b) {
    const lo = a < b ? a : b, hi = a < b ? b : a, s = a < b ? 1 : -1;
    let h = (Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)) & this.mask;
    for (;;) {
      if (this.a[h] < 0) { this.a[h] = lo; this.b[h] = hi; this.c[h] = s; return; }
      if (this.a[h] === lo && this.b[h] === hi) { this.c[h] += s; return; }
      h = (h + 1) & this.mask;
    }
  }
  // Edges whose uses do not cancel: boundary (open) edges, or faces with flipped orientation.
  unmatched() { let n = 0; for (let i = 0; i < this.a.length; i++) if (this.a[i] >= 0 && this.c[i] !== 0) n++; return n; }
}

// Signed volume, area, first moments and open-edge count for one part. Cached on the part.
export function partProps(p) {
  if (p.mp) return p.mp;
  const b = p.bbox, ox = b.min.x, oy = b.min.y, oz = b.min.z;
  const ntri = triCount(p), T = new Float64Array(9);
  // Coordinates are taken relative to the part's corner, so parts far from the origin keep full precision.
  let v6 = 0, area = 0, mx = 0, my = 0, mz = 0;
  for (let t = 0; t < ntri; t++) {
    triAt(p, t, T);
    const ax = T[0] - ox, ay = T[1] - oy, az = T[2] - oz, bx = T[3] - ox, by = T[4] - oy, bz = T[5] - oz, cx = T[6] - ox, cy = T[7] - oy, cz = T[8] - oz;
    const d = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    v6 += d; mx += d * (ax + bx + cx); my += d * (ay + by + cy); mz += d * (az + bz + cz);
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
  }
  const vol = v6 / 6;
  // first moments about the origin = moments about the corner + volume x corner
  const m = [mx / 24 + vol * ox, my / 24 + vol * oy, mz / 24 + vol * oz];

  // Closedness: weld coincident vertices (faces of a STEP solid are meshed separately), then every edge
  // must be used once in each direction.
  const diag = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9);
  const q = diag * 2e-6;
  const P = p.pos, I = p.idx;
  // Indexed meshes may list vertices that no triangle uses: size the table for every listed vertex.
  const verts = new TripleIndex(I ? P.length / 3 : ntri * 3);
  const vid = (k) => verts.id(Math.round((P[k] - ox) / q), Math.round((P[k + 1] - oy) / q), Math.round((P[k + 2] - oz) / q));
  let map = null;
  if (I) { map = new Int32Array(P.length / 3); for (let i = 0; i < map.length; i++) map[i] = vid(i * 3); }
  const edges = new EdgeCount(ntri * 2 + 8);
  for (let t = 0; t < ntri; t++) {
    let a, bb, c;
    if (I) { a = map[I[t * 3]]; bb = map[I[t * 3 + 1]]; c = map[I[t * 3 + 2]]; } else { a = vid(t * 9); bb = vid(t * 9 + 3); c = vid(t * 9 + 6); }
    if (a === bb || bb === c || a === c) continue;
    edges.add(a, bb); edges.add(bb, c); edges.add(c, a);
  }
  p.mp = { vol, area: area / 2, m, openEdges: edges.unmatched() };
  return p.mp;
}

// Combined properties of several parts. Inside-out parts (mirrored instances) are counted positive.
export function combinedProps(list) {
  let vol = 0, area = 0, mx = 0, my = 0, mz = 0, open = 0, openParts = 0;
  for (const p of list) {
    const r = partProps(p), s = r.vol < 0 ? -1 : 1;
    vol += s * r.vol; area += r.area; mx += s * r.m[0]; my += s * r.m[1]; mz += s * r.m[2];
    if (r.openEdges) { open += r.openEdges; openParts++; }
  }
  return { vol, area, com: vol > 0 ? [mx / vol, my / vol, mz / vol] : null, openEdges: open, openParts };
}

// ------------------------------------------------------------------ enclosed air
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
// Lets the page repaint and the Cancel button work during long loops.
class Yielder {
  constructor(cancelled) { this.cancelled = cancelled; this.last = now(); }
  async maybe() {
    if (now() - this.last < 40) return;
    await new Promise((r) => setTimeout(r, 0));
    this.last = now();
    if (this.cancelled()) throw new Error('cancelled');
  }
}

// Separable box dilation of a 0/1 voxel grid by k voxels along every axis.
async function dilate(src, nx, ny, nz, k, y) {
  if (k <= 0) return src;
  let cur = src;
  const pass = async (n, stride, nLines, baseOf) => {
    const out = new Uint8Array(cur.length);
    for (let l = 0; l < nLines; l++) {
      const base = baseOf(l);
      let run = -1e9; // last set voxel seen going forward
      for (let i = 0; i < n; i++) { const o = base + i * stride; if (cur[o]) run = i; if (i - run <= k) out[o] = 1; }
      run = 1e9; // ... and going backward
      for (let i = n - 1; i >= 0; i--) { const o = base + i * stride; if (cur[o]) run = i; if (run - i <= k) out[o] = 1; }
      if ((l & 1023) === 0) await y.maybe();
    }
    cur = out;
  };
  await pass(nx, 1, ny * nz, (l) => l * nx);
  await pass(ny, nx, nx * nz, (l) => Math.floor(l / nx) * ny * nx + (l % nx));
  await pass(nz, nx * ny, nx * ny, (l) => l);
  return cur;
}

// Marks every non-blocked voxel reachable from the grid boundary (6-connected).
async function floodOutside(blocked, nx, ny, nz, y) {
  const out = new Uint8Array(blocked.length), q = new Int32Array(blocked.length);
  let head = 0, tail = 0;
  const push = (o) => { if (!blocked[o] && !out[o]) { out[o] = 1; q[tail++] = o; } };
  for (let z = 0; z < nz; z++) for (let yy = 0; yy < ny; yy++) for (let x = 0; x < nx; x++) {
    if (x === 0 || yy === 0 || z === 0 || x === nx - 1 || yy === ny - 1 || z === nz - 1) push((z * ny + yy) * nx + x);
  }
  const sy = nx, sz = nx * ny;
  while (head < tail) {
    const o = q[head++], x = o % nx, yy = ((o - x) / nx) % ny, z = (o - x - yy * nx) / sz;
    if (x > 0) push(o - 1); if (x < nx - 1) push(o + 1);
    if (yy > 0) push(o - sy); if (yy < ny - 1) push(o + sy);
    if (z > 0) push(o - sz); if (z < nz - 1) push(o + sz);
    if ((head & 0xffff) === 0) await y.maybe();
  }
  return out;
}

/*
 * Free (air) volume enclosed by the given closed parts, minus the parts themselves.
 *   opts.res  : voxels across the longest side (used only to decide what is inside / outside)
 *   opts.seal : openings up to this width (model units) are treated as closed
 * Volumes are integrated exactly along parallel rays (S x S rays per voxel column), so the voxel size
 * only decides which air counts as enclosed, not the measured lengths.
 * Returns null when cancelled.
 */
export async function enclosedAir(list, opts = {}, progress = () => {}, cancelled = () => false) {
  try { return await enclosedAirImpl(list, opts, progress, cancelled); } catch (e) { if (e && e.message === 'cancelled') return null; throw e; }
}
async function enclosedAirImpl(list, opts, progress, cancelled) {
  const res = opts.res || 300, seal = Math.max(0, opts.seal || 0), rayTarget = opts.rays || 1.2e6;
  const y = new Yielder(cancelled);
  // bounds
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of list) { const b = p.bbox; mn[0] = Math.min(mn[0], b.min.x); mn[1] = Math.min(mn[1], b.min.y); mn[2] = Math.min(mn[2], b.min.z); mx[0] = Math.max(mx[0], b.max.x); mx[1] = Math.max(mx[1], b.max.y); mx[2] = Math.max(mx[2], b.max.z); }
  const L = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
  if (!list.length || !L.every(isFinite) || !(Math.max(...L) > 0)) { // nothing, or zero size
    return { air: 0, material: 0, voxel: 0, reduced: false, sealed: 0, enclosedVoxels: 0, rays: 0 };
  }
  // rays run along the longest axis (fewest rays); (ra, ua, va) is a cyclic permutation of (x, y, z)
  const ra = L[0] >= L[1] && L[0] >= L[2] ? 0 : L[1] >= L[2] ? 1 : 2, ua = (ra + 1) % 3, va = (ra + 2) % 3;
  // Voxel budget keeps memory reasonable (several byte grids plus a flood-fill queue): boxy models at high
  // detail get a coarser grid instead of failing. Only the inside/outside decision uses the grid.
  const BUDGET = 20e6;
  let h = Math.max(...L) / res, k, pad, nx, nu, nv, reduced = false;
  for (let guard = 0; ; guard++) {
    k = seal > 0 ? Math.ceil(seal / (2 * h) - 1e-9) : 0;
    pad = k + 2;
    nx = Math.ceil(L[ra] / h) + 2 * pad; nu = Math.ceil(L[ua] / h) + 2 * pad; nv = Math.ceil(L[va] / h) + 2 * pad;
    if (nx * nu * nv <= BUDGET) break;
    if (guard > 60) throw new Error('This model cannot be divided into a grid for the air calculation.');
    h *= Math.cbrt(nx * nu * nv / BUDGET) * 1.02; reduced = true;
  }
  const o = [mn[0] - pad * h, mn[1] - pad * h, mn[2] - pad * h];
  // Rays per voxel side: measured lengths along rays are exact, so the error comes from ray spacing
  // (faces parallel to the rays). Aim for about rayTarget rays over the whole padded cross-section.
  const S = Math.max(1, Math.min(64, Math.round(h / Math.sqrt((nu * h) * (nv * h) / rayTarget))));
  const NU = nu * S, NV = nv * S, hs = h / S, NR = NU * NV;
  // Stratified sampling: each ray sits at a fixed pseudo-random spot inside its cell, so faces that line up
  // with the ray grid do not bias the result (errors average out instead of adding up).
  const jit = (r, salt) => { let x = Math.imul(r ^ salt, 0x9e3779b1); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return ((x >>> 0) / 4294967296 - 0.5) * 0.98; };
  const ru = (j, kk) => o[ua] + (j + 0.5 + jit(kk * NU + j, 0x51ed27)) * hs;
  const rv = (j, kk) => o[va] + (kk + 0.5 + jit(kk * NU + j, 0x2f6b9c3)) * hs;

  // part orientation (inside-out parts flip their crossing signs)
  const orient = list.map((p) => (partProps(p).vol < 0 ? -1 : 1));

  // Two passes over all triangles: count crossings per ray, then record them.
  let count = new Int32Array(NR + 1);
  let tArr = null, sArr = null, fill = null;
  const T = new Float64Array(9), A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  for (let pass = 0; pass < 2; pass++) {
    progress(pass === 0 ? 'Scanning triangles…' : 'Tracing rays…');
    for (let pi = 0; pi < list.length; pi++) {
      const part = list[pi], so = orient[pi], n = triCount(part);
      for (let t = 0; t < n; t++) {
        if ((t & 4095) === 0) await y.maybe();
        triAt(part, t, T);
        A[0] = T[0]; A[1] = T[1]; A[2] = T[2]; B[0] = T[3]; B[1] = T[4]; B[2] = T[5]; C[0] = T[6]; C[1] = T[7]; C[2] = T[8];
        const au = A[ua], av = A[va], bu = B[ua], bv = B[va], cu = C[ua], cv = C[va];
        const d = (bu - au) * (cv - av) - (bv - av) * (cu - au); // normal component along the ray axis
        if (d === 0) continue;
        const j0 = Math.max(0, Math.floor((Math.min(au, bu, cu) - o[ua]) / hs));
        const j1 = Math.min(NU - 1, Math.floor((Math.max(au, bu, cu) - o[ua]) / hs));
        const k0 = Math.max(0, Math.floor((Math.min(av, bv, cv) - o[va]) / hs));
        const k1 = Math.min(NV - 1, Math.floor((Math.max(av, bv, cv) - o[va]) / hs));
        if (j0 > j1 || k0 > k1) continue;
        // plane: n . X = n . A, with n = (B-A) x (C-A) in (ray, u, v) coordinates; n_ray = d
        const e1r = B[ra] - A[ra], e1u = bu - au, e1v = bv - av, e2r = C[ra] - A[ra], e2u = cu - au, e2v = cv - av;
        const nu_ = e1v * e2r - e1r * e2v, nv_ = e1r * e2u - e1u * e2r;
        const sg = d > 0 ? -so : so; // entering the solid when the outward normal opposes the ray
        for (let kk = k0; kk <= k1; kk++) {
          for (let jj = j0; jj <= j1; jj++) {
            const pu = ru(jj, kk), pv = rv(jj, kk);
            const w0 = (bu - au) * (pv - av) - (bv - av) * (pu - au);
            const w1 = (cu - bu) * (pv - bv) - (cv - bv) * (pu - bu);
            const w2 = (au - cu) * (pv - cv) - (av - cv) * (pu - cu);
            if (d > 0 ? (w0 < 0 || w1 < 0 || w2 < 0) : (w0 > 0 || w1 > 0 || w2 > 0)) continue;
            const r = kk * NU + jj;
            if (pass === 0) count[r + 1]++;
            else { const at = fill[r]++; tArr[at] = A[ra] - (nu_ * (pu - au) + nv_ * (pv - av)) / d; sArr[at] = sg; }
          }
        }
      }
    }
    if (pass === 0) {
      for (let r = 0; r < NR; r++) count[r + 1] += count[r];
      const total = count[NR];
      if (total > 40e6) throw new Error('This model is too large for the air calculation at this detail. Choose a lower detail.');
      tArr = new Float64Array(total); sArr = new Int8Array(total); fill = count.slice(0, NR);
    }
  }
  fill = null;

  // Per ray: sort crossings, keep material intervals (winding > 0), mark solid voxels. Intervals are written
  // back into tArr (never past the current ray's own crossings) and count[] becomes the interval index.
  progress('Finding the enclosed space…');
  const solid = new Uint8Array(nx * nu * nv);
  let material = 0, nIv = 0;
  let ord = new Int32Array(64), tmp = new Float64Array(64);
  for (let r = 0; r < NR; r++) {
    if ((r & 0x3fff) === 0) await y.maybe();
    const a = count[r], b = count[r + 1];
    count[r] = nIv;
    const m = b - a;
    if (m < 2) continue;
    if (ord.length < m) { ord = new Int32Array(m * 2); tmp = new Float64Array(m * 2); }
    for (let i = 0; i < m; i++) ord[i] = a + i;
    const sub = ord.subarray(0, m);
    sub.sort((p1, p2) => tArr[p1] - tArr[p2]);
    const col = (Math.floor((r % NU) / S) + nu * Math.floor(r / NU / S)) * nx;
    let w = 0, start = 0, ni = 0;
    for (let i = 0; i < m; i++) {
      const ci = sub[i], wn = w + sArr[ci], t = tArr[ci];
      if (w <= 0 && wn > 0) start = t;
      else if (w > 0 && wn <= 0 && t > start) {
        tmp[ni++] = start; tmp[ni++] = t; material += t - start;
        const i0 = Math.max(0, Math.floor((start - o[ra]) / h)), i1 = Math.min(nx - 1, Math.floor((t - o[ra]) / h));
        for (let x = i0; x <= i1; x++) solid[col + x] = 1;
      }
      w = wn;
    }
    for (let i = 0; i < ni; i++) tArr[nIv++] = tmp[i];
  }
  count[NR] = nIv;
  const allIv = tArr, ivStart = count;
  sArr = null; tArr = null; count = null;

  // Close openings up to `seal`: dilate the solid, flood the outside, grow the outside back.
  let solidD = await dilate(solid, nx, nu, nv, k, y);
  let outside = await floodOutside(solidD, nx, nu, nv, y);
  solidD = null;
  if (k > 0) outside = await dilate(outside, nx, nu, nv, k, y);
  const touch = await dilate(outside, nx, nu, nv, 1, y);

  // Integrate the air along each ray. A stretch of air between two material intervals is connected, so it is
  // classified as a whole from the free (non-solid) voxels it crosses, using per-column prefix counts.
  // Only stretches that cross both enclosed and outside voxels (through a sealed opening) are split voxel
  // by voxel. Stretches that lie wholly in wall voxels (walls thinner than a voxel) take the label of the
  // neighbouring free voxel on the ray's side.
  progress('Adding up the volume…');
  let air = 0, enclosedVoxels = 0;
  const pIn = new Int32Array(nx + 1), pOut = new Int32Array(nx + 1);
  const tMin = o[ra], tMax = o[ra] + nx * h;
  const sideLabel = (col, ju, kv, a, bb, x) => {
    // Free voxels in the neighbouring columns (1, then 2 steps away). If they agree, use them; if not, use
    // the side of the column this ray lies on.
    const du = (a + 0.5) / S - 0.5, dv = (bb + 0.5) / S - 0.5;
    for (let step = 1; step <= 2; step++) {
      let nIn = 0, nOut = 0, best = -1, bestW = -1;
      for (const [eu, ev, wgt] of [[step, 0, du], [-step, 0, -du], [0, step, dv], [0, -step, -dv]]) {
        const nju = ju + eu, nkv = kv + ev;
        if (nju < 0 || nkv < 0 || nju >= nu || nkv >= nv) continue;
        const v = (nju + nu * nkv) * nx + x;
        if (solid[v]) continue;
        const lab = outside[v] ? 0 : 1;
        if (lab) nIn++; else nOut++;
        if (wgt > bestW) { bestW = wgt; best = lab; }
      }
      if (nIn && !nOut) return true;
      if (nOut && !nIn) return false;
      if (nIn && nOut) return best === 1;
    }
    return !touch[col + x];
  };
  const gapAir = (col, ju, kv, a, bb, g0, g1) => {
    if (g1 <= g0) return 0;
    const x0 = Math.max(0, Math.floor((g0 - o[ra]) / h)), x1 = Math.min(nx - 1, Math.floor((g1 - o[ra]) / h));
    const ins = pIn[x1 + 1] - pIn[x0], out = pOut[x1 + 1] - pOut[x0];
    if (ins > 0 && out === 0) return g1 - g0;
    if (out > 0 && ins === 0) return 0;
    if (ins === 0 && out === 0) {
      const xm = Math.min(nx - 1, Math.max(0, Math.floor(((g0 + g1) / 2 - o[ra]) / h)));
      return sideLabel(col, ju, kv, a, bb, xm) ? g1 - g0 : 0;
    }
    let s = 0; // mixed: split at voxel boundaries
    for (let x = x0; x <= x1; x++) {
      const lo = Math.max(g0, o[ra] + x * h), hi = Math.min(g1, o[ra] + (x + 1) * h);
      if (hi <= lo) continue;
      const v = col + x;
      if (solid[v] ? !touch[v] : !outside[v]) s += hi - lo;
    }
    return s;
  };
  for (let kv = 0; kv < nv; kv++) {
    for (let ju = 0; ju < nu; ju++) {
      await y.maybe();
      const col = (ju + nu * kv) * nx;
      let anyIn = false, anySolid = false;
      for (let x = 0; x < nx; x++) {
        const v = col + x, f = !solid[v], inside = f && !outside[v];
        pIn[x + 1] = pIn[x] + (inside ? 1 : 0);
        pOut[x + 1] = pOut[x] + (f && outside[v] ? 1 : 0);
        if (inside) { anyIn = true; enclosedVoxels++; }
        if (!f) anySolid = true;
      }
      if (!anyIn && !anySolid) continue; // all outside air
      for (let bb = 0; bb < S; bb++) for (let a = 0; a < S; a++) {
        const r = (kv * S + bb) * NU + ju * S + a;
        const i0 = ivStart[r], i1 = ivStart[r + 1];
        // every air stretch along the ray, including both ends (air can leave through a sealed opening)
        let prev = tMin;
        for (let i = i0; i < i1; i += 2) { air += gapAir(col, ju, kv, a, bb, prev, allIv[i]); prev = allIv[i + 1]; }
        air += gapAir(col, ju, kv, a, bb, prev, tMax);
      }
    }
  }
  const cell = hs * hs;
  let grid = null;
  if (opts.keepGrid) { // enclosed voxels, for the 3D preview (one byte per voxel)
    const inside = new Uint8Array(solid.length);
    for (let v = 0; v < inside.length; v++) inside[v] = !solid[v] && !outside[v] ? 1 : 0;
    grid = { inside, nx, nu, nv, o, h, ra, ua, va };
  }
  return { air: air * cell, material: material * cell, voxel: h, reduced, sealed: k > 0 ? 2 * k * h : 0, enclosedVoxels, rays: NR, grid };
}

// ------------------------------------------------------------------ 3D preview of the enclosed air
// Halves the grid resolution (a coarse voxel is enclosed if any of its 8 fine voxels is).
function halveGrid(g) {
  const nx = Math.ceil(g.nx / 2), nu = Math.ceil(g.nu / 2), nv = Math.ceil(g.nv / 2), out = new Uint8Array(nx * nu * nv);
  for (let v = 0; v < g.nv; v++) for (let u = 0; u < g.nu; u++) {
    const row = g.nx * (u + g.nu * v), orow = nx * ((u >> 1) + nu * (v >> 1));
    for (let x = 0; x < g.nx; x++) if (g.inside[row + x]) out[orow + (x >> 1)] = 1;
  }
  return { inside: out, nx, nu, nv, o: g.o, h: g.h * 2, ra: g.ra, ua: g.ua, va: g.va };
}

/*
 * Surface of the enclosed-air voxels as triangles (positions and normals in model coordinates).
 * Faces between an enclosed voxel and a non-enclosed one are merged into strips along runs, which keeps
 * flat walls cheap. If the result would still exceed maxQuads, the grid is halved and meshed again.
 * Returns { pos, nrm, quads, simplified } or null when cancelled.
 */
export async function airMesh(grid, cancelled = () => false, maxQuads = 1.5e6) {
  const y = new Yielder(cancelled);
  try {
    let g = grid, simplified = 0;
    for (;;) {
      const n = await meshPass(g, null, y);
      if (n <= maxQuads || g.nx * g.nu * g.nv < 8) {
        const pos = new Float32Array(n * 18), nrm = new Float32Array(n * 18);
        await meshPass(g, { pos, nrm }, y);
        return { pos, nrm, quads: n, simplified };
      }
      g = halveGrid(g); simplified++;
    }
  } catch (e) { if (e && e.message === 'cancelled') return null; throw e; }
}
// One pass over the grid: counts quads (out = null) or writes them.
async function meshPass(g, out, y) {
  const { inside: I, nx, nu, nv, o, h, ra, ua, va } = g;
  const at = (x, u, v) => (x < 0 || u < 0 || v < 0 || x >= nx || u >= nu || v >= nv ? 0 : I[x + nx * (u + nu * v)]);
  // rows (fixed u, v) that hold any enclosed voxel: everything else is skipped quickly
  const rowAny = new Uint8Array(nu * nv);
  for (let r = 0; r < nu * nv; r++) { const b = r * nx; for (let x = 0; x < nx; x++) if (I[b + x]) { rowAny[r] = 1; break; } }
  const row = (u, v) => (u < 0 || v < 0 || u >= nu || v >= nv ? 0 : rowAny[u + nu * v]);
  let q = 0;
  const W = [0, 0, 0], N = [0, 0, 0];
  const put = (k, gx, gu, gv) => { W[ra] = o[ra] + gx * h; W[ua] = o[ua] + gu * h; W[va] = o[va] + gv * h; out.pos[k] = W[0]; out.pos[k + 1] = W[1]; out.pos[k + 2] = W[2]; };
  // quad with corner c0 and edges e1, e2 (grid units, in x/u/v order); normal along grid axis `ax` with sign s
  const quad = (c0, e1, e2, ax, s) => {
    if (out) {
      const base = q * 18;
      const c = [c0, [c0[0] + e1[0], c0[1] + e1[1], c0[2] + e1[2]], [c0[0] + e1[0] + e2[0], c0[1] + e1[1] + e2[1], c0[2] + e1[2] + e2[2]], [c0[0] + e2[0], c0[1] + e2[1], c0[2] + e2[2]]];
      // grid axes (x,u,v) map to a cyclic permutation of (x,y,z), so handedness is kept: e1 x e2 along +axis
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]][ax];
      const order = cr * s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (let i = 0; i < 6; i++) put(base + i * 3, ...c[order[i]]);
      N[0] = N[1] = N[2] = 0; N[[ra, ua, va][ax]] = s;
      for (let i = 0; i < 6; i++) { out.nrm[base + i * 3] = N[0]; out.nrm[base + i * 3 + 1] = N[1]; out.nrm[base + i * 3 + 2] = N[2]; }
    }
    q++;
  };
  for (let v = -1; v < nv; v++) {
    await y.maybe();
    for (let u = -1; u < nu; u++) {
      // faces across the u boundary (between u and u+1) and the v boundary (between v and v+1), merged along x
      for (const [du, dv, ax] of [[1, 0, 1], [0, 1, 2]]) {
        if ((ax === 1 && v < 0) || (ax === 2 && u < 0)) continue; // those rows lie outside the grid
        if (!row(u, v) && !row(u + du, v + dv)) continue;
        let runStart = -1, runSign = 0;
        for (let x = 0; x <= nx; x++) {
          let sgn = 0;
          if (x < nx) { const a = at(x, u, v), b = at(x, u + du, v + dv); sgn = a === b ? 0 : a ? 1 : -1; }
          if (sgn !== runSign) {
            if (runSign !== 0) {
              if (ax === 1) quad([runStart, u + 1, v], [x - runStart, 0, 0], [0, 0, 1], 1, runSign);
              else quad([runStart, u, v + 1], [x - runStart, 0, 0], [0, 1, 0], 2, runSign);
            }
            runStart = x; runSign = sgn;
          }
        }
      }
    }
    if (v < 0) continue;
    // faces across x boundaries, merged along u (only where this v-slice holds any enclosed voxel)
    let sliceAny = false;
    for (let u = 0; u < nu && !sliceAny; u++) if (rowAny[u + nu * v]) sliceAny = true;
    if (!sliceAny) continue;
    for (let x = -1; x < nx; x++) {
      let runStart = -1, runSign = 0;
      for (let u = 0; u <= nu; u++) {
        let sgn = 0;
        if (u < nu) { const a = at(x, u, v), b = at(x + 1, u, v); sgn = a === b ? 0 : a ? 1 : -1; }
        if (sgn !== runSign) {
          if (runSign !== 0) quad([x + 1, runStart, v], [0, u - runStart, 0], [0, 0, 1], 0, runSign);
          runStart = u; runSign = sgn;
        }
      }
    }
  }
  return q;
}
