# 스펙: 후보 `CZ` — GUI 제어 탭 경고 통합 (같은 사유 한 번 · 한 자리)

- **상태:** ✅ 완료 (2026-10-26 · Q1~Q3 권장대로 판정 · 구현·리뷰 차단 0 · G-CZ1~4 · Electron 실물 캡처 5종 — 모드·주소 불일치 · live · live+주소 불일치(다중 사유) · 정상 · 키 누락/`.env` 없음은 온보딩 화면으로 가서 제어 탭에 도달하지 않음을 확인)
- **출처:** 2026-10-26 디자인 평가 1·2차 — *"GUI 제어 탭에 경고가 7개 이상 동시에 뜬다. '모드·주소 불일치'가 헤더 칩·상단 칩·빨간 박스로 3번 반복된다"*
- **크기:** S~M (렌더러만 · `gui/main` 판정 무변경 · 새 IPC 0)
- **범위:** GUI 전용(웹에는 제어 탭이 없다). 엔진·매매 코드 0줄.

## 0. 착수 실측 — 지금 무엇이 어디서 뜨나

빈 데이터 루트 + KIS 키만 있는 `.env`(`KIS_BASE_URL` 없음)로 Electron 을 띄워 찍은 제어 탭 기준(2026-10-26).
경고가 나오는 **출처는 다섯 곳**이고, 같은 사실이 여러 출처에서 동시에 그려진다.

| # | 출처 | 위치 | 판정 소유자 | 내용 |
|---|---|---|---|---|
| A | `DaemonStatusBar` | **고정 헤더**(모든 탭) | main `daemonControl.ts` | 모드 배지(`데몬 모드 미확인`·모의·`실거래 LIVE`) · 가동 배지(`매매 루프 정지` 등) |
| B | `StatusBadges` | 제어 탭 맨 위 줄 | 렌더러(`settings.env` 판독) | 칩 6종 — `readError`·`required`·`baseUrl`·`live`(차단 빨강) · `telegram`(주황) · `mode`·`mobile`(회색) + 모바일 QR · 용어. **누르면 설정의 해당 항목으로 간다** |
| C | `DaemonControl` 헤더 배지 | 패널 첫 줄 | main `startBlocked`·`status` | `startBlocked.reason` / `데몬 정지` / `하트비트 지연` / `외부 기동(CLI)` / `가동 중` |
| D | `DaemonControl` 빨간 상자 | 버튼 아래 | main `startBlocked.detail` · `actionError` | 차단 사유 본문 · 직전 조작 실패 |
| E | `DaemonControl` 문장 배지(`.staleBadge`) | 패널 곳곳 | main `buildAutoStart`·`keepAwake`·`premarket` | 자동 START `DEFERRED`·`NOT_STARTED`·`MISSED` · 아침 절전 · 오늘 계획 없음 |

(그 밖에 `BT` 원격 모름 보유 경고 · 재배치·동기화 구역의 자기 오류는 각 구역 안에 있고 중복이 없다 — 이번 범위 밖.)

### 0.1 중복 — 같은 사실이 몇 번 그려지나

| 사실 | B 칩 | C 배지 | D 상자 | 합계 |
|---|---|---|---|---|
| `.env` 판독 실패 | `.env를 읽을 수 없습니다` | `.env 판독 실패` | 본문 | **3** |
| 필수 설정 누락 | `필수 설정 누락 — 데몬 기동 불가 (…)` | `필수 설정 누락` | 본문(같은 키 목록) | **3** |
| 모드·주소 불일치 | `거래 모드와 KIS 주소 불일치 — 기동 불가` | `모드·주소 불일치` | 본문 | **3** |
| `TRADING_MODE=live` | `실전(live) 설정 — GUI에서는 기동하지 않습니다` | `TRADING_MODE=live` | 본문 | **3** |
| 데몬이 안 돈다 | — | `데몬 정지` | — | 헤더 A `매매 루프 정지` 와 **2** |

재배치 실행 중 · 계획 편성 중은 B 에 칩이 없어 C+D **2번**이다(이건 중복이라기보다 배지+본문 구조). `.env` 없음은 B 가 env 판독상 "필수 설정 누락(전 키)" 칩으로 낼 것으로 **추정**한다 — 착수 시 실측으로 확인(⚠️ 미측정).

