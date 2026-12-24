Partscope (formerly Offline CAD Viewer) is a fast offline viewer for 3D CAD files. It runs entirely on your own device: files are never uploaded and no internet connection is needed.

**Opens:** STEP / STP, IGES / IGS, BREP, STL, OBJ, PLY and 3MF.

**Features:** model tree with show / hide / isolate in a resizable side panel, part sizes, rotation without limits (Turntable or Free), standard views, perspective and orthographic, five display styles, section view with a solid cut face, point-to-point measuring (also on the cut), volume / mass / centre of mass, enclosed air volume, model and per-part colours, high-resolution screenshots (PNG, JPEG, WebP), full screen, light and dark mode, touch controls.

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

### For the next release
- Section view and Measure can be used together: their panels are now one below the other. Before, the Measure panel covered the section controls.
- The axis letters in the corner are clear white again, without heavy dark outlines.
- Air inside: selecting other parts while it was being worked out could show the result under the wrong parts.
- Phones: the display style name is centred in its box.
- Android and Windows: Cancel works while a file opened from another app is still being read (e.g. from cloud storage), and one unreadable file no longer stops the others from opening.
- Escape closes an open menu, and shortcuts no longer change the view or hide parts behind the progress box.
- Fixed: if a high-resolution screenshot failed, for example because memory ran out, the view could stay changed.
- Greyed-out buttons can no longer be reached with the keyboard before a file is open.
- Android: a malformed "Share" from another app can no longer close the app.
- 3D engine: three.js 0.187.0 → 0.188.0.
- Windows app: Tauri 2.13.0 → 2.13.1.
- Android libraries: AndroidX Core 1.16.0 → 1.20.0.
- Build tools: Gradle 8.14.3 → 9.9.4, Android Gradle Plugin 8.13.2 → 9.5.3.
