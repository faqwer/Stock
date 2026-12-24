# 스펙: `TRADING_MODE=live` 전환 — 소액 실측(L0) + GUI 자동화 live 개방

> 상태: ✅ **기획 확정 2026-12-22 (NQ1~NQ6 권고 ⓐ 확정 — 사용자 "그래 진행")** · ✅ 구현(C1~C7)·리뷰·커밋·mini_pc 배포 2026-12-22(`5a7d50f`) · 이전: 2회차 · 사용자 판정 반영 2026-12-22 (1회차 Q1~Q12 판정 + 신규 판정 *"GUI 자동화의 live 개방을 L0 에 포함"*) · ✅ **`live` 전환 승인 2026-12-23 — L0 첫날 2026-12-24 · mini_pc 1대**(§1 G7 · 사용자 *"내일 시작 승인"* · G2·G3 미확인을 알린 뒤 받음) · 남은 판정 = §10 NQ1~NQ6
> 잠정 표기: Q3(기간)·Q8~Q10 은 **권고로 잠정 확정**(사용자 별도 언급 없음 · 바꾸려면 말만 하면 된다)
>
> ⚠️ **분석이며 투자 자문이 아니다.** 모의투자 성과는 실거래 성과를 보장하지 않는다. 실계좌 손실은 사용자 책임이다.

### 목적
mini_pc 1대에서 **GUI 자동화 그대로**(08:00 → 08:55 → 09:03 → 장후 패스) 실계좌 100만 원을 돌려 주문·체결·잔고·현금·비용 경로가 모의와 같이 도는지 정해진 기간 실측한다.

### 1회차 → 2회차 변경 요지
| 축 | 1회차 | 2회차(판정) |
|---|---|---|
| 범위 | L0 = CLI 수동 · GUI 개방은 L1 | **GUI 자동화 live 개방을 L0 에 포함**(§7 C3~C6) |
| 자금 | 전용 계좌 100만 원 | 코드 상한 없음 · **기동 시 계좌 현황 텔레그램**(C2 · KIS +0) + L-3·L-6 대조 |
| 키 | 새 키 분리 권고 | 새 발급 없음 — **실전 키 = 데몬·브리핑·정산 · 모의 키 = GUI 분봉 수집 전용**(C5) |
| Supabase | 미러 끔 | **같은 프로젝트 · 미러 켬**(감시자 v7/v8 유지) + **전환일 상태 정리**(§2.2) |
| paper | 병행 | **L0 첫날부터 중지** · 메인 PC 무장 해제(§2.3) |
| 손실 한도 | −5 + 누적 −10% | **현행 유지**(누적 중단선 삭제) |
| PC | 미정 | **mini_pc 1대** |

---

## §0 사실 (실측 근거 · 2026-12-22 코드)

### 0.1 `live` 진입 경로 — GUI 가 막고 있다
| # | 사실 | 근거 |
|---|---|---|
| F1 | GUI 데몬 spawn 은 `TRADING_MODE: 'paper'` + 모의 주소 고정 | `gui/main/daemonControl.ts:726-739` |
| F2 | `.env`·셸 어느 쪽이든 `live` 면 START 거부(*"live는 CLI로만"*) | `daemonControl.ts:376-382` |
| F3 | 다른 KIS 자식도 전부 paper 고정 — `premarket.ts:590-591` · `postmarket.ts:183-184` · `rollover.ts:198-199` · `sync.ts:151-152` · `marketOpenProbe.ts:244-245` · `backtestCollect.ts:128-129`. `settings.ts:459-488::setMode` 는 spawn 이 아니라 `.env` 쓰기이고 `live` 전환을 거부한다(이번 범위에서도 유지) · `backtest.ts:590-603::runnerEnv` 는 KIS 자격을 빈 값으로 지우는 러너라 KIS 무관 | 같은 파일들 |
| F4 | 🚨 **CLAUDE.md 서술이 현행 코드와 어긋난다** — *"`live` 도 자동 대상이나 모드 전환 자체는 수동"*(인간 관문 절). 실제로는 F1~F3 때문에 **`live` 에서 아침 자동화·장후 자동 패스·자동 START 가 하나도 돌지 않는다**(`daemonControl.ts:121-123` 주석: *"live 자동 기동 승인이 나기 전까지 이 조합이 방어선"*). **이 스펙 구현(C3~C6)으로 그 서술이 참이 된다.** ⛔ CLAUDE.md 는 지금 고치지 않는다 — 구현 커밋 때 같이 고친다(§배정) | 코드 |
| F5 | 엔진·스크립트에는 `live` 거부가 없다(`nxt-probe.mjs:147` 만 모의 전용). TR 은 `TRADING_MODE` 로 고른다 — 주문 `order.mjs:47-51`(실전 `TTTC0012U`·`TTTC0011U`·`TTTC0013U`) · 잔고 `TTTC8434R` · 주문가능 `TTTC8908R` · 체결 `TTTC0081R`(`balance.mjs`) | 코드 |
| F6 | **엔진에는 모드·주소 정합 검사가 없다.** `isPaper` 는 `TRADING_MODE`(`order.mjs:42`), 서버는 `KIS_BASE_URL`(`auth.mjs:17-23`)에서 따로 온다. 정합 검사 `envFile.ts::baseUrlMismatch`(233-246)는 GUI 에만 있다 | 코드 |
| F7 | `KIS_ACNT_PRDT_CD` 는 빈 값만 본다 — 상품코드 화이트리스트(SystemDesign §4.4 2층)는 미구현(값 체계 확인 필요) | `order.mjs:36` |
| F8 | `envFile.ts::modeOf`(215)는 모르는 값을 `paper` 로 접는다(표시용) · `declaresLive`(210)는 선언 하나라도 `live` 면 참. **엄격 판독(중복 불일치·오타 거부)은 없다** | 코드 |
| F9 | 렌더러에 **LIVE 배지가 이미 있다** — `DaemonStatusBar.tsx:37-38`(하트비트 `status.mode`) · `App.tsx:435-436`(스냅샷 `mode`) · `StatusBadges.tsx:116-123`(`env.mode`). 셋 다 main 이 준 값이다. 단 `StatusBadges` 는 live 를 **차단(빨강) 칩 "GUI에서는 기동하지 않습니다"** 로 그리고 `SettingsView.tsx:519-555` 는 *"아무것도 실행할 수 없습니다"* 를 쓴다 | 코드 |
| F10 | `auth.mjs::kisConfig(overrides)`(16) 가 `{baseUrl, appKey, appSecret}` 덮어쓰기를 받는다 · 토큰 캐시 키 = `baseUrl|appKey 앞 8자`(39-41) — 모의·실전 키 동시 사용 시 캐시가 갈린다 | 코드 |

### 0.2 상태·미러 — 같은 Supabase 를 쓸 때 무엇이 섞이나
| # | 사실 | 근거 |
|---|---|---|
| F11 | 상태 파일은 `STOCK_ROOT` 하나 · 모드로 갈리지 않는다(`--dry-run` 축만) | `engine/paths.mjs` |
| F12 | 미러 `positions`·`orders`·`fills` 는 `dry_run` 축만 갈린다 · `mode` 는 하트비트에만 | `mirror/map.mjs` |
| F13 | `orders`·`fills` 멱등 키 = `orderId|ts`(`map.mjs:277-281`) — 새 원장을 쓰는 live 행이 옛 모의 행과 충돌하지 않는다. 대신 **웹 이력에서 모의·실전을 구분할 컬럼이 없다**(날짜로만 구분) | 코드 |
| F14 | `sync-state` 포지션 판정(`engine/sync/decide.mjs::planPositions`): **(원격만 · KIS 0) = 추가하지 않음**(724) — 빈 실계좌에는 옛 모의 행이 들어오지 않는다. 그러나 **(로컬·원격·KIS) 셋 다 있으면 `holdingDays` 큰 문서가 이기고 손절선은 높은 쪽으로 병합**(669-706) → live 가 **옛 모의 원격 행과 같은 티커**를 사면 그 행이 live 문서를 덮을 수 있다. ⇒ **원격 실거래 파티션 정리가 필수**(§2.2 S-R4) | 코드 |
| F15 | 하트비트는 단일 행 `id=eq.1` · 다른 PC 데몬이 살아 있으면 `OTHER_HOST_LIVE`/`LOST_RACE` 로 거부(`hostGuard.mjs`). **두 PC 가 08:55 에 동시 자동 START 하면 한쪽이 진다** — 메인 PC paper 가 이기면 mini_pc live 가 그날 무감시다 ⇒ 메인 PC 무장 해제 필수(§2.3) | 코드 |
| F16 | 메인 PC 의 `sync-state`(1단계 첫 스텝)가 원격 positions 를 자기 KIS(모의) 잔고로 중재한다 — live 행을 **원격에서 지울 수 있다**(push 집합 밖 행 삭제 `sync-state.mjs:682`) ⇒ 같은 이유로 메인 PC 의 Supabase 키를 비운다 | 코드 |
| F17 | 계좌 잠금은 OS 임시폴더 · 키 = 계좌번호 해시 + 모드 — PC 단위 | `accountLock.mjs` |

