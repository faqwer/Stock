# 스펙: DT — 일일 손실 지표를 "당일 손익" 으로 바로잡는다 (전일 기준가 기준 · 결정론 스펙)

> ✅ **관측 종결·아카이브 (2026-12-10 · 사용자 판정)** — 배포 2026-11-13(mini_pc) · 핵심 경로(장 시작 이월분 ≠ 0) 첫 실검증 2026-11-16(이월 평가손익 9,800원 · 장부 1건 · 기준가 `file` → `kis` 승격) · 트립일 알림 % 대조·지연 확정일 판정은 미관측인 채 닫는다(월간 보유 삭제 `EU` 로 "12월 재조정 뒤" 관측 조건 소멸 · 게이트 `G-DT#` 가 산식을 잠근다).
> 상태(옛): **구현·리뷰·커밋 완료 2026-11-11 — 배포 대기**(리뷰 1차 차단 `money:` 의심 줄 → §Q-보완 A·B·C(사용자 판정) · 재리뷰 차단 0 · test-gate ✅1174 · ❌1 Linux O-3 기준선 · 남은 것 = §9-2 드라이런 실물 · §9-3 배포(11/30 장후까지) · 대장 ⑥ `DT` 행 · 재리뷰 보고 1 = 지연 확정일 첫 판정 잔여 → ✅ §Q-보완-D 구현·리뷰(차단 0) 2026-11-11 · test-gate ✅1175 · ❌1 O-3) · 이력: ✅ **스펙 확정 2026-11-11 · 구현 착수** — Q1~Q8 전부 권고안 ★(사용자 판정 2026-11-11 · Q1 ⓐ 의 대가 = 코어 누적 낙폭 청산 소멸 · 청산이 줄어드는 방향 승인 포함) · 이력: 📝 스펙 1회차 2026-11-11 · 사용자 착수 승인 2026-11-11
> 후보 ID: **`DT`**(2026-11-11 확정 — 백로그·`docs/archive/`·`.git/logs/HEAD` 제목 줄 전수에서 후보 `DT` 0건. ⚠️ `test-gate.mjs`·DE 스펙의 `DT` 는 하락장 전략 키를 담은 **지역 변수 이름**이지 후보가 아니다 — 게이트 이름은 `G-DT#` 로 써서 겹치지 않게 한다).
> 🚨 **리스크 로직 · 청산 트리거 산식 변경.** 어떤 날은 트립이 줄고 어떤 날은 늘어난다(§3 표) — **줄어드는 축이 있으므로 사용자 승인 사항이다.**
> ⏰ **배포 목표: 12월 첫 월간 보유 재조정 전**(11/30 장후 스냅샷 → 12/1(화)부터 1~5번째 거래일 중 첫 비-DOWNTREND 날 매수). 지금은 월간 보유 0건(11월 전부 DOWNTREND)이라 **현재 피해는 0**이고, 코어를 처음 산 다음 날부터 위험이 생긴다.
> 출처: `DS` 스펙 §0.2 F1(기획자 발견 · 오케스트레이터 코드 확인).

---

## §0 실측 전제 (파일:행 · 2026-11-11 리포 HEAD)

