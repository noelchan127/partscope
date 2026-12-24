// STEP / IGES / BREP worker. Appended after occt-import-js.js and edges.js at build time.
let occtPromise = null;

function b64ToBytes(s) {
  s = s.trim();
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const b = atob(s);
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}

async function initOcct(b64) {
  const gz = b64ToBytes(b64);
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  const wasm = new Uint8Array(await new Response(stream).arrayBuffer());
  return occtimportjs({ wasmBinary: wasm, locateFile: (p) => p });
}

function toColor(c) {
  return Array.isArray(c) && c.length >= 3 ? [c[0], c[1], c[2]] : null;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      occtPromise = initOcct(msg.wasm);
      await occtPromise;
      self.postMessage({ type: 'ready' });
      return;
    }
    if (msg.type === 'read') {
      const occt = await occtPromise;
      self.postMessage({ type: 'progress', id: msg.id, text: 'Reading geometry and tessellating…' });
      const t0 = performance.now();
      const res = occt.ReadFile(msg.format, new Uint8Array(msg.buffer), msg.params);
      if (!res || !res.success) {
        self.postMessage({ type: 'error', id: msg.id, error: 'The file could not be read. It may be damaged or use an unsupported variant of the format.' });
        return;
      }
      const t1 = performance.now();
      self.postMessage({ type: 'progress', id: msg.id, text: 'Preparing display…' });
      const meshes = [];
      const transfer = [];
      for (const m of res.meshes) {
        const pos = new Float32Array(m.attributes.position.array);
        const nrm = m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null;
        const idx = new Uint32Array(m.index.array);
        const ntri = idx.length / 3;
        const triFace = new Int32Array(ntri).fill(-1); // -1: triangle not covered by any face record
        // Colour of each face, or the part's own. One colour everywhere: the part has that colour (cols stays null).
        const own = toColor(m.color), cols = [], byKey = new Map(), vcol = new Uint16Array(pos.length / 3);
        const number = (c) => { const k = c ? c.join() : ''; if (!byKey.has(k)) byKey.set(k, cols.length < 65535 ? cols.push(c) - 1 : 0); return byKey.get(k); };
        (m.brep_faces || []).forEach((f, i) => {
          const k = number(toColor(f.color) || own);
          for (let t = f.first; t <= f.last && t < ntri; t++) { triFace[t] = i; for (let j = t * 3; j < t * 3 + 3; j++) vcol[idx[j]] = k; } // faces share no vertices
        });
        for (let t = 0; t < ntri; t++) if (triFace[t] < 0) { const k = number(own); for (let j = t * 3; j < t * 3 + 3; j++) vcol[idx[j]] = k; } // no face: the part's own colour
        const mixed = cols.length > 1;
        const edges = computeEdges(pos, idx, m.brep_faces && m.brep_faces.length ? triFace : null, Math.cos(30 * Math.PI / 180));
        meshes.push({ name: m.name || '', color: mixed ? own : cols[0] || own, cols: mixed ? cols : null, vcol: mixed ? vcol : null, pos, nrm, idx, edges });
        transfer.push(pos.buffer, idx.buffer, edges.buffer);
        if (nrm) transfer.push(nrm.buffer);
        if (mixed) transfer.push(vcol.buffer);
      }
      const strip = (n) => ({ name: n.name || '', meshes: n.meshes || [], children: (n.children || []).map(strip) });
      self.postMessage({ type: 'result', id: msg.id, meshes, root: strip(res.root), tessMs: t1 - t0 }, transfer);
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: msg.id, error: 'The STEP engine stopped while reading this file (' + (e && e.message ? e.message : e) + ').', fatal: true });
  }
};