### 0.3 잔고 대조·자금 — E-3 · Q2
| # | 사실 | 근거 |
|---|---|---|
| F18 | 기동 대조는 `getBalance()` 1회(`daemon.mjs:1992`) — 응답에 계좌 요약 `summary.cash`(=`dnca_tot_amt` 예수금)·`summary.totalAssets`(=`tot_evlu_amt` 총평가)가 **이미 들어 있는데 버린다**(`balance.mjs:149-159` · `daemon.mjs` 는 `.positions` 만 씀) | 코드 |
| F19 | 기준 자산의 현금은 오늘 계획이 없으면 기동 시 `getOrderableCash()`(`TTTC8908R` · `daemon.mjs:2214`) 1회 · 출처 `cashSource` 로 남는다 · 08:55 자동 START 는 계획(09:03) 전이라 항상 KIS 경로 | 코드 |
| F20 | ⇒ 예수금·주문가능현금·총평가 **세 값을 KIS 추가 호출 0 으로 보고할 수 있다**(C2) | 추론(F18·F19) |
| F21 | 대조 판정은 자동 보정 0 · 기동 거부 0 · 텔레그램 1건. UNTRACKED 는 손절·익절·청산 어느 경로에도 없다 · 대조는 기동 시 1회뿐 | `daemon.mjs:1980-2054` · ARCHITECTURE §9-8 |
| F22 | 🚨 **자금 상한 코드가 없다**(Q2 판정으로 만들지 않는다) — 매수 예산은 `ord_psbl_cash`·기준 자산에서 나온다. 100만 원의 실체는 **입금액**이다 | 코드 |

### 0.4 현금 현물 4층 방어(운영규칙 4)의 실전 성립 — 1회차와 같다
1층 계좌 설정(증거금 100% · 신용 미약정)은 사용자 확인(§2.1 S3) · 2층 상품코드 화이트리스트 미구현(F7 · 사람 확인으로 대신) · 3층 `cashGate`·`classifyCashBlock`·TR/`ORD_DVSN` 화이트리스트·매도 ≤ `hldg_qty` 구현 · 4층 선발 필터 구현. ⚠️ 실전 `ord_psbl_cash` 가 증거금 100% 계좌에서 예수금 이하인지 **미실측** → L-6.

### 0.5 키·rate limit
| # | 사실 | 근거 |
|---|---|---|
| F23 | 실전 앱키도 **초당 약 1건**(1,000ms 20/20 · 700ms 이하 `EGW00201`) — `live` 에서도 `KIS_RATE_LIMIT_PER_SEC=0.8` 그대로 | 백로그 3-61 |
| F24 | **GUI 분봉 수집**(`backtestCollect.ts:119-134` → `collect-backtest-data.mjs:187` `kisConfig()`)은 `.env` 의 `KIS_APP_KEY` 를 쓴다. live `.env` 에서는 **실전 키가 수집기로 간다** — 모의 주소면 인증 실패, 주소가 실전으로 새면 **데몬과 같은 키 한도를 나눠** `EGW00201` → 그 tick 손절 판정 유실(P 후보 근거와 같다) | 코드 |
| F25 | `scripts/analysis/minute-collect-live.mjs` 실전 모드는 `.env.collect` 의 실전 키를 쓰고 **시간 차단이 없다**(평일 07:50~22:00 차단은 `--paper` 만 · 71-72) — 그 키가 이제 매매 키다(Q4 *"새 키 발급 없이"*) | 코드 |

### 0.6 성과 근거 — 1회차와 같다
3-70 기각 · 3-71 전부 무효 · 100만 원 V0 P3 +17.47%/MDD −7.31% · 최근 6개월 −1.65%. **L0 는 수익성 검증이 아니라 경로 검증이다.**

### 0.7 백로그 이관 항목 — 1회차 표 그대로 + 처리 변경
`AK` TG6 → L-2 · `BQ` → L-9 · `GK` 잔여 → L-4·L-5·L-7·L-8 · `FX` → L0 범위 밖(Q9 잠정) · `S` → L-11 프로브만(Q8 잠정) · `BG` R5·한도 → 0.8 유지로 소멸 · L-10 확인 · `FU` → V0 그대로 · `CV`·`EL`·`F`-잔여 → 해당 없음. **변경: "L1(GUI 개방)" 으로 미뤘던 항목은 이 스펙 §7 로 들어왔다.** 남는 L1 = 상품코드 화이트리스트 · NXT · `S` 운영 연결 · §7.1.4 체크리스트 강제.

---

## §1 선행 조건 게이트 — 전부 닫혀야 L0 를 시작한다

| # | 조건 | 상태(12-22) |
|---|---|---|
| G1 | `GK`·`GN` 두 PC 같은 날 배포(2026-12-30 장후 ~ 2027-01-04 07:50) | ✅ mini_pc 2026-12-22(`5a7d50f`) · 메인 PC 는 무장 해제(§2.3)라 대상 아님 |
| G2 | `GK` 실물 확인 2 — **모의에서** 배포 뒤 첫 주문일 `FILL_CONFIRMED` 에 `confirmedBy` 없음 | ⏳ |
| G3 | `GN` 2027-01-04 실물 확인 — **모의에서** | ⏳ |
| G4 | 이 스펙 §10 NQ 판정 → §7 구현 → `code-reviewer` 차단 0 → 커밋 → **mini_pc·메인 PC 같은 날 설치본 갱신**(BB·BT 조항) | ✅ mini_pc 2026-12-22(`5a7d50f` · 설치본이 아니라 리포 GUI) · 메인 PC 는 무장 해제(§2.3)라 대상 아님 |
| G5 | **리허설 R0** — 새 빌드로 **모의 1거래일 GUI 전자동**이 회귀 없이 돈다(모드 파생이 paper 에서 현행과 같은 env 를 만든다) | ✅ 2026-12-23(주문 0건인 날 · 아래 "G5 결과") |
| G6 | 백로그 "실운영 전 선결 과제" 결함 0 재확인 · TG6 는 당일(L-2) | 결함 0 ✅ |
| G7 | 사용자 **명시적 `live` 승인**(운영규칙 5) — 별개 발언 | ✅ 2026-12-23 *"내일부터 라이브로 돌릴거다"* → *"내일 시작 승인"* · **G2·G3 을 기다리지 않는다**(사용자 판정) — G2 는 L-4(첫 매수 체결)가, G3 은 2027-01-04 실전 당일 관찰이 대신한다 |

**순서:** G1 → G2·G3(모의) ∥ G4 구현·리뷰 → G4 배포 → G5(모의 1일) → G7 → **전환일 장후 정리(§2.2)** → **L0 첫날**. 모의 운영은 **전환일 장후까지** 돌고 L0 첫날부터 중지한다(Q6). ~~가장 이른 L0 첫날 ≈ 2027-01-07 이후~~ → **L0 첫날 2026-12-24**(G7 판정).

---

## §2 전환 절차

**원칙:** 키·계좌번호·입금·`.env` 편집·SQL 실행은 **사용자가 직접** 한다. 에이전트는 실계좌 키를 읽거나 쓰지 않는다(운영규칙 8). ~~**GUI 에 live 로 바꾸는 화면은 없다 — `.env` 수동 편집만**~~ → **GO-2 로 대체(2026-12-22 사용자 판정)**: 모드 전환은 GUI 설정의 전환 버튼(S-R2·S-R3·S-R5 를 수행 · 아래 수동 절차는 복구용). 키·계좌 입력·SQL(S-R4)·G7 승인은 여전히 사람이다.

### 2.1 계좌·키 (사람)
| 단계 | 내용 |
|---|---|
| S1 | 실계좌에 **100만 원** · 기존 보유 0 · L0 중 **수동 매매·추가 입금 금지**(F21·F22). 잔액은 C2 기동 보고(§7)로 매일 아침 확인 |
| S2 | 실전 앱키 = **`.env.collect` 에 있던 기존 실전 키를 매매 키로 전용**(Q4 · 새 발급 없음). `.env.collect` 는 메인 PC 에서 **삭제 권고**(NQ3 — 남기면 C6 시간 차단이 막는다) |
| S3 | 증권사 설정 확인: ① 위탁증거금률 100% ② 신용(융자·대주) 미약정 ③ 주식 위탁계좌 상품코드(**확인 필요** — 종합계좌 `01` 로 알려져 있으나 문서 재확인) ④ 수동 매매 병행 안 함. 사용자 자기 확인 — 시스템은 검증 못 한다 |