### 0.2 왜 문제인가

- 같은 빨강이 세 번 나오면 **경고 수가 실제 사유 수보다 많아 보이고**, 진짜 다른 경고(텔레그램 꺼짐·자동 START 놓침)가 묻힌다 — 이 프로젝트가 스스로 적어 둔 *"거짓 경고가 진짜 경고를 죽인다"* 와 같은 결이다.
- 사유는 C(짧은 말)·B(다른 말)·D(긴 말)로 **문구가 셋 다 다르다** — 같은 사실인지 다른 사실인지 사용자가 맞춰 봐야 한다.
- 고칠 곳으로 가는 길(설정 열기)은 B 칩에만 있다 — D 상자를 읽은 사람은 위로 올라가 칩을 찾아야 한다.

## 1. 규칙

### R1. 기동 차단은 **상자 하나**가 말한다

`status.startBlocked != null` 이면 패널 버튼 줄 **바로 아래**(지금 D 자리)에 차단 상자 1개를 그린다.

- 제목 줄: `✕ 기동 불가 — {startBlocked.reason}` (기호 + 글 — 색만으로 가르지 않는다).
- 본문: `{startBlocked.detail}` 그대로(⛔ 렌더러가 사유 문구를 다시 쓰지 않는다 — 사본이 생긴다).
- **행동 버튼**: 사유가 설정으로 고칠 수 있는 것이면 `설정에서 고치기 →` (해당 구역으로 이동). 매핑은 §2 표 1벌.
  재배치·편성 실행 중(지연 사유)은 버튼 없음 — 기다리면 풀린다.

### R2. 패널 헤더 배지(C)는 **상태만** 말한다

- 차단이면 `✕ 기동 불가`(빨강) — 사유는 R1 상자가 말한다(⛔ 배지에 `reason` 을 다시 싣지 않는다).
- 그 밖(`데몬 정지`·`하트비트 지연`·`외부 기동`·`가동 중`)은 현행 그대로.

### R3. 상단 칩 줄(B)은 차단 상자가 말하는 **그 사유의 칩 하나만** 내지 않는다

> **구현 개정(리뷰 권고):** main 은 첫 사유 하나만 돌려준다 — 차단 칩을 전부 숨기면 두 번째 사유(예: live 와 주소 불일치가 함께)가 첫 사유를 고칠 때까지 사라졌다. `StatusBadges::BLOCK_CHIP_KEY`(사유 → 칩 key · `BLOCK_SECTION` 과 같은 사유 집합 · G-CZ2)로 **그 칩만** 숨긴다. 아래 원 문안의 "4종" 은 이 개정으로 대체됐다.

> **함께 반영(리뷰 권고):** ① 계획 없음 참조 줄은 지시하지 않는다(`… — 아래 장전 브리핑 구역 참조.` · 편성 마감 뒤엔 실행 버튼이 잠긴다) ② 설정으로 못 고치는 사유(재배치·편성 실행 중) + 자동 START 대기 중이면 상자 제목이 `⏸ 기동 대기 — …`(대기 배지와 엇갈리지 않게) ③ 패널 배지는 데몬이 돌고 있으면 실행 상태가 먼저 — `기동 불가` 는 정지일 때만.

(원 문안)

- 조건: `startBlocked != null`(R1 상자가 실제로 그려지는 조건과 **같은 값**)일 때만 `level: 'blocked'` 칩 4종(`readError`·`required`·`baseUrl`·`live`)을 숨긴다.
- `startBlocked == null` 인데 env 판독이 차단을 말하면(main·렌더러 판독 시점이 어긋난 순간) **칩을 그대로 낸다** — ⛔ 경고를 잃는 방향의 통합은 하지 않는다.
- 주황(`telegram`)·회색(`mode`·`mobile`)·QR·용어는 현행 그대로(3단 색 위계 `StatusBadges` 주석 유지).

### R4. 문장 경고(E)는 **박스 하나에 줄로** 모은다

