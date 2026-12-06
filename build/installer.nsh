; Glintshot NSIS additions: a "Start Glintshot when Windows starts" checkbox on the finish page (ticked by default).
; The Run entry matches what the app writes with app.setLoginItemSettings({ name: 'Glintshot', args: ['--hidden'] }).

!define GLINT_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

LangString GlintStartup 1033 "Start Glintshot when Windows starts"
LangString GlintStartup 1055 "Windows başladığında Glintshot'ı aç"
LangString GlintStartup 1031 "Glintshot beim Windows-Start öffnen"
LangString GlintStartup 1036 "Lancer Glintshot au démarrage de Windows"
LangString GlintStartup 3082 "Iniciar Glintshot al arrancar Windows"
LangString GlintStartup 1046 "Iniciar o Glintshot com o Windows"
LangString GlintStartup 1040 "Avvia Glintshot all'avvio di Windows"
LangString GlintStartup 1049 "Запускать Glintshot при старте Windows"
LangString GlintStartup 2052 "Windows 启动时运行 Glintshot"
LangString GlintStartup 1041 "Windows の起動時に Glintshot を開始"
LangString GlintStartup 1042 "Windows 시작 시 Glintshot 실행"
LangString GlintStartup 1025 "تشغيل Glintshot عند بدء Windows"
LangString GlintStartup 1045 "Uruchamiaj Glintshot przy starcie Windows"
LangString GlintStartup 1043 "Glintshot starten wanneer Windows start"
LangString GlintStartup 1057 "Jalankan Glintshot saat Windows dimulai"

!macro glintWriteRun
  WriteRegStr HKCU "${GLINT_RUN_KEY}" "Glintshot" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --hidden'
!macroend

!macro customInstall
  ; Silent installs have no finish page: start with Windows by default. Interactive installs decide on the finish page.
  ${if} ${Silent}
    !insertmacro glintWriteRun
  ${else}
    DeleteRegValue HKCU "${GLINT_RUN_KEY}" "Glintshot"
  ${endif}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "${GLINT_RUN_KEY}" "Glintshot"
  ${endif}
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function GlintEnableStartup
    !insertmacro glintWriteRun
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$(GlintStartup)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "GlintEnableStartup"
  !insertmacro MUI_PAGE_FINISH
!macroend