| # | 항목 | 실측 | 근거 |
|---|------|------|------|
| P1 | 지표 산식 | `dailyPnlPct = (realizedPnlToday + unrealizedPnlKRW(positions)) / baseEquityKRW × 100` · 기준 자산 0 이면 0(판정 안 함) | `engine/daemon.mjs:2079-2082` |
| P2 | 미실현 | Σ `((lastPrice ?? avgPrice) − avgPrice) × q` · 매수 pending 주문 수량은 뺀다(BO R10) → **매수 이후 누적 평가손익** | `daemon.mjs:2085-2095` |
| P3 | 실현 | 매도 체결 확정 시 `(체결가 − avgPrice) × 체결수량` → **역시 매수 이후 누적**. 체결가 불명이면 `null`(집계 제외) | `engine/executor.mjs:281-285` · `daemon.mjs:866` |
| P4 | 실현 재생 | 기동 1회 `trades.jsonl` 의 오늘·같은 파티션 `FILL_CONFIRMED.realizedPnl`(유한값만) 합 | `daemon.mjs:2288-2298` · `:2650` |
| P5 | 분모 | `commitBaseEquity` = 현금 + Σ `avgPrice × qty`(**취득원가**) · `state/daily-risk.json` 에 `{date,dryRun,baseEquityKRW,cashKRW,cashSource,establishedAt}` 원자 쓰기 · 같은 날 재기동은 저장값 그대로(`:2107`) · **한 번 양수면 불변**(BM R3 `:755-758`) | `daemon.mjs:2104-2159` |
| P6 | 분모 현금 원천 | `plan.cashCheck.skipped === false` 면 `plan.cashKRW`(apply-plan 의 KIS 실측) · 아니면 KIS `getOrderableCash` 1콜 · 오늘 주문 행·장부 손상·판독 실패면 포기(M3 · 기준 0 · 종일 신규 동결) · 조회 실패면 지연 확정(`lateBase` · 61초×10 → 300초 · 조건: 오늘 행 0 · pending 0 · 정규장) | `daemon.mjs:2113-2143` · `:2174-2181` · `:2229-2280` |
| P7 | 기준 자산 미확정 대응 | `baseEquityKRW > 0` 이 아니면 **신규 진입만 동결** · 손절·익절·EOD·일일손실 청산 경로는 그대로(`BN`·`BM`) | `daemon.mjs:956` · `:995` |
| P8 | 판정 시점 | `maybeHoldingPass` 는 `REGULAR`·`POST_AUCTION` 에서만(`:1246`) · 패스마다 **루프 앞**(파일 `lastPrice` · 안전망 `:1263-1264`) + **루프 뒤**(이번 패스 시세 · 새 트립일 때만 청산 `:1370-1372` · `BZ`). **그날 첫 판정 = 09:00 첫 보유 패스의 루프 앞 = 파일 `lastPrice`(전일 종가 패스 값)로 계산** | `daemon.mjs:1245-1372` |
| P9 | 트립 래치 | `dailyLossTripped` 영구 래치(프로세스) · 래치가 알림보다 먼저 · 알림 `🚨 일일 손실 한도 도달 (x%)` | `daemon.mjs:741` · `:1443-1455` |
| P10 | 청산 대상 | `dailyLossExitSignals` = qty>0 · pending 없음 · 포기 제외 **전 포지션(월간 보유 포함)** 시장가 | `engine/risk.mjs:375-387` |
| P11 | 한도 | `computeDailyLossLimit` — 활성 전략 중 가장 엄격 · env 와 엄격한 쪽(`resolveDailyLossLimit`) · 범위 −20~−0.5(`isSaneLossPct`) · 국면 stale 이면 국면 원천 무시 · **DOWNTREND −2 바닥**(CN R9) · 기동 1회 확정 + BG-2 규칙 31 1회 강화 | `daemon.mjs:2484-2521` · `:2633-2635` · `risk.mjs:297` · `:310-357` |
| P12 | 국면별 한도 | UPTREND·SIDEWAYS·CORRECTION −5 · DOWNTREND −2 · 출하 전략 행 −5(하락장 전용 −2) | `scripts/decide-regime.mjs:49-52` · `scripts/seed-strategies.mjs:90-258` |
| P13 | 시세의 전일 값 | `getPrice().previousClose = stck_prdy_clpr ?? stck_sdpr` — **`stck_prdy_clpr` 는 응답에 없고 실제 값은 `stck_sdpr`(기준가)** (80키 실측 · 백로그 ⛔ 조항) · 보유 패스는 `priceIsSane(q.price, q.previousClose)` 를 통과한 시세만 쓴다(= `previousClose` 유한 양수 보장) | `engine/kis/quote.mjs:115` · `engine/priceSanity.mjs:8-12` · `scripts/analysis/t0-premarket-probe.mjs:57-60` · `daemon.mjs:1309-1314` |
| P14 | 전일 종가 후보 원천 | ① 포지션 `lastPrice`/`lastPriceAt` — 15:35~15:40 종가 패스(BR-2) · 가격만 바뀌면 ≤60초 저장(BR) · 장전 `sync-state` 가 원격발 문서의 `lastPrice` 를 **KIS 현재가로 대체**(AU-3 · 장전 현재가 = 전일 종가) ② `summary.mjs::closeOf` — **오늘** D봉(장후 재배치용 · 15:35~16:00 수집만 신뢰 · 다음 날 아침 전일 값으로 쓰려면 날짜 규칙을 새로 짜야 한다) ③ 오늘 산 포지션 = 체결가(평단) ④ 매수 pending = 미실현에서 이미 제외 | `daemon.mjs:1395-1436` · `engine/summary.mjs:121-149` · `engine/sync/decide.mjs:480-494` |
| P15 | 0주 취소도 "체결가 불명" | `resolvePendingOrders` 의 `unpricedSells` 는 `realizedPnl === null` 이면 넣는다 — **0주 취소(지정가 90초 만기)도 포함**. 체결 목록 `r.fills` 는 `{ticker, side, filledQty, realizedPnl}` | `executor.mjs:838` · `:855-861` |
| P16 | 의도 문서 | ARCHITECTURE §6.1-5 *"**당일** 실현+미실현 손실"* · 정의 *"당일 손익률 = (당일 실현손익 + 현재 미실현손익) / 당일 기준 자산"* · 코드 주석 *"당일 손익률"* · 분모 *"당일 시작 자산"*. **"매수 이후 누적" 을 의도했다는 기록은 없다.** DN-3 C-3(§4.3 `:452`) *"일일 손실 한도 청산은 코어도 그대로"* — 산식 축에 대한 판단 기록 없음 | `docs/ARCHITECTURE.md:629` · `:646-650` · `:676-678` · `:452` |
| P17 | 표시 | GUI·웹 `DailyRiskCard` 는 `realized_pnl`·`max_daily_loss_pct`·`loss_limit_hit`·`base_equity_krw` 만 표시 — **지표(%) 자체는 화면에 없다**. 지표 값은 트립 텔레그램·로그에만 | `gui/renderer/src/shared/components/DailyRiskCard.tsx:67-77` · `engine/mirror/map.mjs:349-353` · `daemon.mjs:2048-2068` |
| P18 | `daily-risk.json` 다른 소비자 | `leader-l1.mjs::leaderStopCheck` 가 `date`·`dryRun`·`baseEquityKRW` 만 읽는다 · GUI 는 파일이 아니라 Supabase 행을 읽는다 | `scripts/leader-l1.mjs:252` · `gui/main/dailyRisk.ts:4-7` |
| P19 | 산식을 잠근 게이트 | `G-AU3 ⓒ-2`(데몬 산식 문장 5줄 사본 + 값 대조 · `test-gate.mjs:18064-18106`) · `G-BO8`(`unrealizedPnlKRW` 값 · `dailyPnlPct` 가 `unrealizedPnlKRW(positions)` 를 부른다 · `:21769-21776`) · `G-BZ1`(2점 배선 · `fetchPriceSafe(` 1회 · `:24239`) · `G-BZ2`(`:24282`) · `G-BM4`(파일 필드별 단언 · `:21135-21139`) | `scripts/test-gate.mjs` |

### §0.1 실측에서 오케스트레이터 서술과 달랐던 점
1. **실현손익도 같은 축의 결함이다**(P3). 며칠 보유한 단기 포지션을 오늘 손절하면 *어제까지의 손실*이 오늘 실현으로 들어간다 — 미실현만 고치면 반쪽이다.
2. **"전일 종가" 는 시세 응답의 `stck_sdpr`(기준가)다**(P13). 배당락·권리락 날에는 원종가가 아니라 조정 기준가라, 락 하락분이 "오늘 손실" 로 잡히지 않는다 — 당일 손익 정의로는 이쪽이 맞다.
3. **0주 취소가 `unpricedSells` 에 섞인다**(P15) — 그 목록을 "체결가 불명 매도" 판정에 쓰면 지정가 만기마다 오판한다.
4. 지표는 **화면에 표시되지 않는다**(P17) — 표시 축 영향은 트립 알림의 숫자 의미뿐이다.

---

## §1 목적

