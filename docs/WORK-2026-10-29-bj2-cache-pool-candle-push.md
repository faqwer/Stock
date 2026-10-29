# 스펙: 후보 BJ-2 — 1단계 캐시 풀 후보 D봉도 웹(Supabase `candles`)에 올린다

> 상태: ✅ **구현·리뷰 통과(차단 0 · 권고 2 미반영 — 무해)·커밋 2026-10-29** · ⏳ §5 실측(대장 ② `BJ` 행) → 아카이브 · 옛 상태: 🛠 구현 착수 2026-10-29 — 사용자 *"진행해"*(2026-10-29 · 비용 축 확인 포함) · 크기 XS~S · 리스크 축: **표시 전용**(매매·손절·계획 무접촉)
> 근거: 10-29 실측 대장 `BJ` 관측 — 웹 포착 상세 `018260` 삼성에스디에스 *"캔들 데이터 없음"* · GUI 는 10/28 봉까지 보임 · 1단계 로그 `캔들 캐시 15종목 — 기록 5 · 변화없음 0 · 실패 0 · 캐시 풀 10` · `캔들 push 1255행 (5종목)`
> 선행: [`BJ`](WORK-2026-10-13-bj-stage1-candle-push.md)(거래량 풀 push · 예산 30초) · [`W`](archive/WORK-2026-09-28-w-candidate-pool.md) §2(KOSPI100 캐시 풀)
> 면책: 모의투자 시스템의 개발 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.

## 1. 문제

1단계 후보는 두 풀에서 온다. **거래량 풀**은 KIS 에서 봉을 새로 받아 `BJ` 가 Supabase 에 올린다. **KOSPI100 캐시 풀**(`W` §2)은 장후 유니버스 패스가 채운 로컬 `state/candles/<t>.json` 을 읽기만 하고(`screen-candidates.mjs:862` *"캐시 풀 행은 봉을 받지 않았다"*), 장후 유니버스 패스도 **Supabase 에 올리지 않는다**. 그래서 캐시 풀로 들어온 그날 포착 종목은 장후 정산이 포착 캔들을 올리기 전까지 **웹 상세가 "캔들 데이터 없음"** 이다(GUI 는 로컬 파일을 읽어 보인다). 10-29 는 후보 15 중 10 이 이 경우였다.

## 2. 규칙

1. `readCachePool` 이 채택한 행의 봉(이미 `date <= refDate` · 251봉으로 자른 `candles`)을 **선택 인자 Map** 에 담는다 — 반환 모양 `{ rows, rejected }` 불변(`G-W` 단언 보존).
2. `assembleCandidates` 가 그 Map(`poolBars`)을 반환한다.
3. main 의 캐시 루프에서 `!sink.has(c.ticker)`(캐시 풀) 후보는 `poolBars` 의 봉으로 `candleRows(c.ticker, 'D', bars)` 를 `pushRows` 에 더한다 — **KIS 0 · 파일 재판독 0**(이미 읽은 봉). 봉이 없으면(이론상 불가) 건너뛴다.
4. push 블록·예산(`STAGE1_CANDLE_PUSH_BUDGET_MS` 30초)·위치(재무 워밍 뒤)·stderr 전용·exit code 무관 — **`BJ` 그대로**. 로그는 `캔들 push N행 (기록 k종목 · 캐시 풀 m종목)`.
5. ⛔ 로컬 캐시 파일에 쓰지 않는다(캐시 풀의 원천은 장후 패스다) · ⛔ 거래량 풀 경로(`if (r.written)`) 조건을 바꾸지 않는다.

## 3. 비용 (제0원칙 — 사용자 확인 2026-10-29)

KIS +0 · LLM +0 · Supabase upsert 최대 ~10종목 × 251행/일(대부분 같은 행 재기록) · 저장량 증가 상한 ≈ KOSPI100 × 251행(~2.5만 행 · 무료 티어 안). 1단계 소요: push 1건(청크 500행 ×~8) · 예산 30초 안에서 끝나지 않으면 기존 `BJ` 대로 부분 push + stderr(표시 축 · 대가 0).

## 4. 게이트

- `G-BJ2 ⓑ` 갱신: `candleRows(` 2건 — 거래량 풀 줄은 `if (r.written) {` 안(기존) · 캐시 풀 줄은 `if (!sink.has(c.ticker)) {` 블록 안 `continue` 앞.
- `G-BJ4`(신설): 값 — `readCachePool` 이 Map 을 받으면 채택 행만 251봉을 담고 미채택(제외) 행은 담지 않는다 · Map 미제공 시 반환 모양 불변.
- 역주입: 캐시 풀 push 줄 제거 → `G-BJ2 ⓑ` 빨강 · Map 채우기 제거 → `G-BJ4` 빨강(exit code).

## 5. 실측 (대장 ② `BJ` 행에 합친다)

다음 1단계가 실제로 돈 날 · 로그 `캔들 push N행 (기록 k종목 · 캐시 풀 m종목)` · **장중** 웹에서 캐시 풀 포착 종목(KOSPI100 · 장후 미수집) 상세 D봉이 어제 봉까지 보임.

## 6. 구현 기록 (2026-10-29)

`screen-candidates.mjs` — `readCachePool(…, bars)` · `assembleCandidates` → `poolBars` · 캐시 루프 `!sink.has` 분기에서 `candleRows(c.ticker, 'D', bars)` · 로그 `캔들 push N행 (기록 k종목 · 캐시 풀 m종목)`. 게이트 `G-BJ2 ⓑ'`·`G-BJ3 ⑥`·`G-BJ4` · 역주입(push 줄 제거 → G-BJ2 · Map 채우기 제거 → G-BJ4) 둘 다 빨강 확인. `test-gate` 1078건(Linux O-3 1건 기준선) · `test-supabase-mirror` 620건 0 실패. `code-reviewer` 차단 0 — 권고: `a.poolBars?.` 의 `?.` 불필요(게이트 grep 대상이라 유지) · 예산 초과 시 거래량 풀 행을 먼저 지키지 않음(표시 축 · 수용).
