; SPDX-FileCopyrightText: 2026 Monge3D contributors
; SPDX-License-Identifier: AGPL-3.0-or-later
;
; The Windows installer, monge3d-setup-x64.exe (decision 232). Compiled on Linux by
; scripts/windows/package with makensis, which defines:
;   VERSION     the version shown, YYYY.WW or YYYY.WW.N for a release, 0.0.<build number> otherwise
;   VERSION4    its four numbers, YYYY.WW.N.0 (N = 0 when absent) or 0.0.<build number>.0
;   STAGE       the folder laid out for the zip, installed as it is
;   THUMBNAILS  monge3d-thumbnails.dll, the thumbnail handler
;   LICENSE     the AGPL text with CRLF line ends
;   REMOVE      an include of one Delete or RMDir per file and folder of STAGE, deepest first
;   SIZE_KB     the installed size, for Apps & features
;   OUTFILE     where the installer is written
;
; Per user by default, in %LOCALAPPDATA%\Programs\Monge3D, without administrator rights.
; /ALLUSERS, from an installer run as administrator, installs in Program Files and registers in
; HKLM instead: SHCTX follows SetShellVarContext.

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
RequestExecutionLevel user

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include Sections.nsh

!define APP "Monge3D"
!define PUBLISHER "Monge3D contributors"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Monge3D"
!define PROGID "Monge3D.Part"
; The CLSID of packaging/windows/thumbnails/provider.cpp, and the IID of IThumbnailProvider.
!define THUMBNAIL_CLSID "{9f073e21-02c7-47ec-aead-ffcd3c5f60d4}"
!define THUMBNAIL_SHELLEX "{e357fccd-a995-4576-b01f-234630154e96}"
; A name of its own per version: the explorer may hold the previous DLL loaded while an upgrade
; writes the new one, and the old one is then removed at the next restart.
!define THUMBNAIL_DLL "monge3d-thumbnails-${VERSION}.dll"
!define SHCNE_ASSOCCHANGED 0x08000000
; Windows' Graphics settings, per user and executable; GpuPreference=2 is High performance. The shell
; writes the same value at each start while its High-Performance Graphics Card preference is on.
!define GPU_PREFERENCES "Software\Microsoft\DirectX\UserGpuPreferences"
!define HIGH_PERFORMANCE "GpuPreference=2;"

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
BrandingText "${APP} ${VERSION}"

VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}, AGPL-3.0-or-later"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "FileVersion" "${VERSION4}"
VIAddVersionKey "ProductVersion" "${VERSION}"

Var AllUsers
Var Previous

!define MUI_ICON "${STAGE}/resources/app/icon.ico"
!define MUI_UNICON "${STAGE}/resources/app/icon.ico"
!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_NODESC

!define MUI_LICENSEPAGE_TEXT_TOP "$(LicenceTop)"
!define MUI_LICENSEPAGE_TEXT_BOTTOM "$(LicenceBottom)"
!define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
!insertmacro MUI_PAGE_LICENSE "${LICENSE}"
!insertmacro MUI_PAGE_COMPONENTS
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipDirectoryOnUpgrade
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Monge3D.exe"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

; Without a language dialog, the installer speaks the language of Windows when it is one of these.
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "French"

LangString LicenceTop ${LANG_ENGLISH} "Monge3D is free software, under the GNU Affero General Public License, version 3 or later."
LangString LicenceTop ${LANG_FRENCH} "Monge3D est un logiciel libre, sous licence publique générale GNU Affero, version 3 ou ultérieure."
LangString LicenceBottom ${LANG_ENGLISH} "The licence says what you may do when you share or modify Monge3D. Using it needs no agreement."
LangString LicenceBottom ${LANG_FRENCH} "La licence dit ce que vous pouvez faire en partageant ou en modifiant Monge3D. L'utiliser ne demande aucun accord."
LangString SecMainName ${LANG_ENGLISH} "Monge3D (required)"
LangString SecMainName ${LANG_FRENCH} "Monge3D (obligatoire)"
LangString SecDesktopName ${LANG_ENGLISH} "Desktop shortcut"
LangString SecDesktopName ${LANG_FRENCH} "Raccourci sur le bureau"
LangString UnDataName ${LANG_ENGLISH} "Remove my settings and autosaved work"
LangString UnDataName ${LANG_FRENCH} "Supprimer mes réglages et le travail sauvegardé automatiquement"
LangString RemovingPrevious ${LANG_ENGLISH} "Removing the version in place"
LangString RemovingPrevious ${LANG_FRENCH} "Désinstallation de la version en place"
LangString NeedsAdmin ${LANG_ENGLISH} "Installing Monge3D for all users needs an administrator: run the installer as administrator."
LangString NeedsAdmin ${LANG_FRENCH} "Installer Monge3D pour tous les utilisateurs demande un administrateur : lancez l'installateur en tant qu'administrateur."

