# Partscope

A fast offline viewer for 3D CAD files that runs entirely on your own device. Files are never uploaded and no internet connection is needed.

<sub>Formerly Offline CAD Viewer (up to v1.1.0).</sub>

**[Open the web version](https://noelchan127.github.io/partscope/)** · **[Download for Windows, Android or as a single HTML file](../../releases/latest)**

![Partscope showing a STEP assembly with its parts list and the selected part's volume, mass and size](docs/screenshots/desktop-light.png)

| Section view (dark mode) | Measuring in hidden-line view | On a phone |
|---|---|---|
| ![Section view through a STEP flange in dark mode](docs/screenshots/desktop-dark-section.png) | ![Measuring the 88 mm flange diameter in an orthographic hidden-line view](docs/screenshots/measure-hidden-line.png) | ![The viewer on an Android phone in dark mode](docs/screenshots/phone-dark.png) |

**Air inside:** the free volume enclosed by an enclosure and the parts inside it, with the counted space shown in blue

![Air inside: 386.5 cm³ of enclosed air in a test enclosure, shown in blue inside the see-through model](docs/screenshots/air-inside.png)

<sub>Sample models from the CAx Implementor Forum test suite, via the occt-import-js test files. The enclosure is the viewer's own test model.</sub>

## Opens

| Format | Extensions | Notes |
|---|---|---|
| STEP | `.step`, `.stp` | Assembly tree, part names and colours (also of single faces) kept; shown in millimetres |
| IGES | `.iges`, `.igs` | |
| OpenCASCADE BREP | `.brep` | |
| STL | `.stl` | Binary and ASCII. The format has no units; millimetres are assumed |
| 3MF | `.3mf` | Units and colours kept, pictures on surfaces are not shown; shown in millimetres |
| OBJ, PLY | `.obj`, `.ply` | No units in the format; millimetres are assumed |

STEP, IGES and BREP files are read with [Open CASCADE Technology](https://dev.opencascade.org/) (through [occt-import-js](https://github.com/kovacsv/occt-import-js)), the geometry kernel FreeCAD also uses.

## Features

- Model tree: show, hide, isolate and select parts; size and centre of any selection; the side panel can be widened for long part names
- Rotation without limits (over the top and underneath) in two styles: Turntable, which keeps the model upright, or Free, which tilts it any way; standard views, clickable axis gizmo, perspective and orthographic
- Display styles: shaded with edges, shaded, hidden line, X-ray, edges only (real CAD face edges for STEP)
- Section view along X, Y or Z, with a solid cut face, an outline around each part, and measuring on the cut
- Point-to-point measuring with vertex snapping and ΔX / ΔY / ΔZ
- Volume, surface area, mass (pick a material or enter a density) and centre of mass for the selected parts or the whole model, with a warning when a part is not a closed solid
- Air inside: the free volume enclosed by the selected parts (an enclosure and everything inside it), with an option to treat small openings such as cable entries as closed, and a 3D view of the space that was counted
- Model colour, or colour selected parts
- Screenshots up to 8K as PNG, JPEG or WebP, with theme, white or transparent background
- Full screen, light and dark mode, keyboard shortcuts, touch controls on phones and tablets

## Editions

| Edition | Get it | Notes |
|---|---|---|
| Web | [noelchan127.github.io/partscope](https://noelchan127.github.io/partscope/) | Works offline after the first visit; can be installed as an app from Chrome or Edge |
| Windows installer | `…windows-setup.exe` from [Releases](../../releases/latest) | Windows 10 / 11. Start menu entry; opens CAD files by double-click |
| Windows portable | `…windows-portable.exe` from [Releases](../../releases/latest) | Runs without installing. Needs Microsoft Edge WebView2, included with Windows 10 / 11 |
| Android | `…android.apk` from [Releases](../../releases/latest) | Android 7 or later. Opens CAD files from file managers ("Open with") and "Share" |
| Single HTML file | `…html` from [Releases](../../releases/latest) | One file to keep; open it in any modern browser on any device |

The Windows app is not code-signed, so Windows SmartScreen may warn the first time: choose **More info → Run anyway**.

## Privacy

The viewer makes no network connections. The web pages enforce this with a Content Security Policy, the Windows app uses the same policy, and the Android app has no internet permission. The web version's service worker only stores the app itself so it can start offline.

## Building

GitHub Actions builds every edition on each push to `main` (`.github/workflows/build.yml`); the files are attached to the workflow run. Running the **Build** workflow manually with *release* ticked and the version from `package.json` publishes a GitHub release and updates the web version.

| Folder | What | Build |
|---|---|---|
| `src/`, `build.mjs`, `web/` | The viewer | `npm ci && npm run build` → `dist/` (single HTML file, `pages/` web version, `tauri/` page for the Windows app) |
| `desktop/` | Windows app ([Tauri](https://tauri.app/)) | `cd desktop && npm ci && npx tauri build --bundles nsis` (after the web build) |
| `android/` | Android app (WebView) | Copy the single HTML file to `android/app/src/main/assets/index.html`, then `./gradlew assembleRelease bundleRelease` in `android/` |
| `tests/smoke/` | Install-and-open tests for the Windows and Android apps | Run by the workflow on request |

The version number lives only in `package.json`; the Windows and Android builds take it from there.

## Licence

Copyright © 2026 Noel Chan. Released under the [GNU General Public License v3.0](LICENSE) or later.

Third-party components and their licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