### 2.2 전환일 장후 — mini_pc 상태 정리 (사람 · 순서가 규칙이다)
**판단: 새 데이터 루트가 아니라 "같은 루트에서 `state/` 를 통째로 백업으로 옮기고 화이트리스트만 되돌린다"(NQ1 권고).** 이유 — ① 무엇을 지울지(블랙리스트)를 세면 하나를 빠뜨리는 순간 모의 원장이 live 판정에 들어온다(`trades.jsonl` 은 일일 손실 이월·`DE` 재진입 차단·기준 자산 BM 판정의 입력이다). 화이트리스트는 빠뜨려도 **첫 실행 경로**로 떨어질 뿐이다(시장 사실은 다음 장후에 다시 생긴다). ② 새 루트는 GUI 데이터 폴더 전환·`cache/`·`logs/`·`.env` 경로를 함께 옮겨야 해 착오 축이 늘어난다. ③ 백업은 이동 한 번이라 원본이 그대로 남는다.

| 단계 | 내용 |
|---|---|
| S-R1 | 그날 모의 **장후 자동 패스 완료 확인**(GUI 장후 배지) → mini_pc **GUI 종료** · 데몬 pid 없음 확인 · 메인 PC 도 데몬·GUI 없음(§2.3) |
| S-R2 | **(GO-2: GUI 전환 버튼이 수행 · 수동 절차는 복구용으로 남김)** `<데이터 루트>\state` → `<데이터 루트>\state.paper-<YYYYMMDD>` 로 **이름 변경**(복사 아님 · 원자적) · 빈 `state\` 생성 |
| S-R3 | **(GO-2: GUI 전환 버튼이 수행 — 목록 원천은 이 행 · 코드 상수 `modeSwitch.ts::STATE_CARRY_OVER` 를 `G-GO8` 이 대조)** 백업에서 **화이트리스트만 복사**: `settings.json` · `strategies.json` · `sync-base.json`(앞 둘과 짝 — 빠지면 다음 동기화가 첫 대면 충돌로 settings 묶음을 막는다) · `regime.json` · `sector-map.json` · `candles\`(폴더) · `leader-l1-alerts.json` · `key-expiry-alerts.json`. ⛔ **그 밖은 전부 백업에 남긴다** — 특히 `positions*.json` · `trades.jsonl` · `trades-damage.json` · `daily-risk*.json` · `plan-*` · `premarket-*` · `snapshot*` · `mirror-cursor.json` · `daemon.pid` · `daemon-status.json` · `kis-lease.json` · `notif-*` · `postmarket-run.json` · `sync-last.json` · `backtest-collect-run.json`. `cache\`·`logs\` 는 손대지 않는다(시장 사실·로그). 새 `state` 에는 보유 0 인 `positions.json` 을 **새로** 만든다(옛 파일 사본이 아니다 · 2026-12-23) |
| S-R4 | **원격 실거래 파티션 정리**(Supabase SQL Editor · 사용자 실행 · F14): `delete from public.positions where dry_run = false;` · `delete from public.watchlist where dry_run = false;`(**확인 필요**: `watchlist` 에 `dry_run` 컬럼이 있는지 — 없으면 `delete from public.watchlist;` 가 아니라 구현자가 스키마로 확인한 식을 쓴다) · 확인 `select count(*) from public.positions where dry_run = false;` = 0. `orders`·`fills`·`trades` 이력은 **남긴다**(F13 · ~~웹에서 모의 기록이 섞이는 것은 표시 문제로 수용 · 전환일 날짜로 구분~~ → **2026-12-23 사용자 판정: 모의 `fills` 는 드라이런 파티션으로 · 모의 `daily_risk` 는 `paper_archive` 백업으로 분리** · SQL 은 아래 "모의 기록 분리" 절) |
| S-R5 | **(GO-2: GUI 전환 버튼이 수행 — 백업 이름은 `.env.<모드>-<YYYYMMDD-HHmmss>` · 실전 키·계좌는 설정의 "실전 계좌" 섹션에 먼저 저장 · 수동 편집은 복구용)** mini_pc `.env` 편집: `TRADING_MODE=live` · `KIS_BASE_URL=https://openapi.koreainvestment.com:9443` · `KIS_APP_KEY`/`KIS_APP_SECRET` = 실전 키 · `KIS_CANO`/`KIS_ACNT_PRDT_CD` = 실계좌 · **`KIS_PAPER_APP_KEY`/`KIS_PAPER_APP_SECRET` = 기존 모의 키**(C5 · 분봉 수집 전용) · `KIS_RATE_LIMIT_PER_SEC=0.8` · `MAX_DAILY_LOSS_PCT=-5` · Supabase·텔레그램·KRX·DART 는 그대로. **원본 `.env` 는 `.env.paper-<YYYYMMDD>` 로 먼저 복사해 둔다** |
| S-R6 | **장후 live 기동 점검(주문 불가 시간대)** — GUI 를 켜지 않은 채 CLI 로 1회: `STOCK_ROOT=<루트>` + `node --env-file=<루트>\.env engine/daemon.mjs --once`. 확인: C1 통과 · 토큰 발급 · `잔고 대조 정상 — 불일치 0건` · C2 계좌 보고 텔레그램(예수금 ≈ 입금액) · 하트비트 mode=`live`(웹). **확인 필요(구현자):** CLOSED 세션 `--once` 가 대조·기준 자산까지 돌고 주문 경로에 닿지 않는지 드라이런으로 먼저 확인한다. ⚠️ GUI 를 켜 둔 채 하면 백업으로 옮긴 `postmarket-run.json` 때문에 장후 패스가 live 로 한 번 더 돈다(무해하나 알림 소음) |
| S-R7 | `sync-state --check`(KIS 0) — positions 로컬 0 · 원격 0 확인 |
| S-R8 | 다음 날 07:50 이전 GUI 기동 · L-2(텔레그램) · 이후 GUI 전자동 |

### 2.3 메인 PC 무장 해제 (사람 · L0 첫날 전 · F15·F16)
BB 가드는 **살아 있는 하트비트**만 본다 — 동시 기동 경합·메인 PC `sync-state`·미러 push 는 막지 못한다. 그래서 메인 PC 는 **Supabase 에 닿지 않게** 만든다.
1. 메인 PC GUI 를 **종료**하고 Windows 시작 프로그램(자동 실행)에서 뺀다 — GUI 가 꺼져 있으면 08:00·08:55·09:03·장후 패스가 하나도 돌지 않는다(타이머의 주인이 GUI). `AUTO_TRIGGER_ENABLED` 는 코드 상수라 PC 별로 끌 수 없다 — ⛔ 이것을 끄는 커밋을 만들지 마라(mini_pc 자동화까지 꺼진다).
2. 메인 PC **설치본 데이터 루트 `.env`** 와 **리포 `.env`** 둘 다: `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY` 를 **비운다**(미러·`sync-state`·하트비트 전부 조용히 꺼진다 — `SYNC_UNCONFIGURED`) · `TELEGRAM_BOT_TOKEN` 을 **비운다**(실수로 뜬 모의 경로의 알림이 실계좌 채널에 섞이지 않게) · KIS 모의 키는 **남긴다**(분석·`minute-collect-live --paper` 용 · 실전 키와 한도가 갈린다).
3. 메인 PC 에서 `TRADING_MODE=live` `.env` 를 만들지 않는다 — live `.env` 는 mini_pc 1대뿐이다(F17 계좌 잠금은 PC 단위).
4. 확인: 메인 PC 에서 `node --env-file=.env scripts/sync-state.mjs --check` → `SYNC_UNCONFIGURED`.
⚠️ 메인 PC 에서 개발 세션이 `test-gate` 등을 돌리는 것은 무관하다(임시 루트 · 미러 없음).

### 2.4 L0 일과 (GUI 전자동 · 사람은 확인만)
| 시각 | 자동 | 사람이 볼 것 |
|---|---|---|
| 08:00 | 1단계(`sync-state` → 지표 → 국면 → 선발) | 1단계 텔레그램 |
| 08:55 | 자동 START(live) | 60초 생존 성공 알림(`BC`) · **C2 계좌 보고**(예수금·주문가능·총평가) · 대조 정상 |
| 09:03 | 2단계(guest 임대) | 계획 텔레그램 |
| 장중 | 손절·익절 | 체결 텔레그램 · HTS 대조(L-4·L-5) |
| 15:50~ | 장후 패스(settle → leader-l1 → rollover → kis-master → sync) | 요약 1건 |

