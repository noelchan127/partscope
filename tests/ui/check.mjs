// Interface regression check for the built page, run on every build.
//   node tests/ui/check.mjs <chrome> <built html> <step model> <stl model>
// Fails (exit 1) if a toolbar button is off-screen, a menu can't be clicked, picking/measuring break,
// screenshots ignore "Include measurements", the page logs an error, or anything touches the network.
import { chromium, devices } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const [chromePath, html, stepFile, stlFile] = process.argv.slice(2);
const ENCLOSURE = new URL('./fixtures/enclosure-test.step', import.meta.url).pathname;
const url = 'file://' + path.resolve(html);
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

// ---- Calculation checks (Node, no browser): each guards a bug that once hung the page or gave wrong results.
{
  const { partProps, enclosedAir } = await import(new URL('../../src/massprops.js', import.meta.url));
  const box = (x0, y0, z0, x1, y1, z1) => ({ pos: new Float32Array([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
    idx: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]), bbox: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } } });
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);
  // indexed mesh listing vertices no triangle uses (OBJ / PLY / 3MF) used to loop forever
  const pos = new Float32Array(3000); for (let i = 0; i < 1000; i++) { pos[3 * i] = i; pos[3 * i + 1] = i * 0.5; }
  const t0 = Date.now(); partProps({ pos, idx: new Uint32Array([0, 1, 2, 0, 2, 3]), bbox: { min: { x: 0, y: 0, z: 0 }, max: { x: 999, y: 499.5, z: 0 } } });
  check(Date.now() - t0 < 2000, 'volume: mesh with unused vertices does not hang');
  // zero-size part used to loop forever in the air calculation
  let zr = null; try { zr = await withTimeout(enclosedAir([{ pos: new Float32Array(9), idx: null, bbox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } }]), 5000); } catch (e) { zr = null; }
  check(zr && zr.air === 0, 'air: zero-size part returns 0 without hanging');
  // thin flat part with sealing used to create ~100 million rays
  const tp = await withTimeout(enclosedAir([box(0, 0, 0, 100, 100, 0.01)], { res: 300, seal: 20 }), 60000);
  check(tp.rays < 3e6, `air: thin plate with sealing keeps the ray count bounded (${tp.rays})`);
  // sheet-metal box, 1 mm walls (thinner than a grid cell): air used to read up to 2.75 % low
  const w = 1, X = 400, Y = 300, Z = 200, ex = (X - 2 * w) * (Y - 2 * w) * (Z - 2 * w);
  const sheet = [box(0, 0, 0, X, Y, w), box(0, 0, Z - w, X, Y, Z), box(0, 0, w, w, Y, Z - w), box(X - w, 0, w, X, Y, Z - w), box(w, 0, w, X - w, w, Z - w), box(w, Y - w, w, X - w, Y, Z - w)];
  const sn = await enclosedAir(sheet, { res: 300 }), sf = await enclosedAir(sheet, { res: 150 });
  check(Math.abs(sn.air / ex - 1) < 0.002, `air: 1 mm sheet-metal box within 0.2 % at Normal (${((sn.air / ex - 1) * 100).toFixed(2)} %)`);
  check(Math.abs(sf.air / ex - 1) < 0.01, `air: 1 mm sheet-metal box within 1 % at Fast (${((sf.air / ex - 1) * 100).toFixed(2)} %)`);
  // boxy model at Fine detail used to fail with "too much detail"
  let fineOk = true; try { await enclosedAir([box(0, 0, 0, 100, 100, 100)], { res: 450 }); } catch (e) { fineOk = false; }
  check(fineOk, 'air: Fine detail on a cube-shaped model works (grid coarsens to fit memory)');
  // 3D air preview: surface must be closed and outward (its volume equals the voxels'), also when simplified
  const { airMesh } = await import(new URL('../../src/massprops.js', import.meta.url));
  const g = { inside: new Uint8Array(27), nx: 3, nu: 3, nv: 3, o: [0, 0, 0], h: 2, ra: 1, ua: 2, va: 0 }; g.inside[13] = 1;
  const mv = (pos) => { let v = 0; for (let i = 0; i < pos.length; i += 9) v += pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7]) - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 5] * pos[i + 6]) + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6]); return v / 6; };
  const cm = await airMesh(g);
  check(cm.quads === 6 && Math.abs(mv(cm.pos) - 8) < 1e-6, `air preview: one voxel gives a closed outward cube (${cm.quads} faces, volume ${mv(cm.pos).toFixed(3)})`);
  const sheetAir = await enclosedAir(sheet, { res: 150, keepGrid: true });
  const sm = await airMesh(sheetAir.grid, () => false, 50);
  check(sm.simplified > 0 && sm.quads <= 50 && mv(sm.pos) > 0, `air preview: big previews are simplified to the face limit (${sm.quads} faces after ${sm.simplified} halvings)`);
}

// ---- Section cut (Node, no browser)
{
  const { cutPart, insideCut, cutCorners } = await import(new URL('../../src/section.js', import.meta.url));
  const { Box3, Vector3 } = await import('three');
  const Q = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const box = (x0, y0, z0, x1, y1, z1, idx = Q) => ({ pos: new Float32Array([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]), idx: new Uint32Array(idx), bbox: new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1)) });
  const b = box(0, 0, 0, 10, 20, 30), areas = [0, 1, 2].map((ax) => cutPart(b, ax, 5).area);
  check(areas.join() === '600,300,200', `section: cut area is exact along X, Y and Z (${areas.join(', ')})`);
  const k = cutPart(b, 2, 5), inv = cutPart(box(0, 0, 0, 10, 20, 30, [...Q].reverse()), 2, 5);
  check(insideCut(k, 5, 5) && !insideCut(k, 11, 5) && inv.filled && inv.area === 200 && insideCut(inv, 5, 5), 'section: inside / outside of the cut, also for an inside-out mesh');
  check(cutCorners(k).length === 8, `section: a cut box has 4 corners to snap to, not the points on its flat sides (${cutCorners(k).length / 2})`);
  check(cutPart(b, 2, 30) === null && cutPart(b, 2, 0).filled && cutPart(b, 2, -1) === null, 'section: a plane exactly on a flat face gives a clean result');
  check(cutPart(box(0, 0, 0, 10, 20, 30, Q.slice(0, 30)), 2, 5).filled === false, 'section: a part with a missing face is not filled');
  const g = { ...b, idx: null }; // separate triangles, one face 0.0004 mm off (a rounding-size gap)
  { const p = []; for (let i = 0; i < Q.length; i++) for (let a = 0; a < 3; a++) p.push(b.pos[Q[i] * 3 + a] + (i >= 30 && a === 1 ? 0.0004 : 0)); g.pos = new Float32Array(p); }
  check(cutPart(g, 2, 5).filled && Math.abs(cutPart(g, 2, 5).area - 200) < 0.2, 'section: hairline gaps between faces are bridged');
  check(cutPart(box(0, 0, 0, 1000, 0.5, 100, Q.slice(0, 30)), 2, 50).filled === false, 'section: a real 0.5 mm slot in a 1 m part stays open');
}

// ---- Normals for meshes without them (Node, no browser)
{
  const { creasedMesh } = await import(new URL('../../src/mesh.js', import.meta.url));
  const V = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], T = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const c = creasedMesh(new Float32Array(V), new Uint32Array(T));
  check(c.pos.length === 72 && [...c.nrm].every((x) => Math.abs(x) < 1e-6 || Math.abs(Math.abs(x) - 1) < 1e-6), `normals: the faces of a box stay flat (${c.pos.length / 3} vertices)`);
  const ball = (n, soup) => { const P = [], I = []; const at = (a, b) => { const t = Math.PI * a / n, f = 2 * Math.PI * (b % (2 * n)) / (2 * n); return [Math.sin(t) * Math.cos(f), Math.sin(t) * Math.sin(f), Math.cos(t)].map((x) => Math.round(x * 1e7) / 1e7); };
    for (let a = 0; a < n; a++) for (let b = 0; b < 2 * n; b++) for (const q of [[a, b], [a + 1, b], [a + 1, b + 1], [a, b], [a + 1, b + 1], [a, b + 1]]) { I.push(P.length / 3); P.push(...at(...q)); } return creasedMesh(new Float32Array(P), soup ? null : new Uint32Array(I)); };
  const b = ball(24, true); let worst = 1; for (let i = 0; i < b.pos.length; i += 3) worst = Math.min(worst, b.pos[i] * b.nrm[i] + b.pos[i + 1] * b.nrm[i + 1] + b.pos[i + 2] * b.nrm[i + 2]);
  check(worst > 0.99, `normals: a ball is smooth (worst ${worst.toFixed(4)})`);
  const cone = (n) => { const P = []; for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n, b = 2 * Math.PI * ((i + 1) % n) / n; P.push(0, 0, 1, Math.cos(a), Math.sin(a), 0, Math.cos(b), Math.sin(b), 0); } return creasedMesh(new Float32Array(P), null); };
  const tip = (n) => { const c = cone(n), N = []; for (const i of c.idx) if (c.pos[i * 3 + 2] === 1) N.push([...c.nrm.subarray(i * 3, i * 3 + 3)]); let w = 1; for (let i = 0; i < N.length; i++) { const a = N[i], b = N[(i + 1) % N.length]; w = Math.min(w, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]); } return +w.toFixed(4); };
  const tips = [48, 72, 400, 3000].map(tip); check(tips.every((x) => x > 0.99), `normals: the tip of a finely divided cone has no hard seams (${tips})`);
  const t0 = Date.now(), big = ball(400); check(Date.now() - t0 < 8000 && big.idx.length === 1920000, `normals: 640,000 triangles in ${Date.now() - t0} ms`);
  const nan = creasedMesh(new Float32Array([NaN, 0, 0, 1, 0, 0, 0, 1, 0, NaN, 0, 0]), new Uint32Array([0, 1, 2, 3, 1, 2])); check(nan.idx.length === 6, 'normals: damaged coordinates do not hang');
}

