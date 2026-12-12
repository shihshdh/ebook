; Only remove this user's optional task on uninstall. Keep it across /UPDATE.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    IfFileExists "$INSTDIR\EBOOK.exe" 0 +2
    ExecWait '"$INSTDIR\EBOOK.exe" --disable-release-alerts'
  ${EndIf}
!macroend
