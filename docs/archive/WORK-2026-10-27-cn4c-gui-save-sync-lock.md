# 후보 CN-4c — GUI 전략 탭 저장을 **장후 정산·동기화 실행 중**에도 잠근다

상태: ✅ 구현·리뷰 통과(1회차 차단 1 → 수정 → 차단 0 · 2026-10-27) · ✅ §5 실물 확인(2026-10-27 장후 정산 중 · 사용자 실측) → 종결 · 등록 2026-10-20(CN-4a 리뷰 권고) · 착수 2026-10-27(사용자 *"검토 후 문제 없으면 진행"*) · 크기 XS~S · GUI main 만(엔진·스크립트 0줄 · KIS +0 · LLM +0)

## 1. 문제

`sync-state` 는 `state/settings.json`·`state/strategies.json` 을 쓴다(settings+strategies 묶음). 쓰기 직전 네 파일 해시를 다시 대조하지만(CAS ·
`scripts/sync-state.mjs` R0-4) **대조와 rename 사이 수 ms 창**이 남는다(같은 파일 ponytail 주석). 그 창에 GUI 가 매핑을 저장하면 한쪽이 덮인다 —
매핑(settings) 과 `active`(strategies) 의 두 파일 쓰기(CN-4 R9) 사이에 끼면 둘이 어긋난다. 엔진 AND 판정이라 결과는 **꺼짐**(그날 하락장 전략 진입 0 · 손실 위험 0).

## 2. 사실 (코드 확인 2026-10-27)

| # | 사실 | 근거 |
|---|------|------|
| 1 | 전략 탭 저장 중 3종(전략 편집·매핑·자금 배분)은 `lockReason` 1곳으로 잠긴다 — 데몬 가동 · 장전 브리핑만 본다. **수수료 저장은 잠금이 없다**(CK §2.4 데몬 가동 중 허용) — 그런데 `writeCommission` 이 settings 전체를 다시 써서 같은 경합을 갖는다(리뷰 차단 2026-10-27) | `gui/main/strategies.ts::lockReason`·`saveCommission` · `strategyFile.ts::writeCommission` |
| 2 | 장전 1단계 첫 스텝 `sync-state` 는 브리핑 구간이라 **이미 잠긴다** | `premarketRunning()` |
| 3 | 장후 자동 패스(`settle-day`→…→`sync-state`)와 수동 "지금 동기화"·채택은 **GUI main 이 spawn** 하고 각자 in-process `running` 플래그를 갖는다 | `gui/main/postmarket.ts` · `gui/main/sync.ts::runSyncState` |
| 4 | 장후 플래그는 이미 `daemonControl.ts::postmarketRunning()` 훅으로 노출돼 `sync.ts` 가 재사용한다 · 동기화 플래그는 노출이 없다 | `setPostmarketProbe` |
| 5 | GUI 저장은 main 프로세스에서 **동기**로 끝난다 — 저장 도중 같은 프로세스의 spawn 이 끼어들 수 없다 | `saveMapping` 등 비-async |
| 6 | 장후 패스의 `core-monthly` 도 잠금 안에서 `ensureLocalSeed` 로 `strategies.json` 을 쓸 수 있다 — 장후 구간 전체 잠금이 이것도 덮는다 | `scripts/core-monthly.mjs` |

## 3. 규칙

- **R1** `lockReason` 에 두 사유를 더한다(데몬 → 브리핑 → **장후 정산** → **동기화** 순): `postmarketRunning()` · `syncRunning()`.
  문구는 *"완료 후 변경하세요"* 형(행동 지시는 기다림뿐 · ⛔ 정지 지시 없음).
  잠금을 둘로 가른다 — `fileWriterReason()`(브리핑·장후 정산·동기화 = 같은 파일을 쓰는 GUI 발 작업)과 데몬 판정. `lockReason` = 데몬 → `fileWriterReason()`.
  **수수료 저장은 `fileWriterReason()` 만** 본다(데몬 가동 중 허용 `CK` §2.4 유지 · `G-CK` 의 "데몬 잠금 0" 단언 유지).
- **R2** 동기화 플래그는 기존 훅 패턴을 따른다 — `daemonControl.ts` 에 `setSyncProbe`·`syncRunning()`, `registerSync` 가 `() => running` 을 등록한다.
  ⛔ `sync.ts` 에 사본 판정을 만들지 마라(훅은 하나 · `postmarketRunning` 과 같은 결).
- **R3 범위.** 장후 잠금은 패스 **전체**다(정산·재배치·월간 보유 편성·동기화) — 사실 6 때문에 동기화 단계만 잠그면 부족하다. 대가는 장후 수 분
  (월초 편성일 ~35분) 동안 전략 탭 저장 불가 · 데몬 가동 중 잠금과 같은 성격이다.
- **R4 비범위.** 명령줄로 직접 돌린 `sync-state` 는 GUI 가 모른다 — 현행 CAS 가 계속 맡는다(공유 락 파일은 만들지 않는다 · 수 ms 창 · 꺼짐 방향).
  `.env` 설정 저장(`settings.ts`)은 `sync-state` 가 쓰지 않으므로 무변경.

## 4. 게이트 (`test-gate.mjs` · 빌드 산출물 `gui/dist/main/strategies.js`)

| ID | 무엇 |
|----|------|
| `G-CN4c1` | 값 — 장후 훅 true → `saveCapital`·`saveCommission` 409 · 사유에 *"장후 정산"* / 동기화 훅 true → 둘 다 409 · *"동기화"* / 둘 다 false → 409 아님 |
| `G-CN4c2` | 소스 — `registerSync` 가 `setSyncProbe(() => running)` 을 등록 · `lockReason`(→`fileWriterReason`)이 두 술어를 부른다 · `saveCommission` 첫머리가 `fileWriterReason()` · `sync.ts` 에 사본 판정 0 |

## 5. 실물

- 장후 자동 정산 중 GUI 전략 탭: 저장 버튼이 잠기고 사유가 *"장후 정산이 실행 중"* · 끝나면 풀린다(1회 육안).
- ✅ **2026-10-27 사용자 실측** — 장후 정산 중(스냅샷 생성 15:50:15) GUI 전략 관리 탭 하단에 *"장후 정산이 실행 중입니다. 완료 후 변경하세요 — 정산·월간 보유 편성·상태 동기화가 전략 파일을 읽고 쓰는 중일 수 있습니다."* 사유가 표시됐다(`strategies.ts::fileWriterReason` 문구 그대로). 정지 지시 문구 0. 종결.