일일 손실 한도의 분자를 **"매수 이후 누적 손익"** 에서 **"전일 기준가 대비 당일 손익"** 으로 바로잡아, 월간 보유(손절 없음 · 장기 보유 · 몫이 큼)의 누적 평가손이 하락장 −2% 한도를 장 시작 첫 판정에서 트립시켜 **코어를 포함한 전 종목을 시장가로 파는** 경로를 없앤다.

## §2 핵심 아이디어 — 이월분(carry) 1개 상수

평균단가법에서 *실현(평단 기준) + 미실현(평단 기준)* = *오늘 매도 대금 + 현재 평가액 − 장 시작 보유의 취득원가 − 오늘 매수 원가* 가 항상 성립한다(부분 매도·추가 매수의 가중평균에서도 성립). 참 당일 손익은 같은 식에서 *취득원가* 자리에 *장 시작 평가액(기준가)* 이 오는 것이므로:

```
당일 손익 = 실현(평단) + 미실현(평단) − 이월분
이월분 K = Σ_장 시작 보유 i (기준가_i − 평단_i) × 수량_i     ← 그날 고정 상수
```

→ **기존 `realizedPnlToday`·`unrealizedPnlKRW`·체결 경로를 하나도 바꾸지 않고**, 장 시작 보유 장부(opening book) 1벌과 뺄셈 1항만 더한다. 오늘 산 주식은 장부에 없으므로 평단(체결가) 기준 그대로다.

---

## §Q 설계 쟁점 — ✅ 전부 ★ 확정 (2026-11-11 사용자 판정 · ⛔ 재추론 금지)

### Q1 산식 축 — ⚠️ 사용자 판정 필수
- **ⓐ ★ 전일 기준가 기준(이월분 차감) · 전 몫 공통.** 월간 보유 청산 경로 2개(재조정·일일 손실)는 **그대로 남는다** — 일일 손실이 "누적 낙폭" 이 아니라 "그날의 급락" 을 잡게 될 뿐이다. ⚠️ **대가: 현행 산식이 우연히 만들던 *암묵적 누적 낙폭 청산*(코어 40% 기준 누적 −5% 면 하락장 날 · 누적 −12.5% 면 아무 날)이 사라진다.** 이는 DN-3 C-3 Q4 ⓒ(*"월간 보유는 손절선을 두지 않는다"*)와 정합하지만, **청산이 줄어드는 방향이므로 승인 사항이다.**
- ⓑ 코어를 지표·청산 대상에서 제외. 반려 권고: **월간 보유의 마지막 청산 경로(일일 손실)를 없앤다** = 운영규칙 2 예외의 축소·변경(사용자 승인 사항) · 단기 몫의 이월 문제(아래 Q2)가 그대로 남는다 · 몫 분기가 판정·청산 두 곳에 생긴다.
- ⓒ ⓐ+ⓑ. 반려 권고: ⓑ 의 대가를 그대로 진다.
- ⓓ 현행 유지 + "누적 낙폭 청산" 으로 의도를 문서화. 반려 권고: 코어 평가손이 쌓인 달에는 하락장 날마다 **장 시작 첫 판정**에서 코어 전량 시장가 매도 → 그 달 재매수 불가(③ §7.3 게이트) · 단기 매매의 지난 수익이 오늘 손실을 가리는 반대 결함도 남는다.

### Q2 단기 몫을 범위에 넣는가
- **ⓐ ★ 넣는다(같은 식 · 몫 분기 0).** 현행은 양방향으로 틀린다 — 이익 중인 단기 포지션이 오늘 급락하면 지난 이익이 가려 **놓친 트립**, 며칠 보유 후 손절하면 지난 손실이 오늘로 들어가 **과잉**.
- ⓑ 코어만 새 식. 반려: 몫 분기 + 단기의 놓친 트립 축이 남는다.

### Q3 분모(`baseEquityKRW`)를 기준가 평가로 맞추는가
- **ⓐ ★ 현행(현금 + Σ 취득원가) 그대로.** 분모 불변식(BM R3)과 기존 저장 형태·`leader-l1`·미러가 그대로다. 오차는 상대 |K|/분모 — 코어 40% 누적 −10%(K = −4%)면 한도 −2% 가 평가액 기준 −2.08% 에서 걸린다(§3 T10).
- ⓑ 현금 + Σ 기준가 × 수량. 반려: 기준가가 R4 에서 잠정 → KIS 로 **승격되는 순간 분모가 움직인다**(BM R3 *"한 번 양수면 불변"* 위반) · 승격 전 미지 분모를 정할 수 없다.

### Q4 전일 기준가 원천
- **ⓐ ★ 잠정 = 장부 확정 시점의 파일 `lastPrice` → 그날 첫 정상 보유 시세의 `previousClose`(=`stck_sdpr` 기준가)로 티커당 1회 승격.** KIS 호출 **+0**(보유 패스가 이미 받는 시세에 실려 온다) · 운영규칙 1(가격 원천 = KIS)을 승격 뒤에 만족 · 루프 앞 첫 판정(P8)에서는 `lastPrice − 잠정 기준가 = 0` 이라 **이월분만으로 트립하는 경로가 닫힌다.**
- ⓑ 캔들 D봉 close(전일). 반려: 보유 전 종목 캔들 신선도 규칙을 새로 짜야 하고(`closeOf` 는 *오늘* 봉 전용) 데몬이 캔들 파일을 읽게 된다.
- ⓒ 기동 시 보유 전 종목 KIS 시세 1회. 반려: KIS +N건/일(코어 30 + α · 0.8건/초 → 08:55~09:00 에 약 50초) — **제0원칙 승인 사항** · ⓐ 로 같은 값을 공짜로 얻는다.

### Q5 기준가를 모르는 포지션(잠정·승격 둘 다 없음)
- **ⓐ ★ 그 포지션만 현행 산식(이월분 0 = 평단 기준).** 현행 대비 **새로 느슨해지는 것도 엄격해지는 것도 0**. 발생 조건: 장부 확정 시 `lastPrice` 가 유한 양수가 아니고(정상 경로에서 거의 없음) 그날 그 종목 정상 시세를 한 번도 못 받은 경우.
- ⓑ 그 포지션 오늘 기여 0. 반려: *"미지를 0 으로 접지 마라"* — 손실 방향 정보를 지운다(놓친 트립).
- ⓒ 판정 중지. 반려: 종목 하나 때문에 한도 전체가 꺼진다(BN 결).

