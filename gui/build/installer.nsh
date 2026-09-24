; PC 로그인 시 GUI 자동 실행 — 설치 화면 체크박스 (후보 `AS-2`)
;
; docs/WORK-2026-09-24-as-login-item.md §3B(R10~R12) · §6(G-AS1 ⓗ~ⓛ).
;
; 쓰기 지점은 언제나 Electron 쪽 applyLoginItem(gui/main/loginItem.ts) 하나다(§3B 판정 2 —
; NSIS 는 Run 키를 직접 흉내내지 않는다. 형식이 한 글자만 달라도 되읽기가 거짓을 말한다).
; 이 스크립트가 하는 일은:
;   1. 디렉터리 선택 뒤·설치 전에 체크박스 페이지 1장을 보여준다(customPageAfterChangeDir).
;   2. 체크됐으면 설치 섹션 끝에서(customInstall · finish 페이지보다 앞) 앱 데이터 폴더에
;      "요청 파일" 하나를 남긴다 — 내용은 무관하고 존재가 요청이다.
;   3. GUI 가 다음 기동 때(gui/main/loginItem.ts::consumeInstallRequest) 그 요청을 읽어
;      applyLoginItem 을 부른다 — Run 키 자체는 여전히 Electron 이 쓴다.
;   4. 제거기(customUnInstall)만 예외로 Run·StartupApproved 값을 직접 지운다. 단 업그레이드
;      제거(구버전 제거기가 --updated 로 돎)에서는 하지 않는다 — 업데이트 한 번이 사용자가
;      켠 자동 실행을 끄면 안 된다(§3B 판정 3·4).
;
; ⛔ 값 이름 "com.stock.daemon-gui"(= LOGIN_ITEM_NAME)와 요청 파일 이름
;   "login-item-request"는 gui/main/loginItem.ts 와 2벌이다 — 계층이 달라 공유 불가하다.
;   한쪽만 고치면 G-AS1 ⓚ 가 빨강이다.
; ⛔ 이 스크립트는 Run 키·StartupApproved 에 절대 쓰지 않는다(레지스트리 쓰기 명령 0건) —
;   형식 결합을 피하는 것이 이 설계의 핵심이다(§3B 판정 2 비교표).

!include "LogicLib.nsh"
!include "MUI2.nsh"
!include "nsDialogs.nsh"

; electron-builder 가 앱 데이터 폴더를 계산하는 규칙 그대로 따른다(§1 사실 18 ·
; uninstaller.nsh 의 RMDir 분기와 같은 조건문) — APP_PRODUCT_FILENAME 이 정의돼 있으면
; 그것, 아니면 APP_FILENAME. 둘 다 electron-builder 가 컴파일 시점에 -X 로 이미 정의해
; 넘긴다(설치기·제거기 양쪽 컴파일 패스 모두).
!ifdef APP_PRODUCT_FILENAME
  !define AS_APPDATA_DIRNAME "${APP_PRODUCT_FILENAME}"
!else
  !define AS_APPDATA_DIRNAME "${APP_FILENAME}"
!endif