const browser = await chromium.launch({ executablePath: chromePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
async function openPage(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [], net = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { if (!/^(file|blob|data):/.test(r.url())) net.push(r.url()); });
  await page.goto(url);
  await page.waitForTimeout(500);
  return { ctx, page, errors, net };
}
async function load(page, file) {
  const n = await page.evaluate(() => window.__ocv.loadCount);
  await page.setInputFiles('#file', path.resolve(file));
  await page.waitForFunction((k) => window.__ocv.loadCount > k && document.getElementById('loading').hidden, n, { timeout: 120000 });
  await page.waitForTimeout(400);
}
const toolbarOk = (page) => page.evaluate(() => {
  const W = document.documentElement.clientWidth;
  const sel = ['#btn-sidebar', '#btn-open', '#btn-theme', '#btn-about', 'summary[title=Settings]'];
  if (!matchMedia('(max-width: 760px)').matches) sel.push('#btn-fit', '#btn-proj', '#display', '#btn-section', '#btn-measure', '#btn-shot', '#btn-fs', '#color-menu summary', 'summary[title="Standard views"]');
  return sel.filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width < 4 || r.left < 0 || r.right > W + 0.5; });
});
async function menuClickable(page, summarySel) {
  await page.click(summarySel);
  await page.waitForTimeout(150);
  const ok = await page.evaluate((s) => {
    const pop = document.querySelector(s).parentElement.querySelector('.pop');
    const b = pop.getBoundingClientRect();
    if (b.width < 20 || b.height < 20) return false;
    const el = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(30, b.height / 2));
    return pop.contains(el);
  }, summarySel);
  await page.click(summarySel); // close again
  return ok;
}