### Q6 체결가 불명 매도(`realizedPnl: null` · `filledQty > 0`)가 생긴 장부 티커
- **ⓐ ★ 그 티커의 이월분을 `max(K_i, 0)` 으로 쓴다.** 불명 매도는 실현에서 빠지는데 이월분은 그대로 빼면, 지난 *손실*(K_i < 0)만큼 지표가 느슨해진다 — 손실 이월이면 그 티커는 현행 산식으로 되돌린다(엄격 방향). 이익 이월(K_i > 0)은 그대로 빼서 엄격 방향.
- ⓑ 무시. 반려: 드물지만 느슨해지는 축 — 승인 없이 열 수 없다.
- ⛔ 판정 원천에 `r.unpricedSells` 를 쓰지 마라(P15 — 0주 취소 포함).

### Q7 이행(배포일)
- **ⓐ ★ 오늘 날짜 `daily-risk.json` 에 장부(`openingBook`)가 없으면 그날은 이월분 0(현행 산식 그대로) + 로그 1줄 · 다음 거래일 첫 확정부터 새 식.** 장후 배포 권고(정상 운영은 15:40 데몬 종료 뒤) · **두 PC 같은 날 갱신**(옛 빌드는 장부 필드를 무시하고 현행 산식으로 돈다 — 그 PC 만 현행 위험이 남는다).
- ⓑ 현재 보유로 장부를 재구성. 반려: 오늘 이미 판 종목·추가 매수가 섞여 이월분이 틀린다(어느 방향인지 모른다).

### Q8 표시
- **ⓐ ★ 원격 스키마·화면 무변경 · 기동 로그 1줄(`장 시작 보유 이월 평가손익 N원 · 기준가 잠정 a건/미지 b건`) · 트립 알림 문구 무변경**(숫자의 의미가 문구 *"일일 손실"* 과 일치하게 될 뿐). 지표는 원래 화면에 없다(P17).
- ⓑ `daily_risk` 에 이월분 컬럼 + 화면 표시. 반려: 마이그레이션·두 트리 화면·요청 없음(YAGNI).

---

### §Q-보완 (2026-11-11 리뷰 1차 → 사용자 판정 · 전부 엄격화 방향 · Q1 대가 불변 · ⛔ 재추론 금지)

- **보완-A (리뷰 차단 `money:`)** — 체결가 불명 매도 티커 집합의 "미지" 판정에 **거래 기록의 의심 줄**도 넣는다: `ledger.error || ledger.suspectLines.length > 0` 이면 `unpricedSellTickers = null`(전 티커 `max(K,0)`). 술어는 같은 파일 M4 판정과 동일(사본이 아니라 같은 조건 · 가능하면 1곳에서 계산해 공유). 근거: 깨진 줄이 손실 이월 종목의 매도 확정이면 실현에서 빠지고 K(<0)는 그대로 빠져 현행보다 느슨해진다(Q6 이 막으려던 경로).
- **보완-B (Q4 ⓐ 정정)** — 잠정 기준가 `lastPrice` 는 그 값의 날짜(`lastPriceAt` KST)가 **직전 거래일**일 때만 쓴다. 아니면(전 거래일 데몬 미가동 등 · 날짜 필드 부재·판독 불가 포함) 그 원소는 `basis: null` → Q5 대로 그 종목만 현행 산식. 승격(`stck_sdpr`)은 그대로. 근거: 그날 시세 전에 팔리는 포지션(`eodExit`·기동 시 pending)은 낡은 잠정값이 끝까지 남아 (B−L)·q 만큼 느슨해진다.
- **보완-C (P6·R2 전제 정정 · Q7 ⓐ)** — `commitBaseEquity` 시점에 **오늘 주문 행이 있으면 `openingBook: null`**(그날 현행 산식 · 다음 거래일부터 DT). `plan.cashCheck.skipped === false` 경로가 오늘 행 검사를 건너뛰는 것을 리뷰가 확인했다 — 장부를 장중 보유로 재구성하지 않는다. **구현 확장(재리뷰 타당 판정):** 판독 실패·의심 줄로 "오늘 주문 없음" 을 증명하지 못하는 경우도 장부 없음(BM 원칙 · 현행 산식 이내 · 느슨해지는 축 0).
- **잔여(재리뷰 보고 1 · 후속 판정 · 커밋 비차단) → ✅ 보완-D 로 닫는다(아래):** 기동 현금 조회 실패로 기준 자산이 **지연 확정**되는 날은, 확정 전 첫 보유 패스가 `lastPriceAt` 을 오늘로 덮어 장부 원소가 전부 `basis: null` → 확정 뒤 첫 루프 앞 판정이 현행 산식으로 돌아 T7(장 시작 누적 평가손 트립)이 드물게 남는다(Q5 범위 · 느슨해지지 않음). 닫는 안: 미확정 동안 보유 패스가 받은 `stck_sdpr` 를 기억해 확정 시 `basisSource:'kis'` 로 싣기(KIS +0) — 스펙 변경 필요.

### §Q-보완-D (2026-11-11 후속 · 사용자 착수 지시 — 지연 확정일 첫 판정 · KIS +0)

