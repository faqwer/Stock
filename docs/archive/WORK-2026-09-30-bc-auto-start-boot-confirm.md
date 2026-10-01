# 후보 BC — 자동 START 성공 통지를 **기동 확인 뒤**로 미룬다

- 상태: **완료** (2026-09-30 · 리뷰 1회차 차단 0 · 권고 2건 반영 · `test-gate` 751건 · 역주입 확인) · ✅ **실물 확인 2026-10-01** — 09:05 자동 START 성공 텔레그램에 *"기동 확인: 60초 생존"*(사용자 확인)
- 크기: XS~S · 표시 축(통지·배지) · 담당: 오케스트레이터 직접(소규모) → `code-reviewer`
- 출처: 백로그 후보 BC · `BB` 스펙 §12 Q2

## 1. 사실 (코드 확인)

1. `gui/main/daemonControl.ts::tickAutoStart` 는 `startDaemon` 이 pid 를 돌려주는 즉시 *"데몬 자동 START 성공"* 을 보낸다 — spawn 성공만 본다.
2. 데몬이 기동 직후 스스로 끝나는 경로가 있다: pid 락 · 재배치 락 · 계좌 잠금(`accountLock.mjs`) · 다른 PC 가드(`hostGuard.mjs` `OTHER_HOST_LIVE`·`LOST_RACE`) · 부팅 중 fatal(`main().catch → exit(1)`).
3. 배지: `startDaemon` 이 `lastGuiStartedDate = 오늘` 을 찍고 `buildAutoStart` 는 그것을 `NOT_STARTED` 보다 먼저 봐서 **`STARTED` 로 남는다** — 렌더러의 `NOT_STARTED` 경고가 뜨지 않는다.
4. `hostGuard.mjs` 거부 문구에 *"GUI 의 '자동 START 성공' 알림은 프로세스 생성까지만 뜻합니다"* 가 이 결함의 임시 보정으로 들어가 있다(`G-BB1 ⓚ` 가 1건을 단언).

## 2. 규칙

- **R1 기동 확인.** spawn 성공 뒤 `AUTO_START_BOOT_CONFIRM_MS`(60초) 동안 자식 종료를 기다린다(기존 `waitForExit` 재사용). 60초는 부팅 경로의 네트워크 왕복(가드 GET+PATCH · KIS 판독 · 미러)이 타임아웃까지 가도 대부분 끝나는 폭이다.
  - 60초 안에 **안 끝났다** → 성공 통지(기존 문구 + *"기동 확인: 60초 생존"*). 반환 `'started'`.
  - 60초 안에 **끝났다** → 실패 통지 1건 *"데몬 자동 START 실패 — 기동 직후 종료"* + 종료 코드 + *"지금 손절 감시가 돌지 않습니다 · 수동 START"*. 반환 `'failed'`. 사유 원문은 데몬이 이미 보낸 직전 알림/로그가 소유한다 — ⛔ 로그·stderr·경로를 텔레그램에 싣지 않는다(`premarket.ts:634` 판단 유지).
  - 기동 실패가 아닌 종료 → 알림 없음(로그만 · 거짓 경고 금지): ① 사용자 GUI STOP ② **exit 0**(웹 원격 STOP·신호 — 부팅 거부는 전부 `main().catch → exit(1)`) ③ 창 안에 새 자식이 이미 감시 중(`'error'` 로 정리된 자식 뒤 수동 START · 리뷰 1회차 권고).
- **R2 배지.** R1 실패 시 `autoStartOutcome = { key, label: '기동 직후 종료' }` · 그 사이 새 자식이 없으면(`child === null`) `lastGuiStartedDate = null` → `buildAutoStart` 가 `NOT_STARTED`. 사용자가 그 뒤 수동 START 하면 기존 계약대로 `STARTED`.
- **R3 문구 정리.** `hostGuard.mjs` 의 임시 보정 줄을 지운다(이제 GUI 가 사실을 말한다) · `G-BB1 ⓚ` 는 *"거부 문구에 '자동 START 성공' 0건"* 으로 성질을 바꿔 잰다.

## 3. 비범위 — ⛔

- ⛔ `AG`·`AP` 판정 경로(슬롯 소비·지연·09:20 상한·`dueTrigger`)를 바꾸지 않는다 — 확인 대기는 **슬롯 소비 뒤**에 일어나고 재시도·소급 실행을 만들지 않는다.
- ⛔ 수동 START 경로 무변경(사용자가 화면을 보고 있다).
- ⛔ 데몬 재기동 자동화 금지(실패는 사람 개입 · 기존 `failed` 규약 승계).
- ⛔ 60초 뒤의 사망은 이 스펙 밖이다 — GUI 무응답 감시·감시자 v7 이 소유한다.

## 4. 게이트 `G-BC1`

ⓐ 가짜 리포(`engine/daemon.mjs` = 즉시 `exit(3)`)로 실경로 → `'failed'` · 알림 1건(“기동 직후 종료”·“종료 코드 3” · 성공 0) · 배지 `NOT_STARTED`/`기동 직후 종료`.
ⓑ 가짜 리포(오래 사는 프로세스) + 확인 창 단축 → `'started'` · 성공 알림 1건 · 배지 `STARTED`.
ⓒ 확인 창 중 STOP → 알림 0.
ⓓ 소스: 성공 문구가 `waitForExit(` 뒤에만 있다 · `hostGuard.mjs` 에 “자동 START 성공” 0건.