// Desktop sizes, including the Windows app's default window (1400 x 900).
for (const [w, h] of [[1920, 1080], [1400, 900], [1000, 760], [780, 700]]) {
  const { ctx, page, errors, net } = await openPage({ viewport: { width: w, height: h } });
  check((await toolbarOk(page)).length === 0, `${w}px: all toolbar buttons on screen ${JSON.stringify(await toolbarOk(page))}`);
  if (w >= 1400) check(await page.isVisible('#btn-open .lbl'), `${w}px: toolbar labels shown`);
  const reach = () => page.evaluate(() => [...document.querySelectorAll('.needs-model')].filter((e) => !e.closest('[inert]')).length);
  check((await reach()) === 0, `${w}px: greyed-out buttons can't be reached with the keyboard before a file is open`);
  await load(page, stepFile);
  check((await reach()) > 4, `${w}px: they can be reached once a file is open`);
  for (const [name, sel] of [['Views', 'summary[title="Standard views"]'], ['Colour', '#color-menu summary'], ['Settings', 'summary[title=Settings]']]) {
    check(await menuClickable(page, sel), `${w}px: ${name} menu opens and can be clicked`);
  }
  if (w === 1400) {
    const c = await page.locator('#c').boundingBox();
    const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
    check(await page.evaluate(([x, y]) => !!window.__ocv.pick(x, y), [cx, cy]), 'picking works (shaded)');
    await page.selectOption('#display', 'wire');
    check(await page.evaluate(([x, y]) => !!window.__ocv.pick(x, y), [cx, cy]), 'picking works (edges only)');
    await page.selectOption('#display', 'shaded-edges');
    // Rotation has no stop at the top: dragging down a long way carries the camera over the model (it used to stop
    // dead looking straight down), and a standard view turns the model upright again.
    const settle = async () => { await page.waitForFunction(() => !window.__ocv.animating, null, { timeout: 15000 }); await page.waitForTimeout(50); };
    const camState = () => page.evaluate(() => { const o = window.__ocv, cam = o.camera; const T = o.controls.target;
      const off = cam.position.clone().sub(T).normalize(); return { z: off.z, upZ: cam.up.z }; });
    await page.mouse.move(cx, c.y + c.height * 0.2); await page.mouse.down();
    for (let i = 1; i <= 20; i++) await page.mouse.move(cx, c.y + c.height * (0.2 + 0.03 * i));
    await page.mouse.up();
    const over = await camState();
    check(over.upZ < 0, `rotation goes over the top without stopping (screen up z ${over.upZ.toFixed(2)})`);
    await page.mouse.move(cx, c.y + c.height * 0.3); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx + c.width * 0.02 * i, c.y + c.height * 0.3);
    await page.mouse.up();
    check(await page.evaluate(() => { const cam = window.__ocv.camera; return isFinite(cam.position.x) && Math.abs(cam.up.length() - 1) < 1e-6; }), 'sideways drag while upside down keeps a valid camera');
    await page.evaluate(() => window.__ocv.setView('front'));
    await settle();
    const front = await camState();
    check(front.upZ > 0.999 && Math.abs(front.z) < 1e-3, `Front view turns the model upright again after free rotation (up z ${front.upZ.toFixed(3)}, view z ${front.z.toFixed(3)})`);
    // Side panel width: drag its edge wider, the 3D view shrinks to match, and the width is remembered.
    const sideW = () => page.evaluate(() => document.getElementById('side').getBoundingClientRect().width);
    const g = await page.locator('#side-grip').boundingBox();
    const w0 = await sideW();
    await page.mouse.move(g.x + g.width / 2, g.y + 200); await page.mouse.down();
    await page.mouse.move(g.x + 80, g.y + 200, { steps: 5 }); await page.mouse.move(g.x + 150, g.y + 200, { steps: 5 });
    await page.mouse.up();
    const w1 = await sideW();
    check(Math.abs(w1 - (w0 + 150)) < 4, `side panel widens when its edge is dragged (${w0} -> ${w1} px)`);
    const c2 = await page.locator('#c').boundingBox();
    check(Math.abs(c2.x - c.x - (w1 - w0)) < 4 && Math.abs(c.width - c2.width - (w1 - w0)) < 4, 'the 3D view shrinks to make room for the wider side panel');
    // The 3D view must never show an empty frame while it is resized (the model used to flash during the drag).
    const blank = await page.evaluate(() => new Promise((res) => {
      const cv = document.getElementById('c'), vp = document.getElementById('viewport');
      const ro = new ResizeObserver(() => { // runs after the app's own resize handler, before the screen updates
        ro.disconnect();
        const t = new OffscreenCanvas(cv.width, cv.height), x = t.getContext('2d'); x.drawImage(cv, 0, 0);
        const d = x.getImageData(0, 0, t.width, t.height).data; let n = 0;
        for (let i = 3; i < d.length; i += 16) if (d[i] > 0) n++;
        res(n === 0);
      });
      ro.observe(vp);
      document.body.style.setProperty('--side-w', (document.getElementById('side').getBoundingClientRect().width + 40) + 'px');
    }));
    check(!blank, 'the 3D view is redrawn straight away when the side panel is resized (no flash)');
    // ...and drawn once per screen frame, not two or three times, also while a view change is animating
    // (the queued frame is dropped when the resize draws).
    const perFrame = await page.evaluate(() => new Promise((res) => {
      const r = window.__ocv.renderer, f0 = r.info.render.frame;
      window.__ocv.setView('top');
      let n = 0;
      const step = () => {
        document.body.style.setProperty('--side-w', (300 + n * 7) + 'px');
        if (++n < 12) requestAnimationFrame(step); else requestAnimationFrame(() => requestAnimationFrame(() => res((r.info.render.frame - f0) / n)));
      };
      requestAnimationFrame(step);
    }));
    check(perFrame <= 1.2, `resizing draws once per frame (${perFrame.toFixed(2)} renders per frame)`);
    await page.evaluate(() => window.__ocv.setView('iso')); await settle();
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('ocv-settings')).sideWidth) === Math.round(w1), 'side panel width is remembered');
    // The grip sits beside the panel, not on its scrollbars.
    const gripSpot = await page.evaluate(() => { const sb = document.getElementById('side').getBoundingClientRect(); const g = document.getElementById('side-grip').getBoundingClientRect();
      const el = document.elementFromPoint(sb.right - 3, sb.top + sb.height / 2); return { inSide: document.getElementById('side').contains(el), gripLeft: Math.round(g.left - sb.right) }; });
    check(gripSpot.inSide && Math.abs(gripSpot.gripLeft) <= 1, `the resize grip does not cover the side panel's scrollbar (${JSON.stringify(gripSpot)})`);
    // Keyboard: arrows resize, Home resets.
    await page.focus('#side-grip');
    const kw0 = await sideW(); await page.keyboard.press('ArrowRight'); const kw1 = await sideW(); await page.keyboard.press('Home'); const kw2 = await sideW();
    check(kw1 - kw0 === 16 && kw2 === 280, `the grip resizes with the arrow keys and Home resets (${kw0} -> ${kw1} -> ${kw2})`);
    // A narrower window squeezes the panel without forgetting the chosen width.
    await page.evaluate(() => { const g = document.getElementById('side-grip'); g.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })); for (let i = 0; i < 5; i++) g.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })); });
    const wide = await sideW();
    const sideIs = (px) => page.waitForFunction((v) => document.getElementById('side').getBoundingClientRect().width === v, px, { timeout: 10000 }).catch(() => {}); // CI can take a while to resize
    await page.setViewportSize({ width: 900, height: 900 }); await sideIs(900 - 360);
    const squeezed = await sideW();
    await page.setViewportSize({ width: 1400, height: 900 }); await sideIs(wide);
    const back = await sideW();
    check(wide === 280 + 6 * 64 && squeezed === 900 - 360 && back === wide, `a narrow window squeezes the panel and the width comes back (${wide} -> ${squeezed} -> ${back})`);
    await page.dblclick('#side-grip');
    check(Math.abs((await sideW()) - 280) < 1, 'double-clicking the edge resets the side panel width');
    await page.evaluate(() => window.__ocv.setView('iso'));
    await settle();
    check(await page.evaluate(([x, y]) => !!window.__ocv.pick(x, y), [cx, cy]), 'picking works after free rotation');
    // Moving the window to a screen with other display scaling redraws the 3D view at that sharpness.
    const cdpDpr = await ctx.newCDPSession(page);
    const sharp = async (dpr) => {
      await cdpDpr.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: dpr, mobile: false });
      await page.evaluate(() => window.dispatchEvent(new Event('resize'))); // browsers send this on a real screen change; the emulation does not
      await page.waitForTimeout(400);
      return page.evaluate(() => { const cv = document.getElementById('c'); return cv.width / cv.clientWidth; });
    };
    const s2 = await sharp(2), s1 = await sharp(1);
    await cdpDpr.send('Emulation.clearDeviceMetricsOverride'); await page.waitForTimeout(300);
    check(Math.abs(s2 - 2) < 0.02 && Math.abs(s1 - 1) < 0.02, `3D view follows display scaling changes (${s2.toFixed(2)}x at 200 %, ${s1.toFixed(2)}x at 100 %)`);
    // Switching Persp/Ortho in the middle of a view change finishes it first: a Fit started in Ortho used to end
    // with the perspective camera far away (model tiny).
    await page.keyboard.press('p'); await page.waitForTimeout(300); // ortho
    await page.evaluate(() => window.__ocv.setView('front')); await page.waitForTimeout(80);
    await page.keyboard.press('p'); await settle(); // persp, mid-animation
    const midDist = await page.evaluate(() => window.__ocv.camera.position.distanceTo(window.__ocv.controls.target));
    await page.evaluate(() => window.__ocv.setView('front')); await settle();
    const fitDist = await page.evaluate(() => window.__ocv.camera.position.distanceTo(window.__ocv.controls.target));
    check(Math.abs(midDist / fitDist - 1) < 0.12, `Ortho to Persp during a view change keeps the model in view (distance ${midDist.toFixed(0)} vs fit ${fitDist.toFixed(0)})`);
    await page.evaluate(() => window.__ocv.setView('iso')); await settle();
    // Hiding one part only rebuilds the group (colour) it belongs to; the other groups keep their meshes.
    const reuse = await page.evaluate(() => {
      const o = window.__ocv, ids = () => o.batches.map((b) => b.geometry.uuid);
      const before = ids(); if (before.length < 2) return null;
      const p = o.batches[0].userData.parts[0];
      o.setVisible([p], false); const mid = ids(); o.setVisible([p], true);
      return { groups: before.length, kept: mid.filter((u) => before.includes(u)).length };
    });
    check(reuse && reuse.kept >= reuse.groups - 1, `hiding a part keeps the other colour groups (${reuse && reuse.kept} of ${reuse && reuse.groups} kept)`);
    // Top view: a sideways drag with a little vertical hand drift keeps turning one way (it used to flip back and
    // forth, because Top sits right at the edge of the upside-down test).
    await page.evaluate(() => window.__ocv.setView('top')); await settle();
    const spin = () => page.evaluate(() => { const u = window.__ocv.camera.up; return Math.atan2(u.y, u.x); });
    let a0 = await spin(), dirs = [];
    await page.mouse.move(cx, cy); await page.mouse.down();
    for (let i = 1; i <= 16; i++) { await page.mouse.move(cx + i * 6, cy + (i % 2 ? 1 : -1)); const a = await spin(); let d = a - a0; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; if (Math.abs(d) > 1e-4) dirs.push(Math.sign(d)); a0 = a; }
    await page.mouse.up();
    check(dirs.length > 10 && dirs.every((d) => d === dirs[0]), `sideways drag at Top view turns one way only (${dirs.join(' ')})`);
    // A view change cut short (upside down to Front, then a drag starts) leaves the view level, not rolled.
    await page.evaluate(() => window.__ocv.setView('front')); await settle();
    await page.evaluate(() => { const o = window.__ocv; o.camera.up.negate(); o.controls.update(); }); // Front, upside down
    // Cut it short in the page itself, at a frame where the view is rolled, the way a drag start does.
    const { rolledMid, rollAfter } = await page.evaluate(() => new Promise((res) => {
      const o = window.__ocv, roll = () => Math.abs(new o.camera.position.constructor(1, 0, 0).applyQuaternion(o.camera.quaternion).z);
      o.setView('front'); // turning upright again rolls the view on the way
      const t0 = performance.now();
      const poll = () => {
        const r = roll();
        if (r > 0.2 || performance.now() - t0 > 10000) {
          o.controls.dispatchEvent({ type: 'start' }); o.controls._rotateLeft(0.02); o.controls.update(); o.controls.dispatchEvent({ type: 'end' });
          res({ rolledMid: r, rollAfter: roll() });
        } else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }));
    check(rolledMid > 0.2 && rollAfter < 1e-3, `interrupting a view change leaves the view level (roll ${rolledMid.toFixed(2)} mid-turn, ${rollAfter.toFixed(4)} after)`);
    await page.evaluate(() => window.__ocv.setView('iso')); await settle();
    // Rotation style. Turntable (default) keeps the view level; Free tilts the model any way and may roll it;
    // switching back to Turntable levels the view again, smoothly.
    const rollNow = () => page.evaluate(() => { const o = window.__ocv; return new o.camera.position.constructor(1, 0, 0).applyQuaternion(o.camera.quaternion).z; });
    const setRot = (v) => page.evaluate((v) => { const s = document.getElementById('set-rotation'); s.value = v; s.dispatchEvent(new Event('change')); }, v);
    const circle = async () => { // a round drag: diagonal moves that add up to a roll in Free mode
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let i = 1; i <= 24; i++) { const a = i / 24 * 2 * Math.PI; await page.mouse.move(cx + 120 * Math.sin(a), cy + 120 - 120 * Math.cos(a)); }
      await page.mouse.up();
    };
    await circle();
    const rollTurntable = await rollNow();
    await setRot('free');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('ocv-settings')).rotation) === 'free', 'rotation style is remembered');
    await circle();
    const rollFree = await rollNow();
    await setRot('turntable'); await settle();
    const rollLevelled = await rollNow();
    check(Math.abs(rollTurntable) < 1e-3 && Math.abs(rollFree) > 0.02 && Math.abs(rollLevelled) < 1e-3,
      `Turntable stays level, Free can tilt the model, back to Turntable levels it (roll ${rollTurntable.toFixed(4)}, ${rollFree.toFixed(3)}, ${rollLevelled.toFixed(4)})`);
    await page.evaluate(() => window.__ocv.setView('iso')); await settle();
    // Clicking empty space with nothing selected does no work.
    check(await page.evaluate(() => { const o = window.__ocv; o.selectParts([], false); const el = document.getElementById('info'); el.dataset.mark = '1'; o.selectParts([], false); return el.dataset.mark === '1' && el.querySelector('dl') !== null; }), 'clearing an empty selection leaves the panel alone');
    await page.keyboard.press('m');
    await page.mouse.click(c.x + c.width * 0.42, c.y + c.height * 0.55);
    await page.mouse.click(c.x + c.width * 0.6, c.y + c.height * 0.45);
    check((await page.innerText('#measure-result')).includes('Distance'), 'measuring gives a distance');
    await page.keyboard.press('m');
    const pink = await page.evaluate(async () => {
      const r = await window.__ocv.captureImage({ scale: 1, format: 'png', quality: 1, bg: 'white', measures: false });
      const im = await createImageBitmap(r.blob);
      const cv = new OffscreenCanvas(im.width, im.height); const x = cv.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, im.width, im.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] < 90 && d[i + 2] > 80 && d[i + 2] < 140) n++;
      return n;
    });
    check(pink === 0, `screenshot without measurements has no measurement marks (${pink} marked pixels)`);
    await load(page, stlFile);
    check((await page.innerText('#status-msg')).startsWith('Loaded'), 'STL opens');
    // A bad file among several must not stop the good ones from opening.
    const bad = path.join(os.tmpdir(), 'ocv-empty.stl');
    fs.writeFileSync(bad, 'solid empty\nendsolid empty\n');
    const n = await page.evaluate(() => window.__ocv.loadCount);
    await page.setInputFiles('#file', [path.resolve(stlFile), bad]);
    await page.waitForFunction((k) => window.__ocv.loadCount > k && document.getElementById('loading').hidden, n, { timeout: 60000 });
    check((await page.evaluate(() => window.__ocv.parts.length)) === 1 && (await page.innerText('#toast')).includes('ocv-empty.stl'),
      'a bad file among several is skipped and reported');
    // Section view of touching parts: the cut must be one solid colour wherever there is material and open where
    // there is none (it used to show the walls behind it, flickering where two parts share a face).
    await load(page, ENCLOSURE);
    const secSet = (ax, t, flip) => page.evaluate(([ax, t, flip]) => { window.__ocv.setSection(true); document.querySelector(`[data-sec-axis=${ax}]`).click();
      const s = document.getElementById('sec-slider'); s.value = t; s.dispatchEvent(new Event('input')); const f = document.getElementById('sec-flip'); f.checked = flip; f.dispatchEvent(new Event('change')); }, [ax, t, flip]);
    // material of the enclosure fixture at y = 40: body with 3 mm walls, lid, block, cylinder
    const solidAt = (x, z) => x > 0 && x < 120 && ((z > 50 && z < 55) || (z > 0 && z < 50 && (x < 3 || x > 117 || z < 3)) || (z > 3 && z < 13 && x > 50 && x < 70) || (z > 3 && z < 33 && Math.abs(x - 90) < 8));
    const pts = []; for (let x = 0.75; x < 120; x += 1.5) for (let z = 0.75; z < 55; z += 1.5) if ([-0.6, 0.6].every((d) => solidAt(x + d, z) === solidAt(x, z) && solidAt(x, z + d) === solidAt(x, z))) pts.push([x, z, solidAt(x, z)]);
    for (const flip of [false, true]) {
      await secSet('y', 500, flip);
      const bad = await page.evaluate(async ([pts, flip]) => {
        const o = window.__ocv, sel = document.getElementById('display'); sel.value = 'shaded'; sel.dispatchEvent(new Event('change'));
        const t = o.controls.target; o.camera.up.set(0, 0, 1); o.camera.position.set(t.x + 60, t.y + (flip ? -170 : 170), t.z + 70); o.controls.update();
        const r = await o.captureImage({ scale: 2, format: 'png', quality: 1, bg: 'white', measures: false });
        const im = await createImageBitmap(r.blob), cv = new OffscreenCanvas(im.width, im.height), x = cv.getContext('2d'); x.drawImage(im, 0, 0);
        const d = x.getImageData(0, 0, im.width, im.height).data; let n = 0;
        for (const [px, pz, solid] of pts) {
          const v = t.clone().set(px, 40, pz).project(o.camera), i = (Math.floor((1 - v.y) / 2 * im.height) * im.width + Math.floor((v.x + 1) / 2 * im.width)) * 4;
          if ((d[i] === 190 && d[i + 1] === 55 && d[i + 2] === 11) !== solid) n++;
        }
        sel.value = 'shaded-edges'; sel.dispatchEvent(new Event('change'));
        return n;
      }, [pts, flip]);
      check(bad === 0, `section: the cut face is solid where there is material and open elsewhere${flip ? ' (flipped)' : ''} (${bad} of ${pts.length} spots wrong)`);
    }
    // Clicking and measuring land on the cut face (they used to go through it to a wall behind).
    await secSet('y', 500, false);
    const cutPick = await page.evaluate(() => { const o = window.__ocv, t = o.controls.target; o.camera.up.set(0, 0, 1); o.camera.position.set(t.x + 40, t.y + 190, t.z + 60); o.controls.update(); o.camera.updateMatrixWorld();
      const r = document.getElementById('c').getBoundingClientRect(), at = (x, z) => { const v = t.clone().set(x, 40, z).project(o.camera); return [(v.x + 1) / 2 * r.width + r.left, (1 - v.y) / 2 * r.height + r.top]; };
      const hit = (x, z) => { const h = o.pick(...at(x, z)); return h && { part: o.parts.indexOf(h.part), p: h.point.toArray() }; };
      const h = o.pick(...at(60.5, 12)), s = o.snapPoint(h, ...at(69.7, 12.7));
      return { lid: hit(60, 52.5), block: hit(60, 8), cyl: hit(90, 20), snap: s.p.toArray(), snapped: s.snapped }; });
    const near = (p, x, z) => p && Math.hypot(p[0] - x, p[1] - 40, p[2] - z) < 0.02;
    check(cutPick.lid.part === 1 && near(cutPick.lid.p, 60, 52.5) && cutPick.block.part === 2 && near(cutPick.block.p, 60, 8) && cutPick.cyl.part === 3 && near(cutPick.cyl.p, 90, 20), `section: clicking the cut face picks the part that is cut, at the cut (${JSON.stringify(cutPick.block)})`);
    check(cutPick.snapped && near(cutPick.snap, 70, 13), `section: measuring snaps to corners of the cut (${cutPick.snap.map((x) => x.toFixed(2))})`);
    // ... but not to a cut corner hidden behind the wall that was clicked, and a corner of one part is also found
    // from the part next to it (block corner at x = 50, z = 3, clicked just below it, on the floor).
    const snaps = await page.evaluate(() => { const o = window.__ocv, T = o.controls.target, r = document.getElementById('c').getBoundingClientRect();
      const look = (p, t) => { o.camera.up.set(0, 0, 1); o.camera.position.set(...p); T.set(...t); o.controls.update(); o.camera.updateMatrixWorld(); };
      const snap = (x, y, z, dy = 0) => { const v = T.clone().set(x, y, z).project(o.camera), px = (v.x + 1) / 2 * r.width + r.left, py = (1 - v.y) / 2 * r.height + r.top + dy, h = o.pick(px, py); return { part: o.parts.indexOf(h.part), p: o.snapPoint(h, px, py).p.toArray().map((q) => +q.toFixed(2)) }; };
      look([60, -150, 25], [60, 20, 25]); const wall = snap(3, 40, 3); look([60, 190, 27], [60, 40, 27]); return { wall, joint: snap(50, 40, 3, 3) }; });
    check(Math.abs(snaps.wall.p[1]) < 0.01, `section: clicking an outside wall does not snap to a cut corner hidden behind it (${JSON.stringify(snaps.wall)})`);
    check(snaps.joint.part === 0 && near(snaps.joint.p, 50, 3), `section: snaps to a corner of the part next to the one clicked (${JSON.stringify(snaps.joint)})`);
    // Orthographic, zoomed in: the camera's position can be past the cut face that is on screen.
    await page.keyboard.press('p');
    await page.evaluate(() => { const o = window.__ocv; o.camera.position.set(60, 35, 8); o.controls.target.set(60, 10, 8); o.controls.update(); });
    const orthoHit = await page.evaluate(() => { const o = window.__ocv, r = document.getElementById('c').getBoundingClientRect(), h = o.pick(r.left + r.width / 2, r.top + r.height / 2); return [!!h.cut, o.parts.indexOf(h.part), +h.point.y.toFixed(2)].join(); });
    check(orthoHit === 'true,2,40', `section: clicking the cut face works in Ortho when zoomed in (${orthoHit})`);
    await page.keyboard.press('p');
    // Selecting, colouring and display styles must not work the cut out again (slow on big models).
    check(await page.evaluate(() => { const o = window.__ocv, k = o.cut.parts.get(o.parts[0]); o.selectParts([o.parts[2]], false); const d = document.getElementById('display'); d.value = 'xray'; d.dispatchEvent(new Event('change')); const same = o.cut.parts.get(o.parts[0]) === k; d.value = 'shaded-edges'; d.dispatchEvent(new Event('change')); o.selectParts([], false); return same; }), 'section: selecting a part or changing the display style reuses the cut');
    // Changing the STEP detail reads the file again: what was hidden, coloured and the section position must stay.
    await secSet('y', 300, false);
    await page.evaluate(() => { const o = window.__ocv; o.selectParts([o.parts[0]], false); document.querySelector('#swatches [data-color="#d64545"]').click(); o.setVisible([o.parts[1]], false); });
    const setDetail = async (v) => { const n = await page.evaluate(() => window.__ocv.loadCount); await page.evaluate((v) => { const q = document.getElementById('set-quality'); q.value = v; q.dispatchEvent(new Event('change')); }, v);
      await page.waitForFunction((k) => window.__ocv.loadCount > k && document.getElementById('loading').hidden, n, { timeout: 60000 }); };
    await setDetail('coarse');
    const kept = await page.evaluate(() => [window.__ocv.parts.map((p) => p.visible).join(), window.__ocv.parts[0].userColor, document.getElementById('sec-slider').value].join(' '));
    await setDetail('normal');
    const cancelled = await page.evaluate(async () => { const q = document.getElementById('set-quality'); q.value = 'fine'; q.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 0));
      const t0 = performance.now(); while (!document.getElementById('loading').hidden && performance.now() - t0 < 15000) { document.getElementById('btn-cancel').click(); await new Promise((r) => setTimeout(r, 5)); }
      return [q.value, JSON.parse(localStorage.getItem('ocv-settings')).quality].join(); });
    check(cancelled === 'normal,normal', `cancelling a STEP detail change puts the setting back (${cancelled})`);
    const badDrop = await page.evaluate(async () => { const q = document.getElementById('set-quality'); q.value = 'fine'; q.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 15));
      await window.__ocv.loadSources([{ name: 'bad.stp', size: 3, buffer: new TextEncoder().encode('bad').buffer }]); document.getElementById('toast').className = ''; return q.value; });
    check(badDrop === 'normal', `a damaged file opened during a STEP detail change puts the setting back (${badDrop})`);
    const rapid = await page.evaluate(async () => { const q = document.getElementById('set-quality'), n = window.__ocv.loadCount, tris = () => window.__ocv.parts.reduce((a, p) => a + p.tris, 0), was = tris(); const set = (v) => { q.value = v; q.dispatchEvent(new Event('change')); };
      set('fine'); await new Promise((r) => setTimeout(r, 30)); set('coarse'); const t0 = performance.now(); while (performance.now() - t0 < 30000 && !(window.__ocv.loadCount > n && document.getElementById('loading').hidden)) await new Promise((r) => setTimeout(r, 20));
      const out = [window.__ocv.loadCount - n, tris() < was, q.value, JSON.parse(localStorage.getItem('ocv-settings')).quality].join(); return out; });
    check(rapid === '1,true,coarse,coarse', `changing the detail twice quickly ends on the last choice (${rapid})`);
    await setDetail('normal');
    check(kept === 'true,false,true,true #d64545 300', `changing the STEP detail keeps hidden parts, colours and the section position (${kept})`);
    await page.evaluate(() => { window.__ocv.setSection(false); window.__ocv.selectParts([], false); });
    // The graphics driver restarting must not leave the view unlit or blank.
    const bright = () => page.evaluate(async () => { const r = await window.__ocv.captureImage({ scale: 1, format: 'png', bg: 'transparent', measures: false }), im = await createImageBitmap(r.blob), cv = new OffscreenCanvas(im.width, im.height), x = cv.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, im.width, im.height).data; let s = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250) { s += d[i]; n++; } return s / n; });
    const lit0 = await bright();
    await page.evaluate(async () => { const e = window.__ocv.renderer.getContext().getExtension('WEBGL_lose_context'); e.loseContext(); await new Promise((r) => setTimeout(r, 300)); e.restoreContext(); await new Promise((r) => setTimeout(r, 600)); });
    const lit1 = await bright();
    check(Math.abs(lit0 - lit1) < 1, `the model looks the same after a graphics restart (brightness ${lit0.toFixed(1)} -> ${lit1.toFixed(1)})`);
    // Files that can't be shown say so: a point cloud, and a file that can't be read.
    const tmp = (n, t) => { const p = path.join(os.tmpdir(), n); fs.writeFileSync(p, t); return p; };
    const toastText = async () => { await page.waitForFunction(() => document.getElementById('toast').className.includes('show'), null, { timeout: 15000 }); const t = await page.innerText('#toast'); await page.evaluate(() => { document.getElementById('toast').className = ''; }); return t; };
    await page.evaluate(() => { document.getElementById('toast').className = ''; });
    await page.setInputFiles('#file', tmp('ocv-points.ply', 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n'));
    check((await toastText()).includes('point cloud'), 'a PLY point cloud is refused with a reason (it used to be drawn as random triangles)');
    await load(page, tmp('ocv-facecolour.ply', 'ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 4\nproperty list uchar int vertex_indices\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n0 0 0\n10 0 0\n0 10 0\n0 0 10\n3 0 2 1 255 0 0\n3 0 1 3 0 255 0\n3 1 2 3 0 0 255\n3 2 0 3 9 9 9\n'));
    check(await page.evaluate(() => window.__ocv.parts.length === 1 && window.__ocv.parts[0].tris === 4), 'a PLY with a colour per face opens (it is not a point cloud)');
    for (const [what, faces] of [['2 corners', '2 0 1'], ['5 corners', '5 0 1 2 3 4']]) {
      await page.evaluate(() => { document.getElementById('toast').className = ''; });
      await page.setInputFiles('#file', tmp('ocv-odd.ply', `ply\nformat ascii 1.0\nelement vertex 6\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0 1 1 1\n9 0 0 1 1 1\n9 9 0 1 1 1\n5 12 0 1 1 1\n0 9 0 1 1 1\n0 0 9 1 1 1\n${faces}\n`));
      check((await toastText()).includes('3 or 4 sides'), `a PLY with only faces of ${what} is refused, not drawn as random triangles`);
    }
    // Opening a file while the air calculation runs: the calculation stops and the new file's progress box stays.
    await load(page, ENCLOSURE);
    const overAir = await page.evaluate(async (good) => { const L = document.getElementById('loading'), n = window.__ocv.loadCount; let early = 0; const mo = new MutationObserver(() => { if (L.hidden && window.__ocv.loadCount === n) early++; }); mo.observe(L, { attributes: true, attributeFilter: ['hidden'] });
      const a = window.__ocv.runAir(); await new Promise((r) => setTimeout(r, 60)); const b = window.__ocv.loadSources([{ name: 'next.stp', size: 3, buffer: new TextEncoder().encode(good).buffer }]); await Promise.all([a, b]); mo.disconnect();
      return [early, window.__ocv.loadCount - n, document.getElementById('air-result').textContent, L.hidden].join('|'); }, fs.readFileSync(ENCLOSURE, 'latin1'));
    check(overAir === '0|1||true', `opening a file during the air calculation takes over cleanly (${overAir})`);
    // One open part must not turn the inside of other parts the cut colour.
    await load(page, tmp('ocv-mixed.obj', 'o Cut\nv 20 0 0\nv 30 0 0\nv 30 0 10\nv 20 0 10\nf 1 2 3\nf 1 3 4\no Uncut\nv -20 0 0\nv -10 0 0\nv -10 0 2\nv -20 0 2\nf 5 6 7\nf 5 7 8\n'));
    await secSet('z', 500, false);
    const paint = await page.evaluate(async () => { const o = window.__ocv, T = o.controls.target; const at = async (x, z) => { o.camera.up.set(0, 0, 1); o.camera.position.set(x, 30, z); T.set(x, 0, z); o.controls.update();
        const r = await o.captureImage({ scale: 1, format: 'png', bg: 'white', measures: false }), im = await createImageBitmap(r.blob), cv = new OffscreenCanvas(im.width, im.height), c = cv.getContext('2d'); c.drawImage(im, 0, 0); return [...c.getImageData(im.width / 2, im.height / 2, 1, 1).data].slice(0, 3).join(); };
      return { cut: await at(25, 2), uncut: await at(-15, 1) }; });
    check(paint.cut === '190,55,11' && paint.uncut !== paint.cut, `section: only an open part that is cut shows its inside in the cut colour (${JSON.stringify(paint)})`);
    await page.evaluate(() => window.__ocv.setSection(false));
    await page.evaluate(() => { const f = new File(['x'], 'gone.stl'); f.arrayBuffer = () => Promise.reject(new Error('NotFoundError')); const e = new Event('drop', { cancelable: true }); e.dataTransfer = { files: [f] }; window.dispatchEvent(e); });
    check((await toastText()).includes('Could not read gone.stl'), 'a file that cannot be read is reported (it used to do nothing)');
    const hidden = await page.evaluate(async (good) => { // times the progress box disappears before the good file is open
      const bytes = (t) => new TextEncoder().encode(t).buffer, L = document.getElementById('loading'), n = window.__ocv.loadCount; let early = 0;
      const mo = new MutationObserver(() => { if (L.hidden && window.__ocv.loadCount === n) early++; }); mo.observe(L, { attributes: true, attributeFilter: ['hidden'] });
      const a = window.__ocv.loadSources([{ name: 'bad.stp', size: 3, buffer: bytes('bad') }]);
      const b = window.__ocv.loadSources([{ name: 'good.stp', size: 3, buffer: bytes(good) }]);
      await Promise.all([a, b]); mo.disconnect(); return window.__ocv.loadCount === n + 1 ? early : -1; }, fs.readFileSync(ENCLOSURE, 'latin1'));
    check(hidden === 0, `a damaged file still loading does not hide the progress of the file opened after it (${hidden})`);
    // Mirrored copies used to be inside out: lit from the wrong side, and all orange in a section view.
    await load(page, new URL('./fixtures/mirrored.3mf', import.meta.url).pathname);
    check(await page.evaluate(() => { const o = window.__ocv; o.combinedProps(); return o.parts.length === 2 && o.parts.every((p) => Math.abs(p.mp.vol - 1000) < 0.01); }), 'a mirrored 3MF copy is not turned inside out');
    {
    // 3MF: the unit in the file, colours, one part per object, and flat faces.
    const fx = (n) => new URL('./fixtures/' + n, import.meta.url).pathname;
    const summary = () => page.evaluate(() => { const o = window.__ocv, r = o.combinedProps(); return { n: o.parts.length, name: o.parts[0].name, vol: +r.vol.toFixed(2), open: r.openEdges, size: +(o.parts[0].bbox.max.x - o.parts[0].bbox.min.x).toFixed(3), color: o.parts[0].color, cols: (o.parts[0].cols || []).map((c) => c && c.map((x) => Math.round(x)).join('')).join() }; });
    await load(page, fx('inch.3mf')); const inch = await summary();
    check(inch.size === 25.4 && Math.abs(inch.vol - 16387.06) < 0.1 && inch.name === 'inch' && !inch.color, `3MF: a 1 inch cube is 25.4 mm, and without a colour uses the model colour (${JSON.stringify(inch)})`);
    check((await page.innerText('#info')).includes('mm') && !(await page.innerText('#info')).includes('assumed'), '3MF: millimetres are not called "assumed"');
    await load(page, fx('colours.3mf')); const mix = await summary();
    check(mix.n === 1 && mix.vol === 1000 && mix.open === 0 && mix.cols === '010,001,100', `3MF: an object with three colours is one closed part (${JSON.stringify(mix)})`);
    await load(page, fx('part-coloured.3mf')); const half = await summary();
    check(half.n === 1 && half.vol === 1000 && half.open === 0 && half.cols === '100,', `3MF: triangles without a colour are not counted twice (${JSON.stringify(half)})`);
    await load(page, fx('round-blue.3mf')); const round = await page.evaluate(() => { const p = window.__ocv.parts[0]; let w = 1; for (let i = 0; i < p.pos.length; i += 3) w = Math.min(w, (p.pos[i] * p.nrm[i] + p.pos[i + 1] * p.nrm[i + 1]) / 10); return { w: +w.toFixed(3), color: p.color.map((x) => Math.round(x)).join('') }; });
    check(round.w > 0.998 && round.color === '001', `3MF: a round part with one colour is shaded smoothly (${JSON.stringify(round)})`);
    await load(page, fx('two-models.3mf')); const two = await page.evaluate(() => window.__ocv.parts.map((p) => `${p.name} ${p.bbox.max.x - p.bbox.min.x}`).join());
    check(two === 'Small 5,Large 10', `3MF: parts from several model files with the same number are all there (${two})`);
    await load(page, fx('texture.3mf')); const tex = await summary();
    check(tex.n === 1 && tex.size === 25.4 && tex.open === 0 && Math.abs(tex.vol - 16387.06) < 0.1 && !tex.color && !tex.cols, `3MF: textured triangles use the model colour, not white, and count once (${JSON.stringify(tex)})`);
    const opens = async (f) => { const n = await page.evaluate(() => { document.getElementById('toast').className = ''; return window.__ocv.loadCount; }); await page.setInputFiles('#file', f); await page.waitForFunction((n) => (window.__ocv.loadCount > n || document.getElementById('toast').className.includes('err')) && document.getElementById('loading').hidden, n, { timeout: 60000 }); return page.evaluate((n) => window.__ocv.loadCount > n, n); };
    const odd = await opens(fx('odd-paths.3mf')) && await page.evaluate(() => window.__ocv.parts.map((p) => `${p.name} ${+p.bbox.min.x.toFixed(2)}..${+p.bbox.max.x.toFixed(2)}`).join());
    check(odd === 'Metric 0..10,Inch 100.8..126.2', `3MF: unusual paths open, and a part file in inches inside a millimetre package has the right size and place (${odd})`);
    const nested = await opens(fx('nested-files.3mf')) && await page.evaluate(() => window.__ocv.parts.map((p) => `${p.name} ${+p.bbox.min.x.toFixed(2)}..${+p.bbox.max.x.toFixed(2)}`).join());
    check(nested === 'Nested 5..15', `3MF: a file that uses another one listed after it opens (${nested})`);
    await load(page, fx('blend.3mf')); const blend = await page.evaluate(() => { const p = window.__ocv.parts[0], b = window.__ocv.batches[0].geometry.getAttribute('color'), seen = new Set(); let mixed = 0; for (let i = 0; i < p.idx.length; i += 3) { const c = [0, 1, 2].map((k) => p.vcol && p.vcol[p.idx[i + k]]); if (new Set(c).size > 1) mixed++; c.forEach((x) => seen.add(x)); } return [window.__ocv.parts.length, mixed, seen.size, !!b, window.__ocv.combinedProps().openEdges].join(); });
    check(blend === '1,12,2,true,0', `3MF: triangles with a colour per corner blend them (${blend})`);
    // A damaged file: a triangle that points at a corner that does not exist is left out, the rest is shown.
    const badPly = path.join(os.tmpdir(), 'ocv-badindex.ply'); fs.writeFileSync(badPly, 'ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 3\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n10 0 0\n0 10 0\n0 0 10\n3 0 1 2\n3 0 1 99\n3 0 1 3\n');
    await load(page, badPly); const kept3 = await page.evaluate(() => { const p = window.__ocv.parts[0]; return [p.tris, p.nrm.every(isFinite), window.__ocv.combinedProps().area].join(); });
    check(kept3 === '2,true,100', `a triangle with a corner that does not exist is left out (${kept3})`);
    // STEP: one red face must not paint the whole part. Seen from below (red) and from above, before and after changing the model colour.
    await load(page, fx('red-face.step'));
    const faceColour = (dir) => page.evaluate(async (d) => { const o = window.__ocv, T = o.controls.target; o.camera.up.set(0, 0, 1); o.camera.position.set(T.x + d[0], T.y + d[1], T.z + d[2]); o.controls.update();
      const r = await o.captureImage({ scale: 1, format: 'png', bg: 'white', measures: false }), im = await createImageBitmap(r.blob), cv = new OffscreenCanvas(im.width, im.height), c = cv.getContext('2d'); c.drawImage(im, 0, 0); const [R, G, B] = c.getImageData(im.width / 2, im.height / 2, 1, 1).data; return R > G + 60 && R > B + 60 ? 'red' : B > R + 60 ? 'blue' : 'grey'; }, dir);
    const dirs = [[-90, 0, 1], [90, 0, 1]], seen = [];
    for (const d of dirs) seen.push(await faceColour(d));
    await page.evaluate(() => { window.__ocv.selectParts([window.__ocv.parts[0]], false); document.querySelector('#swatches [data-color="#2f6fde"]').click(); window.__ocv.selectParts([], false); }); await page.waitForTimeout(200);
    for (const d of dirs) seen.push(await faceColour(d));
    await page.evaluate(() => document.getElementById('color-reset').click()); await page.waitForTimeout(200);
    for (const d of dirs) seen.push(await faceColour(d));
    check(seen.join() === 'red,grey,blue,blue,red,grey', `STEP: only the coloured face is red; colouring the part and resetting work (${seen})`);
    const held = await page.evaluate(() => { const key = (repeat) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, repeat })); key(false); key(true); const on = !document.getElementById('section-panel').hidden; window.__ocv.setSection(false); return on; });
    check(held, 'holding a key down does not switch a panel on and off');
    const drag = await page.evaluate(() => { const go = (types) => { const e = new Event('dragenter', { cancelable: true, bubbles: true }); e.dataTransfer = { types }; window.dispatchEvent(e); const r = document.body.classList.contains('dragging'); document.body.classList.remove('dragging'); return r; }; const r = [go(['text/plain']), go(['Files'])].join(); const l = new Event('drop', { cancelable: true }); l.dataTransfer = { files: [] }; window.dispatchEvent(l); return r; });
    check(drag === 'false,true', `"Drop to open" shows for files, not for dragged text (${drag})`);
    // Safari can't make WebP pictures and hands back a PNG: the file name must say so.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => { const c = document.getElementById('c'), real = c.toBlob; c.toBlob = function (cb) { real.call(this, cb, 'image/png'); }; document.getElementById('btn-shot').click(); const f = document.getElementById('shot-format'); f.value = 'webp'; f.dispatchEvent(new Event('change')); document.querySelector('[data-shot-scale="1"]').click(); document.getElementById('shot-save').click(); setTimeout(() => { delete c.toBlob; f.value = 'png'; f.dispatchEvent(new Event('change')); }, 3000); })]);
    check(dl.suggestedFilename().endsWith('.png'), `a picture gets the extension of what it really is (${dl.suggestedFilename()})`); await page.waitForTimeout(3200);
    }
    // Section and Measure are used together (measuring on the cut): neither panel may cover the other.
    await load(page, ENCLOSURE);
    await page.keyboard.press('s'); await page.keyboard.press('m');
    const covered = () => page.evaluate(() => ['#sec-slider', '#sec-flip', '[data-sec-axis=x]', '#section-close', '#measure-clear', '#measure-close'].filter((q) => { const e = document.querySelector(q), r = e.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(h && (e === h || e.contains(h))); }));
    check((await covered()).length === 0, `Section and Measure panels do not cover each other (covered: ${JSON.stringify(await covered())})`);
    const gap = await page.evaluate(() => { const a = document.getElementById('section-panel').getBoundingClientRect(), b = document.getElementById('measure-panel').getBoundingClientRect(), h = document.elementFromPoint(a.left + a.width / 2, b.bottom + 40); return h && h.id; });
    check(gap === 'c', `the model stays clickable below the panels (${gap})`);
    await page.keyboard.press('m'); await page.keyboard.press('s');
    // The axis letters and dots have no outline of their own, so the outline on the dot under the pointer shows.
    const gz = await page.evaluate(() => ['circle', 'text'].map((t) => getComputedStyle(document.querySelector('#gizmo ' + t)).stroke).join());
    check(gz === 'none,none', `axis letters and dots are drawn without an outline (${gz})`);
    // Escape closes an open menu first, and leaves the selection alone.
    await page.evaluate(() => window.__ocv.selectParts([window.__ocv.parts[0]], false));
    await page.click('summary[title="Standard views"]'); await page.keyboard.press('Escape');
    const esc = await page.evaluate(() => [document.querySelectorAll('.menu[open]').length, window.__ocv.selection.size].join());
    check(esc === '0,1', `Escape closes an open menu, not the selection (${esc})`);
    await page.evaluate(() => window.__ocv.selectParts([], false));
    // Behind the progress box, shortcuts that change the view or the model do nothing.
    const busyKeys = await page.evaluate(async () => { const o = window.__ocv, key = (k) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      o.selectParts([o.parts[1]], false); const a = o.runAir(); key('s'); key('m'); key('h');
      const r = [document.getElementById('section-panel').hidden, document.getElementById('measure-panel').hidden, o.parts[1].visible].join(); key('Escape'); await a; o.setSection(false); o.setMeasuring(false); o.setVisible(o.parts, true); o.selectParts([], false); return r; });
    check(busyKeys === 'true,true,true', `shortcuts wait while the progress box is up (${busyKeys})`);
    // Selecting other parts while the air is worked out: the result is for the old parts, so it must not be shown.
    await page.click('#btn-air');
    const stale = await page.evaluate(async () => { const o = window.__ocv; const a = o.runAir(); await new Promise((r) => setTimeout(r, 30)); o.selectParts([o.parts[2]], false); await a; const t = document.getElementById('air-result').textContent, sc = document.getElementById('air-scope').textContent; o.selectParts([], false); return [t.length, /whole model by/.test(sc)].join(); });
    check(stale.startsWith('0,'), `an air result for parts no longer selected is not shown (${stale})`);
    await page.click('#air-close');
    // A screenshot that fails part-way (e.g. out of memory for the thick lines) must leave the view as it was.
    const failShot = await page.evaluate(async () => { const o = window.__ocv; let root = o.batches[0]; while (root.parent) root = root.parent;
      const state = () => { const l = []; root.traverse((x) => l.push(x.visible)); return [l.length, l.filter(Boolean).length, root.background ? root.background.getHexString() : 'none'].join('/'); };
      const was = state(), real = Float32Array.prototype.constructor, F = window.Float32Array; let msg = '';
      window.Float32Array = new Proxy(F, { construct() { throw new RangeError('Array buffer allocation failed'); } });
      try { await o.captureImage({ scale: 2, format: 'png', bg: 'white', measures: false }); } catch (e) { msg = e.message; } finally { window.Float32Array = F; }
      return [msg.includes('allocation'), state() === was, was, state()].join(' '); });
    check(failShot.startsWith('true true'), `a failed screenshot leaves the view unchanged (${failShot})`);
    // Volume, mass and enclosed air on a test enclosure with known answers (exact values from Open CASCADE):
    // body 120x80x50 with 3 mm walls + 5 mm lid, a 20x20x10 block and a D16x30 cylinder inside.
    await load(page, ENCLOSURE);
    const props = await page.evaluate(() => window.__ocv.combinedProps());
    const partsVol = (120 * 80 * 50 - 114 * 74 * 47) + 120 * 80 * 5 + 20 * 20 * 10 + Math.PI * 64 * 30;
    check(Math.abs(props.vol / partsVol - 1) < 0.003 && props.openEdges === 0, `model volume within 0.3 % of exact (${props.vol.toFixed(0)} vs ${partsVol.toFixed(0)} mm³), all parts closed`);
    const info = await page.innerText('#info');
    check(/Volume/.test(info) && /Mass/.test(info) && /Centre of mass/.test(info), 'Properties shows volume, mass and centre of mass');
    await page.click('#btn-air');
    await page.click('#air-run');
    await page.waitForFunction(() => document.getElementById('air-result').textContent.length > 0, null, { timeout: 120000 });
    const airTxt = await page.innerText('#air-result');
    const air = parseFloat((airTxt.match(/Air inside\s+([\d.,]+)\s*cm³/) || [])[1]?.replace(/,/g, '') || 'NaN');
    const airExact = (114 * 74 * 47 - 20 * 20 * 10 - Math.PI * 64 * 30) / 1000;
    check(Math.abs(air / airExact - 1) < 0.002, `air inside within 0.2 % of exact (${air} vs ${airExact.toFixed(2)} cm³)`);
    // 3D preview: built, close to the measured air, model switched to X-ray and restored afterwards
    await page.check('#air-show');
    await page.waitForFunction(() => window.__ocv.airPreview && document.getElementById('loading').hidden, null, { timeout: 60000 });
    const pv = await page.evaluate(() => { const p = window.__ocv.airPreview.geometry.getAttribute('position').array; let v = 0;
      for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
      return v / 6000; });
    check(Math.abs(pv / airExact - 1) < 0.06, `air preview volume close to the measured air (${pv.toFixed(1)} vs ${airExact.toFixed(1)} cm³)`);
    check((await page.inputValue('#display')) === 'xray', 'air preview switches the model to X-ray');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('ocv-settings') || '{}').display !== 'xray'), 'air preview does not save X-ray as the display style');
    await page.uncheck('#air-show');
    // Escape while the preview is being built cancels the build (it used to hide the panel instead)
    await page.evaluate(() => { window.__ocv.showAirPreview(true); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 30000 });
    check(!(await page.evaluate(() => window.__ocv.airPreview)) && await page.isVisible('#air-panel') && !(await page.isChecked('#air-show')), 'Escape cancels building the air preview and keeps the panel open');
    check(!(await page.evaluate(() => window.__ocv.airPreview)) && (await page.inputValue('#display')) === 'shaded-edges', 'turning the preview off removes it and restores the display style');
    await page.check('#air-show');
    await page.waitForFunction(() => window.__ocv.airPreview && document.getElementById('loading').hidden, null, { timeout: 60000 });
    // switching to other parts must clear the previous result (it used to stay when the wording matched)
    await page.evaluate(() => window.__ocv.selectParts([window.__ocv.parts[2]], false));
    await page.evaluate(() => window.__ocv.selectParts([window.__ocv.parts[3]], false));
    check((await page.innerText('#air-result')).trim() === '', 'air result clears when the selection changes to other parts');
    check(!(await page.evaluate(() => window.__ocv.airPreview)) && (await page.inputValue('#display')) === 'shaded-edges', 'air preview is removed with the result');
    await page.evaluate(() => window.__ocv.selectParts([], false));
    // Escape closes the panel
    await page.keyboard.press('Escape');
    check(await page.isHidden('#air-panel'), 'Escape closes the Air inside panel');
  }
  check(errors.length === 0, `${w}px: no page errors ${JSON.stringify(errors)}`);
  check(net.length === 0, `${w}px: no network requests ${JSON.stringify(net)}`);
  await ctx.close();
}