**전제 실측(파일:행 · 구현 전 HEAD `42bb717`).**
- 기동 현금 조회가 **실패**한 날만 `lateBase` 가 선다(`daemon.mjs:2168`) · 메인 루프가 tick 뒤 `lateBaseEquityPass` 로 61초×10 → 300초 간격 재시도(`:2293-2340`).
- 그동안 `baseEquityKRW = 0` 이라 `dailyPnlPct` 는 0(판정 비활성 · `:2100-2102`)이지만 **보유 패스는 정규장에 그대로 돈다** — 시세를 받고 `lastPrice`·`lastPriceAt` 을 **오늘**로 덮는다(`:1348-1359`).
- 확정 시 `openingBookOf` 는 `lastPriceAt` 의 KST 날짜가 직전 거래일일 때만 잠정 기준가로 쓴다(§Q-보완-B · `risk.mjs:426-428`) → 그날은 전 원소 `basis: null`.
- 확정 직후 다음 보유 패스의 **루프 앞 판정**(`:1275`)은 승격(`:1329`)보다 앞이다 → 장부가 전부 미지인 채 현행 산식(매수 이후 누적)으로 1회 판정 → T7(누적 평가손 트립 · 래치 영구 · 코어 포함 전량 시장가). 그 패스의 루프에서 승격되지만 래치는 이미 섰다.
- 지연 확정이 일어나는 조건은 *오늘 주문 행 0 · pending 0 · 정규장*(`lateBaseEquityStep`)이라 확정 시점 보유 = 장 시작 보유이고, 그때까지 정규장 보유 패스는 pending·`eodExit` 없는 전 종목의 시세를 이미 받았다(`eodExit` 가 발동했으면 주문 행이 생겨 확정 자체를 포기한다).

**규칙.**
- **D1 기억.** 보유 패스의 R5 승격 자리(같은 시세 · `priceIsSane` 통과 직후)에서, 승격할 장부가 없고 **지연 확정 대기 중(`lateBase` 가 있음)** 이면 `티커 → { date: 오늘(KST), basis: q.previousClose }` 를 **메모리**에 기억한다(`lateSeenBasis`). 파일 쓰기 0 · KIS +0 · `fetchPriceSafe(` 1회 그대로.
- **D2 싣기 — `applySeenBasis(book, seen, today)` (순수 · `risk.mjs`).** 지연 확정의 `commitBaseEquity` 가 `openingBookOf` 결과에 기억 값을 `basisSource: 'kis'` 로 실어 **같은 `writeJSON` 1회**에 쓴다. `date === today` 인 것만 · 값 검증과 티커당 1회는 `upgradeOpeningBasis` 가 소유한다(사본 0). 장부가 `null`(오늘 주문 발생)이면 그대로 `null`(⛔ 만들어 내지 않는다 · §Q-보완-C 불변).
- **D3 못 본 티커.** 확정 전에 정상 시세를 한 번도 못 받은 종목(조회 실패·가격 이상치)은 `basis: null` 그대로 — Q5 대로 그 종목만 현행 산식이고 다음 보유 패스 승격을 기다린다. ⛔ 평단·`lastPrice` 로 메우지 마라(§Q-보완-B 불변 — 오늘 관측 `lastPrice` 는 기준가가 아니다).
- **D4 범위.** 기동 확정 경로(`establishBaseEquity`)는 기억 값을 쓰지 않는다(시세 전이라 비어 있다 · 인자 미전달). 성공·포기 양쪽에서 기억을 비운다. 같은 날 재기동은 R6 그대로(파일 장부 판독).
- **D5 로그.** 지연 확정 성공 뒤 R9 줄 1개(기동과 같은 함수 `logOpeningCarry`). 텔레그램 문구(M2) 불변.

**방향.** 승격 값은 정상일이 첫 보유 패스에서 도달하는 것과 **같은 값**(`stck_sdpr`)이다 — 정상일 대비 느슨해지는 축 0. 줄어드는 것은 지연 확정일의 T7 1건뿐이고 그것은 Q1 ⓐ 에서 이미 승인된 대가(누적 낙폭 청산 소멸)의 범위다.

**남는 것(비범위 · 기록).** ① D3 의 못 본 티커(그 종목만 현행 산식 · 엄격 쪽). ② 기동 확정일에 잠정 기준가가 미지인 경우(§Q-보완-B — 전 거래일 데몬 미가동 등)의 첫 루프 앞 판정은 그대로 현행 산식이다 — 기동 시점에는 시세가 없어 KIS +0 으로 닫을 수 없다(닫으려면 판정 순서를 건드려야 한다 · BZ 안전망 · 별도 판정). ③ 지연 확정 **대기 중 데몬을 재기동**한 날 — 기억은 메모리라 사라지고 직전 프로세스가 `lastPriceAt` 을 오늘로 덮어 둔 상태라, 재기동 확정의 장부가 전부 미지 → 첫 루프 앞 판정이 현행 산식(②와 같은 결과 · 엄격 쪽 · 리뷰 권고 기록).

**게이트.** `G-DT8`(값 — 오늘 관측만 · 손상·Map 아님·장부 없음 → 같은 참조 · T7 값 재현(미지 −1.00% ↔ 실으면 0%) · 배선 grep — 기억 1곳(승격 뒤 · `evaluateHolding` 앞 · `lateBase` 조건) · 소비 1곳 · 비우기 2곳 · 기동 확정 미전달 · `fetchPriceSafe(` 1회) · `G-DT6 ⓖ`(e2e — 기동 실패 → 보유 패스 → 지연 확정 → 장부 `kis` · R9 로그 · 다음 패스 트립 0 / 대조: 시세를 못 본 날은 미지 → −5.26% 트립) · `G-DT5`·`G-AU3 ⓒ-2` 사본 1줄 갱신. 역주입(Linux 는 O-3 가 늘 ❌ 라 **❌ 줄 집합**으로 판정): ① 지연 확정이 기억 값을 넘기지 않음 → G-DT8·G-DT6 ② `date` 가드 제거 → G-DT8 ③ `lateBase` 조건 제거 → G-DT8.

**비용.** LLM +0 · KIS +0 · 파일 쓰기 +0(확정 쓰기에 합쳐진다) · 마이그레이션 없음 · GUI·웹 무변경.

## §3 트립 증감 표 (분모 1억 · 현행 vs DT · 손익은 비용 제외)