; ---------------------------------------------------------------------------
; 설치기 전용 (제거기 컴파일 패스에서는 BUILD_UNINSTALLER 가 정의돼 이 블록 전체가
; 빠진다 — installer.nsi 자신이 Var appExe 등을 같은 방식으로 가른다).
; ---------------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
  Var AsLoginItem
  Var AsLoginItemCheckbox

  ; R10-1 — 초기값 0(기본 꺼짐). 페이지가 뜨지 않는 경로(업그레이드·/S 사일런트)에서도
  ; 이 값이 최종값이 되어 요청 파일이 만들어지지 않는다(§3B 판정 3).
  !macro customInit
    StrCpy $AsLoginItem 0
  !macroend

  ; 디렉터리 선택 뒤 · 설치 전(R10-2 · §3B 판정 1 채택안) — 파일 쓰기가 설치 섹션(아래
  ; customInstall)에서 일어나므로 GUI 기동보다 항상 먼저 끝난다(경합 0).
  ;
  ; ⚠️ Show/Leave 함수를 이 매크로 **안에** 정의한다(바깥에 Function ... FunctionEnd 로
  ; 두지 않는다) — electron-builder 는 이 헤더 파일을 StdUtils 플러그인 디렉터리 등록보다
  ; 먼저 처리한다. 매크로 밖에서 곧바로 ${isUpdated}(StdUtils::TestParameter 를 부르는
  ; LogicLib 판정)를 쓰면 "Plugin not found" 로 컴파일이 즉시 깨진다(실측 · 2026-09-24) —
  ; 매크로 안에 두면 `!insertmacro customPageAfterChangeDir` 가 실제로 불리는 시점(플러그인
  ; 등록 이후)까지 전개가 미뤄진다. vendor 의 skipPageIfUpdated(common.nsh)와 같은 규약이다.
  !macro customPageAfterChangeDir
    Page custom AsLoginItemShow AsLoginItemLeave

    Function AsLoginItemShow
      ; 업그레이드 설치는 페이지를 건너뛴다 — $AsLoginItem 은 위 customInit 의 초기값 0 을
      ; 그대로 유지해 기존 등록을 건드리지 않는다(§3B 판정 3).
      ${if} ${isUpdated}
        Abort
      ${endif}

      !insertmacro MUI_HEADER_TEXT "PC 시작 시 실행" "Windows 로그인 때 GUI 를 자동으로 띄울지 선택하세요."

      nsDialogs::Create 1018
      Pop $0
      ${if} $0 == error
        Abort
      ${endif}

      ${NSD_CreateCheckBox} 0 0 100% 12u "Windows 에 로그인하면 Stock Daemon GUI 를 자동으로 실행"
      Pop $AsLoginItemCheckbox
      ; 체크 해제 상태로 생성한다 — 기본값에 기대지 않고 명시한다(R10-2).
      ${NSD_Uncheck} $AsLoginItemCheckbox

      ${NSD_CreateLabel} 0 20u 100% 40u "GUI 창만 띄웁니다 — 데몬 기동은 앱의 기존 규칙이 정합니다. 설치 후에도 앱의 ⚙ 설정 › PC 시작 시 실행 에서 바꿀 수 있습니다. 해제해 두어도 이미 켜 둔 설정은 그대로 유지됩니다."
      Pop $0

      nsDialogs::Show
    FunctionEnd

    Function AsLoginItemLeave
      ${NSD_GetState} $AsLoginItemCheckbox $AsLoginItem
    FunctionEnd
  !macroend

  ; 설치 섹션 끝(finish 페이지보다 앞 · §1 사실 16) — 체크(1)일 때만 요청 파일을 남긴다.
  ; 체크 해제(0)면 아무것도 하지 않는다 — 파일 생성 0 · 기존 파일 삭제도 0 · Run 키 접촉도
  ; 0(§3B 판정 3 — 해제는 "끄기"가 아니라 "새로 켜지 않는다"다).
  !macro customInstall
    ${if} $AsLoginItem == 1
      CreateDirectory "$APPDATA\${AS_APPDATA_DIRNAME}"
      FileOpen $0 "$APPDATA\${AS_APPDATA_DIRNAME}\login-item-request" w
      FileWrite $0 "1"
      FileClose $0
    ${endif}
  !macroend
!endif

; ---------------------------------------------------------------------------
; 제거기 전용 로직(§3B 판정 4 · R12) — 매크로 정의 자체는 설치기 컴파일 패스에도 존재하지만
; uninstaller.nsh(BUILD_UNINSTALLER 컴파일 패스)만 이 매크로를 실제로 삽입한다.
; ---------------------------------------------------------------------------
!macro customUnInstall
  ; 업그레이드 제거(새 버전 설치가 구버전 제거기를 --updated 로 돌리는 경로)에서는
  ; 아무것도 하지 않는다 — 여기서 지우면 업데이트 한 번이 사용자가 켠 자동 실행을 끈다.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.stock.daemon-gui"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.stock.daemon-gui"
    Delete "$APPDATA\${AS_APPDATA_DIRNAME}\login-item-request"
  ${endIf}
!macroend
