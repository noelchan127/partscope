// Smoke test for the Windows app (Tauri / WebView2), and for the HTML file in Chrome as a comparison.
//   node windows.mjs tauri <exe> <model> <out> <label> [--second <model2>]   file passed on the command line (= double-click)
//   node windows.mjs tauri-picker <exe> <model> <out> <label>                starts empty, then opens via the file input
//   node windows.mjs chrome <chrome.exe> <html> <model> <out> <label>
// The app is driven through WebView2's remote debugging port, switched on only for the test via an environment variable.
import { chromium } from 'playwright-core';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mode = args[0];
const second = args.includes('--second') ? path.resolve(args[args.indexOf('--second') + 1]) : null;
const pos = args.filter((a, i) => !(a === '--second' || args[i - 1] === '--second'));
const report = [];
const errors = [];
const t0 = Date.now();
const secs = (from = t0) => ((Date.now() - from) / 1000).toFixed(1) + ' s';
let out, label, ok = false;
const log = (s) => { console.log(`${label}: ${s}`); report.push(`${label}: ${s}`); };
const PORT = 9333;

function watch(page) {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
}
async function waitLoaded(page, timeout = 240000) {
  await page.locator('body.has-model').waitFor({ state: 'attached', timeout });
  await page.locator('#loading').waitFor({ state: 'hidden', timeout });
  await page.waitForTimeout(500);
}
async function shot(page, name) {
  await page.screenshot({ path: `${out}/${name}.png` });
  if (process.env.OCV_LOG_SHOTS) {
    const b = await page.screenshot({ type: 'jpeg', quality: 45 });
    console.log(`SHOT ${name} ${b.toString('base64')}`);
  }
}
async function connect() {
  for (let i = 0; i < 120; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      for (let j = 0; j < 60; j++) {
        const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /tauri\.localhost/.test(p.url()));
        if (page) return { browser, page };
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  let running = '';
  try { running = execSync('tasklist /FI "IMAGENAME eq Partscope.exe" /FO CSV /NH').toString().trim(); } catch { /* ignore */ }
  throw new Error('could not connect to the app window; app process: ' + (running || 'none'));
}

try {
  if (mode === 'tauri' || mode === 'tauri-picker') {
    const [, exe, model] = pos; [out, label] = pos.slice(3);
    fs.mkdirSync(out, { recursive: true });
    // Wait until any app left over from a previous test has fully exited (the app allows only one window).
    for (let i = 0; i < 40; i++) {
      let list = '';
      try { list = execSync(`tasklist /FI "IMAGENAME eq ${path.basename(exe)}" /FO CSV /NH`).toString(); } catch { /* ignore */ }
      if (!list.includes(path.basename(exe))) break;
      try { execSync(`taskkill /F /T /IM "${path.basename(exe)}"`, { stdio: 'ignore' }); } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const env = { ...process.env, OCV_TEST_DEVTOOLS_PORT: String(PORT) };
    spawn(exe, mode === 'tauri' ? [path.resolve(model)] : [], { env, detached: true, stdio: 'ignore' }).unref();
    const { browser, page } = await connect();
    watch(page);
    log(`window ready after ${secs()}`);
    if (mode === 'tauri-picker') {
      await page.waitForFunction(() => /STEP engine loaded/.test(document.getElementById('status-msg').textContent), null, { timeout: 240000 });
      log(`STEP engine ready after ${secs()}`);
      const t1 = Date.now();
      await page.setInputFiles('#file', path.resolve(model), { timeout: 240000 });
      await waitLoaded(page);
      log(`model opened ${secs(t1)} after choosing it`);
    } else {
      await waitLoaded(page);
      log(`model open after ${secs()}`);
    }
    log(`status = ${await page.locator('#status-msg').innerText()}`);
    log(`edition = ${await page.evaluate(() => document.getElementById('edition').textContent)}`);
    log(`title = ${await page.title()}`);
    await shot(page, label);
    // "System" must follow Windows again after Dark was chosen (it used to stay on the last forced theme).
    await page.emulateMedia({ colorScheme: null }); // Playwright otherwise makes every page believe the system is light
    const theme = async (t) => { await page.evaluate((t) => document.querySelector(`[data-theme-opt=${t}]`).click(), t); await page.waitForTimeout(1500); return page.evaluate(() => document.documentElement.dataset.theme + (matchMedia('(prefers-color-scheme: dark)').matches ? '/dark' : '/light')); };
    const sys0 = await theme('system'), dark = await theme('dark'), sys1 = await theme('system');
    log(`theme: system ${sys0}, dark ${dark}, system again ${sys1}`);
    if (sys0 !== sys1) throw new Error('choosing System after Dark does not follow Windows again');
    if (second) {
      const t2 = Date.now();
      spawn(exe, [second], { detached: true, stdio: 'ignore' }).unref();
      const name = path.basename(second);
      await page.waitForFunction((n) => document.getElementById('status-file').textContent.includes(n), name, { timeout: 120000 });
      await page.locator('#loading').waitFor({ state: 'hidden', timeout: 120000 });
      log(`second file (${name}) opened in the same window after ${secs(t2)}`);
      await shot(page, label + '-second');
    }
    ok = true;
    await browser.close().catch(() => {});
    try { execSync(`taskkill /F /T /IM "${path.basename(exe)}"`, { stdio: 'ignore' }); } catch { /* already gone */ }
  } else if (mode === 'chrome') {
    const [, chromeExe, html, model] = pos; [out, label] = pos.slice(4);
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch({ executablePath: chromeExe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    watch(page);
    await page.goto('file:///' + path.resolve(html).replace(/\\/g, '/'));
    await page.waitForFunction(() => /STEP engine loaded/.test(document.getElementById('status-msg').textContent), null, { timeout: 240000 });
    log(`STEP engine ready after ${secs()}`);
    const t1 = Date.now();
    await page.setInputFiles('#file', path.resolve(model), { timeout: 240000 });
    await waitLoaded(page);
    log(`model opened ${secs(t1)} after choosing it`);
    log(`status = ${await page.locator('#status-msg').innerText()}`);
    await shot(page, label);
    ok = true;
    await browser.close();
  }
} catch (e) {
  log(`FAILED ${String(e.message).split('\n')[0]}`);
}
log(`page errors = ${JSON.stringify(errors)}`);
fs.mkdirSync(out, { recursive: true });
fs.appendFileSync(`${out}/report.md`, report.map((l) => `- ${l}`).join('\n') + '\n');
process.exit(ok ? 0 : 1);