복구용 CLI 명령은 1회차와 같다(`docs/COMMANDS.md`) — GUI 가 죽은 날만 쓴다.

---

## §3 소액 실측 목록 (L-1 ~ L-12)

판정은 사람이 로그·텔레그램·HTS 로 한다. 결과는 이 표 아래에 날짜와 함께 적는다.

| ID | 항목 | 방법 | 통과 기준 | 실패 시 | KIS |
|---|---|---|---|---|---|
| L-1 | 인증·조회 TR | S-R6 + 첫날 08:55 | 토큰 · `TTTC8434R` · `TTTC8908R` 성공 · `EGW*` 0 | §6 즉시 복귀 · 원인 확인 전 재기동 금지 | +0 |
| L-2 | `AK` TG6 | 첫날 07:50 `scripts/telegram-test.mjs` | 수신 | 채널 복구 전 L0 미시작 | 0 |
| L-3 | 잔고 대조·기준 자산·**C2 보고** | 매일 08:55 | `불일치 0건` · **C2 예수금 = HTS 예수금** · 총평가 = HTS · 기준 자산 ≈ 주문가능현금 + Σ원가 | UNTRACKED ≥1 → §4 · C2 값 ≠ HTS → §6 즉시 복귀(원장 입력 불신) | +0 |
| L-4 | 신 TR 매수 체결 | 자연 발생 | `TTTC0012U` → `FILL_CONFIRMED`(`confirmedBy` 없음) · `output1`·`output2` 키 모의와 동일 · 원장 = HTS | `confirmedBy` 있음 = 관측 기록 · 원장 불일치 = §6 | +0 |
| L-5 | 신 TR 매도 체결 | 자연 발생 | `TTTC0011U` 체결 · 수량 = 원장 · 실현손익 부호 = HTS | 매도 실패 = §6 즉시 복귀 | +0 |
| L-6 | 운영규칙 4 — 현금 | **C2 보고의 주문가능현금 vs 예수금** 매일 + 첫 매수 전후 | ① 매수 전 `ord_psbl_cash` ≤ 예수금(증거금 100% 증거) ② 매수 뒤 감소분 ≈ 체결금액+수수료 ③ 음수 0 · ⚠️ 매도 직후(결제 전)에는 ①이 역전될 수 있다 — **판정은 보유 0·매도 없는 아침 값으로만**(확인 필요: 실전 `ord_psbl_cash` 가 미결제 매도대금을 포함하는지) | ① 실패 = 미수 가능 계좌 → 즉시 중단 · 증거금률 재설정. ⛔ 일부러 미수를 만들지 마라 | +0 |
| L-7 | 미체결 취소 | 자연 발생 | `TTTC0013U` 수락 · 정착 뒤 0주 · 초과 매수 0 | 중복 매수 1건이라도 = §6 | +0 |
| L-8 | 접수 뒤 거부 | 자연 발생 시만 | `rjct_qty>0` 행 거동 관측 | 별도 후보 | +0 |
| L-9 | `BQ` 연속조회 | 데몬 로그 | 관측 시 합본 정상 · 미관측 = *"소액 L0 관측 불가"*(Q10 잠정) | 별도 후보 | +0 |
| L-10 | rate limit | 매일 로그 | 0.8건/초 `EGW00201` 0 · 2단계 guest 정상 · **장후 분봉 수집이 모의 키로 돈다**(C5 로그 `paper-key`) | 반복 → §6 | +0 |
| L-11 | `S` 예약 매도 프로브(Q8 잠정) | 장후 `scripts/backstop-probe.mjs <보유 종목>`(등록 직후 취소) | `CTSC0008U`·`CTSC0009U` 실전 지원 여부 · 잔존 0(HTS) | 취소 실패 → HTS 수동 취소 | ≈3 |
| L-12 | 비용 | 첫 왕복 | KIS 실현손익 vs `settle-day` 차이 = 수수료+세금 · 실제 수수료율 기록 | 설명 안 되면 정산 버그 후보 | +0 |

**L0 기간(Q3 · 잠정):** 최소 **10거래일** 그리고 L-4·L-5·L-12 각 1건 이상 · 상한 **30거래일**(체결 0 이면 *"자연 매매 부족"* 으로 중단·재판단).

---

## §4 UNTRACKED 처리 — 1회차와 같다
1. 시작 전 원장 밖 보유 0(S1) · S-R6·첫날 L-3 이 `불일치 0건` 이 아니면 L0 를 시작하지 않는다.
2. UNTRACKED ≥1 → 엔진 현행(보정 0 · 기동 유지 · 알림 1건). 사람이 그날 판정: 수동 보유 → 정리될 때까지 2단계 생략(**확인 필요: GUI 에서 그날 2단계만 끄는 수단** — 없으면 그날 GUI 를 08:55 START 직후 꺼서 09:03 을 놓치게 한다 · 데몬은 detached 라 계속 돈다) · 원인 불명 → §6 즉시 복귀.
3. 유령·수량 초과/부족 ≥1 → §6 즉시 복귀.
4. ⛔ UNTRACKED 자동 편입·자동 청산 코드 금지 · ⛔ 장중 수동 매매 금지(대조는 기동 시 1회).

## §5 자금·손실 한도 — 현행 유지 · 완화 금지
| 축 | 값 | 원천 |
|---|---|---|
| 계좌 자금 | 입금 100만 원 · L0 중 추가 입금 금지 · **코드 상한 없음**(Q2) | 사람 + C2 보고 |
| 일일 손실(계좌) | `MAX_DAILY_LOSS_PCT=-5` | `.env` |
| 일일 손실(단기·하락장) | 국면값 · DOWNTREND −2 바닥 | 현행 |
| 종목당 비중 | ≤ 20%(`AC`) | 현행 |
| 하락장 | 동시 ≤ 2 · 노출 ≤ 20% | 상수 |
| 전략·매핑 | V0 그대로(S-R3 화이트리스트 복사) | `FU` |

~~누적 −10% 중단선~~ — **삭제**(Q7 판정). ⛔ L0 중 어떤 한도도 완화하지 않는다.

## §6 되돌리기 (live → 중지)
**즉시 복귀 조건:** 원장 불일치(§4-3) · 매도 실패 · 미수 징후 · 중복 주문 · 의도하지 않은 계좌·종목 주문 · C2 값 ≠ HTS · `EGW00201` 반복 · 텔레그램 침묵 · 사용자 판단.

- **보유 0:** GUI STOP → `.env` 를 `.env.paper-<날짜>` 로 되돌리거나 GUI 설정의 *"모의(paper)로 되돌리기"*(현행 `setMode` · 모드·주소만 되돌린다 — 키·계좌는 사람이 바꾼다). 모의 재개 여부는 사용자 판정(그때는 §2.2 를 반대 방향으로 — `state` 를 다시 갈아 끼운다).
- **보유 있음 ⓐ 정상 퇴장(기본):** 2단계만 생략(§4-2 와 같은 수단 · 확인 필요) · 데몬·장후 자동은 전부 청산될 때까지 계속.
- **ⓑ 긴급 퇴장:** 데몬 정지 → HTS 에서 사용자가 직접 전량 매도 → `positions.json` 은 그대로(다음 기동 유령 경보가 정상). ⛔ 에이전트는 주문하지 않는다.

---

## §7 코드 변경

| # | 변경 | 파일 | 크기 |
|---|---|---|---|
| **C1** | 데몬 기동 모드·주소 정합 exit 1(Q12) | `engine/daemon.mjs` | XS |
| **C2** | 기동 계좌 보고 텔레그램(live 만 · KIS +0) | `engine/daemon.mjs` · `engine/notify/templates.mjs`(문구 1함수) | S |
| **C3** | GUI 모드 원천 1곳 — 엄격 판독 + 자식 env 파생 헬퍼 | `gui/main/envFile.ts` | S |
| **C4** | GUI live 경로 개방 — START 차단 교체 · KIS 자식 6곳 paper 고정 → C3 파생 · 당일 모드 일관성 | `gui/main/daemonControl.ts` · `premarket.ts` · `postmarket.ts` · `rollover.ts` · `sync.ts` · `marketOpenProbe.ts` · `settings.ts`(문구·env 상태 1필드) | M |
| **C5** | 분봉 수집 = 모의 키 전용 | `gui/main/backtestCollect.ts` · `scripts/collect-backtest-data.mjs` | S |
| **C6** | `minute-collect-live` 실전 모드 평일 07:50~22:00 차단(NQ3) | `scripts/analysis/minute-collect-live.mjs` | XS |
| **C7** | 렌더러 — live 를 차단이 아니라 경고 배지로 · 문구 | `gui/renderer/src/components/StatusBadges.tsx` · `SettingsView.tsx` · `hooks/useSettings.ts`(타입) | S |
| G | 게이트 `G-LV1`~`G-LV8` + 기존 "GUI 는 live 거부" 단언 반전 | `scripts/test-gate.mjs` · `scripts/test-env-config.mjs` | M |

