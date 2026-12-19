; Windows installer additions. electron-builder includes build/installer.nsh in the NSIS installer.
;
; Lists HackDesk under Open with for Markdown files (.md, .markdown) without taking over the
; file type: the installer registers a ProgID and adds it to each extension's OpenWithProgids, and
; leaves the extension's default alone. Windows keeps the user's choice of default app, and offers
; HackDesk when no app is chosen yet. electron-builder's fileAssociations would set the extension's
; default instead.
;
; SHELL_CONTEXT is HKCU for a per-user install and HKLM for a per-machine one.

!define HACKDESK_MARKDOWN_PROGID "HackDesk.Markdown"

; SHCNE_ASSOCCHANGED, SHCNF_FLUSH: Explorer reloads file associations.
!macro hackdeskNotifyAssociationsChanged
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\${HACKDESK_MARKDOWN_PROGID}" "" "Markdown Document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${HACKDESK_MARKDOWN_PROGID}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${HACKDESK_MARKDOWN_PROGID}\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone SHELL_CONTEXT "Software\Classes\.md\OpenWithProgids" "${HACKDESK_MARKDOWN_PROGID}"
  WriteRegNone SHELL_CONTEXT "Software\Classes\.markdown\OpenWithProgids" "${HACKDESK_MARKDOWN_PROGID}"
  !insertmacro hackdeskNotifyAssociationsChanged
!macroend

; An update runs the old uninstaller before installing, then customInstall writes the same keys, so
; only a real uninstall removes them. The extensions' own keys stay: other apps may use them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.md\OpenWithProgids" "${HACKDESK_MARKDOWN_PROGID}"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.markdown\OpenWithProgids" "${HACKDESK_MARKDOWN_PROGID}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\${HACKDESK_MARKDOWN_PROGID}"
    !insertmacro hackdeskNotifyAssociationsChanged
  ${endIf}
!macroend
