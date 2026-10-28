# 후보 DB — BT-2 START 전 경고의 동일성을 `티커|진입일` 로

> 상태: 구현 · 리뷰 대기 (2026-10-28 · 사용자 착수 지시 *"DB 후보 착수해줘"*)
> 근거: [백로그 후보 DB 행](WORK-NEXT-backlog.md) · [BT-2 스펙](WORK-2026-10-18-bt2-gui-start-remote-positions-warning.md) R1·Q3 · [AU 스펙](WORK-2026-09-25-au-bidirectional-sync.md) R3-7 · §9 `AU-3` 2026-10-28 결과

## §1 사실 (실측 · 코드)

| # | 사실 | 근거 |
|---|------|------|
| 1 | 2026-10-28 회사 PC: 로컬 `028050@2026-09-30`(166주 · 손절 46,650 · 이미 매도된 잔재) · 원격 `028050@2026-10-28`(15주 · 손절 62,300) · KIS 15주 | AU §9 `AU-3` 결과 |
| 2 | `sync-state` 는 동일성 `ticker|entryDate` 로 2문서를 보고 R3-7 conflict(무변경) — 설계대로 | `engine/sync/decide.mjs:561`(`idOf`) · `:721`·`:724` |
| 3 | BT-2 경고는 **티커 집합**만 봐서 그 상태에서 침묵했다 | `gui/renderer/src/lib/unknownRemotePositions.ts`(수정 전 15행) |
| 4 | 그 상태로 이 PC 데몬이 뜨면 옛 문서의 손절선으로 감시한다(잔고 대조는 경보만) | `engine/daemon.mjs:1786` |
| 5 | 로컬 `PositionInfo.entryDate`(optional) · 원격 `PositionRow.entry_date`(nullable) 둘 다 이미 렌더러에 온다 — 새 호출 0 | `shared/types/snapshot.ts:58` · `types/daemon.d.ts:210` |

## §2 규칙

- **R1** 판정 함수 `unknownRemotePositions` 의 동일성은 `티커|진입일`(사실 2 와 같은 축)이다.
- **R2** 진입일을 **어느 한쪽이라도 모르면**(원격 `null`·빈 문자열 · 로컬 부재·빈 문자열) 그 티커는 티커로만 잰다 — 모름을 "다르다" 로 접지 않는다(거짓 경고가 진짜 경고를 죽인다).
- **R3** 같은 티커·다른 진입일이면 결과 행에 `staleLocalEntryDate`(로컬 진입일 · 여럿이면 정렬해 `, ` 로 잇는다)를 싣는다 · 티커 자체를 모르면 `null`.
- **R4** 경고 블록은 R3 행마다 한 줄을 더한다 — 진입일 두 개 · 동기화가 충돌로 멈춘다는 것. **방향(리뷰 차단 2026-10-28):** 원격 행은 마지막에 push 한 PC 의 것이라 원격이 옛 문서일 수도 있다. 그래서 판정이 `localOlder`(로컬 진입일이 **전부** 원격보다 이른가 · ISO 문자열 비교)를 싣고, `true` 일 때만 *"이 PC 의 옛 문서 손절선으로 감시 → KIS 확인 뒤 이 PC 옛 문서 삭제 → 지금 동기화"* 를 안내한다. 그 밖은 중립(*"어느 쪽이 현재 보유인지 KIS 체결 내역으로 먼저 확인 · 확인 전에는 어느 문서도 지우지 마라"*).
- **R4-2** 티커 자체를 모르는 종목의 공통 안내 두 문단(*"손절 감시를 받지 않습니다"* · *"지금 동기화를 누르면 … 가져오고"*)은 그런 종목이 하나라도 있을 때만 보인다 — 진입일만 다른 종목에는 맞지 않는다(리뷰 권고).
- **R5** BT-2 불변 승계 — 표시 전용 · START·자동 START 무접촉(BT-2 Q3) · 원격 `null` → `null` · 정렬·티커 중복 제거.

**⛔ 하지 않는 것:** R3-7 완화·옛 문서 자동 삭제(동기화의 삭제는 *원격 부재 ∧ KIS 0* 뿐 · `decide.mjs:706`) · START 차단·확인창 · 새 IPC·KIS·Supabase 호출 · 웹 변경(웹에는 START 가 없다).

## §3 게이트

- **G-DB1 ⓐ (값 · `test-bt2 --only DBa/DBb`)** 같은 티커·다른 진입일 → 경고 + 로컬 진입일(10-28 재현) · 같은 진입일 → 없음 · 티커 모름 → `null` · 여러 진입일 중 일치 → 없음 / 전부 불일치 → 정렬 연결 · 진입일 미지 3갈래 → 없음.
  반대 방향(원격이 옛 문서) → `localOlder` false · 로컬 진입일이 원격 앞뒤로 섞임 → false.
- **G-DB1 ⓑ (소스)** 판정이 `r.entry_date`·`p.entryDate` 를 읽는다 · 경고 블록에 `staleLocalEntryDate !== null` 갈래 · 삭제 안내가 `p.localOlder ?` 에 묶인다.
- 역주입: 진입일 비교 제거 → DBa 빨강 · 미지 가드 제거 → DBb 빨강 · `localOlder` 항상 true → DBa 빨강(2026-10-28 확인).

## §4 검증

1. `npm --prefix gui run build:renderer` · `build:main` · `node scripts/test-bt2.mjs` exit 0 · `test-gate` 기준선(Linux O-3 1건).
2. **실물(발생 시):** 로컬에 같은 티커의 옛 진입일 문서가 남은 PC 의 GUI 가 정지 상태일 때 경고 블록에 그 종목 줄 + 진입일 두 개 → 옛 문서 정리 → 지금 동기화 → ≤60초 뒤 소멸. 🔬 실측 대장 ⑤ 에 1행.

투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.