// Phones.
for (const name of ['Galaxy S9+', 'iPhone 13', 'Pixel 7']) {
  const d = devices[name];
  const { ctx, page, errors } = await openPage({ ...d });
  check((await toolbarOk(page)).length === 0, `${name} (${d.viewport.width}px): header buttons on screen ${JSON.stringify(await toolbarOk(page))}`);
  await load(page, stepFile);
  check(await menuClickable(page, '#color-menu summary'), `${name}: Colour sheet opens and can be clicked`);
  check(await menuClickable(page, 'summary[title=Settings]'), `${name}: Settings opens and can be clicked`);
  const sel = await page.evaluate(() => { const s = document.getElementById('display'); const cs = getComputedStyle(s); return parseFloat(cs.paddingRight) >= 20; });
  check(sel, `${name}: display-style menu leaves room for its arrow`);
  // the style name used to sit at the top edge of its box
  await page.locator('#display').scrollIntoViewIfNeeded();
  const shot = (await page.locator('#display').screenshot()).toString('base64');
  const mid = await page.evaluate(async (b64) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()), cv = new OffscreenCanvas(im.width, im.height), x = cv.getContext('2d'); x.drawImage(im, 0, 0);
    const W = Math.round(im.width * 0.75), x0 = Math.round(im.width * 0.06), y0 = Math.round(im.height * 0.08), d = x.getImageData(0, 0, im.width, im.height).data, bg = d[(Math.round(im.height / 2) * im.width + x0) * 4]; let a = 1e9, b = 0;
    for (let y = y0; y < im.height - y0; y++) for (let q = x0; q < W; q++) if (Math.abs(d[(y * im.width + q) * 4] - bg) > 90) { a = Math.min(a, y); b = y; } return +((a + b) / 2 / im.height).toFixed(2); }, shot).catch((e) => String(e));
  check(Math.abs(mid - 0.5) < 0.08, `${name}: display-style text is centred in its box (middle of the text at ${mid} of its height)`);
  await page.evaluate(() => { window.__ocv.setSection(true); window.__ocv.setMeasuring(true); });
  const stack = await page.evaluate(() => { const [a, b, t] = ['section-panel', 'measure-panel', 'tools'].map((i) => document.getElementById(i).getBoundingClientRect()); return [b.top >= a.bottom, b.bottom <= t.top + 1, a.width / innerWidth > 0.9].join(); });
  check(stack === 'true,true,true', `${name}: Section and Measure panels stack above the toolbar (${stack})`);
  await page.evaluate(() => { window.__ocv.setMeasuring(false); window.__ocv.setSection(false); });
  // The model must not reach under the bottom toolbar.
  const under = await page.evaluate(() => { const v = document.getElementById('viewport').getBoundingClientRect(), t = document.getElementById('tools').getBoundingClientRect(); return [Math.round(v.bottom - t.top), t.bottom === innerHeight].join(); });
  check(under === '0,true', `${name}: the 3D view ends where the toolbar starts (${under})`);
  const bigText = await page.evaluate(async () => { const st = document.createElement('style'); st.textContent = '#top #tools .tb{font-size:17px!important}'; document.head.append(st); const t = document.getElementById('tools'), look = () => [Math.round(document.getElementById('viewport').getBoundingClientRect().bottom - t.getBoundingClientRect().top), t.scrollHeight <= t.clientHeight].join(); let r = look(); const first = r; for (let i = 0; i < 100 && r !== '0,true'; i++) { await new Promise((d) => setTimeout(d, 100)); r = look(); } /* follows on the next frame: slow on CI */ st.remove(); if (first === '0,true') r = 'toolbar did not grow'; await new Promise((r) => setTimeout(r, 300)); return r; });
  check(bigText === '0,true', `${name}: larger text makes the toolbar taller, and the 3D view follows (${bigText})`);
  // Air inside panel spans the phone width, and Back closes it (it used to stay narrow and ignore Back)
  await page.evaluate(() => document.getElementById('btn-air').click());
  const pw = await page.evaluate(() => document.getElementById('air-panel').getBoundingClientRect().width / innerWidth);
  check(pw > 0.9, `${name}: Air inside panel spans the screen (${(pw * 100).toFixed(0)} %)`);
  // with a long result (sealing warning + preview note) the panel must stay above the bottom toolbar and scroll
  await page.fill('#air-seal', '5');
  await page.evaluate(() => window.__ocv.runAir());
  await page.waitForFunction(() => document.getElementById('air-result').textContent.length > 0 && document.getElementById('loading').hidden, null, { timeout: 120000 });
  const fit = await page.evaluate(() => { const p = document.getElementById('air-panel').getBoundingClientRect(), t = document.getElementById('tools').getBoundingClientRect(); return p.bottom <= t.top + 1; });
  check(fit, `${name}: Air inside panel stays above the bottom toolbar (scrolls when long)`);
  await page.evaluate(() => window.__ocvBack());
  check(await page.isHidden('#air-panel'), `${name}: Back closes the Air inside panel`);
  check(errors.length === 0, `${name}: no page errors ${JSON.stringify(errors)}`);
  await ctx.close();
}