### 규칙 C1 — 데몬 기동 정합
1. `MODE` ∉ {`paper`,`live`} → 사유 로그 + exit 1.
2. `(MODE === 'live') === kisConfig().isVts` → 불일치 → exit 1 · 메시지에 모드와 `KIS_BASE_URL`(시크릿 아님)만.
3. 위치: `acquireLock()` 앞(**KIS·미러·hostGuard·잔고 대조 전부 앞**) — 실패한 기동이 원격에 흔적을 남기지 않는다. `--dry-run` 에도 적용.
4. GUI 경로는 C3 이 정합 쌍을 심으므로 항상 통과한다 — C1 은 CLI·손편집 `.env` 의 마지막 방어다.

### 규칙 C2 — 기동 계좌 보고 (Q2)
1. `reconcileWithBroker` 가 이미 받은 `getBalance()` 응답의 `summary.cash`(예수금)·`summary.totalAssets`(총평가)를 버리지 않고 보관한다. ⛔ KIS 호출을 더하지 않는다.
2. 기준 자산 확정(`commitBaseEquity`) 뒤 **1건**: `💰 실계좌 현황 (LIVE)` · 예수금 · 주문가능현금(+출처 `kis`/`plan`) · 총평가 · 당일 기준 자산 · 보유 N종목. 대조 알림과 별개 1건(기동당 최대 1).
3. `MODE === 'live' && !DRY_RUN` 일 때만 보낸다 — paper·드라이런 출력은 바이트 불변.
4. 값이 없으면 **0 이 아니라 "확인 불가"**: 잔고 조회 실패(대조 실패 분기) → 예수금·총평가 "확인 불가" · 주문가능현금 조회 실패(`lateBase`) → "확인 불가 — 신규 진입 동결(BM)". ⛔ `|| 0` 세탁 금지.
5. 판정 입력이 아니다 — 보고 전용(어떤 분기도 이 값을 읽지 않는다). 송신 실패는 삼킨다(`notifySafe`).
6. ⛔ 예수금과 주문가능현금의 대소로 경보·동결을 만들지 않는다(L-6 의 *"확인 필요"* — 실전 의미 미실측 · 거짓 경보가 진짜 경보를 죽인다).

### 규칙 C3 — 모드 원천 1곳 (`envFile.ts`)
1. `strictModeOf(text)`: `TRADING_MODE` 선언 값을 전부 모은다(`valuesOf`) → 0개 = `paper`(현행 승계 · 모의 쪽이 안전 측) · 1개 이상이면 **전부 같은 값이고** 소문자·trim 후 `paper`|`live` 여야 한다 · 아니면 `{ ok:false, reason:'거래 모드 판독 불가' }`(오타 `lvie` · `paper`/`live` 혼재 · 빈 값).
2. `childTradingEnv(dataRoot, shellEnv = process.env)` → `{ ok:true, mode, env:{ TRADING_MODE, KIS_BASE_URL } }` | `{ ok:false, reason, detail }`. 순서: `.env` 판독 실패 → `.env 판독 실패` · 부재 → `.env 없음` · `strictModeOf` 실패 · `baseUrlMismatch(text)`(§7.1.3 승계 — 중복 선언 하나라도 어긋나면 거부) · **셸 충돌**: `shellEnv.TRADING_MODE` 또는 `shellEnv.KIS_BASE_URL` 이 비어 있지 않고 `.env` 파생값과 다르면 `{ reason:'셸 환경변수 모드 충돌' }`(값은 싣지 않는다 · 주소만 시크릿 아님).
3. 반환 `env` 의 두 값은 **`.env` 에서 파생한 정합 쌍**이다(`KIS_BASE_URL = BASE_URL_BY_MODE[mode]`). 자식 spawn env 에 이 둘을 그대로 심는다 — 그러면 `--env-file` 과 프로세스 env 중 **어느 쪽이 이기든 자식이 보는 값이 같다**(둘 다 `.env` 출처). 이것이 옛 "paper 고정" 이 지키던 위험(셸 export 로 실전 주소 유출)을 대체한다 — 셸 값은 2의 충돌 검사가 거부하고, 통과해도 spawn env 가 덮는다.
4. `modeOf`(표시용)는 남긴다 · 판정 경로는 `childTradingEnv` 만 쓴다(⛔ 사본 금지).

### 규칙 C4 — GUI live 경로 개방
1. `checkStartBlocked`: `declaresLive || shellMode==='live'` 차단(376-382)과 별도 `baseUrlMismatch` 호출을 **`childTradingEnv` 실패 1개 분기로 교체**한다. 나머지 검사(필수 키·재배치 락·브리핑 등)는 순서 그대로.
2. `startDaemon` spawn env(731·735): `TRADING_MODE: 'paper'`·`KIS_BASE_URL: BASE_URL_BY_MODE.paper` → `childTradingEnv(...).env` 로. 실패면 spawn 하지 않는다(1에서 이미 막힌다).
3. KIS 자식 5곳(`premarket.ts:590` · `postmarket.ts:183` · `rollover.ts:198` · `sync.ts:151` · `marketOpenProbe.ts:244`)도 같은 헬퍼. 실패 = 그 실행 안 함 + **각 경로의 기존 실패 통지**(새 알림 경로를 만들지 않는다 · 자동 경로는 기존 슬롯·래치 소비 규칙 그대로).
4. **당일 모드 일관성:** 데몬이 살아 있거나(pid 생존) 오늘 하트비트(`daemon-status.json` · 오늘 KST · ARCHITECTURE §4.5 *"pid 일치할 때만 신뢰"* 규칙 승계)가 있으면, 그 `mode` ≠ `childTradingEnv().mode` 인 자식 spawn 은 거부한다(사유 `오늘 데몬 모드와 .env 모드 불일치`) — 장중 `.env` 손편집이 장후 정산·재배치를 다른 계좌로 보내는 것을 막는다. 데몬 START 자체는 이 검사 대상이 아니다(전환일 다음 날 아침 = 어제 하트비트라 걸리지 않는다). 장후 패스는 기존 `todayMode`(`rollover.ts:145`) 판독을 재사용한다(⛔ `?? false`·모드 추측 금지 — `Y-5`).
5. 아침·장후 **순서·시각·게이트는 모드와 무관하게 동일**하다 — `STAGE_TIMES`·`AUTO_START_TIMES`·`evaluatePremarketGate`·`BG-2` 임대·`BC` 60초 생존·`AU-4` 첫 스텝·`Y-5` 창 전부 무변경. ⛔ live 전용 분기·시각을 만들지 않는다.
6. `daemonControl.ts:121-123` 주석을 사실대로 고친다(모드는 C3 이 파생 · 방어선은 C1+C3).
7. ~~`settings.ts::setMode` 는 **live 거부 유지**(GUI 전환 화면 없음)~~ **→ GO-2 로 대체(2026-12-22 사용자 판정)** — `setMode` 는 양방향 전환(`modeSwitch.ts`)을 수행한다. 옛 서술: `settings.ts::setMode` 는 live 거부 유지(GUI 전환 화면 없음) — 문구만 *"실전 전환은 `.env` 를 직접 편집합니다(사용자 승인 필요)"* 로. `live→paper` 되돌리기는 그대로. env 상태(IPC)에 `modeProblem: string | null`(C3-1 실패 사유) 1필드를 더한다.
8. ⛔ 웹 START 는 그대로 불가(RLS) · ⛔ 렌더러가 `.env`·`process.env` 를 읽지 않는다.

