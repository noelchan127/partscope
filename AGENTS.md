# Partscope: notes for AI agents

Read this first, whichever AI tool you are (Claude, Codex, Gemini, etc.). `CLAUDE.md` and `GEMINI.md` only point here. Keep it up to date when how the repo is built, tested or released changes. `README.md` is for people. This file is written to be safe in a public repo: keep it technical.

## Working with the owner
- The owner reviews results, not code. Make the changes, test them, push them and report back in plain language; don't ask him to run commands, edit files, merge or tag.
- Several AIs may work on this repo and review each other. Keep commits small and clearly described.
- Commit as `Noel Chan <noelchan127@users.noreply.github.com>`, plus any attribution trailer your tool requires.
- Before pushing, fetch `main` and build on top of it; never force-push over commits you have not seen.

## What it is
- Partscope (called Offline CAD Viewer up to v1.1.0; repo renamed from `offline-cad-viewer`): a fast, fully offline viewer for 3D CAD files (STEP/STP, IGES, BREP, STL, OBJ, PLY, 3MF), with dark/light mode and an About section.
- Editions from one source: a single HTML file, a web version on GitHub Pages, a Windows app (installer and portable exe) and an Android app (APK, plus an AAB for Google Play).
- It must work with no internet connection; files never leave the device. Nothing may make network requests.

