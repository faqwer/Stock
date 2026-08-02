# B · Side 타입 정규화 + unpricedSellCount 표기

**상태:** 진행 · **작성:** 2026-08-02 · **크기:** S(~1시간) · **담당:** dashboard-designer

---

## 배경 & 실 버그

`c77fead` 리뷰에서 NIT로 표기됐지만 실제로는 대시보드에 잠재 버그가 있다.

- `engine/executor.mjs:101`이 주문 이벤트에는 `.toUpperCase()`로 대문자를 썼지만 `FILL_CONFIRMED` 이벤트(L257)는 소문자를 씀 — 파이프라인이 애초부터 side 계약이 통일되지 않았다.
- `scripts/settle-day.mjs` line 155가 `side: t.side`로 대문자를 그대로 스냅샷에 흘려보냄(주문 이벤트 기준).
- `frontend/src/types/snapshot.ts:8`은 `type Side = 'BUY' | 'SELL'` (대문자).
- `frontend/src/components/TradeLog.tsx:50-51`이 `t.side === 'BUY'`로 좁힘 → 그 상태에서는 옵션 A(소문자 관통)로 프론트만 소문자화하면 **주문 이벤트 트레이드가 전부 매도 분기로 빠져** 매수·매도가 뒤바뀐 채 표시됨(리뷰어 지적).

`unpricedSellCount`는 `settle-day.mjs`가 이미 스냅샷에 노출하고 있고 카톡·CLI 로그에도 나오지만, 대시보드 UI가 이를 반영하지 않는다. `realizedPnlPct===0`을 "체결 없음"과 "체결가 불명"이 구분 없이 공유해서 사용자가 오독할 수 있다.

---

## 작업 범위

### 1. Side 타입 정규화 — **소문자 통일**

정규화 지점을 어디에 둘지 판단이 필요하다:

- **옵션 A:** 타입을 소문자로 바꾸고 프론트 비교문도 소문자로. **원래 의도는 `trades.jsonl` ↔ 스냅샷 ↔ 프론트가 전부 소문자로 관통해 정규화 경계 자체를 없애는 것.** 이 관통이 성립하려면 `engine/executor.mjs:101`의 `.toUpperCase()`도 함께 제거해야 한다. 마이그레이션 지점 없음.
- **옵션 B:** `settle-day.mjs`가 대문자로 정규화해서 스냅샷에 흘림. 프론트는 계속 대문자.

**권장: 옵션 A.**
- `trades.jsonl`이 소스 오브 트루스고 이미 소문자로 쓰이고 있음.
- 정규화 지점 하나를 새로 만들면 그 지점을 지날 때만 안전한 계약이 생기는데, 지점을 우회하는 새 경로가 미래에 하나만 뚫려도 다시 어긋난다.
- 프론트 표기용 대문자가 필요하면 컴포넌트 내부에서 대문자 매핑 조회를 하면 됨.

디자이너가 판단해 선택. 이유를 진행 로그에 기록.

**변경 지점(옵션 A 기준):**
- `frontend/src/types/snapshot.ts` line 8: `export type Side = 'buy' | 'sell'`
- `frontend/src/components/TradeLog.tsx` line 50-51: `t.side === 'buy'`로 변경
- 타입을 참조하는 다른 지점이 있으면 함께 소문자로. (grep으로 확인.)

옵션 B로 간다면:
- `scripts/settle-day.mjs` line 155: `side: (t.side ?? '').toUpperCase()` 계열로 정규화
- 스냅샷 fixture/테스트가 있으면 함께 갱신
- `trades.jsonl` 자체는 그대로 (executor.mjs를 건드리지 않음)

### 2. `unpricedSellCount` 배지 구분

`PortfolioSummary` 헤더/오늘 실현손익 영역에서 다음 두 케이스가 시각적으로 구분되어야 한다:

- **체결 없음:** `todayTradeCount === 0` — 매매 자체가 없었음.
- **체결가 불명:** `unpricedSellCount > 0` — 매매는 있었지만 체결가가 넘어오지 않아 실현손익 계산에서 제외됨.

두 케이스 모두 `realizedPnlPct === 0`으로 나타나는데 의미가 다르다. 배지 또는 툴팁·주석으로 구분:

- "체결가 불명 N건 제외" 뱃지: 실현손익 영역 근처에 배지로 노출.
- 색조는 경고(주황) 계열로. 손실은 아니지만 신뢰도 힌트다.
- Snapshot의 `unpricedSellCount`가 optional이라 `??`로 방어.

---

## 검증

- `npx tsc --noEmit` 통과
- `frontend/`에서 `npm run dev` 기동 후:
  - 기존 스냅샷(`frontend/public/state/snapshot.json`) 기준으로 매수 항목이 "매수"로 표기되는지 (현재는 "매도"로 표기되고 있을 것)
  - `unpricedSellCount>0`인 스냅샷 픽스처를 만들어 배지 노출 확인. `unpricedSellCount=0`일 때는 배지 숨김.
  - 3테마(라이트/다크/엑셀) 모두에서 배지 대비 확인.
- 실제 스냅샷 파일에 값이 없으면(옛 버전) UI가 깨지지 않는지 (optional 처리 확인).

**로컬 `npm run build` 금지(CLAUDE.md).** 타입 체크는 `npx tsc --noEmit`.

---

## 리뷰

버그 수정이 포함되므로 code-reviewer 필수. 옵션 A/B 판단 근거, 정규화 계약이 우회될 수 있는 다른 경로(예: 옛 스냅샷 파일 로드), 3테마 대비를 리뷰어가 확인한다.

---

## 완료 정의

- [x] Side 정규화 방향 결정 및 근거 진행 로그에 기록
- [x] 타입/컴포넌트 변경
- [x] unpricedSellCount 배지 추가
- [x] `npx tsc --noEmit` 통과
- [x] 로컬 dev 서버에서 3테마 시각 확인
- [ ] code-reviewer 리뷰 통과
- [ ] 커밋(사용자 요청 시)

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-02 | 스펙 확정 | backlog 후보 B 착수. 기획 단계에서 실 버그(대시보드 매수 표기 오류) 확인 |
| 2026-08-02 | 옵션 A 선택 | trades.jsonl이 소스 오브 트루스(소문자 고정). 정규화 경계 신설 시 우회 경로 위험. 프론트 표기는 이미 한국어로 처리. |
| 2026-08-02 | 구현 완료 | 변경: snapshot.ts(Side 소문자), TradeLog.tsx(비교문 소문자), PortfolioSummary.tsx(unpricedSellCount 배지+체결없음 구분), PortfolioSummary.module.css(badge 스타일). tsc --noEmit 오류 없음. 픽스처 확인 후 원본 복원. |
| 2026-08-02 | executor.mjs 후속 수정 | 리뷰어 지적으로 executor.mjs:101 .toUpperCase() 제거. 스펙 배경 정정 반영. |