| # | 상황 | 현행 지표 | DT 지표 | 한도 −2 | 한도 −5 | 방향 |
|---|------|-----------|---------|---------|---------|------|
| T1 | 코어 40%(원가 4천만) 누적 −5% · **오늘 보합** | −2.00% | 0.00% | 현행 **트립(코어 포함 전량)** → DT 없음 | 둘 다 없음 | ↓ 잘못된 트립 제거 |
| T2 | 코어 40% 누적 −12.5% · 오늘 보합 | −5.00% | 0.00% | 현행 트립 → 없음 | 현행 **트립** → 없음 | ↓ (Q1 ⓐ 대가 — 누적 낙폭 청산 소멸) |
| T3 | 코어 40% 누적 +10%(평가 4,400만) · **오늘 −5%** | +1.80% | −2.20% | 현행 없음 → DT **트립** | 둘 다 없음 | ↑ 놓친 트립 복원 |
| T4 | T3 + 단기 15% 누적 +8%(1,620만) · 오늘 −7% | +1.87% | −3.33% | 없음 → **트립** | 둘 다 없음 | ↑ |
| T5 | 단기 15%(1,500주 · 평단 1만) 전일 9,800 · 오늘 9,600 **손절 체결** | −0.60%(실현) | −0.30% | 둘 다 없음 | 둘 다 없음 | ↓ 지난 손실이 오늘에서 빠진다 |
| T6 | 오늘 산 포지션만 | 같음 | 같음 | 같음 | 같음 | = |
| T7 | 09:00 첫 패스 **루프 앞**(파일 `lastPrice` = 전일 종가 · P8) · 코어 누적 −5% | −2.00% | 0.00% | 현행 **장 시작 첫 판정 트립** → 없음 | — | ↓ |
| T8 | 기준가 미지 포지션(Q5) | 현행 | 현행과 같음 | 같음 | 같음 | = |
| T9 | 손실 이월 티커에 체결가 불명 매도(Q6) | 현행 | 그 티커 현행과 같음 | 같음 | 같음 | = (엄격 쪽 유지) |
| T10 | 코어 40% 누적 −10% · 오늘 −5.6% (평가 3,600만 → −201.6만) | −6.02% | −2.02% (평가액 기준이면 −2.10%) | 둘 다 트립 | 현행만 트립 | ↓ (분모 축 차이 · Q3 오차 예시) |

**요지:** 줄어드는 축 = 누적 손실 이월(T1·T2·T5·T7·T10 −5 열) · 늘어나는 축 = 누적 이익이 가리던 당일 급락(T3·T4). **현행이 같은 날 판정하던 "오늘의 급락" 은 DT 에서 모두 잡힌다**(T3·T4 는 현행이 놓친다). 이력상 몇 번 트립이 바뀌는지는 `DS` V-A ↔ V-C 가 낸다(이 스펙의 선결 아님).

---

## §4 변경 대상

- `engine/risk.mjs` — 순수 함수 3개 추가: `openingBookOf` · `openingCarryKRW` · `upgradeOpeningBasis` (+ 기동 재생용 `unpricedSellTickersFrom` 은 daemon 의 `lossExitTickersFrom` 옆에 둬도 된다 — 엔지니어 판단 · 1벌)
- `engine/daemon.mjs` — `commitBaseEquity` 가 장부를 같은 파일에 함께 쓴다 · `establishBaseEquity` 같은 날 경로가 장부를 읽는다 · `dailyPnlPct` 에 뺄셈 1항 · 보유 패스 시세 지점에 승격 1곳 · 체결 반영 지점에 불명 매도 티커 1곳 · 기동 로그 1줄
- `state/daily-risk.json`(·`.dryrun.json`) — 필드 `openingBook` 추가. **마이그레이션 불필요**(부재 = Q7 ⓐ · 옛 빌드·`leader-l1` 은 모르는 키를 무시)
- `scripts/test-gate.mjs` — `G-DT1~7` 신규 · `G-AU3 ⓒ-2` 사본 갱신
- `docs/ARCHITECTURE.md` §6.1 "일일 손실률의 정의" · `daily-risk.json` 예시 · `engine/sync/decide.mjs:481` 주석 1줄(산식 서술)
- ⛔ 무변경: `unrealizedPnlKRW` · `realizedPnlToday` 누적·재생 · `executor.mjs` · `isDailyLossBreached` · `dailyLossExitSignals`(코어 포함 그대로) · 한도 계산 전부 · 미러·마이그레이션·GUI·웹

## §5 규칙 (R#)

**R1 장부 형태.** `openingBook` = 배열 `[{ ticker: string, qty: int>0, avgPrice: number>0, basis: number>0 | null, basisSource: 'file' | 'kis' | null }]`. 포지션 1건 = 원소 1개(같은 티커 복수 원소 허용 — 합산은 R3 이 한다).

**R2 장부 생성 — `openingBookOf(positions, today)` (순수).** `commitBaseEquity` 가 기준 자산과 **같은 `writeJSON` 1회**로 쓴다(기동 확정·지연 확정 공통). 각 포지션 p 에 대해:
1. `p.entryDate === today` → 제외(오늘 산 주식은 평단 = 체결가).
2. `qty0 = p.pendingOrder?.side === 'buy' ? max(0, p.qty − p.pendingOrder.qty) : p.qty` (P2 와 같은 식) · `qty0 ≤ 0` 또는 정수 아님 → 제외.
3. `p.avgPrice` 가 유한 양수가 아니면 → 제외(분모·미실현과 같은 값을 쓰므로 그 손상은 현행과 같은 결과).
4. `basis = (typeof p.lastPrice === 'number' && Number.isFinite(p.lastPrice) && p.lastPrice > 0) ? p.lastPrice : null` · `basisSource = basis ? 'file' : null`. ⛔ 문자열·`avgPrice` 로 메우지 마라.
- 근거: 확정은 오늘 주문 행이 0 일 때만 일어난다(P6 — 기동 확정은 오늘 행이 있으면 포기, 지연 확정은 오늘 행 0 · pending 0 이 조건) → 확정 시점 보유 = 장 시작 보유.

**R3 이월분 — `openingCarryKRW(book, unpricedTickers)` (순수).**
1. `book` 이 배열이 아니면(부재·`null`) → **0**(Q7 ⓐ — 현행 산식).
2. 원소별 `K_e = basis === null ? 0 : (basis − avgPrice) × qty` (Q5 ⓐ).
3. 티커별 합 `K_t = Σ K_e`. `unpricedTickers.has(t)` 이면 `K_t = max(K_t, 0)` (Q6 ⓐ).
4. 반환 `Σ K_t`.

