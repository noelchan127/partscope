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

### Changes in v1.3.0
- **3MF files open at the right size.** The unit stated in the file (inch, centimetre, metre, …) is now used. Before, it was ignored, so sizes, volume and mass were wrong unless the file was in millimetres.
- **Colours of single faces are shown** (STEP, IGES, 3MF). Before, only one colour per part was shown, and one coloured face could paint the whole part.
- 3MF: an object with several colours is one part again, so its volume, mass and section are right. Colour groups are shown, objects without a colour (or with a picture on them, which is not shown) use the model colour instead of white, and flat faces are no longer shaded like pillows (also in PLY files).
- 3MF packages made of several files (as Bambu Studio and OrcaSlicer can make) no longer show one part in place of another, and each file's own unit is used.
- 3MF files whose contents are stored under unusual names or folders open, and triangles with a different colour at each corner show the blend.
- Phones on their side: the side panel starts closed so the model gets the whole screen (the panel button opens it), Section and Measure sit at the sides instead of over the model, all menu entries can be reached, the start card fits, and nothing is hidden behind the camera notch.
- Phones and narrow windows: the 3D view ends above the bottom toolbar. Before, part of the model could hide behind it, and Fit was a little off centre.
- Windows: with the theme on System, the app follows Windows when it changes between light and dark, and after choosing Dark and then System. The window also stays responsive while a large file or one on a slow network drive is read.
- Big assemblies: selecting, hiding and showing parts is faster (about 0.2 s less per click with 5,000 parts).
- STL: a second file no longer waits for the edge lines of the first, and cancelling it no longer loses them.
- Opening files shows the progress box, with Cancel, while they are being read. Cancel also works between files when several are opened together.
- Smaller fixes: a WebP screenshot in Safari gets the right file ending (Safari makes a PNG), "Drop to open" no longer appears when dragging text, and holding down a shortcut key no longer switches it on and off.
- Section view and Measure can be used together: their panels are now one below the other. Before, the Measure panel covered the section controls.
- The axis letters in the corner are clear white again, without heavy dark outlines.
- Air inside: selecting other parts while it was being worked out could show the result under the wrong parts.
- Phones: the display style name is centred in its box. Touch screens no longer show mouse tips in the status bar.
- Android and Windows: Cancel works while a file opened from another app is still being read (e.g. from cloud storage), and one unreadable file no longer stops the others from opening.
- Escape closes an open menu, and shortcuts no longer change the view or hide parts behind the progress box.
- Fixed: if a high-resolution screenshot failed, for example because memory ran out, the view could stay changed.
- Greyed-out buttons can no longer be reached with the keyboard before a file is open.
- Android: a malformed "Share" from another app can no longer close the app.
- 3D engine: three.js 0.187.0 → 0.188.0.
- Windows app: Tauri 2.13.0 → 2.13.1.
- Android libraries: AndroidX Core 1.16.0 → 1.20.0.
- Build tools: Gradle 8.14.3 → 9.9.4, Android Gradle Plugin 8.13.2 → 9.5.3.
