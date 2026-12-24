/*
 * Partscope: normals for meshes that come without them (3MF, most PLY files).
 * Copyright (C) 2026 Noel Chan. GPL-3.0-or-later (see LICENSE).
 */

/*
 * Curved surfaces get smooth shading, flat faces meeting at more than 30 degrees stay crisp (the angle also used for
 * edge lines). One averaged normal per vertex, as three.js makes them, turns every box into a blotchy pillow.
 *   pos     Float32Array of vertices; idx: Uint32Array, or null when every three vertices are a triangle
 *   cornerCol  colour number per triangle corner, or null
 * Equal vertices are joined first. Returns { pos, nrm, idx, vcol }: a vertex is repeated where its triangles need
 * different normals or colours, and the triangles keep their order. vcol: colour number per vertex, or null.
 */
export function creasedMesh(pos, idx, cornerCol = null, cos = Math.cos(30 * Math.PI / 180)) {
  const nv = Math.floor(pos.length / 3), nc = Math.floor((idx ? idx.length : nv) / 3) * 3, nt = nc / 3;
  // Join equal vertices.
  let rep = new Int32Array(nv);
  const bits = new Int32Array(pos.buffer, pos.byteOffset, pos.length);
  let cap = 16; while (cap < nv * 1.5) cap *= 2;
  let table = new Int32Array(cap).fill(-1);
  const mask = cap - 1;
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3] === 0 ? 0 : bits[i * 3], y = pos[i * 3 + 1] === 0 ? 0 : bits[i * 3 + 1], z = pos[i * 3 + 2] === 0 ? 0 : bits[i * 3 + 2]; // -0 is 0
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const u = table[h];
      if (u < 0) { table[h] = i; rep[i] = i; break; }
      if (pos[u * 3] === pos[i * 3] && pos[u * 3 + 1] === pos[i * 3 + 1] && pos[u * 3 + 2] === pos[i * 3 + 2]) { rep[i] = u; break; }
      if (Number.isNaN(pos[i * 3] + pos[i * 3 + 1] + pos[i * 3 + 2])) { rep[i] = i; break; }
      h = (h + 1) & mask;
    }
  }
  table = null; // the scratch arrays are big: let go of each as soon as it is done with
  const vert = (c) => rep[idx ? idx[c] : c];
  // Triangle normals: direction, and length = twice the area (bigger triangles count for more).
  let fn = new Float32Array(nt * 4);
  for (let t = 0; t < nt; t++) {
    const a = vert(t * 3) * 3, b = vert(t * 3 + 1) * 3, c = vert(t * 3 + 2) * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx, l = Math.sqrt(x * x + y * y + z * z);
    if (l > 0) { fn[t * 4] = x / l; fn[t * 4 + 1] = y / l; fn[t * 4 + 2] = z / l; fn[t * 4 + 3] = l; }
  }
  // Triangle corners at each vertex.
  const first = new Int32Array(nv + 1);
  for (let c = 0; c < nc; c++) first[vert(c) + 1]++;
  for (let v = 0; v < nv; v++) first[v + 1] += first[v];
  let at = first.slice(0, nv);
  const corners = new Int32Array(nc);
  for (let c = 0; c < nc; c++) corners[at[vert(c)]++] = c;

  at = rep = null;

  // Finished vertices: which vertex of pos, normal, colour. Usually far fewer than corners, so these grow when needed.
  const oIdx = new Uint32Array(nc);
  let size = Math.min(nc, 1024 + (nt >> 1)), src = new Int32Array(size), oNrm = new Float32Array(size * 3), oCol = cornerCol ? new Uint16Array(size) : null, n = 0;
  const grow = () => { size = Math.min(nc, size * 2); const g = (x, l) => { const y = new x.constructor(l); y.set(x); return y; }; src = g(src, size); oNrm = g(oNrm, size * 3); if (oCol) oCol = g(oCol, size); };
  for (let v = 0; v < nv; v++) {
    const a = first[v], b = first[v + 1], from = n;
    // Very many triangles (the tip of a finely divided cone): their directions differ by next to nothing from one to the
    // next, so each keeps its own (within 1 degree) and it still looks smooth. Averaging them would take too long.
    const many = b - a > 256;
    for (let i = a, end = many ? b * 2 - a : b; i < end; i++) { // many: zero-size triangles in a second round, as they have no direction
      const t = (corners[i < b ? i : i - b + a] / 3) | 0, x = fn[t * 4], y = fn[t * 4 + 1], z = fn[t * 4 + 2], col = cornerCol ? cornerCol[corners[i < b ? i : i - b + a]] : 0, flat = fn[t * 4 + 3] === 0;
      if (many && flat !== i >= b) continue;
      let nx = 0, ny = 0, nz = 0, use = -1;
      if (many) {
        for (let k = from; k < n; k++) if ((!oCol || oCol[k] === col) && (flat || oNrm[k * 3] * x + oNrm[k * 3 + 1] * y + oNrm[k * 3 + 2] * z > 0.99985)) { use = k; break; }
        nx = x; ny = y; nz = flat ? 1 : z;
      } else {
        for (let j = a; j < b; j++) {
          const s = ((corners[j] / 3) | 0) * 4;
          if (flat || fn[s] * x + fn[s + 1] * y + fn[s + 2] * z > cos) { const w = fn[s + 3]; nx += fn[s] * w; ny += fn[s + 1] * w; nz += fn[s + 2] * w; }
        }
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (l > 0) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 0; nz = 1; }
        for (let k = from; k < n; k++) if ((!oCol || oCol[k] === col) && oNrm[k * 3] * nx + oNrm[k * 3 + 1] * ny + oNrm[k * 3 + 2] * nz > 0.99999) { use = k; break; }
      }
      if (use < 0) {
        if (n === size) grow();
        use = n++;
        src[use] = v;
        oNrm[use * 3] = nx; oNrm[use * 3 + 1] = ny; oNrm[use * 3 + 2] = nz;
        if (oCol) oCol[use] = col;
      }
      oIdx[corners[i < b ? i : i - b + a]] = use;
    }
  }
  fn = null;
  const oPos = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { const v = src[k] * 3; oPos[k * 3] = pos[v]; oPos[k * 3 + 1] = pos[v + 1]; oPos[k * 3 + 2] = pos[v + 2]; }
  return { pos: oPos, nrm: oNrm.slice(0, n * 3), idx: oIdx, vcol: oCol ? oCol.slice(0, n) : null };
}