**R4 기준가 승격 — `upgradeOpeningBasis(book, ticker, previousClose)` (순수 · 새 배열 반환 또는 변경 없음 표시).**
1. `previousClose` 가 유한 양수가 아니면 → 변경 없음.
2. 그 티커 원소 중 `basisSource !== 'kis'` 인 것만 `basis = previousClose, basisSource = 'kis'` · 하나도 없으면 변경 없음.
3. **티커당 1회** — 이미 `'kis'` 면 다시 쓰지 않는다(기준가는 그날 불변이라 다시 쓸 이유가 없고, 반복 쓰기는 파일 쓰기 폭주다).

**R5 승격 배선(데몬).** `maybeHoldingPass` 종목 루프에서 `priceIsSane(q.price, q.previousClose)` 를 **통과한 직후 1곳**에서 `upgradeOpeningBasis(openingBook, p.ticker, q.previousClose)` 를 부른다. 변경이 있으면 메모리 장부를 바꾸고 `daily-risk.json` 을 **읽어서 `openingBook` 만 바꿔 원자 쓰기**(`baseEquityKRW`·`cashKRW`·`cashSource`·`establishedAt`·`date`·`dryRun` 불변). 파일의 `date` 가 오늘이 아니면 쓰지 않는다. 쓰기 실패 → 메모리 값으로 판정 계속 · `logTriggerOnce` 1줄 · ⛔ 예외로 패스를 죽이지 마라.
- ⛔ 새 시세 원천 금지(`fetchPriceSafe(` 는 `maybeHoldingPass` 에 1회 그대로 · `G-BZ1 ⓕ`) · ⛔ 종가 패스·관심 루프·`premarket` 경로에서 승격하지 마라(1곳).

**R6 장부 판독(같은 날 재기동).** `establishBaseEquity` 의 같은 날 경로(`saved.date === today && baseEquityKRW > 0`)는 `saved.openingBook` 이 배열이면 메모리 장부로 싣고, 아니면 `null` + 로그 1줄 *"장 시작 보유 장부 없음 — 오늘은 이월분 0(현행 산식)"*. ⛔ 현재 보유로 재구성하지 마라(Q7 ⓑ). 원소 모양이 R1 과 다르면 그 원소만 `basis: null` 로 취급(⛔ 고쳐 쓰지 마라 · 파일 원문 보존).

**R7 지표.** `dailyPnlPct` = `((realizedPnlToday + unrealizedPnlKRW(positions) − openingCarryKRW(openingBook, unpricedSellTickers)) / baseEquityKRW) × 100`. 기준 자산 0 이면 0(현행). `isDailyLossBreached`·래치·청산·2점 배선 불변.

**R8 체결가 불명 매도 티커 집합 `unpricedSellTickers`.**
1. 기동: `trades.jsonl` 기동 판독 1회분(`ledger.rows` · BN 관대 판독)에서 `event === 'FILL_CONFIRMED' && side === 'sell' && Number.isInteger(filledQty) && filledQty > 0 && !Number.isFinite(realizedPnl)` · 오늘(KST `tradeKstDay`) · 같은 파티션.
2. 장중: 체결 반영 블록(`daemon.mjs:864-870`)에서 `r.fills` 중 같은 술어(`side === 'sell'` · `filledQty > 0` · `realizedPnl` 유한 아님)의 티커를 더한다. ⛔ `r.unpricedSells` 금지(P15). 줄기만 한다(제거 경로 0).

**R9 기동 로그.** 기준 자산 로그(`daemon.mjs:2786-2789`) 옆에 1줄: `장 시작 보유 이월 평가손익 ${K}원 (장부 n건 · 기준가 잠정 a · 미지 b)` 또는 `장부 없음(오늘 현행 산식)`. 텔레그램 0.

## §6 불변식

- 손절 우선(§6.1) · 판정 순서 · 2점 배선(BZ) · 래치 · 청산 대상(코어 포함) **불변**.
- `baseEquityKRW` 는 한 번 양수면 불변(BM R3) — 장부 승격 쓰기가 분모를 바꾸지 않는다.
- 한도(`maxDailyLossPct`) 대입은 기동 1곳 + 규칙 31 1곳 그대로 · DOWNTREND −2 바닥 · `isSaneLossPct` 불변.
- 기준 자산 미확정·장부 손상의 대응은 **신규 진입 동결뿐**(BN·BM) — ⛔ 장부 문제로 손절·익절·EOD·일일손실 청산을 막거나 기동을 거부하지 마라.
- 미지는 현행 산식으로 접는다 — ⛔ 0(기여 없음)으로 접지 마라(Q5).
- KIS 호출 +0 · `fetchPriceSafe(` 보유 패스 1회 · `gui/main` KIS 0.
- AU-3 원격발 문서 평단 가드·`lastPrice` KIS 대체 **불변** — DT 이후 일일 손실 지표에서 평단은 장 시작 보유분끼리 상쇄되지만(`(현재가 − 기준가)`), 재배치가 평단으로 본전 손절·익절을 계산하므로 ⛔ 완화하지 마라.
- 매매 판정 축에 비용 모델 없음(CK) 그대로.

## §7 게이트 (G-DT#) — 값 단언 + 소스 grep + 역주입(exit code)

