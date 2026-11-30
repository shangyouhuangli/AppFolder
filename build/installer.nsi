Unicode true
SetCompressor /SOLID lzma

!define APP_NAME "AppFolder"
!include "${MANIFEST}"
!define APP_PUBLISHER "AppFolder"
!define APP_EXE "AppFolder.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AppFolder"

Name "${APP_NAME} 桌面应用文件夹"
OutFile "..\installer\AppFolder-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\AppFolder"
InstallDirRegKey HKCU "Software\AppFolder" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey "FileDescription" "AppFolder 安装程序"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Copyright (C) 2026 ${APP_PUBLISHER}"
VIAddVersionKey "OriginalFilename" "AppFolder-Setup-${APP_VERSION}.exe"

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 AppFolder"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

!define PS "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"

Section "AppFolder" SecMain
  ReadRegStr $1 HKCU "Software\AppFolder" "InstallDir"
  StrCmp $1 "" checkRunning
  StrCmp $1 "$INSTDIR" checkRunning
  MessageBox MB_ICONSTOP "请使用原安装目录升级，或先卸载原安装副本。"
  SetErrorLevel 1
  Abort
checkRunning:
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=maintenance.ps1" "${PAYLOAD}\resources\app\scripts\autostart-task.ps1"
  nsExec::ExecToStack '"${PS}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\maintenance.ps1" -Action check -Exe "$INSTDIR\${APP_EXE}"'
  Pop $0
  Pop $2
  StrCmp $0 "0" installFiles
  MessageBox MB_ICONSTOP "请先从托盘退出当前安装位置的 AppFolder，再重试。$\r$\n$2"
  SetErrorLevel 1
  Abort
installFiles:
  SetOverwrite on
  !insertmacro InstallPayload
  SetOutPath "$INSTDIR"

  ; 卸载器
  WriteUninstaller "$INSTDIR\Uninstall ${APP_NAME}.exe"

  ; 快捷方式
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall ${APP_NAME}.exe"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  ; 控制面板里的卸载项
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME} 桌面应用文件夹"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall ${APP_NAME}.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APP_NAME}.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  WriteRegStr HKCU "Software\AppFolder" "InstallDir" "$INSTDIR"
SectionEnd

Section "Uninstall"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=maintenance.ps1" "${PAYLOAD}\resources\app\scripts\autostart-task.ps1"
  nsExec::ExecToStack '"${PS}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\maintenance.ps1" -Action uninstall -Exe "$INSTDIR\${APP_EXE}"'
  Pop $0
  Pop $2
  StrCmp $0 "0" restoreIcons
  MessageBox MB_ICONSTOP "未能安全卸载。请先退出 AppFolder；如有旧计划任务，确认路径后停用并删除，再重试。$\r$\n$2"
  SetErrorLevel 1
  Abort
restoreIcons:
  ExecWait '"$INSTDIR\${APP_EXE}" --restore-desktop-icons' $0
  StrCmp $0 "0" removeFiles
  MessageBox MB_ICONSTOP "无法恢复 AppFolder 隐藏的桌面图标。请打开程序，在托盘关闭隐藏功能并确认图标恢复后再重试。"
  SetErrorLevel 1
  Abort
removeFiles:
  !insertmacro RemovePayload
  Delete "$INSTDIR\Uninstall ${APP_NAME}.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\AppFolder"
SectionEnd
