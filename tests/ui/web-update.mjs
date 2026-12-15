// Web version update check: a visitor who had the page open shortly before a new version is published must get
// the new version after one reload, never a copy of the old page.
//   node tests/ui/web-update.mjs <chrome> <dist/pages folder>
// Serves the pages like GitHub Pages does (browsers may keep files for 10 minutes), publishes a fake "previous"
// version, visits it, publishes the real build, and checks what the page shows. An old Offline CAD Viewer cache
// ('ocv-') holding a stale copy of the page is also planted, because the site's origin is shared.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [chromePath, pagesDir] = process.argv.slice(2);
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

// "previous" = the same build with a different title and cache name; "current" = the build as is.
const read = (f) => fs.readFileSync(path.join(pagesDir, f));
const files = {};
for (const f of fs.readdirSync(pagesDir)) files[f] = read(f);
const prev = { ...files,
  'index.html': Buffer.from(files['index.html'].toString().replace(/<title>[^<]*<\/title>/, '<title>PREVIOUS VERSION</title>')),
  'sw.js': Buffer.from(files['sw.js'].toString().replace(/const CACHE = '([^']*)'/, "const CACHE = '$1-previous'")) };
let site = prev;
const types = { html: 'text/html', js: 'text/javascript', webmanifest: 'application/manifest+json', png: 'image/png' };
const server = http.createServer((req, res) => {
  let f = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/app\//, '');
  if (f === '' || f === '/app') f = 'index.html';
  const body = site[f];
  if (!body) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': types[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}/app/`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-web-update-'));
const ctx = await chromium.launchPersistentContext(profile, { executablePath: chromePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = ctx.pages()[0] || await ctx.newPage();
try {
  await page.goto(base);
  await page.evaluate(async (u) => {
    await navigator.serviceWorker.ready;
    // a stale copy in an Offline CAD Viewer cache, as browsers that used the old web version may have
    const old = await caches.open('ocv-1.1.0');
    await old.put(u, new Response('<!DOCTYPE html><title>OLD OCV COPY</title>', { headers: { 'Content-Type': 'text/html' } }));
  }, base);
  await page.reload(); await page.waitForTimeout(800);
  check((await page.title()) === 'PREVIOUS VERSION', `previous version installed (${await page.title()})`);

  site = files; // new version published within the 10 minutes the browser may keep the old page
  await page.reload(); // the browser checks sw.js and installs the new version in the background
  // wait until the new service worker has installed and taken over (its cache name has no '-previous')
  let installed = false;
  for (let i = 0; i < 60 && !installed; i++) {
    installed = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration();
      return !!(r && r.active && !r.installing && !r.waiting && (await caches.keys()).some((k) => k.startsWith('partscope-') && !k.endsWith('-previous'))); });
    if (!installed) await page.waitForTimeout(500);
  }
  check(installed, 'new version installed in the background');
  await page.waitForTimeout(500);
  await page.reload(); await page.waitForTimeout(800);
  const title = await page.title();
  check(/^Partscope v/.test(title), `after one reload the page is the new version (${title})`);
  const keys = await page.evaluate(() => caches.keys());
  check(!keys.some((k) => k.startsWith('ocv-') || k.endsWith('-previous')), `older copies removed (${keys.join(', ')})`);
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
console.log(failures.length ? `\n${failures.length} web update check(s) failed` : '\nWeb update checks passed');
process.exit(failures.length ? 1 : 0);