자동 START `NOT_STARTED`·`MISSED` · 아침 절전 · 오늘 계획 없음이 동시에 뜰 수 있다(지금은 주황 상자 3~4개가 흩어져 있다).

- 패널 안 차단 상자(R1) 아래에 `오늘 확인할 것` 상자 1개 — 각 줄은 지금 문구 그대로, **심각도 순**:
  1. 손절 감시가 지금 0 인 것(`NOT_STARTED`·`MISSED`)
  2. 오늘 계획 없음(`pmStale`)
  3. 아침 절전(`morningSuspend`)
- `DEFERRED`(대기 중 — 회색 · "수동 기동 필요 없음")는 경고가 아니라 **상태**라 이 상자에 넣지 않고 현행 자리에 둔다.
- 줄이 0개면 상자를 그리지 않는다.
- ⚠️ 장전 브리핑 구역의 `오늘 매매계획이 없습니다` 는 그 구역의 실행 버튼과 붙어 있어야 의미가 산다 — **옮기지 않고** 상자에는 "장전 브리핑 구역 참조" 한 줄만 둘지 §7 Q3 에서 정한다.

### R5. 헤더(A)는 건드리지 않는다

`DaemonStatusBar` 는 TabShell 고정 헤더의 안전 표시다(CLAUDE.md 확정 결정 · `live` 배지는 어느 화면에서도 사라지면 안 된다). C `데몬 정지` 와 A `매매 루프 정지` 의 2중 표시는 **패널 상태 vs 전역 안전 표시**라 축이 다르다 — 정리 여부는 §7 Q1.

## 2. 사유 → 설정 구역 매핑 (R1 버튼 · 1벌)

`startBlocked.reason` 문자열은 main `checkStartBlocked` 가 소유한다. 렌더러는 **알려진 값만** 매핑하고 모르는 값은 버튼을 내지 않는다(⛔ 추측 매핑 금지).

| `reason` | 구역(`SettingsSection`) |
|---|---|
| `.env 판독 실패` | `kis` |
| `.env 없음` | `kis` |
| `필수 설정 누락` | `kis` |
| `TRADING_MODE=live` | `mode` |
| `모드·주소 불일치` | `mode` |
| `AUTO_START_ROLLOVER_DEFER_REASON` · `AUTO_START_DEFER_REASON` | 버튼 없음(지연 사유) |

⚠️ main 의 reason 문자열이 바뀌면 매핑이 조용히 빈다 → 게이트 G-CZ2 가 main 의 리터럴과 매핑 키를 대조한다.

## 3. 불변식 — ⛔

1. **경고를 잃지 않는다.** 지금 1개 이상 그려지던 모든 조건은 바뀐 뒤에도 1개 이상 그려진다(§5 행렬).
2. **판정은 main 이 한다.** `checkStartBlocked`·`effectiveStartBlocked`·`buildAutoStart`·`keepAwake` 무변경 — 렌더러는 그리기만(현행 규약).
3. **문구 원문 유지.** `startBlocked.detail`·자동 START·절전·계획 없음 문장은 바꾸지 않는다. 특히 ⛔ 텔레그램 칩 `알림 꺼짐 — 체결돼도 알려주지 않습니다`(`TG3` 게이트) · ⛔ `DEFERRED` 문구에 "수동 기동"·"수동 START" 금지(`scripts/test-gate.mjs` L2556~2563 · U-2/AP 잠금) · ⛔ `DaemonControl.tsx` 아침 시각 리터럴 0건(`triggerTime`·`deferDeadline` 은 main 소유).
4. **버튼 동작 무변경.** 드라이런·모의 기동·정지 버튼의 `disabled`·`title`·확인창(C-1~C-3) 그대로.
5. **헤더 안전 표시 무변경**(R5) · **새 IPC 0** · 웹 무변경.
6. ⛔ **장후 정산 CLI 명령 안내를 되살리지 마라**(`DaemonControl.tsx` 2026-09-22 조항 — 이 스펙의 상자 문구에도).

## 4. 구현 배정

