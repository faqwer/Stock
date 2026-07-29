# 다음 작업 후보 (선택 대기)

**상태:** 대기 · **작성:** 2026-07-29 · **원칙:** 사용자가 후보 하나를 골라 착수할 때 이 파일을 대체하는 새 `WORK-YYYY-MM-DD-*.md`를 만들고 `CLAUDE.md` 최상단 링크를 그 파일로 교체.

---

## 직전 완료 작업 (컨텍스트)

- `c77fead` — eodExit 시초가 청산 집행 + settle-day 실현손익 재정의 (스펙 `docs/WORK-2026-07-29-eodexit-settle.md`)
- **다음 커밋** — 카톡 매도 "체결가 미확인" 표기 (스펙 `docs/WORK-2026-07-29-kakao-unpriced-sell.md`, 리뷰 BLOCK 0)

두 작업 모두 커밋 완료 후 잔여 미해결 사항이 아래에 남아 있음.

---

## 후보 A — 리뷰 잔여 WARN·NIT 소회수 (크기 XS, ~20분)

직전 두 리뷰에서 커밋은 넘겼지만 남은 지적:

1. `engine/daemon.mjs` — 폴백 판별식(`q0?.price == null && p.lastPrice == null`)에 "0값은 별개 경로(`priceIsSane`)에서 걸러짐" 한 줄 코멘트.
2. `engine/notify/templates.mjs` — 함수 내부 지역변수 `priceUnknown` → 외부 계약과 일관되게 `pricingUnknown` 통일.
3. `engine/daemon.mjs` — `ctx.pricingUnknown === true` → `ctx.pricingUnknown ?? false` 축약(선택).

**담당:** trading-engineer (10분) → code-reviewer 생략 가능(트리비얼).
**왜 지금:** 리뷰 부채를 남기지 않음. 오래 두면 다음 리뷰에서 재지적됨.

---

## 후보 B — 대시보드 정리: side 타입 & unpricedSellCount 표기 (크기 S, ~1시간)

`c77fead` 리뷰의 NIT 2건:

1. `frontend/src/types/snapshot.ts` — `Side='BUY'|'SELL'` 선언과 실제 `trades.jsonl`의 소문자 `'buy'|'sell'` 불일치. 대시보드가 대문자 좁히기로 분기하면 데드 케이스. 타입 소문자 통일 또는 정규화 지점 하나 확립.
2. `settle-day.mjs`의 `unpricedSellCount>0 && realizedPnlPct===0` 케이스 표기 — 대시보드에서 "체결 없음"과 "체결가 불명" 구분되게 배지·주석 추가.

**담당:** dashboard-designer.
**왜 지금:** 데이터 계약 정합. 카톡 "체결가 미확인" 대응해서 대시보드도 같은 문맥을 노출해야 사용자 오해 없음.

---

## 후보 C — 장중 스냅샷 자동 갱신 (크기 M, 사용자 결정 필요)

이전 planner가 유보한 후보(#3). `snapshot.json`이 `settle-day.mjs`(장후)에만 갱신되어 장중 대시보드가 어제 데이터를 보여줌.

**미결 결정 사항 (스펙 착수 전 사용자 확인 필수):**
- 갱신 방식: 데몬이 파일 rewrite? 별도 인터벌(30~60초)? Vercel Blob/Edge Config 폴링?
- Vercel Hobby가 5분 크론 불가라 정적 파일 갱신하려면 git push 필요 → 장중 push 빈도가 문제.
- 인프라 추가(Blob/Redis) 여부.

**담당:** trading-planner(방향 결정) → engineer + designer.
**왜 지금:** 병목이지만 감시 구멍 아님. 사용자 명시 요청 있을 때만 착수.

---

## 후보 D — 새 요구사항

사용자가 위 후보와 별개의 요청을 던질 경우. `trading-planner`부터 시작.

---

## 선택 시 프로세스

1. 후보 골라 사용자가 지시.
2. 새 `docs/WORK-YYYY-MM-DD-<slug>.md` 생성. 이 파일에 스펙·체크리스트·진행 로그 초기 상태로.
3. `CLAUDE.md` 최상단 링크를 새 파일로 교체.
4. 개발자·리뷰어 파이프라인 시작.
