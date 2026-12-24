#!/bin/bash
# Smoke test for the Android app on an emulator: install, launch, open a STEP file via "Open with", screenshot.
set -u
APK="$1"; MODEL="$2"; OUT="$3"
PKG=io.github.noelchan127.offlinecadviewer
mkdir -p "$OUT"
R="$OUT/report.md"
echo "- device: $(adb shell getprop ro.build.version.release) / API $(adb shell getprop ro.build.version.sdk), WebView $(adb shell dumpsys package com.google.android.webview | grep -m1 versionName | tr -d ' ')" >> "$R"
adb install -r "$APK" && echo "- install: ok" >> "$R" || echo "- install: FAILED" >> "$R"
adb logcat -c
adb shell am start -W -n $PKG/.MainActivity >/dev/null
sleep 20
adb exec-out screencap -p > "$OUT/android-launch.png"
NAME=$(basename "$MODEL")
adb push "$MODEL" "/sdcard/Download/$NAME" >/dev/null
adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1
sleep 5
ID=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'$NAME\'" | grep -o '_id=[0-9]*' | head -1 | cut -d= -f2)
echo "- media id for $NAME: ${ID:-not found}" >> "$R"
adb shell am start -W -a android.intent.action.VIEW -d "content://media/external/file/$ID" -t application/octet-stream --grant-read-uri-permission -n $PKG/.MainActivity >/dev/null
sleep 40
adb exec-out screencap -p > "$OUT/android-opened.png"
# The test model is mostly bright green; the start screen has none. A quiet failure to open it shows only in the picture.
# green <picture>: per mille of bright green pixels; dark <picture>: per mille of dark ones.
green() { pixels "$1" green; }
dark() { pixels "$1" dark; }
pixels() { python3 - "$1" "$2" <<'PY'
import sys, zlib, struct
d = open(sys.argv[1], 'rb').read(); p = 8; z = b''
while p < len(d):
    n, t = struct.unpack('>I4s', d[p:p + 8]); b = d[p + 8:p + 8 + n]; p += n + 12
    if t == b'IHDR': w, h, bits, kind, _, _, lace = struct.unpack('>IIBBBBB', b)
    elif t == b'IDAT': z += b
c = {2: 3, 6: 4}[kind]; assert bits == 8 and not lace
r = zlib.decompress(z); s = w * c; prev = bytearray(s); hits = 0
for y in range(h):
    f = r[y * (s + 1)]; row = bytearray(r[y * (s + 1) + 1:(y + 1) * (s + 1)])
    for i in range(s):
        a = row[i - c] if i >= c else 0; u = prev[i]; q = prev[i - c] if i >= c else 0
        if f == 1: v = a
        elif f == 2: v = u
        elif f == 3: v = (a + u) // 2
        elif f == 4:
            e = a + u - q; pa, pb, pc = abs(e - a), abs(e - u), abs(e - q); v = a if pa <= pb and pa <= pc else u if pb <= pc else q
        else: v = 0
        row[i] = (row[i] + v) & 255
    if sys.argv[2] == 'green': hits += sum(1 for x in range(0, s, c) if row[x + 1] > 150 and row[x + 1] > row[x + 2] + 90)
    else: hits += sum(1 for x in range(0, s, c) if row[x] < 70 and row[x + 1] < 70 and row[x + 2] < 80)
    prev = row
print(round(1000 * hits / (w * h)))
PY
}
BEFORE=$(green "$OUT/android-launch.png"); AFTER=$(green "$OUT/android-opened.png")
[ -n "$BEFORE" ] && [ -n "$AFTER" ] && [ "$BEFORE" -lt 5 ] && [ "$AFTER" -gt 40 ] && echo "- model on screen: ok ($BEFORE -> $AFTER per mille green)" >> "$R" || echo "- model on screen: FAILED ($BEFORE -> $AFTER per mille green)" >> "$R"
# Theme "System": switching the phone to dark mode while the app is open must turn the app dark too.
adb shell cmd uimode night yes >/dev/null; sleep 6; adb exec-out screencap -p > "$OUT/android-dark.png"
adb shell cmd uimode night no >/dev/null; sleep 6; adb exec-out screencap -p > "$OUT/android-light.png"
D=$(dark "$OUT/android-dark.png"); L=$(dark "$OUT/android-light.png")
[ -n "$D" ] && [ -n "$L" ] && [ "$D" -gt 500 ] && [ "$L" -lt 300 ] && echo "- follows the phone's dark mode: ok (dark $D, light $L per mille)" >> "$R" || echo "- follows the phone's dark mode: FAILED (dark $D, light $L per mille)" >> "$R"
# The page's process is ended by Android when memory runs out: the app must restart the viewer, not close.
adb root >/dev/null 2>&1; sleep 5; adb wait-for-device
APP=$(adb shell pidof $PKG | tr -d '\r')
REND=$(adb shell ps -A -o PID,NAME | grep -E 'webview.*sandboxed_process|sandboxed_process.*webview' | awk '{print $1}' | head -1 | tr -d '\r')
if [ -n "$APP" ] && [ -n "$REND" ]; then
  adb shell kill -9 "$REND"; sleep 20
  [ "$(adb shell pidof $PKG | tr -d '\r')" = "$APP" ] && echo "- viewer process killed: app restarted the viewer" >> "$R" || echo "- viewer process killed: APP CLOSED" >> "$R"
  adb exec-out screencap -p > "$OUT/android-restarted.png"
  NEW=$(adb shell ps -A -o PID,NAME | grep -E 'webview.*sandboxed_process|sandboxed_process.*webview' | awk '{print $1}' | head -1 | tr -d '\r')
  [ -n "$NEW" ] && [ "$NEW" != "$REND" ] && echo "- viewer after restart: running again" >> "$R" || echo "- viewer after restart: NOT RUNNING" >> "$R"
else echo "- viewer process kill: SKIPPED (app '$APP', viewer '$REND')" >> "$R"; fi
if [ -n "${OCV_LOG_SHOTS:-}" ]; then for f in android-launch android-opened android-restarted; do echo "SHOT $f $(base64 -w0 "$OUT/$f.png")"; done; fi
adb logcat -d | grep -iE "chromium|CONSOLE|AndroidRuntime|FATAL|$PKG" | tail -200 > "$OUT/logcat.txt"
echo "- crash lines in log: $(grep -c 'FATAL EXCEPTION' "$OUT/logcat.txt")" >> "$R"
grep -E 'CONSOLE.*Uncaught' "$OUT/logcat.txt" | head -3 | sed 's/^/- page error, FAILED: /' >> "$R"
cat "$R"
# Fail the job, not just the report, when something went wrong.
if grep -qE 'FAILED|APP CLOSED|not found|NOT RUNNING|SKIPPED' "$R" || grep -q "Process: $PKG," "$OUT/logcat.txt"; then
  # Artifacts can't always be downloaded, so put the evidence in the log.
  [ -n "${OCV_LOG_SHOTS:-}" ] || echo "SHOT android-restarted $(base64 -w0 "$OUT/android-restarted.png")"
  echo "Android smoke test failed"; exit 1
fi