### 규칙 C5 — 분봉 수집 = 모의 키 전용 (Q4)
1. 새 env 이름 **`KIS_PAPER_APP_KEY` · `KIS_PAPER_APP_SECRET`**(같은 `.env` 안 · NQ6). 수집기 외 판독 0.
2. `collect-backtest-data.mjs` KIS 단계: 키 선택 = `KIS_PAPER_APP_KEY`/`SECRET` 이 둘 다 있으면 → `kisConfig({ baseUrl: BASE_URL_BY_MODE.paper 와 같은 모의 상수, appKey, appSecret })` · 없으면 `TRADING_MODE === 'paper'` 이고 `KIS_BASE_URL` 이 모의 주소일 때만 현행 `kisConfig()` · 그 밖(live 인데 모의 키 없음) → **KIS 단계 건너뜀** `COLLECT_SKIPPED NO_PAPER_KEY`(KRX 단계는 그대로 · exit 0). ⛔ live 에서 `KIS_APP_KEY` 로 폴백하지 않는다.
3. 주소는 **코드 상수**(모의)로만 — env 의 `KIS_BASE_URL` 을 수집기 주소로 쓰지 않는다(실전 주소 유출 차단).
4. `backtestCollect.ts` spawn env: `TRADING_MODE`·`KIS_BASE_URL` 은 C3 파생값을 심는다(수집기가 2의 분기에서 모드를 정확히 본다). 기존 가드(데몬 생존 시 대기 · 07:30~15:40 거부)는 그대로.
5. 로그 한 줄에 키 출처(`paper-key`|`main-key`|`skipped`)만 — 키 값 0.

### 규칙 C6 — `minute-collect-live` 실전 모드 시간 차단 (NQ3)
`paperBlocked`(71) 의 평일 07:50~22:00 KST 거부를 **실전 모드에도** 적용한다 · 해제는 기존 `--mini-pc-stopped-until <KST 시각>`(사용자가 live 데몬 정지를 말한 기간) 하나 · 이 PC 데몬 생존 거부도 모드 무관. 근거 F25 — 같은 실전 키 한도를 나누면 mini_pc 손절 tick 이 유실된다(PC 가 달라도 한도는 키 단위).

### 규칙 C7 — 렌더러
1. `StatusBadges.tsx`: `env.mode === 'live'` 칩을 `blocked` 에서 **경고(빨강 강조 · 차단 아님) "실전(live) — 실계좌 주문"** 으로. `modeProblem` 이 있으면 차단 칩. `BLOCK_CHIP_KEY` 의 `'TRADING_MODE=live'` 를 C3 의 새 사유 리터럴(`거래 모드 판독 불가` · `셸 환경변수 모드 충돌`)로 교체(START 사유만 — `오늘 데몬 모드와 .env 모드 불일치` 는 START 사유가 아니라 자식 실행 결과에만 나오므로 두 맵에 넣지 않는다 · G-CZ2 집합 일치 · 구현 중 정정).
2. `SettingsView.tsx:519-555` 문구: *"아무것도 실행할 수 없습니다"* → *"실전 모드 — GUI 자동화가 실계좌로 주문합니다"* · *"이 화면에서 제공하지 않습니다"* → *"live 전환은 `.env` 직접 편집 · 사용자 승인 사항"*. 되돌리기 버튼 유지.
3. 배지 원천은 main 이 준 값뿐이다(`env.mode`·`status.mode`·`snapshot.mode`) — 이미 그렇다(F9). `TabShell` 고정 헤더 소유 유지(`ui.md`) · 새 탭 0 · 웹(`frontend/`) 변경 0.

### 의도적으로 넣지 않은 것 (YAGNI)
GUI 에서 live 로 바꾸는 화면 · 자금 상한 설정 키(Q2) · Supabase 분리(Q5) · 상품코드 화이트리스트(값 체계 미확인) · NXT(Q9) · `S` 운영 연결 · 웹 이력 모드 라벨 컬럼(마이그레이션 + 미러 변경인데 L0 판단에 쓰이지 않는다 — 날짜로 구분) · 2단계만 끄는 토글(§4-2 확인 필요로만 남김).

---

## §8 불변식
- 손절 우선(§6.1) · 손절선 하향 금지 · 운영규칙 3·4 · `AC` 20% · DOWNTREND 2종목/20%/−2 — **이 스펙이 바꾸는 것 0**
- 모드 원천은 `.env` `TRADING_MODE` 1곳 · 모든 GUI KIS 자식은 그 파생 정합 쌍만 받는다 · 렌더러는 main 값만 그린다
- paper `.env` 에서 GUI·자동화·엔진의 자식 env·출력은 **현행과 동일**(G5 · `G-LV2`)
- 데몬은 모드·주소가 어긋나면 KIS·미러에 닿기 전에 exit 1
- 실전 키는 데몬·브리핑·정산·동기화·달력 확인만 · 분봉 수집은 모의 키만 · live 에서 실전 키 폴백 0
- live `.env` 는 mini_pc 1대 · 메인 PC 는 Supabase 무접촉
- 에이전트는 실계좌 주문·키 입력·SQL 실행을 하지 않는다

## §9 게이트 · 검증

| 게이트 | 단언(값 + 소스 · 역주입은 exit code) |
|---|---|
| `G-LV1` | C1 — ⓐ live+모의 주소 exit 1 ⓑ paper+실전 주소 exit 1 ⓒ paper+모의 통과 ⓓ `lvie` exit 1 · 위치가 `acquireLock`·`guardRemoteDaemon`·`initMirror` 앞(소스 순서) · 역주입: 검사 삭제 → ⓐⓑ 빨강 |
| `G-LV2` | `strictModeOf`·`childTradingEnv` 격자 — 부재→paper 쌍 · paper→모의 쌍(**현행 리터럴과 동일 값**) · live+실전 주소→live 쌍 · live+모의 주소 거부 · `paper`/`live` 혼재 거부 · `lvie` 거부 · 셸 `TRADING_MODE=live`+`.env` paper 거부 · 셸 `KIS_BASE_URL` 실전+`.env` paper 거부 · 셸 값이 `.env` 와 같으면 통과 |
| `G-LV3` | 소스 — `gui/main` 의 spawn env 에서 `TRADING_MODE: 'paper'` 리터럴은 `backtest.ts::runnerEnv`(KIS 무관) 1곳만 · `BASE_URL_BY_MODE.paper` 는 `envFile.ts` 밖 0 · KIS 자식 6곳 + `backtestCollect.ts` 가 `childTradingEnv` 를 부른다 · 역주입: 한 곳을 paper 리터럴로 되돌리면 빨강 |
| `G-LV4` | 당일 모드 일관성 순수 함수 — 오늘 하트비트 live + `.env` paper → 거부 · 반대도 거부 · 어제 하트비트 → 통과 · 하트비트 부재 → 통과(START) · pid 불일치 stale → 모드 불명(추측 0) |
| `G-LV5` | C5 키 선택 — live+모의 키 → 모의 키·모의 상수 주소 · live+모의 키 없음 → `NO_PAPER_KEY` · **KIS fetch 0**(스텁 계수) · paper+모의 키 없음 → 현행 · env `KIS_BASE_URL` 을 주소로 쓰지 않는다(소스) |
| `G-LV6` | C2 — live: 1건 · 예수금·주문가능·총평가 포함 · paper·드라이런: 0건 · 잔고 실패·`lateBase` → "확인 불가"(0 아님) · **`getBalance` 1회·`getOrderableCash` 1회 계수 불변** · 보고 값이 어떤 판정에도 입력되지 않음(소스) |
| `G-LV7` | C6 — 실전 모드 평일 10:00 KST(시계 주입) exit 1 · 토요일 통과 · `--mini-pc-stopped-until` 미래 시각 통과 |
| `G-LV8` | 렌더러 — live 칩 level ≠ `blocked` · `BLOCK_CHIP_KEY` 에 `TRADING_MODE=live` 0 · `gui/renderer/src` 에서 `TRADING_MODE`·`KIS_BASE_URL` 판독 0 |
| 기존 단언 | *"GUI 는 live 를 거부한다"* 류 기존 게이트를 **반전 또는 G-LV2 로 대체** — ⛔ 남겨 두면 종결 요건이 결함 구현을 요구한다(CLAUDE.md 함정) |

검증: `node scripts/test-gate.mjs`(기준선 O-3 1건 외 ❌ 0) · `npm --prefix gui run build:renderer`·`build:main` · `npx tsc --noEmit` · C1 은 임시 `STOCK_ROOT` + `--dry-run --once` 조합 · 리허설 G5(모의 1거래일 전자동) · S-R6(장후 live 1회).

## §10 비용 (제0원칙)
| 항목 | 증감 |
|---|---|
| LLM | **+0회/일**(C1~C7 전부 결정론 · 판정은 사람) |
| KIS(실전 키) | paper 운영과 같은 양(데몬 + 장전 ≈205~295건/일) · C2 **+0** · L-11 일회성 ≈3 · 분봉 수집은 실전 키에서 **−(수집량)**(모의 키로 이동) |
| KIS(모의 키) | 장후 분봉 수집만(현행과 같은 양) |
| Supabase | 같은 프로젝트 · paper 데몬이 빠지고 live 가 들어와 **부하 동일** · 정리 SQL 일회성 · 신규 비용 0 |
| 실거래 | 왕복 ≈0.23%(수수료 실제 요율·2027 거래세 **확인 필요**) + 슬리피지 · 손실 위험 일일 −5%(≈5만) · 갭 하락은 한도를 넘을 수 있다 |