// Edge lines are found in the background. With that made slow on purpose: a second STL must not wait for the edges of
// the first, and cancelling it must not lose them.
{
  const { ctx, page } = await openPage({ viewport: { width: 1000, height: 700 } });
  await page.evaluate(() => { const w = document.getElementById('w-geo'); w.textContent = "const send=self.postMessage.bind(self);self.postMessage=(m,t)=>{if(m.type==='edges'){const e=performance.now()+2500;while(performance.now()<e);}send(m,t)};" + w.textContent; });
  const bytes = [...fs.readFileSync(path.resolve(stlFile))];
  const r = await page.evaluate(async (bytes) => { const o = window.__ocv, stl = (name) => [{ name, size: 1, buffer: new Uint8Array(bytes).buffer }];
    await o.loadSources(stl('a.stl')); const first = o.parts[0]; const b = o.loadSources(stl('b.stl')); for (let i = 0; i < 40 && !document.getElementById('loading').hidden && o.parts[0] === first; i++) { await new Promise((r) => setTimeout(r, 0)); if (document.getElementById('loading-sub').textContent.startsWith('Reading tri')) { document.getElementById('btn-cancel').click(); break; } }
    const opened = await b; const t = performance.now(); while (!first.edges && performance.now() - t < 6000) await new Promise((r) => setTimeout(r, 50));
    const kept = o.parts[0] === first && !!first.edges; await o.loadSources(stl('c.stl')); const t1 = performance.now(); await o.loadSources(stl('d.stl')); return { opened, kept, wait: Math.round(performance.now() - t1) }; }, bytes);
  check(r.opened !== true && r.kept, `cancelling a second STL keeps the edge lines of the first (${JSON.stringify(r)})`);
  check(r.wait < 1500, `a second STL does not wait for the edges of the first (${r.wait} ms)`);
  // Cancel or another file while a batch is open: the edge worker of an STL that will not be shown is ended, and
  // Cancel works between files that are read in one go (OBJ, PLY, 3MF).
  const batch = await page.evaluate(async (bytes) => { const o = window.__ocv, was = o.loadCount, W = window.Worker; let live = 0;
    window.Worker = function (u) { const w = new W(u), end = w.terminate.bind(w); live++; w.terminate = () => { live--; end(); }; return w; };
    const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', src = (name, t) => ({ name, size: 1, buffer: typeof t === 'string' ? new TextEncoder().encode(t).buffer : new Uint8Array(t).buffer });
    const clickAt = async (label, p) => { const t = performance.now(); while (performance.now() - t < 8000) { if (document.getElementById('loading-text').textContent.includes(label) && !document.getElementById('loading').hidden) { document.getElementById('btn-cancel').click(); break; } await new Promise((r) => setTimeout(r, 0)); } await p; };
    await clickAt('b.obj', o.loadSources([src('a.stl', bytes), src('b.obj', obj), src('c.obj', obj)])); const afterCancel = [o.loadCount - was, live, document.getElementById('loading').hidden].join();
    await clickAt('Building', o.loadSources([src('d.obj', obj)])); const building = [o.loadCount - was, document.getElementById('loading').hidden].join(); window.Worker = W; return `${afterCancel} ${building}`; }, bytes);
  check(batch === '0,0,true 0,true', `Cancel works between files and while the scene is built, and leaves no worker running (${batch})`);
  await ctx.close();
}

