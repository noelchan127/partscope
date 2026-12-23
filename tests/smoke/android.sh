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
# The page's process is ended by Android when memory runs out: the app must restart the viewer, not close.
adb root >/dev/null 2>&1; sleep 5; adb wait-for-device
APP=$(adb shell pidof $PKG | tr -d '\r')
REND=$(adb shell ps -A -o PID,NAME | grep -E 'webview.*sandboxed_process|sandboxed_process.*webview' | awk '{print $1}' | head -1 | tr -d '\r')
if [ -n "$APP" ] && [ -n "$REND" ]; then
  adb shell kill -9 "$REND"; sleep 20
  [ "$(adb shell pidof $PKG | tr -d '\r')" = "$APP" ] && echo "- viewer process killed: app restarted the viewer" >> "$R" || echo "- viewer process killed: APP CLOSED" >> "$R"
  adb exec-out screencap -p > "$OUT/android-restarted.png"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb shell cat /sdcard/ui.xml | grep -q "Open a 3D CAD file" && echo "- viewer after restart: ready, empty" >> "$R" || echo "- viewer after restart: start page NOT SEEN" >> "$R"
else echo "- viewer process kill: SKIPPED (app '$APP', viewer '$REND')" >> "$R"; fi
if [ -n "${OCV_LOG_SHOTS:-}" ]; then for f in android-launch android-opened android-restarted; do echo "SHOT $f $(base64 -w0 "$OUT/$f.png")"; done; fi
adb logcat -d | grep -iE "chromium|CONSOLE|AndroidRuntime|FATAL|$PKG" | tail -200 > "$OUT/logcat.txt"
echo "- crash lines in log: $(grep -c 'FATAL EXCEPTION' "$OUT/logcat.txt")" >> "$R"
cat "$R"
# Fail the job, not just the report, when something went wrong.
if grep -qE 'FAILED|APP CLOSED|not found|NOT SEEN|SKIPPED' "$R" || grep -q "Process: $PKG," "$OUT/logcat.txt"; then
  # Artifacts can't always be downloaded, so put the evidence in the log.
  [ -n "${OCV_LOG_SHOTS:-}" ] || echo "SHOT android-restarted $(base64 -w0 "$OUT/android-restarted.png")"
  echo "UI $(adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc|class)="[^"]+"' | sort | uniq -c | head -40 | tr '\n' ';')"
  echo "Android smoke test failed"; exit 1
fi