---

## §11 사용자 판정

> **2026-12-22 확정:** NQ1~NQ6 전부 권고 ⓐ(사용자 "그래 진행"). G7(`live` 승인)은 여전히 별도다.

### 확정(1회차 판정 · 2026-12-22)
Q1 L0 먼저 · Q2 코드 상한 없음 + C2 보고 · Q3 **잠정** 10~30거래일 · Q4 키 역할 분리(새 발급 없음) · Q5 Supabase 공유 · 미러 켬 · 상태 정리 · Q6 모의 중지(G2·G3 뒤 · L0 첫날부터) · Q7 현행 유지 · Q8~Q10 **잠정** 권고 · Q11 mini_pc · Q12 C1 구현 · **신규: GUI 자동화 live 개방 L0 포함**

### 새 Q (2회차에서 생김)
| Q | 질문 | 권고 |
|---|---|---|
| NQ1 | mini_pc 상태 정리 방식 | **ⓐ 같은 루트에서 `state/` 통째 이름 변경(백업) + 화이트리스트 복원(권고 · §2.2 근거 3개)** · ⓑ 새 데이터 루트(GUI 폴더 전환 + `cache/` 복사) |
| NQ2 | 원격 정리 범위 | **ⓐ 실거래 파티션 `positions`·`watchlist` 만 삭제 · `orders`·`fills`·`trades` 이력은 남김(권고 · 웹에서 날짜로 구분)** · ⓑ 이력까지 삭제(되돌릴 수 없음 · 비권장) · **→ 2026-12-23 보완 판정: 이력은 남기되 실전 화면에서 분리**("모의 기록 분리" 절) |
| NQ3 | `.env.collect`(이제 매매 키) | **ⓐ C6 코드 차단 + 메인 PC `.env.collect` 삭제(권고 · 같은 키 한도 경합 = 손절 tick 유실)** · ⓑ 삭제 절차만(코드 0 · 사람 실수 1건이 실계좌 손절을 건드린다) |
| NQ4 | 메인 PC 무장 해제 수준 | **ⓐ GUI 종료·자동 실행 해제 + 두 `.env` 의 Supabase·텔레그램 비움 · 모의 KIS 키 유지(권고)** · ⓑ 메인 PC 설치본 제거 |
| NQ5 | C2 계좌 보고 대상 | **ⓐ live 만(권고 · paper 출력 불변)** · ⓑ 모드 무관 |
| NQ6 | 모의 키 보관 방식 | **ⓐ 같은 `.env` 에 `KIS_PAPER_APP_KEY`/`SECRET`(권고 · 데이터 루트 1곳 · GUI 편집 화면에는 노출하지 않는다 — 수동 편집)** · ⓑ 별도 `.env.paper-collect` 파일(파일이 둘이라 설치본·백업·경로 착오 축이 는다). ⚠️ 확인 필요(구현자): GUI 설정 저장(`writeEnvKeys`)이 화이트리스트 밖 키를 보존하는지 |

---

## 배정
| 작업 | 담당 |
|---|---|
| NQ1~NQ6 판정 · G7 승인 | 사용자 |
| C1·C2·C5(스크립트)·C6 + `G-LV1`·`G-LV5`·`G-LV6`·`G-LV7` | `trading-engineer` |
| C3·C4·C5(`backtestCollect.ts`) + `G-LV2`~`G-LV4` · 기존 live 거부 단언 반전 | `trading-engineer`(`gui/main` 은 매매 경로 — 데몬 기동의 유일한 경로) |
| C7 + `G-LV8` | `dashboard-designer` |
| 리뷰(`live:` `secret:` `guess:` `race:` `ratelimit:` `bug:` 전 등급) | `code-reviewer` |
| 문서 — ARCHITECTURE §8(`KIS_PAPER_*` 행 · `TRADING_MODE` 행) · SystemDesign §7.1.2(GUI live 경로) · `docs/COMMANDS.md`(S-R6) · 백로그 이관 항목 · **CLAUDE.md 인간 관문 절**(F4 서술이 참이 됐음을 반영) — 구현 커밋에 함께 | `trading-engineer` |
| 커밋·배포 | `git-release-manager`(사용자 요청 시) |
| S1~S3 · §2.2 · §2.3 · L0 판정 기록 | 사용자 |

## 변경 대상 (요약)
- `engine/daemon.mjs` · `engine/notify/templates.mjs`
- `gui/main/envFile.ts` · `daemonControl.ts` · `premarket.ts` · `postmarket.ts` · `rollover.ts` · `sync.ts` · `marketOpenProbe.ts` · `backtestCollect.ts` · `settings.ts`
- `gui/renderer/src/components/StatusBadges.tsx` · `SettingsView.tsx` · `hooks/useSettings.ts`
- `scripts/collect-backtest-data.mjs` · `scripts/analysis/minute-collect-live.mjs` · `scripts/test-gate.mjs` · `scripts/test-env-config.mjs`
- 상태 스키마 변경 0 · Supabase 마이그레이션 0 · 로컬 SSOT 키 집합 변경 0(`ensureLocalSeed` 백필 불필요) · `.env` 키 2개 추가(선택 · 부재 = 현행)

## 구현 기록 — "확인 필요(구현자)" 4건 (2026-12-22 · `trading-engineer`)
- **S-R6 ⓐ CLOSED `--once` = 대조·기준 자산까지 · 주문 경로 0 — ✅ 실측.** 임시 `STOCK_ROOT` + 로컬 KIS 스텁(127.0.0.1) + 가짜 시계 15:35 KST · state 비어 있음. live 비드라이런 요청은 `POST /oauth2/tokenP` · `inquire-psbl-order`(`TTTC8908R`) · `inquire-balance`(`TTTC8434R`) **3종뿐**(주문·취소·체결조회 0) · `잔고 대조 정상 — 불일치 0건` · C2 보고 1건 · exit 0. paper 는 `V…` 같은 2종·보고 0 · live `--dry-run` 은 대조 생략·보고 0. 근거: CLOSED tick 은 `maybeHoldingPass` 가 REGULAR·POST_AUCTION 밖이라 반환 · `canOpenNewPosition` 거짓 · 미체결 처리는 pending 이 있을 때만 → **S-R2 로 state 가 비어 있어야 성립**한다. C1 불일치(live+모의 주소 · paper+실전 주소)는 KIS·락·state 생성 전에 exit 1(스텁 요청 0).
- **§4-2 ⓑ "그날 2단계만 끄는" GUI 수단 — 없음 — §4-2 대안 절차.** 자동 2단계 스위치는 상수 `premarket.ts::AUTO_TRIGGER_ENABLED` 1개(커밋 대상)뿐이고 날짜 단위 토글은 없다. 토글은 만들지 않았다(YAGNI · §6 비범위).
- **S-R4 `watchlist` 에 `dry_run` 컬럼 있음** — `0001_init.sql` · PK `(ticker, dry_run)` → 적힌 SQL 그대로 유효.
- **NQ6 ⓐ `writeEnvKeys` 는 화이트리스트 밖 키를 보존한다** — 갱신 대상 키만 치환하고 나머지 줄은 그대로 쓴다 → `KIS_PAPER_*` 수동 편집이 GUI 저장에 지워지지 않는다.

**리뷰 권고 반영 (2026-12-22 · `trading-engineer`)**
- **C2-4 `guess:`** — `getBalance` 요약의 `cash`(`dnca_tot_amt`)·`totalAssets`(`tot_evlu_amt`)를 결측·비수치면 `null` 로 보존(`numOrNull` · 나머지 필드·`num()` 불변). 소비자는 `bootAccountReport` 1곳뿐이고 "확인 불가" 로 그린다 · G-LV6 에 stub 잔고 결측 케이스 · G-BQ7 해시 갱신.
- **C3 `live:` 계좌 축** — `childTradingEnv` 셸 충돌 검사에 `REQUIRED_KEYS` 4종(`KIS_APP_KEY`·`KIS_APP_SECRET`·`KIS_CANO`·`KIS_ACNT_PRDT_CD`)을 더했다 — 셸 값이 비어 있지 않고 `.env` 값과 다르거나 `.env` 에 없으면 같은 사유 `셸 환경변수 모드 충돌`(키 이름만 · 값 0). `.env` 를 source 한 셸(같은 값)은 통과 · `modeProblemOf` 가 같은 판정을 승계 · G-LV2 에 케이스.
- **G-CZ1 죽은 단언** — `!multi.includes('live:blocked')`(live 칩이 level `live` 라 항상 참)을 modeProblem 칩 숨김·필수 키 칩·live 칩 잔존 단언으로 바꿨다(live level 축은 G-LV8).