- **G-DT1 값(순수 함수 · §3 표 재현).** 분모 1억 · `isDailyLossBreached` 로 T1·T2·T3·T4·T5·T7·T10 의 현행/DT 트립 여부를 각각 단언(같은 픽스처에서 현행 산식은 이월분 0 으로 계산 — **두 판정이 다르다**를 함께 단언해 공허 통과 차단). T5 는 실현 −60만 · 이월분 −30만 → −0.30%.
- **G-DT2 `openingBookOf` 값.** 오늘 진입 제외 · 매수 pending 수량 제외 · 매도 pending 전량 · `lastPrice` 문자열/0/NaN/부재 → `basis: null` · `avgPrice` 손상 제외.
- **G-DT3 `openingCarryKRW` 값.** 부재·`null` → 0 · `basis null` → 그 원소 0 · 같은 티커 2원소 합산 · 불명 티커 손실 이월 → 0 / 이익 이월 → 그대로.
- **G-DT4 `upgradeOpeningBasis` 값.** 잠정 → kis 1회 · 두 번째 호출 변경 없음 · `previousClose` 0/NaN/문자열 → 변경 없음 · 다른 티커 무접촉.
- **G-DT5 배선 grep.** ⓐ `dailyPnlPct` 본문이 `unrealizedPnlKRW(positions)` 와 `openingCarryKRW(` 를 함께 포함(G-BO8 유지) ⓑ `commitBaseEquity` 의 `writeJSON(DAILY_RISK_FILE` 1회 안에 `openingBook` 키 ⓒ `maybeHoldingPass` 의 `upgradeOpeningBasis(` 정확히 1회 · `priceIsSane(` 판정 뒤 · `evaluateHolding(` 앞 ⓓ `fetchPriceSafe(` 1회 유지 · 새 코드에 `getPrice`·`getOrderableCash` 0 ⓔ `unpricedSells` 를 R8 집합 원천으로 쓰지 않는다(그 식별자가 집합 갱신 줄에 0) ⓕ `maxDailyLossPct =` 대입 수 불변.
- **G-DT6 e2e(데몬 import · `STOCK_ROOT` 임시 · KIS 스텁 · G-BM4 하네스 재사용).** ⓐ 첫 확정 → `daily-risk.json` 에 `openingBook`(잠정 `file`) · 기준 자산 = 현금 + Σ 원가(G-BM4 와 같은 값) ⓑ 같은 날 재기동 → 장부 그대로 싣고 재생성 0 ⓒ 장부 없는 오늘 파일 → 이월분 0 · 로그 1줄 ⓓ 승격 쓰기 뒤 `baseEquityKRW`·`cashKRW`·`establishedAt` 바이트 동일 · 두 번째 정상 시세에 파일 쓰기 0.
- **G-DT7 사본 갱신.** `G-AU3 ⓒ-2` 의 데몬 산식 문장 사본(`test-gate.mjs:18099-18106`)을 R7 문장으로 교체하고 값 헬퍼에 이월분 항을 더한다 · 단언 *"KIS 로는 안 트립 → 문서로 트립 0건"* 은 그대로 성립해야 한다.
- **역주입(각각 exit code 1 확인 후 되돌림):** ① `− openingCarryKRW(...)` 삭제 → G-DT1·G-DT5 ② R3-2 `basis null → 0` 을 `→ (lastPrice − avgPrice) 상쇄`(기여 0)로 → G-DT3 ③ R4-3 1회 가드 제거 → G-DT4·G-DT6ⓓ ④ R3-3 `max(K,0)` 제거 → G-DT3 ⑤ 승격 쓰기가 `baseEquityKRW` 를 다시 계산 → G-DT6ⓓ ⑥ R2-2 매수 pending 포함 → G-DT2 ⑦ R8 원천을 `r.unpricedSells` 로 → G-DT5ⓔ.
- 기존 `G-BO8`·`G-BZ1`·`G-BZ2`·`G-BM1~7` 은 **수정 없이 초록**이어야 한다(바뀌면 배선을 잘못 건드린 것).
- 기준선: Linux 에서 O-3 1건 ❌ 외 전부 ✅ · `npm --prefix gui run build:renderer`·`build:main` 통과(GUI 무변경이지만 세션 규약).

## §8 비범위

- 분모의 시가평가(Q3 ⓑ) · `DS` F2(코어 목표 수량의 취득원가 기준 — 별도 판단)
- 원격 `daily_risk` 컬럼·화면 표시(Q8 ⓑ) · 트립 알림 문구 변경
- 수수료·세금 반영(CK 결 — 판정 축 비용 모델 없음)
- 코어 누적 낙폭에 대한 **새** 청산 규칙(Q1 ⓐ 로 사라지는 암묵적 누적 청산을 대체할지는 사용자가 원할 때 별도 후보)
- 장중 수동 HTS 매매로 장부가 어긋나는 경우(데몬 가동 중 수동 매매 금지 전제 그대로)

## §9 배포·검증

1. **구현·리뷰·커밋**(☁ 가능 · 매매 경로 변경이라 `code-reviewer` 차단 등급 전부).
2. **드라이런 실물**(🖥 · 장후 아닌 거래일 장중): `node --env-file=.env engine/daemon.mjs --dry-run` — ⓐ 기동 로그 R9 줄 ⓑ 첫 보유 패스 뒤 `state/daily-risk.dryrun.json` 의 장부 원소가 `basisSource: 'kis'` · `basis` = 그 종목 `stck_sdpr` ⓒ 트립 알림 0(드라이런 보유가 없으면 장부 0건 · 로그 `장부 0건` 확인으로 갈음).
3. **배포: 11/30(월) 장후까지 · 두 PC 같은 날**(Q7). 배포일 다음 거래일 첫 기동부터 새 식.
4. **실측 대장 ⑥ 행 추가**(커밋 시): *"12월 재조정 뒤 첫 거래일~첫 DOWNTREND 날 — 기동 로그 이월분 = Σ(전일 기준가 − 평단)×수량(코어 포함) · `daily-risk.json` 장부 `kis` 승격 · 코어 누적 평가손이 있어도 장 시작 첫 판정 트립 0 · 트립이 났다면 알림 % 가 당일 손익과 일치"* → 확인되면 행 삭제·아카이브.

## §10 토큰·비용

LLM **+0회/일**(룰) · KIS **+0건/일**(기존 보유 시세의 `stck_sdpr` 재사용) · Supabase·인프라 +0 · 파일 쓰기 ≤ 장부 티커 수 + 1회/일. 제0원칙 승인 대상 없음.

## §11 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| Q1~Q8 판정 | 사용자 |
| `risk.mjs` 순수 함수 · `daemon.mjs` 배선 · 게이트 `G-DT1~7` · `G-AU3 ⓒ-2` 사본 · ARCHITECTURE §6.1·`decide.mjs` 주석 | trading-engineer |
| 리뷰(`money:` `stoploss:` `atomic:` `guess:` `bug:` 중점) | code-reviewer |
| 커밋·배포(사용자 요청 시 · 11/30 장후까지) | git-release-manager |
| 대시보드 | 없음(Q8 ⓐ) |

> 투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.
