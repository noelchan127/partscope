# Third-party notices

Partscope is licensed under the GNU GPL v3 or later (see [LICENSE](LICENSE)). It includes the following open-source software. The full licence texts are also shown in each edition's About box.

## All editions (the viewer page)

| Component | Licence | Notes |
|---|---|---|
| [three.js](https://github.com/mrdoob/three.js) | MIT | 3D rendering, loaders for OBJ, PLY and 3MF |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | MIT | Fast picking |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) | LGPL-2.1 | STEP / IGES / BREP import (WebAssembly) |
| [Open CASCADE Technology](https://dev.opencascade.org/) | LGPL-2.1 with Open CASCADE exception | Geometry kernel inside occt-import-js |

LGPL-2.1 components are used under the terms that allow combining them with GPL v3 software. Their source is available from the projects linked above; the build uses the unmodified npm packages listed in `package-lock.json`.

## Windows app

| Component | Licence |
|---|---|
| [Tauri](https://tauri.app/) and its plugins | MIT or Apache-2.0 |
| Other Rust libraries | MIT, Apache-2.0, MPL-2.0, BSD, Unicode, zlib; full list with licence texts in [desktop/THIRD_PARTY_LICENSES.md](desktop/THIRD_PARTY_LICENSES.md) (installed with the app) |

The app uses Microsoft Edge WebView2, which is part of Windows 10 and 11 and is not distributed with this app. If it is missing, the installer downloads it from Microsoft.

## Android app

| Component | Licence |
|---|---|
| [AndroidX](https://developer.android.com/jetpack/androidx) Activity, Core and WebKit libraries | Apache-2.0 |
