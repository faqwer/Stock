# 작업: 카톡 매도 알림에 "체결가 미확인" 표기

**시작:** 2026-07-29 · **담당:** trading-engineer → code-reviewer · **크기:** S

새 작업을 시작할 때 이 파일을 대체하고 `CLAUDE.md` 최상단 링크를 갱신한다.

---

## 배경 (직전 리뷰 WARN)

`c77fead` 리뷰에서 지적:

> `engine/daemon.mjs` 시세 폴백 체인 `q0?.price ?? p.lastPrice ?? p.avgPrice`이 `avgPrice`까지 갔을 때 카톡 실현손익이 `0원 / 0%`로 찍혀 사용자가 "무손실 청산"으로 오해할 수 있다. 시세 결측 시 "체결가 미확인"을 카톡에 표시하는 개선을 다음 라운드에 검토.

`avgPrice` 폴백은 특히 `eodExit` 시장가 청산에서 시세 조회 실패 시 발생하며, 사용자가 실제 손익을 알기 전에 카톡의 `+0원` 표기를 신뢰해 잘못된 판단을 할 수 있다.

---

## 스펙

### 결정 사항

1. **감지 지점.** `engine/daemon.mjs`의 매도 시그널 실행부에서, 시세 폴백이 `avgPrice`까지 내려간 경우를 **명시적으로 판별**한다. 폴백 체인을 실행한 뒤 `usedFallbackToAvg = (q0?.price == null && p.lastPrice == null)` 형태의 플래그를 계산해 알림 페이로드에 전달.
2. **알림 필드.** `sellMessage`에 optional `pricingUnknown: boolean` 추가. `true`면 "체결가 미확인" 표기.
3. **표기 위치·방식.** 실현손익 라인을 **대체**하지 않고, 라인 옆에 배지 형태로 병기.
   - 기본: `실현손익: +12,300원 (+1.2%)`
   - 미확인: `실현손익: 참고값 · 체결가 미확인 (실제 체결가 확인 필요)`
   - `+0원 (+0.0%)` 표기 자체를 숨겨 오해 원천 차단.
4. **적용 범위.** 매도 알림 전체(`sellMessage`). eodExit 뿐 아니라 일반 손절·익절도 같은 폴백 경로를 탈 수 있어 일관 적용.
5. **매수 알림 제외.** 매수는 실현손익 개념 없음(카톡에 표기하지 않음). 대상 아님.

### 불변식

- `pricingUnknown=true`인 sellMessage는 `realizedPnlKRW` / `realizedPnlPct` 필드를 표시하지 않는다(원본 값은 유지, 표기만 대체).
- 시세가 정상 조회된 경우 기존 표기는 완전히 동일하게 유지(회귀 없음).
- 폴백 판별은 daemon에서 계산해 전달. templates.mjs는 판별 로직을 몰라야 한다(순수 프리젠테이션).

---

## 구현 지점 (예상)

- `C:\code\Stock\engine\daemon.mjs` — 매도 실행 경로에서 폴백 판별 + `pricingUnknown` 전달. eodExit / 손절 / 익절 세 경로 전부.
- `C:\code\Stock\engine\notify\templates.mjs` — `sellMessage` optional 필드 처리, 분기 표기.

---

## 검증

1. `node scripts/test-eodexit-settle.mjs` — 기존 11건 회귀 없음.
2. `node scripts/test-gate.mjs` — 기존 30건 회귀 없음.
3. sellMessage 유닛: `pricingUnknown=true` 페이로드 → "체결가 미확인" 문자열 포함 & `+0원` 미노출 확인. `pricingUnknown=false/undefined` → 기존 표기 그대로.
4. daemon 폴백 판별 유닛(가능 범위 내): `q0.price=null, lastPrice=null, avgPrice=1000` → 시그널 페이로드에 `pricingUnknown=true`.

---

## 진행 체크리스트

- [x] trading-engineer: daemon 폴백 판별 + 알림 페이로드에 `pricingUnknown` 전달 (3경로)
- [x] trading-engineer: templates.mjs `sellMessage` 표기 분기
- [x] trading-engineer: 유닛/회귀 검증 로그 캡처
- [x] code-reviewer: 차단 등급 리뷰 (`money:` 표기 오해 / `bug:` 폴백 판별 정확성 / `race:` 필드 전파)
- [ ] (조건부) 리뷰 지적 반영 → 재리뷰
- [ ] git-release-manager: 사용자 요청 시 커밋·푸시

---

## 진행 로그

| 시각 | 이벤트 | 비고 |
|------|--------|------|
| 2026-07-29 | 스펙 확정 | 직전 리뷰 WARN 반영, planner 생략(UX 텍스트 변경, 리스크 로직 아님) |
| 2026-07-29 | 구현 완료 | daemon eodExit 호출부에서 `pricingUnknown = q0?.price == null && p.lastPrice == null` 판별 → `executeSellSignal` ctx로 전달 → `sellMessage`에 그대로 전파. 3경로(eodExit/holding/dailyLossExit) 중 실제 avgPrice 폴백은 eodExit에서만 발생(holding은 시세 실패 시 continue, dailyLossExit은 currentPrice 미전달로 이미 realized=null). templates.mjs sellMessage에 `priceUnknown` 분기로 실현손익 라인만 "참고값 · 체결가 미확인 (실제 체결가 확인 필요)"로 대체 — 다른 라인·필드는 불변. 원본 realizedPnl 필드는 페이로드에 그대로 남긴다(대시보드 등 다른 소비자 보호). |
| 2026-07-29 | 검증 통과 | `test-sell-message.mjs` 5건 · `test-eodexit-settle.mjs` 11건 · `test-gate.mjs` 30건 (총 46건 통과, 회귀 없음). daemon·templates 모듈 로드 확인. |
| 2026-07-29 | 리뷰 통과 | code-reviewer: 차단 0건. WARN 2건(폴백 판별식이 price===0 극단 케이스 미포함 — priceIsSane이 걸러 실전 도달 확률 낮음, 폴백식과 동일 판별로 오히려 일관성 있음 / templates 내부 지역변수 priceUnknown은 함수 스코프라 외부 계약 무관하나 grep 혼동 예방 차원에서 pricingUnknown으로 통일 권장). 확인: +0원/+0.0% 완전 제거, 원본 realizedPnl·realizedPnlPct 페이로드 유지(대시보드 격리), 다른 매도 경로(holding/dailyLossExit)는 ctx.pricingUnknown 미전달로 기본 false 보장, 필드명 daemon→ctx→sellMessage 전 구간 pricingUnknown으로 일치(스펙 부합), 매도 실행 지연·차단 없음. Ship 가능. |
