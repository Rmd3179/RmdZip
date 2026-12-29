; RmdZip — Windows Explorer right-click menu (Bandizip-style verbs).
; Installed per user (HKCU\Software\Classes) or per machine (HKLM\Software\Classes)
; depending on the selected NSIS install mode; everything is removed on uninstall.
;
; Verbs invoke the installed executable directly:
;   --open <file>            open the archive in RmdZip
;   --extract-here <file>    extract into the archive's own folder
;   --extract-to <file>      extract into a sibling folder named after the archive
;   --extract-ask <file>     open the extract dialog
;   --extract-open <file>    extract into the sibling folder and open it
;   --test <file>            open and test the archive
;   --compress zip|7z <item> create <item>.zip / <item>.7z next to the item
;   --add-to <item>          open the create-archive dialog with the item added
;   --new-archive <folder>   open the create-archive dialog for that folder

!macro RMDZIP_SUBMENU KEY LABEL
  WriteRegStr SHCTX "Software\Classes\${KEY}" "" "${LABEL}"
  WriteRegStr SHCTX "Software\Classes\${KEY}" "MUIVerb" "${LABEL}"
  WriteRegStr SHCTX "Software\Classes\${KEY}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${KEY}" "SubCommands" ""
!macroend

!macro RMDZIP_VERB KEY LABEL FLAGS
  WriteRegStr SHCTX "Software\Classes\${KEY}" "" "${LABEL}"
  WriteRegStr SHCTX "Software\Classes\${KEY}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${KEY}" "MultiSelectModel" "Single"
  WriteRegStr SHCTX "Software\Classes\${KEY}\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" ${FLAGS} $\"%1$\""
!macroend

!macro RMDZIP_ARCHIVE_EXT EXT
  !insertmacro RMDZIP_SUBMENU "SystemFileAssociations\${EXT}\shell\RmdZip" "RmdZip"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\01open" "用 RmdZip 打开" "--open"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\02extracthere" "解压到当前文件夹" "--extract-here"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\03extractto" "解压到单独文件夹" "--extract-to"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\04extractask" "解压到…" "--extract-ask"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\04zextractopen" "解压并打开" "--extract-open"
  !insertmacro RMDZIP_VERB "SystemFileAssociations\${EXT}\shell\RmdZip\shell\05test" "测试压缩包" "--test"
!macroend

!macro RMDZIP_DELETE_ARCHIVE_EXT EXT
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\${EXT}\shell\RmdZip"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; App Paths entry so "RmdZip" can be launched from the Run dialog.
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\RmdZip.exe" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\RmdZip.exe" "Path" "$INSTDIR"

  ; Any file or folder → compress actions.
  !insertmacro RMDZIP_SUBMENU "*\shell\RmdZip" "RmdZip"
  !insertmacro RMDZIP_VERB "*\shell\RmdZip\shell\10zip" "压缩为 ZIP" "--compress zip"
  !insertmacro RMDZIP_VERB "*\shell\RmdZip\shell\11sevenzip" "压缩为 7Z" "--compress 7z"
  !insertmacro RMDZIP_VERB "*\shell\RmdZip\shell\20add" "添加到压缩包…" "--add-to"

  ; Folders → same compress actions.
  !insertmacro RMDZIP_SUBMENU "Directory\shell\RmdZip" "RmdZip"
  !insertmacro RMDZIP_VERB "Directory\shell\RmdZip\shell\10zip" "压缩为 ZIP" "--compress zip"
  !insertmacro RMDZIP_VERB "Directory\shell\RmdZip\shell\11sevenzip" "压缩为 7Z" "--compress 7z"
  !insertmacro RMDZIP_VERB "Directory\shell\RmdZip\shell\20add" "添加到压缩包…" "--add-to"

  ; Folder background → add the current folder to a new archive.
  !insertmacro RMDZIP_SUBMENU "Directory\Background\shell\RmdZip" "RmdZip"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\RmdZip\shell\10new" "" "添加到压缩包…"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\RmdZip\shell\10new" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\RmdZip\shell\10new\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" --new-archive $\"%V$\""

  ; Archive files → open / extract / test.
  !insertmacro RMDZIP_ARCHIVE_EXT ".7z"
  !insertmacro RMDZIP_ARCHIVE_EXT ".zip"
  !insertmacro RMDZIP_ARCHIVE_EXT ".rar"
  !insertmacro RMDZIP_ARCHIVE_EXT ".tar"
  !insertmacro RMDZIP_ARCHIVE_EXT ".gz"
  !insertmacro RMDZIP_ARCHIVE_EXT ".tgz"
  !insertmacro RMDZIP_ARCHIVE_EXT ".bz2"
  !insertmacro RMDZIP_ARCHIVE_EXT ".tbz2"
  !insertmacro RMDZIP_ARCHIVE_EXT ".xz"
  !insertmacro RMDZIP_ARCHIVE_EXT ".txz"
  !insertmacro RMDZIP_ARCHIVE_EXT ".zst"
  !insertmacro RMDZIP_ARCHIVE_EXT ".cab"
  !insertmacro RMDZIP_ARCHIVE_EXT ".iso"
  !insertmacro RMDZIP_ARCHIVE_EXT ".jar"
  !insertmacro RMDZIP_ARCHIVE_EXT ".wim"
  !insertmacro RMDZIP_ARCHIVE_EXT ".arj"
  !insertmacro RMDZIP_ARCHIVE_EXT ".lzh"
  !insertmacro RMDZIP_ARCHIVE_EXT ".lha"
  !insertmacro RMDZIP_ARCHIVE_EXT ".cpio"
  !insertmacro RMDZIP_ARCHIVE_EXT ".rpm"
  !insertmacro RMDZIP_ARCHIVE_EXT ".deb"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\RmdZip.exe"
  DeleteRegKey SHCTX "Software\Classes\*\shell\RmdZip"
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\RmdZip"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\RmdZip"

  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".7z"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".zip"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".rar"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".tar"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".gz"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".tgz"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".bz2"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".tbz2"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".xz"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".txz"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".zst"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".cab"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".iso"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".jar"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".wim"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".arj"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".lzh"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".lha"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".cpio"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".rpm"
  !insertmacro RMDZIP_DELETE_ARCHIVE_EXT ".deb"
!macroend