## 전환 기록 (2026-12-23 · mini_pc)

- **S-R2·S-R3·S-R5** 16:14:12 GUI 전환 버튼 paper → live · 장후 패스(15:52)·분봉 수집(16:08) 종료 뒤 · 백업 `state.paper-20261223-161412`.
- **S-R6 ✅** 16:17 `--once`(사용자 실행 · 출력 붙여넣기): mode=live · 잔고 대조 불일치 0건(보유 0) · 미러 v39·명령 큐 활성 · 주문 0 · **기준 자산 = 증권사 앱 · C2 텔레그램 수신**(사용자 확인). 입금액은 계획 100만 원보다 약 17만 원 많다(사용자 확인).
- **데이터 폴더 이동** `C:\wd\StockData`(16:43 GUI 재시작부터) · 16:52 새 폴더로 `--once` 재확인(결과 동일). **빈 `positions.json` 수동 생성** 17:14(전환 버튼이 만들지 않던 파일 — 없으면 1단계가 예산·정원 정렬을 건너뛴다 · 다음 전환부터는 버튼이 만든다 · G-GO8).
- **L-2 사전 확인 ✅** 텔레그램 테스트 수신(2026-12-23 저녁 · 사용자 확인).
- **모의 기록 분리 ✅** 체결 52건 · 일일 기록 61건(아래 절).
- **§2.3 메인 PC 무장 해제 ✅(2026-12-23 · 사용자 수행·확인)** — 실측(읽기 전용 · DESKTOP-O3VD5U4): GUI·데몬 프로세스 0 · 자동 실행(Run 키 `com.stock.daemon-gui`·시작 폴더·예약 작업) 없음. 4번 확인(사용자 실행): 설치본 `C:\code\StockData\.env` → `SYNC_UNCONFIGURED` ✅ · 리포에는 `.env` 가 없다(`.env.example` 뿐) · `SUPABASE_*`·`TELEGRAM_BOT_TOKEN` 환경변수 없음 · `.env.collect` 없음(NQ3). `TELEGRAM_BOT_TOKEN` 비움은 사용자 확인이다(에이전트는 `.env` 를 읽지 않는다).
- **S-R4 ✅(2026-12-23 · 사용자 조회)** 원격 실거래 파티션 `positions` 0 · `watchlist` 0 — 지울 행이 없다.
- ⏳ 남음: 12-24 L-2·L-3.

## 모의 기록 분리 (2026-12-23 사용자 판정 · ✅ 같은 날 실행 완료)

**왜:** 모의(paper)와 실전(live)은 둘 다 `dry_run=false` 로 쌓이고 구분 컬럼이 없다(F12·F13) → 전략성과의 누적 손익·승률과 손익달력 12월 합계에 모의 기록이 섞인다. **매매 판단과는 무관하다** — 엔진·`sync-state` 는 원격 `fills`·`daily_risk` 를 읽지 않는다(쓰기만 한다).

**무엇을:** 2026-12-24 00:00 KST 이전의 모의 행만 — `fills` 는 `dry_run=true` 로 옮기고, `daily_risk` 는 비공개 스키마 `paper_archive` 에 백업한 뒤 `public` 에서 뺀다. Supabase SQL Editor · **사용자 실행**. 날짜로 자르므로 첫날 이후에 실행해도 실전 행은 그대로다.

**1차 시도 실패(2026-12-23 · 사용자 실행):** 사전 확인 `move_fills` 52 · `move_risk` 61 · `dry_fills` 0 · **`dry_risk` 14**. `daily_risk` 도 `dry_run=true` 로 옮기려다 PK `(trade_date, dry_run)` 충돌(23505 · 2026-10-08) → 트랜잭션 전체 취소 · 변경 0건. 그래서 `daily_risk` 는 옮기지 않고 백업 후 제거한다 — 달력은 `dry_run=false` 만 읽어 옮겨도 볼 화면이 없고, `public` 에 남기면 체결이 빠진 날이 "불일치" 칸으로 뜬다(`pnlCalendar.ts::mismatch`).

**2차 실행 ✅(2026-12-23 · 사용자 실행 · 결과 화면 확인):** `left_fills` 0 · `moved_fills` 52 · `left_risk` 0 · `backup_risk` 61 · `dry_risk` 14 — 기대값과 일치.

```sql
-- 분리 (백업 표가 이미 있으면 create 가 실패해 전체가 취소된다 — 두 번 실행해도 백업을 덮지 않는다)
begin;
create schema if not exists paper_archive;
create table paper_archive.daily_risk_20261223 as
  select * from public.daily_risk where not dry_run and trade_date < '2026-12-24';
delete from public.daily_risk where not dry_run and trade_date < '2026-12-24';
update public.fills set dry_run = true where not dry_run and filled_at < '2026-12-24 00:00+09';
commit;

-- 확인 — 기대값 0 · 52 · 0 · 61 · 14
select
  (select count(*) from public.fills where not dry_run and filled_at < '2026-12-24 00:00+09') as left_fills,
  (select count(*) from public.fills where dry_run) as moved_fills,
  (select count(*) from public.daily_risk where not dry_run and trade_date < '2026-12-24') as left_risk,
  (select count(*) from paper_archive.daily_risk_20261223) as backup_risk,
  (select count(*) from public.daily_risk where dry_run) as dry_risk;

-- 되돌리기(필요할 때만 · 분리 전 드라이런 체결이 0건이라 날짜 조건으로 정확히 돌아간다)
-- begin;
-- update public.fills set dry_run = false where dry_run and filled_at < '2026-12-24 00:00+09';
-- insert into public.daily_risk select * from paper_archive.daily_risk_20261223;
-- commit;
```

- ⛔ **`orders` 는 옮기지 마라** — `track-signals.mjs` 가 20거래일 뒤 채점할 때 `orders`(같은 `dry_run` 파티션)로 `entered` 를 판정한다. 옮기면 산 모의 신호가 "진입 안 함" 으로 기록된다. 실전 성과 화면은 `fills` 기준이라 `orders` 가 남아도 섞이지 않는다.
- **수용한 대가:** 모의 성과는 웹 "드라이런 뷰" 에서만 보이고 전략 이름이 빈다(`orders` 조인이 파티션을 맞춘다). 손익달력(`dry_run=false` 고정)과 GUI 에서는 보이지 않는다.
- **모의로 되돌아가면** 새 모의 체결은 다시 `dry_run=false` 로 쌓인다 — 그때 다시 판단한다.

## G5 결과 — 모의 리허설 R0 (2026-12-23 · mini_pc)

원천은 mini_pc 세션의 읽기 전용 로그 보고다(`.env` 미열람). **판정: 통과** — 자동 3단과 장후 패스가 전부 돌았다. 단 **주문 0건인 날이라 주문·체결 경로는 검증하지 못했다**(G2 는 그대로 ⏳).

| 단계 | 결과 |
|---|---|
| 08:00 1단계 | 08:00:09~08:00:24 · 재시도 0 · 국면 DOWNTREND · 후보 0 |
| 08:55 자동 START | 08:55:10 mode=paper · 잔고 대조 불일치 0건 · 일일 한도 −2%(하락장 바닥) |
| 09:03 2단계 | 09:03:10~09:03:27 · 계획 생성 · 진입 0건(후보 0) |
| 장중 | 주문·체결·청산 0 · EGW·타임아웃·tick 예산 초과·무감시 경보·미러 실패 0 · 09:00:01 지수 분봉 0/2 1건(10:00 부터 2/2) |
| 종료 · 장후 | 15:40:00 정상 종료 · 15:50:01~15:52:39 settle·leader·rollover·master·sync 전부 ok · 보유 0 |

- **빌드:** 오전은 `94e9003`, 13:28 이후(장후 패스 포함)는 `b291092`(GO-2 포함 · `engine/` 변경 없음). `b291092` 의 **아침 자동 3단은 아직 안 돌았다** — 다음 거래일 아침에 본다.
- **공백:** 13:26:27 원격 STOP → 13:29:21 재시작(약 3분 · 보유 0이라 노출 없음). 같은 때 pull·재빌드·GUI 재기동이 있었다 · 누가 했는지는 로그로 미확인.
- **미확인:** 텔레그램 수신(파일 증거 없음) · 화면의 모의 배지 · 15:52 분봉 수집 결과(로그 0바이트) · 데몬의 계획 적재 시각(로그 줄 없음).

> 분석이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않으며, 이 L0 는 수익성이 아니라 주문 경로를 검증한다.
