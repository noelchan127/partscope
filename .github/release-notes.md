Partscope (formerly Offline CAD Viewer) is a fast offline viewer for 3D CAD files. It runs entirely on your own device: files are never uploaded and no internet connection is needed.

**Opens:** STEP / STP, IGES / IGS, BREP, STL, OBJ, PLY and 3MF.

**Features:** model tree with show / hide / isolate in a resizable side panel, part sizes, rotation without limits (Turntable or Free), standard views, perspective and orthographic, five display styles, section view, point-to-point measuring, volume / mass / centre of mass, enclosed air volume, model and per-part colours, high-resolution screenshots (PNG, JPEG, WebP), full screen, light and dark mode, touch controls.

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

### Changes in v1.1.2
- Web version: updates reliably even if you had it open in the last few minutes before a new version came out (it could keep showing the previous version).
- **Rotate without limits, in two styles.** Models now rotate over the top and underneath with no stop at the top or bottom view. Choose how in Settings → Rotation: **Turntable** (default) keeps the model upright and spins it about its up axis; **Free** tilts it any way you drag, like a trackball. Switching back to Turntable straightens the view, and any standard view (or the axis gizmo) turns the model upright again.
- **Wider side panel.** Drag the right edge of the side panel to make it wider for long part names (double-click the edge to reset). The width is remembered. The model no longer flickers while the panel or window is resized.
- Smoother and faster: the 3D view is drawn once per frame while the window or side panel is resized (it could be drawn two or three times), hiding, showing or colouring parts only rebuilds the parts concerned, and clicks on empty space or a part respond faster.
- Moving the window to a screen with different display scaling keeps the 3D view sharp.
- Fixed: switching between Persp and Ortho while the view was still moving could leave the model very small.
- Fixed: dragging sideways from the Top or Bottom view could make the model twitch back and forth.
- Fixed: grabbing the model while it was still turning to a standard view could leave it tilted sideways.
- Fixed: the side panel's resize edge could get in the way of its scroll bar. It is also easier to grab on touch screens and works with the arrow keys.

### For the next release
- **Section view redone.** The cut is now a true flat face with a line around each part. Before, the inside walls behind the cut were coloured instead, which flickered or left grey patches where parts touch each other. The cut also shows in X-ray (see-through, also together with the 3D view of the air inside) and as an outline in Edges only.
- **Measuring and selecting work on the cut face.** Points land on the cut and snap to its corners. Before, clicks went through the cut to a wall behind it, so distances measured on a section could be wrong.
- Changing the STEP detail keeps hidden parts, part colours, the selection and the section position.
- Android: if a very large model uses up the phone's memory, the viewer restarts with a message instead of the app closing, and files chosen meanwhile still open.
- Fixed: the model could turn dark, or the view stay empty, after the graphics driver restarted or a phone app came back from the background.
- Fixed: mirrored copies in 3MF files were inside out (lit wrongly).
- Fixed: PLY files without any faces that can be shown (point clouds, or only faces with 5 or more sides) were drawn as random triangles; there is now a message.
- Fixed: nothing happened when a file could not be read (moved, deleted or too large); there is now a message.
- Fixed: opening a second file while a damaged one was still loading could hide the progress box.
- Fixed: in Ortho, zoomed in on a small part, clicks could miss what is on screen and pick something behind it.
- Fixed: cancelling a STEP detail change left the setting on the new detail while the model still had the old one. Changing it twice quickly no longer waits for the first one.
- Fixed: opening a file while the air inside was being calculated could hide the progress box.