Section "$(SecMainName)" SecMain
  SectionIn RO
  ; An upgrade: the uninstaller of the version in place removes exactly the files it installed,
  ; and leaves the user data. Run from its folder (`_?=`), it does not delete itself.
  ${If} $Previous != ""
  ${AndIf} ${FileExists} "$Previous\Uninstall.exe"
    DetailPrint "$(RemovingPrevious)"
    ExecWait '"$Previous\Uninstall.exe" /S _?=$Previous'
    Delete "$Previous\Uninstall.exe"
  ${EndIf}

  SetOutPath "$INSTDIR"
  File /r "${STAGE}/*"
  File "/oname=${THUMBNAIL_DLL}" "${THUMBNAILS}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateShortCut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\Monge3D.exe"
  WriteRegStr HKCU "${GPU_PREFERENCES}" "$INSTDIR\Monge3D.exe" "${HIGH_PERFORMANCE}"

  WriteRegStr SHCTX "${UNINSTALL_KEY}" "DisplayName" "${APP}"
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Monge3D.exe,0"
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr SHCTX "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD SHCTX "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD SHCTX "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD SHCTX "${UNINSTALL_KEY}" "NoRepair" 1

  WriteRegStr SHCTX "Software\Classes\.mprt" "" "${PROGID}"
  WriteRegStr SHCTX "Software\Classes\.mprt" "Content Type" "application/x-monge3d-part"
  WriteRegStr SHCTX "Software\Classes\.mprt\OpenWithProgids" "${PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.mprt\ShellEx\${THUMBNAIL_SHELLEX}" "" "${THUMBNAIL_CLSID}"
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "Monge3D part"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\Monge3D.exe,0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open" "" "Open with Monge3D"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\Monge3D.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\Monge3D.exe" "FriendlyAppName" "${APP}"
  WriteRegStr SHCTX "Software\Classes\Applications\Monge3D.exe\SupportedTypes" ".mprt" ""
  WriteRegStr SHCTX "Software\Classes\CLSID\${THUMBNAIL_CLSID}" "" "Monge3D part thumbnail"
  WriteRegStr SHCTX "Software\Classes\CLSID\${THUMBNAIL_CLSID}\InprocServer32" "" "$INSTDIR\${THUMBNAIL_DLL}"
  WriteRegStr SHCTX "Software\Classes\CLSID\${THUMBNAIL_CLSID}\InprocServer32" "ThreadingModel" "Apartment"
  System::Call 'shell32::SHChangeNotify(i ${SHCNE_ASSOCCHANGED}, i 0, p 0, p 0)'
SectionEnd

Section /o "$(SecDesktopName)" SecDesktop
  CreateShortCut "$DESKTOP\${APP}.lnk" "$INSTDIR\Monge3D.exe"
SectionEnd

Function .onInit
  ; The installer is 32 bit: without the 64 bit view, HKLM and the CLSID keys would go to WOW6432Node.
  SetRegView 64
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/ALLUSERS" $1
  ${IfNot} ${Errors}
    UserInfo::GetAccountType
    Pop $1
    ${If} $1 != "Admin"
      MessageBox MB_ICONSTOP "$(NeedsAdmin)" /SD IDOK
      Abort
    ${EndIf}
    StrCpy $AllUsers 1
    SetShellVarContext all
    StrCpy $INSTDIR "$PROGRAMFILES64\${APP}"
  ${EndIf}
  ReadRegStr $Previous SHCTX "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $Previous != ""
    StrCpy $INSTDIR $Previous
    ${If} ${FileExists} "$DESKTOP\${APP}.lnk"
      !insertmacro SelectSection ${SecDesktop}
    ${EndIf}
  ${EndIf}
FunctionEnd

; An upgrade goes where the version in place is.
Function SkipDirectoryOnUpgrade
  ${If} $Previous != ""
    Abort
  ${EndIf}
FunctionEnd

Section "un.$(SecMainName)" UnMain
  SectionIn RO
  !include "${REMOVE}"
  Delete /REBOOTOK "$INSTDIR\${THUMBNAIL_DLL}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /REBOOTOK "$INSTDIR"
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"

  ; The extension is left to another program that took it since.
  ReadRegStr $0 SHCTX "Software\Classes\.mprt" ""
  ${If} $0 == "${PROGID}"
    DeleteRegValue SHCTX "Software\Classes\.mprt" ""
    DeleteRegValue SHCTX "Software\Classes\.mprt" "Content Type"
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\.mprt\OpenWithProgids" "${PROGID}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.mprt\OpenWithProgids"
  ReadRegStr $0 SHCTX "Software\Classes\.mprt\ShellEx\${THUMBNAIL_SHELLEX}" ""
  ${If} $0 == "${THUMBNAIL_CLSID}"
    DeleteRegKey SHCTX "Software\Classes\.mprt\ShellEx\${THUMBNAIL_SHELLEX}"
  ${EndIf}
  DeleteRegKey /ifempty SHCTX "Software\Classes\.mprt\ShellEx"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.mprt"
  DeleteRegKey SHCTX "Software\Classes\${PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\Monge3D.exe"
  DeleteRegKey SHCTX "Software\Classes\CLSID\${THUMBNAIL_CLSID}"
  DeleteRegKey SHCTX "${UNINSTALL_KEY}"
  ; A choice made since in Windows' settings is left.
  ReadRegStr $0 HKCU "${GPU_PREFERENCES}" "$INSTDIR\Monge3D.exe"
  ${If} $0 == "${HIGH_PERFORMANCE}"
    DeleteRegValue HKCU "${GPU_PREFERENCES}" "$INSTDIR\Monge3D.exe"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i ${SHCNE_ASSOCCHANGED}, i 0, p 0, p 0)'
SectionEnd

; Electron's user data folder (app.setName in packaging/desktop/main.mjs): the autosave, the
; preferences and folders.json. Part files saved in work folders are never touched.
Section /o "un.$(UnDataName)" UnData
  SetShellVarContext current
  RMDir /r "$APPDATA\${APP}"
  ${If} $AllUsers == 1
    SetShellVarContext all
  ${EndIf}
SectionEnd

Function un.onInit
  SetRegView 64
  ; Installed for all users when HKLM names this folder; the uninstaller is then run again elevated.
  ReadRegStr $0 HKLM "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
    StrCpy $AllUsers 1
    SetShellVarContext all
    UserInfo::GetAccountType
    Pop $1
    ${If} $1 != "Admin"
      ExecShell "runas" "$EXEPATH" "_?=$INSTDIR"
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd
