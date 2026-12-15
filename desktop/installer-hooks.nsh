; Extra steps for the Windows installer (Tauri NSIS hooks, see tauri.conf.json > bundle.windows.nsis.installerHooks).
;
; Partscope was called "Offline CAD Viewer" up to v1.1.0. Windows keeps installed apps under their name, so
; installing Partscope over that version would otherwise leave two apps side by side. Before installing, remove
; the old copy silently: its program files, Start menu and desktop shortcuts, file associations and its entry in
; Settings > Apps. Settings and other app data are kept: they live under the app identifier
; (io.github.noelchan127.offlinecadviewer), which has not changed.

!define OLD_PRODUCT_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Offline CAD Viewer"

!macro NSIS_HOOK_PREINSTALL
  Push $R0
  Push $R1
  ReadRegStr $R0 HKCU "${OLD_PRODUCT_UNINSTKEY}" "UninstallString"
  ${If} $R0 != ""
    ; The value is the quoted path of uninstall.exe; its folder is the old install folder.
    StrCpy $R1 $R0 -1 1
    ${GetParent} $R1 $R1
    ${If} ${FileExists} "$R1\uninstall.exe"
      ; _?= runs the uninstaller in place so ExecWait waits for it; it then can't delete itself, so do that here.
      ExecWait '"$R1\uninstall.exe" /S _?=$R1'
      Delete "$R1\uninstall.exe"
      RMDir "$R1"
    ${EndIf}
    ; In case the old files were already gone and the uninstaller couldn't run.
    DeleteRegKey HKCU "${OLD_PRODUCT_UNINSTKEY}"
    DeleteRegKey HKCU "Software\Noel Chan\Offline CAD Viewer"
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend
