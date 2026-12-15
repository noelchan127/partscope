Partscope (formerly Offline CAD Viewer) is a fast offline viewer for 3D CAD files. It runs entirely on your own device: files are never uploaded and no internet connection is needed.

**Opens:** STEP / STP, IGES / IGS, BREP, STL, OBJ, PLY and 3MF.

**Features:** model tree with show / hide / isolate, part sizes, standard views, perspective and orthographic, five display styles, section view, point-to-point measuring, volume / mass / centre of mass, enclosed air volume, model and per-part colours, high-resolution screenshots (PNG, JPEG, WebP), full screen, light and dark mode, touch controls.

### Downloads

| File | For |
|---|---|
| **Web version** | No download: [noelchan127.github.io/partscope](https://noelchan127.github.io/partscope/). Works offline after the first visit and can be installed as an app from the browser. |
| `…windows-setup.exe` | Windows 10 / 11 installer. Adds a Start menu entry and opens CAD files by double-click. |
| `…windows-portable.exe` | Windows without installing: run it from anywhere, e.g. a USB stick. Needs Microsoft Edge WebView2, which Windows 10 / 11 normally include. |
| `…android.apk` | Android 7 or later. Install it, then open CAD files from your file manager or "Share" them to the app. |
| `…html` | One file that works in any modern browser on any device, with no installation and no internet. |
| `…android-play.aab` | Android App Bundle for Google Play. Not installable directly. |

The Windows app is not code-signed, so Windows may show "Windows protected your PC" the first time: choose **More info → Run anyway**.

### Changes in v1.1.0
- About section: new link to all my apps at [noelchan127.github.io](https://noelchan127.github.io/)
- **Volume and mass.** Properties now shows volume, surface area, mass and centre of mass for the selected parts (or the whole model). Pick a material from the list or enter your own density. Parts that are not closed solids are flagged, because their volume can't be trusted.
- **Air inside.** New "Air inside…" button under Properties: works out the free volume enclosed by the selected parts, such as an enclosure with its lid and the components inside it, minus the parts themselves. Openings up to a chosen size (cable entries, vents, small gaps) can be treated as closed. Tick **Show the air in 3D** to see the space that was counted, in blue inside the see-through model (it also works with the section view).

### For the next release
- **New name: Partscope.** Offline CAD Viewer is now called Partscope. Nothing else changes: same features, and your settings are kept. On Windows, installing this version replaces the old "Offline CAD Viewer" app automatically. On Android it updates the existing app. The web version has moved to [noelchan127.github.io/partscope](https://noelchan127.github.io/partscope/); the old address forwards there.
- Release workflow: more reliable web-version update on GitHub Pages.
