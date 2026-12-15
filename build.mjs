// Builds the viewer into self-contained HTML files.
//   dist/partscope-v<version>.html  single file to download and open in any browser (also used by the Android app)
//   dist/pages/                              web version for GitHub Pages (installable, works offline via a service worker)
//   dist/tauri/index.html                    page for the Windows app (its security policy is set in desktop/tauri.conf.json)
import { build, transform } from 'esbuild';
import fs from 'node:fs';
import zlib from 'node:zlib';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const VERSION = pkg.version;
const nm = (p) => fs.readFileSync('node_modules/' + p, 'utf8');
const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const min = async (code) => (await transform(code, { minify: true, target: 'es2020', legalComments: 'none' })).code;

// No network access: everything the page needs is inline; 'self' only lets the Android app hand over opened files.
const CSP_BASE = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const CSP = {
  file: `${CSP_BASE}; worker-src blob:; img-src data: blob:; connect-src 'self' blob: data:`,
  pages: `${CSP_BASE}; worker-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' blob: data:; manifest-src 'self'`,
};

const app = await build({
  entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', write: false,
  target: ['chrome100', 'firefox110', 'safari16'], define: { __APP_VERSION__: JSON.stringify(VERSION) }, legalComments: 'none',
});
const edges = fs.readFileSync('src/edges.js', 'utf8');
const wOcct = await min(nm('occt-import-js/dist/occt-import-js.js') + '\n' + edges + '\n' + fs.readFileSync('src/occt-worker.js', 'utf8'));
const wGeo = await min(edges + '\n' + fs.readFileSync('src/geo-worker.js', 'utf8'));
const wasmGz = zlib.gzipSync(fs.readFileSync('node_modules/occt-import-js/dist/occt-import-js.wasm'), { level: 9 });
const ver = (p) => JSON.parse(nm(p + '/package.json')).version;

const common = {
  __VERSION__: VERSION,
  __GPL3__: html(fs.readFileSync('LICENSE', 'utf8')),
  __THREE_VER__: ver('three'), __THREE_LIC__: html(nm('three/LICENSE')),
  __BVH_VER__: ver('three-mesh-bvh'), __BVH_LIC__: html(nm('three-mesh-bvh/LICENSE')),
  __OCCTJS_VER__: ver('occt-import-js'), __OCCTJS_LIC__: html(nm('occt-import-js/dist/license.occt-import-js.txt')),
  __OCCT_LIC__: html(nm('occt-import-js/dist/license.occt.txt')),
  __APACHE_LIC__: html(fs.readFileSync('web/LICENSE-Apache-2.0.txt', 'utf8')),
  // Large payloads last, so no placeholder inside them is ever replaced.
  __W_OCCT__: safeScript(wOcct), __W_GEO__: safeScript(wGeo),
  __WASM__: wasmGz.toString('base64'),
  __APP__: safeScript(app.outputFiles[0].text),
};
const template = fs.readFileSync('src/index.html', 'utf8');
// The Windows app also lists the licences of its Rust components (desktop/THIRD_PARTY_LICENSES.md, made with cargo-about).
const rustLicences = fs.existsSync('desktop/THIRD_PARTY_LICENSES.md')
  ? `      <details class="lic"><summary>Tauri and other Rust libraries (Windows app)</summary><pre>${html(fs.readFileSync('desktop/THIRD_PARTY_LICENSES.md', 'utf8')).replace(/&amp;quot;/g, '&quot;')}</pre></details>` : '';
function render(csp, headExtra, extraLicences = '') {
  // Function replacers: inserted text may contain "$" sequences, which a plain replacement string would interpret.
  let out = template.replace('__CSP_META__', () => (csp ? `<meta http-equiv="Content-Security-Policy" content="${csp}">` : ''))
    .replace('__HEAD_EXTRA__', () => headExtra || '').replace('__EXTRA_LICENSES__', () => extraLicences);
  for (const [k, v] of Object.entries(common)) out = out.split(k).join(v);
  return out;
}

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/pages', { recursive: true });
fs.mkdirSync('dist/tauri', { recursive: true });

const single = render(CSP.file);
fs.writeFileSync(`dist/partscope-v${VERSION}.html`, single);
fs.writeFileSync('dist/tauri/index.html', render(null, '', rustLicences));
fs.writeFileSync('dist/pages/index.html', render(CSP.pages,
  '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icon-192.png">\n<meta name="mobile-web-app-capable" content="yes">'));
fs.writeFileSync('dist/pages/sw.js', fs.readFileSync('web/sw.js', 'utf8').split('__VERSION__').join(VERSION));
for (const f of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) fs.copyFileSync('web/' + f, 'dist/pages/' + f);
fs.writeFileSync('dist/pages/.nojekyll', '');

console.log(`v${VERSION}: ${(single.length / 1048576).toFixed(2)} MB per page | app ${(app.outputFiles[0].text.length / 1024).toFixed(0)} KB | engine ${(wasmGz.length / 1048576).toFixed(2)} MB`);