## Layout
| Path | What it is |
|---|---|
| `src/` | **The viewer.** `index.html` (template with `__PLACEHOLDERS__` filled by `build.mjs`), `main.js` (three.js app), `occt-worker.js` (STEP/IGES/BREP via occt-import-js; gets the gzipped wasm as base64), `geo-worker.js` (STL parsing, edges), `edges.js` (typed-array edge extraction), `massprops.js` (volume / area / centre of mass and closed-solid check per part, cached on `part.mp`; enclosed-air volume by exact ray intervals plus a voxel inside/outside flood fill with optional morphological closing to seal openings). |
| `build.mjs` | `npm ci && npm run build` writes `dist/partscope-v<version>.html` (single file; also goes into the Android app), `dist/pages/` (web version: page + `sw.js` + manifest + icons) and `dist/tauri/index.html` (page for the Windows app, no CSP meta tag). |
| `web/` | Service worker, web manifest, icons and the Apache-2.0 text used by the build. |
| `desktop/` | Windows app (Tauri v2, Edge WebView2). `src/main.rs` commands used by the page: `take_opened_files`, `read_opened_file`, `save_file` (raw body + `x-file-name` header), `set_fullscreen`, `set_theme`, `open_url`. CSP lives in `tauri.conf.json`. `THIRD_PARTY_LICENSES.md` is generated with `cargo about generate about.hbs -o THIRD_PARTY_LICENSES.md`; regenerate it when Rust dependencies change. |
| `android/` | Android WebView app. Page served by `WebViewAssetLoader` at `https://appassets.androidplatform.net/assets/index.html`; bridge object `window.OcvAndroid`; files from other apps served under `/opened/<id>`. No INTERNET permission. targetSdk must meet Google Play's current requirement. |
| `tests/ui/check.mjs` | Interface regression check run on every build (toolbar fits at desktop/phone widths, menus clickable, picking incl. Edges-only mode, measuring, volume and air-inside on `tests/ui/fixtures/enclosure-test.step` against exact values, rotation over the poles and both rotation styles, side panel resizing (mouse, keyboard, window squeeze), one render per frame and no blank frame on resize, display-scaling changes, screenshots, no page errors, no network). Add a check here when fixing a UI bug. After a view change, wait with `settle()` (polls `__ocv.animating`) rather than a fixed delay: CI draws few frames per second. |
| `tests/ui/web-update.mjs` | Web version update check run on every build: serves the pages with 10-minute browser caching like GitHub Pages, publishes a previous version, then the build, and checks one reload shows the new version (also with a stale old `ocv-` cache present). |
| `tests/smoke/` | App smoke tests (Windows app via WebView2's debugging port, Android emulator), run in CI on request. |
| `package.json` | **The only version number**; the version shows in the app and the file names, and every edition takes it from here (Tauri via `"version": "../package.json"`, Gradle reads it, the workflow syncs `desktop/Cargo.toml`). |
| `.github/workflows/build.yml` | Builds every edition on each push to `main`; files are attached to the run. Also runs smoke tests and releases on request. |

## Making a change
1. Edit `src/` (or `desktop/`, `android/` for edition-specific changes). Host detection in `main.js`: `window.__TAURI__` (Windows), `window.OcvAndroid` (Android), otherwise web. Keep all of them working when changing file open/save, full screen or theme code.
2. `npm ci && npm run build`, then `node tests/ui/check.mjs <chrome> dist/partscope-v<version>.html <step> <stl>` (sample models: `bash tests/smoke/get-models.sh models`).
3. For changes that affect the Windows or Android apps, run the **Build** workflow by hand with `smoke_test` ticked (or put `[smoke-test]` in the commit message; add `[smoke-debug]` to print screenshots into the logs).
4. **Don't change the version** for ordinary changes. Note them in `.github/release-notes.md` for the next release.
5. Push to `main`.

## Releasing (only when the owner explicitly says so)
- Set the version in `package.json` (and `package-lock.json`), update `.github/release-notes.md`, push to `main`.
- Run the **Build** workflow by hand with `release` ticked and `version` matching `package.json`, e.g. `gh api -X POST repos/noelchan127/partscope/actions/workflows/build.yml/dispatches -f ref=main -f inputs[release]=true -f inputs[version]=1.0.0`. Ordinary pushes never release.
- The workflow creates the tag and the release (HTML, Windows setup + portable, APK, AAB) and, when the repo is public, deploys the web version to GitHub Pages.
- Agent sessions can't push tags or use the releases API; the workflow does both.
- If only the Pages job fails, re-run failed jobs on the same run (`gh api -X POST repos/noelchan127/partscope/actions/runs/<id>/rerun-failed-jobs`); the release itself is already published.
- Check the run succeeded and the release has all editions, then tell the owner.
- After a release, `.github/release-notes.md` keeps the general description and download table; add a short "Changes" list there for the next version (heading `### For the next release`, renamed to `### Changes in v<version>` when releasing).

## Gotchas
- Old name kept on purpose in identifiers users never see: Android `applicationId` / Java package `io.github.noelchan127.offlinecadviewer`, Tauri `identifier` (Windows app data folder, so settings survive), `localStorage` key `ocv-settings` (same origin as the old web address, so settings survive), `window.OcvAndroid`, `window.__ocv`, `OCV_*` test variables. Don't rename them. `desktop/installer-hooks.nsh` removes an installed "Offline CAD Viewer" before installing; the Windows smoke test installs v1.1.0 first to check this.
- Web service worker (`web/sw.js`): installs with `cache: 'reload'` (Pages lets browsers keep pages 10 minutes, which once made a new version store the old page) and answers only from its own cache (the origin is shared with other apps and with the old `ocv-` caches). `tests/ui/web-update.mjs` covers both.
- Use `gh api` (REST) rather than GraphQL `gh` commands, which may be blocked in agent sessions.
- Android release signing uses repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; never print or commit them. Without them, test builds use a debug key and release runs fail on purpose.
- The Android package name `io.github.noelchan127.offlinecadviewer` and the release key's certificate are registered for Android developer verification (Android Developer Console). Never change `applicationId` or the release signing key: installs and updates on certified devices depend on both.
- `main` is protected by a ruleset (no force pushes, no deletion). Secret scanning with push protection is on, so commits containing credentials are rejected.
- Offline: keep every asset inline; no CDNs, remote fonts or network requests. The CSPs in `build.mjs` and `desktop/tauri.conf.json` must stay network-free.
- Volume, mass and air-inside work on the displayed mesh in model units (mm). Curved surfaces read slightly low (about 0.1–0.3 % at Normal STEP detail). Air rays use stratified jitter so grid-aligned faces don't bias the result; keep it. Each air stretch between two material intervals is classified as a whole (per-column prefix counts), which keeps it fast and makes walls thinner than a voxel work; the calculation yields every ~40 ms so Cancel works. The 3D air preview (`airMesh`) draws the enclosed voxels' surface (faces merged into runs; the grid is halved until under 1.5 M faces) with `airMat`, which is in `allModelMaterials()` so the section plane clips it; it shows X-ray through `displayOverride` (never saved to settings) and restores the saved style; the face limit is 400 k on phones. Mesh coordinates are Float32, so models far from the origin lose precision before any maths. The enclosure fixture's exact answers: parts 141 540 mm³, air 386 460 mm³.
- Rotation: `FreeOrbitControls` in `main.js` subclasses OrbitControls and overrides `_rotateLeft` / `_rotateUp` so there is no polar limit (the camera goes over the poles). Sideways turns are about the model up axis (reversed when upside down, decided with a ±0.2 margin and reset per drag, because Top/Bottom sit at the threshold), so the view never rolls; a drag or zoom that cuts a view animation short calls `levelCamera()` to remove the roll the slerp had reached. `settings.rotation === 'free'` (Settings → Rotation) turns sideways drags about the screen's vertical axis instead (trackball: rolls allowed, no levelling); switching back to `'turntable'` animates to `levelUp()`; `camera.up` is kept equal to the screen's up and changes during use. Anything that rebuilds the controls or switches camera must carry `camera.up` over (see `setProjection`). View animations slerp the whole camera quaternion; a given view direction (standard view, gizmo, new model) resets up to `upVector()`, fit without a direction keeps the current up.
- Rendering is on demand (`requestRender` → one `frame`). `frame()` first applies any viewport or display-scaling change (`applySize`), and a resize draws at once (`resize` → `frame`) and drops the queued frame, so the canvas is never shown cleared and is drawn once per frame; `captureImage` sets `capturing` (live frames are skipped) and restores with `resize(true)`. Sizes come from the ResizeObserver; the window `resize` event and a resolution media query only handle display-scaling changes. A jump (`startAnim` without animation) cancels a running animation. Switching projection finishes a running view animation first.
- `rebuildBatches()` keeps a batch mesh (geometry and BVH) when its part list is unchanged (swapping the material if only the colour changed), so hiding, showing or recolouring rebuilds only the affected groups; edge lines are rebuilt only when the visible parts change.
- Side panel width: `settings.sideWidth` → CSS variable `--side-w` on `body`, dragged with `#side-grip`, which sits at the left edge of `#viewport` so it never covers the panel's scrollbars (desktop layout only; the phone drawer keeps its own width; 16 px wide for touch pointers; arrow keys and Home work on it).
- Picking uses three-mesh-bvh with `indirect: true` so triangle order (and the triangle → part map) is preserved. Don't remove it.
- GitHub's CI machines have no GPU and are slow; timings from smoke tests are not representative.
- Toolbar: `#top` must not clip vertically (drop-down menus hang below it). It uses `overflow-x: clip`; `fitToolbar()` in `main.js` steps through classes `t1`–`t4` until it fits. Labels marked `.lbl.lo` hide first.
