; What the installer of Vektora does beyond copying its files.

; "Open with Vektora" on a folder, on the empty space inside one and on a file, in the
; file manager (on Windows 11, under "Show more options"). Written for the person who
; installs, like the rest of the installation; `requests::place_given` in the core reads
; what is given. `%V` is the folder in the first three places, and `%1` the file. The app
; turns it on and off too (Settings > Windows; `explorer.rs` in the core), and what the
; person turned off there stays off.
;
; What puts it in the first menu of Windows 11, when it was made (scripts/menu_package.py),
; is only left beside the program: the app registers it if the person asks.
!define VEKTORA_MENU "${__FILEDIR__}\menu"

; `vektora-cli.exe` runs in each session of Claude, and one opened outside Vektora goes on
; when the app is closed: its file cannot be written over. A program that runs can change
; its name, though: that one keeps going under another, and a copy takes its place, so
; there is always one, even if the installation is cancelled. The ones left behind go with
; the next installation that finds them free.
!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Delete "$INSTDIR\vektora-cli.old-*.exe"
  ${If} ${FileExists} "$INSTDIR\vektora-cli.exe"
    ClearErrors
    FileOpen $0 "$INSTDIR\vektora-cli.exe" a
    ${If} ${Errors}
      StrCpy $1 1
      ${While} ${FileExists} "$INSTDIR\vektora-cli.old-$1.exe"
        IntOp $1 $1 + 1
      ${EndWhile}
      ClearErrors
      Rename "$INSTDIR\vektora-cli.exe" "$INSTDIR\vektora-cli.old-$1.exe"
      ${IfNot} ${Errors}
        CopyFiles /SILENT "$INSTDIR\vektora-cli.old-$1.exe" "$INSTDIR\vektora-cli.exe"
      ${EndIf}
    ${Else}
      FileClose $0
    ${EndIf}
  ${EndIf}
  ClearErrors
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR\menu"
  File /nonfatal "${VEKTORA_MENU}\*.*"
  SetOutPath "$INSTDIR"

  ReadRegStr $1 HKCU "Software\Vektora\Choices" "NoClassic"
  ${If} $1 == "1"
    Goto vektora_no_entry
  ${EndIf}

  ${If} $LANGUAGE == 3082
    StrCpy $0 "Abrir con Vektora"
  ${Else}
    StrCpy $0 "Open with Vektora"
  ${EndIf}

  WriteRegStr HKCU "Software\Classes\Directory\shell\Vektora" "" "$0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\Vektora" "Icon" "$INSTDIR\vektora.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\Vektora\command" "" '"$INSTDIR\vektora.exe" "%V"'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Vektora" "" "$0"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Vektora" "Icon" "$INSTDIR\vektora.exe"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Vektora\command" "" '"$INSTDIR\vektora.exe" "%V"'
  WriteRegStr HKCU "Software\Classes\*\shell\Vektora" "" "$0"
  WriteRegStr HKCU "Software\Classes\*\shell\Vektora" "Icon" "$INSTDIR\vektora.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\Vektora\command" "" '"$INSTDIR\vektora.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Drive\shell\Vektora" "" "$0"
  WriteRegStr HKCU "Software\Classes\Drive\shell\Vektora" "Icon" "$INSTDIR\vektora.exe"
  WriteRegStr HKCU "Software\Classes\Drive\shell\Vektora\command" "" '"$INSTDIR\vektora.exe" "%V"'
  vektora_no_entry:
!macroend

; Uninstalling takes away the entry that has the system start Vektora (Settings > Tasks >
; Start with the system; `tray::AUTOSTART_NAME` in the core). An update leaves it: the
; app is still there afterwards.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Vektora"
    ; and "Open with Vektora": only its own keys, nothing beside them
    DeleteRegKey HKCU "Software\Classes\Drive\shell\Vektora"
    DeleteRegKey HKCU "Software\Vektora\Choices"
    ; the one of the first menu of Windows 11, when it was on. Its certificate is of the
    ; whole computer, and is only taken away from the app
    ReadRegStr $1 HKCU "Software\Vektora\Menu" "Program"
    ${If} $1 == "$INSTDIR\vektora.exe"
      nsExec::Exec `powershell.exe -NoProfile -NonInteractive -Command "Get-AppxPackage -Name 'Vektora.Menu' | Remove-AppxPackage"`
      Pop $1
      DeleteRegKey HKCU "Software\Vektora\Menu"
    ${EndIf}
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Vektora"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Vektora"
    DeleteRegKey HKCU "Software\Classes\*\shell\Vektora"
  ${EndIf}

  Delete "$INSTDIR\vektora-cli.old-*.exe"
  RmDir /r "$INSTDIR\menu"
  RmDir "$INSTDIR"

  ; "Delete the application data" takes the settings too. They are kept apart from
  ; what the installer knows of (`config::config_dir` in the core), so it would
  ; leave them. The secrets stay in the credential store of the system: they are
  ; deleted in the app, one by one.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$APPDATA\vektora"
  ${EndIf}
!macroend