// Phones on their side: the start card fits, and nothing is under the notch or the home bar.
for (const [w, h] of [[667, 311], [740, 296], [844, 326], [932, 370]]) {
  const { ctx, page } = await openPage({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
  await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 47, right: 47, bottom: 21, top: 0 } }); await page.waitForTimeout(300);
  const r = await page.evaluate(() => { const v = document.getElementById('viewport').getBoundingClientRect(), box = (q) => document.querySelector(q).getBoundingClientRect(), W = innerWidth, H = innerHeight, bad = [];
    const c = box('#empty .card'); if (c.top < v.top - 0.5 || c.bottom > v.bottom + 0.5) bad.push(`card ${Math.round(c.top - v.top)}..${Math.round(v.bottom - c.bottom)}`);
    for (const q of ['#btn-sidebar', '#btn-about', '#empty-open', '#tools > .tb', '#c']) { const b = box(q); if (b.left < 46.5 || (q !== '#tools > .tb' && b.right > W - 46.5) || b.bottom > H - 20.5) bad.push(`${q} ${Math.round(b.left)}..${Math.round(W - b.right)},${Math.round(H - b.bottom)}`); }
    return bad; });
  if (w > 760) { // little room: the side panel starts closed, the button still opens it, and that is not remembered
    const vis = () => page.evaluate(() => getComputedStyle(document.getElementById('side')).visibility + ' ' + document.getElementById('btn-sidebar').getAttribute('aria-pressed'));
    const a = await vis(); await page.click('#btn-sidebar'); const b = await vis(), saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ocv-settings') || '{}').sidebar); await page.click('#btn-sidebar');
    await page.setViewportSize({ width: 1000, height: 800 }); await page.waitForTimeout(200); const c = await vis();
    check([a, b, saved !== false, c].join() === 'hidden false,visible true,true,visible true', `${w}x${h}: the side panel starts closed on a phone on its side (${[a, b, saved, c]})`);
  }
  await page.setViewportSize({ width: w, height: h }); await load(page, stlFile);
  const cut = await page.evaluate(async () => { // every menu item can be reached, and open panels leave the middle of the view free
    const H = innerHeight - 21, bad = []; document.getElementById('haptics-row').hidden = false;
    for (const d of document.querySelectorAll('details.menu')) {
      d.open = true; const p = d.querySelector('.pop'); p.scrollTop = 1e6; await new Promise((r) => setTimeout(r, 50)); const items = [...p.querySelectorAll('button,select,input')].filter((e) => e.getBoundingClientRect().height), b = items.at(-1).getBoundingClientRect(), q = p.getBoundingClientRect();
      if (q.bottom > H + 0.5 || q.top < 0 || b.bottom > q.bottom + 0.5 || p.scrollWidth > p.clientWidth) bad.push(`menu ${d.querySelector('summary').title} ${Math.round(q.top)}..${Math.round(q.bottom)}`);
      if (innerWidth > 760 && d.querySelector('[data-view]') && p.scrollHeight > p.clientHeight) bad.push('views need scrolling'); d.open = false;
    }
    window.__ocv.setSection(true); window.__ocv.setMeasuring(true); await new Promise((r) => setTimeout(r, 100));
    const v = document.getElementById('viewport').getBoundingClientRect(), mid = (v.left + v.right) / 2;
    for (const i of ['section-panel', 'measure-panel']) { const e = document.getElementById(i), b = e.getBoundingClientRect(); if (b.height < 60 || b.bottom > v.bottom || (b.left < mid && b.right > mid)) bad.push(`${i} ${Math.round(b.left)}..${Math.round(b.right)},${Math.round(b.top)}..${Math.round(b.bottom)}`); }
    window.__ocv.setMeasuring(false); window.__ocv.setSection(false); return bad; });
  check(!cut.length, `${w}x${h}: menus fit or scroll, and Section and Measure leave the model visible ${JSON.stringify(cut)}`);
  check(!r.length, `${w}x${h} with a notch: the start card and buttons are fully visible ${JSON.stringify(r)}`);
  await ctx.close();
}

// Files handed over by the Android app (the page's side of it, with a stand-in for the app).
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((good) => {
    window.__queue = []; window.__reads = [];
    window.OcvAndroid = { takeOpenedFiles: () => { const q = JSON.stringify(window.__queue); window.__queue = []; return q; }, isFullscreen: () => false, setFullscreen() {}, setBarsDark() {}, haptic() {} };
    const real = window.fetch;
    window.fetch = (u, o) => { if (!String(u).startsWith('test:')) return real(u, o); window.__reads.push(u);
      if (u === 'test:slow') return new Promise((res, rej) => { if (o && o.signal) o.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); });
      return Promise.resolve(u === 'test:gone' ? new Response('', { status: 404 }) : new Response(good)); };
  }, fs.readFileSync(ENCLOSURE, 'latin1'));
  await page.goto(url); await page.waitForTimeout(500);
  const hand = (files) => page.evaluate((f) => { document.getElementById('toast').className = ''; window.__reads = []; window.__queue = f; window.__ocvHostEvent('open'); }, files);
  const st = () => page.evaluate(() => ({ open: window.__ocv.loadCount, busy: !document.getElementById('loading').hidden, toast: document.getElementById('toast').className.includes('show') ? document.getElementById('toast').textContent : '', reads: window.__reads.join() }));
  await hand([{ name: 'cloud.stp', url: 'test:slow' }]); await page.waitForTimeout(100);
  const s0 = await st(); await page.evaluate(() => document.getElementById('btn-cancel').click()); await page.waitForTimeout(100); const s1 = await st();
  check(s0.busy && !s1.busy && !s1.toast, `Android: Cancel works while a file is still being fetched (${JSON.stringify(s1)})`);
  await hand([{ name: 'photo.jpg', url: 'test:big' }]); await page.waitForTimeout(200); const s2 = await st();
  check(s2.reads === '' && s2.toast.includes('Unsupported') && !s2.busy, `Android: an unsupported file is refused without reading it (${JSON.stringify(s2)})`);
  await hand([{ name: 'cloud.stp', url: 'test:slow' }]); await page.waitForTimeout(50);
  await hand([{ name: 'gone.stp', url: 'test:gone' }, { name: 'good.stp', url: 'test:good' }]);
  await page.waitForFunction(() => window.__ocv.loadCount === 1 && document.getElementById('loading').hidden, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(100); const s3 = await st();
  check(s3.open === 1 && s3.toast.includes('gone.stp') && !s3.busy, `Android: a newer file takes over, and one unreadable file does not stop the others (${JSON.stringify(s3)})`);
  check(errors.length === 0, `Android hand-over: no page errors ${JSON.stringify(errors)}`);
  await ctx.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll interface checks passed');
process.exit(failures.length ? 1 : 0);