| 파일 | 변경 |
|---|---|
| `gui/renderer/src/components/StatusBadges.tsx` | 칩 목록을 순수 함수 `statusBadgeItems(env, { suppressBlocked })` 로 꺼내 export(값 단언용) · prop `suppressBlocked` |
| `gui/renderer/src/App.tsx` | `suppressBlocked={daemon.status?.startBlocked != null}` · `DaemonControl` 에 `onOpenSettings={openSettings}` |
| `gui/renderer/src/components/DaemonControl.tsx` | R1 상자(제목·본문·버튼) · R2 배지 · R4 `오늘 확인할 것` 상자 · 매핑 상수 `BLOCK_SECTION` 1벌 |
| `gui/renderer/src/components/DaemonControl.module.css` | 상자 스타일(기존 `.alert` 계열 재사용 · 모션 0) |
| `scripts/test-gate.mjs` | G-CZ1~4 |

담당: `dashboard-designer`(구현) → `code-reviewer`. 워크플로우 D.

## 5. 게이트

- **G-CZ1 ★★ 경고 보존 행렬(값)** — `statusBadgeItems` 를 env 픽스처 × `suppressBlocked` 로 돌려: ① `suppressBlocked=false` 면 현행과 같은 칩 목록 ② `true` 면 차단 4종만 빠지고 나머지는 같다 ③ **`startBlocked` 가 있을 때만 `true` 가 된다**(App 배선 grep: `suppressBlocked={daemon.status?.startBlocked != null}` 1곳).
- **G-CZ2 ★ 매핑 대조** — `BLOCK_SECTION` 의 키가 `gui/main/daemonControl.ts::checkStartBlocked` 의 `reason:` 리터럴 집합의 부분집합 · 지연 사유 2종은 매핑에 없다 · 모르는 reason 은 버튼 0.
- **G-CZ3 소스** — `startBlocked.reason` 렌더는 R1 상자 1곳(배지에 0) · `startBlocked.detail` 렌더 1곳 · R4 상자 줄 순서(NOT_STARTED/MISSED → pmStale → morningSuspend) · `DEFERRED` 는 상자 밖.
- **G-CZ4 회귀 잠금 승계** — TG3 텔레그램 문구 · DEFERRED "수동" 금지 · 아침 시각 리터럴 0 · CLI 명령 0(`settle-day.mjs`·`rollover-lines.mjs` 문자열이 렌더러 tsx 본문에 0건).
- **실물(스크린샷)** — 빈 루트 + 가짜 `.env` 4종(키 누락 · `KIS_BASE_URL` 없음 · live · 정상)으로 Electron 헤드리스 캡처 → 사유당 빨강 1자리인지 확인(2026-10-26 평가와 같은 방법).
- 역주입: R3 조건을 `true` 고정으로 바꾸면 G-CZ1 ③이 잡는지 · 매핑 키에 오타를 넣으면 G-CZ2 가 잡는지.

## 6. 비범위

- 헤더(A) 재설계 · 웹 화면 · 경고 문구 재작성 · main 판정 변경.
- 각 구역(재배치·동기화·장후)의 자기 오류 상자.

## 7. 판정 대기 — 사용자에게 묻는 것

- **Q1.** 데몬이 꺼져 있을 때 패널 배지 `데몬 정지` 와 헤더 `매매 루프 정지` 가 둘 다 뜬다. 패널 배지를 **빼고** 헤더만 둘까(헤더가 모든 탭에서 이미 말한다), **남길까**(패널 첫 줄에서 버튼과 함께 읽히는 게 낫다)? — 권장: 남김(경고가 아니라 상태 · 축이 다르다).
- **Q2.** R3 로 차단 칩을 숨기면 그 칩의 "누르면 설정으로" 기능은 R1 상자의 버튼이 대신한다. 상단 칩 줄에서 **차단 칩이 아예 안 보이는 것**이 괜찮은가? — 권장: 예(상자가 같은 탭 바로 아래에 있다).
- **Q3.** `오늘 매매계획이 없습니다` 를 R4 상자로 **옮길까**, 장전 브리핑 구역(실행 버튼 옆)에 **남기고** 상자에는 참조 한 줄만 둘까? — 권장: 남김 + 참조 줄(버튼과 떨어지면 행동 연결이 끊긴다).

면책: 화면 설계 문서이며 투자 자문이 아니다.
