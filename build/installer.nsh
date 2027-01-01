; Extra Setup step for nx2upload: an optional WinUSB driver so USB-cable transfers work
; without Zadig. It is offered on its own page; the default is to skip it. Everything here is
; guarded, so a missing tool or asset never fails the build or the install — USB just needs
; Zadig then, and Wi-Fi is unaffected.
;
; electron-builder compiles this file once for the installer and once for the uninstaller
; (BUILD_UNINSTALLER). The page and its functions belong to the installer only: in the
; uninstaller pass the "Page custom" that references them is never inserted, so without this
; guard NSIS would warn that the functions are unreferenced and, with warnings-as-errors, fail.
!ifndef BUILD_UNINSTALLER

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

!ifndef SW_HIDE
  !define SW_HIDE 0
!endif
!ifndef SW_SHOW
  !define SW_SHOW 5
!endif

Var nx2UsbChoice ; "1" = install the driver, "0" = skip (the default)

!macro customInit
  StrCpy $nx2UsbChoice "0"
!macroend

!macro customPageAfterChangeDir
  Page custom nx2UsbPageCreate
!macroend

Function nx2UsbPageCreate
  !insertmacro MUI_HEADER_TEXT "Transfer over a USB cable" "Optional — set up a USB driver now, or skip and use Wi-Fi."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 92u "To let this computer talk to your console over a USB cable, Setup can install the WinUSB driver for the console (USB ID 057E:3000) and add nx2upload's certificate to this computer's trusted store, so Windows allows that driver.$\n$\nThis changes this computer only. Nothing is sent anywhere, and uninstalling nx2upload removes both.$\n$\nWi-Fi transfers need none of this, so you can skip it."
  Pop $0
  ${NSD_CreateButton} 0u 106u 150u 16u "Skip, use Wi-Fi only"
  Pop $1
  ${NSD_OnClick} $1 nx2UsbSkip
  ${NSD_CreateButton} 160u 106u 90u 16u "Next"
  Pop $2
  ${NSD_OnClick} $2 nx2UsbNext
  GetDlgItem $3 $HWNDPARENT 1
  ShowWindow $3 ${SW_HIDE} ; the two buttons above are the choice
  nsDialogs::Show
FunctionEnd

Function nx2UsbAdvance
  GetDlgItem $3 $HWNDPARENT 1
  ShowWindow $3 ${SW_SHOW}
  SendMessage $HWNDPARENT ${WM_COMMAND} 1 0 ; click the wizard's Next to go on
FunctionEnd

Function nx2UsbSkip
  StrCpy $nx2UsbChoice "0"
  Call nx2UsbAdvance
FunctionEnd

Function nx2UsbNext
  StrCpy $nx2UsbChoice "1"
  Call nx2UsbAdvance
FunctionEnd

!macro customInstall
  ${If} $nx2UsbChoice == "1"
    ${If} ${FileExists} "$INSTDIR\resources\driver\nx2usb.cat"
      DetailPrint "Setting up the USB driver for the console…"
      nsExec::ExecToLog 'certutil -addstore -f Root "$INSTDIR\resources\driver\nx2usb.cer"'
      Pop $0
      nsExec::ExecToLog 'certutil -addstore -f TrustedPublisher "$INSTDIR\resources\driver\nx2usb.cer"'
      Pop $0
      nsExec::ExecToLog 'pnputil /add-driver "$INSTDIR\resources\driver\nx2usb.inf" /install'
      Pop $0
      DetailPrint "USB driver step finished (code $0). Plug in the console to use USB."
    ${Else}
      DetailPrint "USB driver was not built into this installer; use Wi-Fi, or Zadig for USB."
    ${EndIf}
  ${EndIf}
!macroend

!endif ; BUILD_UNINSTALLER

!macro customUnInstall
  ; Remove the certificate we added; leaving the WinUSB binding in place is harmless.
  nsExec::ExecToLog 'certutil -delstore Root "nx2upload"'
  Pop $0
  nsExec::ExecToLog 'certutil -delstore TrustedPublisher "nx2upload"'
  Pop $0
!macroend
