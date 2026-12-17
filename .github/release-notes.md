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

### Changes in v1.1.1
- **New name: Partscope.** Offline CAD Viewer is now called Partscope. Nothing else changes: same features, and your settings are kept. On Windows, installing this version replaces the old "Offline CAD Viewer" app automatically. On Android it updates the existing app. The web version has moved to [noelchan127.github.io/partscope](https://noelchan127.github.io/partscope/); the old address forwards there.
- Release workflow: more reliable web-version update on GitHub Pages.

### For the next release
- Web version: updates reliably even if you had it open in the last few minutes before a new version came out (it could keep showing the previous version).
- **Free rotation.** You can now keep rotating a model over the top or underneath, with no stop at the top or bottom view. Sideways drags still turn the model about its up axis, so it never tilts sideways on its own. Any standard view (or the axis gizmo) turns it upright again.
- **Rotation style** (Settings → Rotation): **Turntable** (default) keeps the model upright and spins it about its up axis; **Free** tilts it any way you drag, like a trackball. Switching back to Turntable straightens the view.
- **Wider side panel.** Drag the right edge of the side panel to make it wider for long part names (double-click the edge to reset). The width is remembered. The model no longer flickers while the panel or window is resized.
- Smoother and faster: the 3D view is drawn once per frame while the window or side panel is resized (it could be drawn two or three times), hiding, showing or colouring parts only rebuilds the parts concerned, and clicks on empty space or a part respond faster.
- Moving the window to a screen with different display scaling keeps the 3D view sharp.
- Fixed: switching between Persp and Ortho while the view was still moving could leave the model very small.
- Fixed: dragging sideways from the Top or Bottom view could make the model twitch back and forth.
- Fixed: grabbing the model while it was still turning to a standard view could leave it tilted sideways.
- Fixed: the side panel's resize edge could get in the way of its scroll bar. It is also easier to grab on touch screens and works with the arrow keys.
