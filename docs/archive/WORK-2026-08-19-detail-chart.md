# 후보 T-1d — 상세 창 캔들 차트 (일/주/월봉 · 거래량 · 이평선 · 손절·익절선)

**상태:** 진행(**세션 1 완료** · 세션 2 대기) · **크기:** L(세션 3개) · **담당:** `trading-engineer`(세션 1) · `dashboard-designer`(세션 2~3) · **작성:** 2026-08-19 · **선행:** [T-1c](WORK-2026-08-19-capture-board.md) 세션 2 완료

---

## 0. 목적

보드의 상세 창이 숫자만 보여준다. **손절선이 현재가에서 얼마나 떨어져 있는지**, **이 종목이 이평선 위에 있는지**를 눈으로 볼 수 없다 — 진입·청산 판단의 맥락이 화면에 없다.

상세 창에 캔들 차트를 얹는다: **일/주/월봉 전환**(기본 일봉) · **하단 거래량** · **이평선 5·20·60·120** · **손절선·익절선 수평 표기**.

**비용 승인 완료 (2026-08-19 사용자).** KIS 호출 하루 약 75회 증가(장 마감 후). 건수 과금은 없고 유량 여유도 충분하다 — 초당 0.8건 제한에서 약 2분.

---

## 1. 결정된 것

### 1.1 데이터 경로 — 기존 패턴 그대로

```
장후 정산 → KIS getCandles → state/candles/<ticker>.json → 미러 → Supabase candles
                                      ↓                              ↓
                                  GUI 가 읽음                     웹이 읽음
```

**웹은 Supabase 만 읽는다**(SystemDesign §4.2 — KIS 앱키는 로컬 `.env` 를 벗어나지 않는다). 그래서 캔들을 DB 에 올려야 웹에서 볼 수 있다. GUI 는 로컬 파일을 읽으므로 같은 수집 결과를 양쪽이 나눠 쓴다.

**`engine/kis/quote.mjs:99 getCandles` 를 그대로 쓴다.** 이미 `period: 'D' | 'W' | 'M'` 를 지원하므로 주봉·월봉을 KIS 가 직접 준다 — 일봉을 클라이언트에서 묶지 않는다.

### 1.2 수집 시점과 대상

| 항목 | 값 | 근거 |
|------|-----|------|
| 시점 | **장후 정산(15:40) 1회** | 장중 호출과 경합하지 않는다 |
| 대상 | **보유 + 포착 종목** | 상세 창이 열리는 대상이 이 둘뿐이다 |
| 주기별 봉 수 | 일 **250** · 주 **100** · 월 **100** | §1.4 이평선 요구에서 역산 |
| 종목당 호출 | 5회(일 3 + 주 1 + 월 1) | KIS 가 한 번에 100건까지 준다 |

**드라이런은 수집하지 않는다.** 캔들은 시장 사실이라 파티션 축이 없다 — 드라이런 화면도 같은 캔들을 본다.

### 1.3 저장 — `candles` 테이블 (마이그레이션 v10)

```sql
create table public.candles (
  ticker  text not null,
  period  text not null,          -- 'D' | 'W' | 'M'
  date    text not null,          -- KIS 원문 'YYYYMMDD'
  open    numeric, high numeric, low numeric, close numeric,
  volume  numeric,
  primary key (ticker, period, date)
);
```

- **`dry_run` 축이 없다**(§1.2). `regime` 과 같은 성격이다.
- **수정주가 기준**(`adjusted = true`) — 액면분할이 섞이면 이평선이 튄다.
- 갱신은 upsert. 같은 날짜를 다시 받아도 덮어쓰면 그만이다.

**행 수 재판단 트리거:** 종목이 바뀌면 옛 캔들이 쌓인다. **5만 행 도달 시 정리 규칙을 스펙으로 연다**(현재 추정 9,000행 — 종목 15개 기준). 지금 지우지 않는 이유는 재포착 시 그대로 재사용되기 때문이다.

### 1.4 이평선 — 클라이언트 계산

**저장하지 않는다.** 캔들에서 파생되는 값이고, 저장하면 갱신 누락 시 화면이 거짓말을 한다(T-1c 의 등락률과 같은 판단).

| 차트 | 5 | 20 | 60 | 120 |
|------|---|----|----|-----|
| 일봉(250봉) | ✓ | ✓ | ✓ | **✓** |
| 주봉(100봉) | ✓ | ✓ | ✓ | ✗ |
| 월봉(100봉) | ✓ | ✓ | ✓ | ✗ |

- **데이터가 모자란 이평선은 그리지 않는다.** 120주선(약 2.3년)·120월선(10년)은 저장 범위 밖이라 **범례에서도 뺀다** — 없는 선을 범례에 남기면 "왜 안 보이지" 를 사용자가 물어야 한다.
- **표시 구간 밖의 봉으로 계산한다.** 화면에 120봉을 보여줘도 120일선은 그 앞 119봉이 있어야 첫 점이 나온다. 저장 250봉 중 앞쪽은 **계산 전용**이다.
- 색은 고정: 5=가장 밝게, 120=가장 흐리게. 캔들보다 뒤에 그린다.

### 1.5 손절선·익절선

**이미 있는 값이다** — `positions.stop_loss`·`take_profit_1`·`take_profit_2`, `watchlist` 도 동일. 추가 수집이 없다.

- 차트에 **수평 점선**으로 긋고 오른쪽 끝에 라벨(`손절 72,700`).
- **손절은 `--color-down`, 익절은 `--color-up`.**
- 값이 없으면 선을 그리지 않는다(보유에 손절선이 없는 상태는 화면이 크게 알려야 하지만, 그 경고는 기존 상세 패널의 몫이다).
- **y축 범위에 이 선들을 포함한다.** 손절선이 화면 밖에 있으면 "얼마나 떨어져 있나" 를 볼 수 없다 — 차트가 답해야 할 질문이 그것이다.

### 1.6 차트 구현 — 라이브러리 0

**SVG 로 직접 그린다.** 캔들은 사각형과 선분이고 거래량은 막대다. T-1b 의 누적 손익 곡선에서 같은 방식이 검증됐다.

- **`lightweight-charts` 를 넣지 않는다.** 그건 후보 P(실시간 시세 차트 · 줌·팬·틱 갱신) 몫이다. 여기는 정적 조회라 줌이 필요 없고, 일/주/월 전환이 그 역할을 대신한다.
- 좌표 계산은 **순수 함수로 분리**한다(`lib/candleGeometry.ts`) — T-1b 세션 2 에서 SVG 좌표 결함 3건이 나왔고 전부 순수 함수 테스트가 잡을 수 있는 종류였다.
- 레이아웃: 가격 영역 **75%** + 거래량 영역 **25%**, x축 공유.
- 캔들 색: 양봉 `--color-up`, 음봉 `--color-down`(국내 관행).

### 1.7 상호작용

- **일/주/월 전환 버튼** 3개(기본 **일봉**). 선택은 상세 창이 닫히면 초기화한다.
- 십자선 툴팁은 **이번 범위 밖**이다 — T-1b 곡선에 이미 있고, 캔들에 붙이려면 OHLCV 4~5값을 한 툴팁에 넣어야 해서 별건이다.
- 줌·팬 없음(§1.6).

### 1.8 공유 — 웹과 GUI

차트 컴포넌트는 **`gui/renderer/src/shared/` 가 소유**한다(기존 규약 — 뷰 컴포넌트의 자리). 웹은 그 파일을 복사하지 않고, **캔들 데이터 타입과 좌표 계산만 공유**하고 렌더 컴포넌트는 각 트리에 둔다.

> **판단 근거:** CLAUDE.md 는 `frontend/src` 를 alias 로 빌려 쓰는 것을 금지한다(두 트리는 목적이 다르다). 반대 방향도 같다. 순수 함수(`candleGeometry`)는 `shared/` 에 두기에도 애매하다 — 거기는 **데이터** 자리이고 코드를 넣으면 두 빌드가 얽힌다. **세션 3 착수 시 재판단한다**(사본 2개 vs 빌드 결합).

---

## 2. 불변식

1. **이평선·등락률을 DB 에 저장하지 않는다.** 캔들에서 파생한다.
2. **데이터가 모자란 이평선은 그리지도, 범례에 내지도 않는다.**
3. **표시 구간 밖의 봉으로 이평선을 계산한다.** 화면 첫 봉부터 계산하면 앞쪽 이평선이 통째로 틀린다.
4. **수정주가 기준으로 수집한다**(액면분할 튐 방지).
5. **y축 범위에 손절선·익절선을 포함한다.**
6. **캔들에 `dry_run` 축이 없다** — 시장 사실이다.
7. **차트 라이브러리를 넣지 않는다**(후보 P 와 범위를 섞지 않는다).
8. 좌표 계산은 순수 함수로 분리해 테스트가 잡게 한다.

---

## 3. 변경 대상

### 신규
- `supabase/migrations/0010_candles.sql`
- `scripts/fetch-candles.mjs` — 보유+포착 종목의 캔들 수집 → `state/candles/`
- `frontend/src/lib/candleGeometry.ts` — 좌표·이평선 순수 함수
- `frontend/src/components/CandleChart.tsx`
- `gui/renderer/src/shared/components/CandleChart.tsx` (§1.8 재판단 대상)
- `frontend/src/hooks/useCandles.ts`

### 수정
- `scripts/settle-day.mjs` — 정산 뒤 캔들 수집 호출
- ~~`engine/mirror/index.mjs` — 캔들 슬롯~~ → **`engine/mirror/candles.mjs`(신규 · 일회성 push)** + `map.candleRows`. 슬롯을 쓰지 않은 이유는 §7.1(1)
- `frontend/src/lib/types.ts` — `Candle`
- T-1c 의 상세 패널 — 차트 삽입

---

## 4. 회귀 테스트

1. `candleGeometry`: 양봉/음봉 좌표 · 고가가 화면 위 · y축에 손절·익절선 포함 · 거래량 영역 분리
2. **이평선이 표시 구간 밖 봉으로 계산된다**(불변식 3 — 첫 점의 값이 앞 119봉 평균과 일치)
3. **데이터 부족 이평선은 빈 배열**(불변식 2)
4. 봉이 1개·0개일 때 죽지 않는다
5. 미러: 캔들 매핑 · `dry_run` 컬럼이 없다
6. `fetch-candles.mjs`: 대상 종목이 보유+포착 합집합 · 중복 제거

---

## 5. 세션 분해

### 세션 1 — 수집·저장 (M · `trading-engineer`)
마이그레이션 v10 · `fetch-candles.mjs` · 로컬 저장 · 미러 push · 정산 배선 · 회귀. **엔진·스크립트 수정이라 `code-reviewer` 필수.**

### 세션 2 — 차트 코어 (M · `dashboard-designer`)
`candleGeometry` 순수 함수 + `CandleChart` (캔들·거래량·이평선·손절/익절선) + 회귀. 웹 먼저.

### 세션 3 — 배선·GUI (S~M)
T-1c 상세 패널에 삽입 · 일/주/월 전환 · GUI 쪽 렌더(§1.8 재판단) · 3테마·모바일 실측.

---

## 6. 비용

| 항목 | 증분 | 무료 티어 대비 |
|------|------|----------------|
| KIS 호출 | **+75회/일**(장 마감 후) | 건수 과금 없음 · 초당 0.8건 제한에서 약 2분 |
| DB 저장 | 약 540KB(9,000행) | 500MB 의 0.1% |
| DB 읽기 | 월 약 36MB | 5GB 의 0.7% |
| LLM | 0 | — |

**2026-08-19 사용자 승인.**

---

## 7. 세션 1 종결 기록 (2026-08-20)

**범위:** 마이그레이션 v10 · `scripts/fetch-candles.mjs` · 로컬 저장 · 미러 push · 정산 배선 · 회귀.

### 7.1 스펙에서 갈린 판단 3건

**(1) 미러 "캔들 슬롯" 을 만들지 않았다 — `engine/mirror/candles.mjs` 의 일회성 push 로 갔다.**
§3 은 `engine/mirror/index.mjs` 에 슬롯을 추가한다고 썼지만, 슬롯을 비우는 것은 **데몬의 드레인
루프**(08:50~15:40)다. 캔들 수집 시점은 장후 정산(15:40)이고 그때 데몬은 이미 내려가 있다 —
슬롯에 넣으면 오늘 캔들이 **다음 날 아침 기동 때** 올라간다. 그래서 정산 프로세스가 직접 미는
짧은 경로를 별도 모듈로 뒀다. `initMirror` 를 부르지 않으므로 **하트비트를 건드리지 않는다**
(정산 스크립트가 감시자에게 "데몬 살아 있음" 을 거짓말하면 진짜 단절이 묻힌다 — 회귀가 잡는다).

**(2) push 경로가 `ensureSchema` 를 직접 부른다.**
마이그레이션 적용이 데몬 기동에만 걸려 있으면, v10 을 받은 날 저녁 정산이 **데몬을 한 번 더
띄우기 전까지** 404 로 튕긴다. `ensureSchema` 는 멱등이고 던지지 않으므로 그대로 재사용했다.
v10 미만이면 push 를 **시도조차 하지 않고** `skipped` 로 접는다.

**(3) 로컬 파일은 병합한다(`mergeSeries`).**
KIS 가 한 주기만 실패해도 통째로 덮어쓰면 차트가 그날 비어 버린다. 병합해 두면 실패는 "갱신이
하루 밀림" 으로 끝난다. 같은 날짜는 새 값이 이긴다(수정주가 반영).

### 7.2 그 밖의 결정

- **저장 순서는 오래된 것부터.** KIS 는 최신이 앞이지만 차트는 왼쪽이 과거라, 저장 시점에 한 번
  뒤집어 두면 소비처(GUI·웹·이평선)가 매번 정렬하지 않는다. Supabase row 도 같은 순서다.
- **`settle-day.mjs --no-candles`** 로 건너뛴다. 수집이 정산을 약 2분 늘리기 때문이다.
  캔들 수집은 **스냅샷 저장 뒤**에 온다 — 유일하게 네트워크를 타는 구간이라, 앞에 두면 KIS 장애
  하나가 하루치 집계를 통째로 날린다.
- **`--dry-run` 이 가르는 것은 대상 종목을 어느 positions 파일에서 읽느냐 하나뿐**이다. 캔들
  자체는 파티션이 없다(§1.2).
- **`VITE_APP_MIN_SCHEMA_VERSION` 은 `6` 그대로 뒀다.** 올리면 v10 을 아직 안 받은 사용자에게
  헛배너가 뜨고 **STOP 버튼이 잠긴다** — 표시용 기능이 안전 기능을 인질로 잡는 꼴이다. 캔들이
  없으면 차트만 비면 된다. **세션 3 에서 다시 판단한다.**
- **인덱스를 따로 만들지 않았다.** 유일한 조회 형태가 `ticker=eq&period=eq&order=date.desc`
  인데 PK (ticker, period, date) 의 B-tree 가 그 접두사를 덮는다.

### 7.3 실측 (2026-08-20 · 005930 · 읽기 전용 5회)

```
✓ 005930 — D250/W100/M100    (대상 1종목 · 봉 450개)
D 250봉  20250811 ~ 20260820
W 100봉  20240923 ~ 20260818
M 100봉  20180531 ~ 20260820
```

- **창 3분할이 실제로 250 일봉을 채운다**(KIS 는 한 창에 100건까지 준다). 불변식 3 이 성립할
  데이터 전제가 확인됐다.
- **수정주가가 실제로 반영된다** — 2018-05 월봉 종가 50,700원. 삼성전자 50:1 액면분할(2018-05-04)
  이후 기준이다. 원주가였다면 250만원대가 나왔어야 한다.
- 장중에 돌리면 오늘 봉이 **미완성 상태로** 들어온다(위 실측의 20260820 volume 289만). 정산
  시각(15:40)에는 종가 봉이다.

### 7.4 세션 2 인계

**로컬 파일** `state/candles/<ticker>.json`
```json
{ "ticker": "005930", "name": "삼성전자", "updatedAt": "…",
  "periods": { "D": [{ "date":"20250811", "open":…, "high":…, "low":…, "close":…, "volume":… }, …],
               "W": [ … ], "M": [ … ] } }
```
**Supabase** `candles(ticker, period, date, open, high, low, close, volume)` — PK 3열, `dry_run` 없음,
`authenticated` SELECT 만. Realtime 구독 대상이 **아니다**(하루 1회 갱신).

**둘 다 오래된 것부터, `date` 는 'YYYYMMDD' 문자열이다.** 저장된 일봉은 250개이고 화면은 그보다
적게 보여준다 — **표시 구간 밖의 앞쪽 봉이 120일선의 계산 전용 구간**이다(§2 불변식 3).

> ★ **DB 는 누적된다 — 조회는 반드시 `order=date.desc&limit=N` 으로 최신 구간만 읽는다.**
> 로컬 파일은 `want`(250/100/100)로 잘리지만 Supabase 는 upsert 라 옛 행이 남는다. 액면분할이
> 나면 재수집 범위 **밖**의 옛 행이 조정 전 스케일로 남아, 전부 읽으면 §2 불변식 4(수정주가)가
> 화면에서 깨진다. 세션 2·3 의 `useCandles` 가 지켜야 할 계약이다.

### 7.5 회귀

`scripts/test-supabase-mirror.mjs` 절 [10] 에 **127건** 추가(173 → **300건**). 오프라인이다 —
KIS 는 가짜 함수를 주입하고, push 는 기존 스텁 HTTP 서버에 `candlefail`·`v10` 모드와 스키마 캐시
지연 카운터(`candleCacheMiss`)를 더해 태운다.

---

## 8. S1 리뷰 반영 (2026-08-20 · `code-reviewer`)

차단 1건 + 권고 6건. **전부 반영했다.** 반영 후 재리뷰는 **세션 2 착수 시**에 함께 돈다(사용자 결정).

### 8.1 차단 — 스키마 캐시 지연

`ensureSchema` 는 마이그레이션 적용 후 `waitForSchemaCache` 를 **`daemon_heartbeat` 으로만**
부른다. 그 테이블은 이미 있어 첫 시도에 즉시 통과하는데, `notify pgrst` 는 비동기라 방금 만든
`candles` 는 아직 PostgREST 캐시에 없다 → 첫 POST 가 404(PGRST205). 재시도가 없으면
**v10 을 받은 바로 그날 저녁 정산만** 캔들이 안 올라간다 — §7.1(2)가 노린 것의 정반대다.

→ `upsertCandles` 가 `MirrorError.isMissingSchema` 에만 `SCHEMA_CACHE_RETRY` 만큼 재시도한다.
다른 실패는 그대로 던져 사유가 묻히지 않는다.

### 8.2 권고 반영

| 지적 | 조치 |
|------|------|
| 손상 캔들 파일 하나가 `fetchCandles` 전체를 중단시킨다(`readJSON` 이 던진다) | `readCandleFile` 로 감쌌다. 캔들은 표시용이라 못 읽으면 새로 받아 덮어쓰면 그만이다 |
| CLI `--ticker` 중복 → 한 배치에 같은 PK 두 번 → push **전체** 거부 | `cliTargets` 가 형식 검사와 중복 제거를 함께 한다 |
| `getCandles` 에 타임아웃이 없다 — 정산이 무한 대기하면 **rollover-lines 가 안 돌아 익일 손절선이 재배치되지 않는다** | `AbortSignal.timeout(15s)` 추가. **`getPrice` 는 손대지 않았다** — 데몬 손절 감시의 hot path 라 별도 판단이 필요하다(아래 §8.3) |
| 데몬과 KIS 예산이 겹치면 손절 감시 시세가 EGW00201 로 밀린다 | **데몬이 살아 있으면 수집을 건너뛴다**(`daemon.pid` 검사 · `premarket.mjs` 와 동형). 캔들은 하루 미뤄도 잃는 게 없다 |
| DB 누적 → 조회가 전부 읽으면 액면분할 전 스케일이 섞인다 | §7.4 에 조회 계약을 명시 |
| `--date` 가 캔들 창을 안 가른다 | 의도다 — `fetchCandles` JSDoc 에 명시 |
| ponytail: `candleTargets.source`, `fetchCandles({log})` 미사용 | 삭제 |
| ponytail: `--ticker`·`--no-push` YAGNI | **남겼다.** 호출자는 사람이다 — 세션 2·3 이 특정 종목의 캔들만 로컬에 채워 보려면 정산 한 판을 통째로 돌릴 수는 없다. 중복 결함은 위에서 닫았다 |

### 8.3 이번 범위 밖으로 남긴 것 1건

**`engine/kis/quote.mjs` 의 `getPrice` 에도 타임아웃이 없다.** 무응답이면 데몬의 보유 10초 ·
관심 60초 폴링이 그 자리에서 멈춘다 — **손절 감시가 통째로 정지**한다. `getCandles` 보다 심각하지만
데몬 hot path 라 이 세션에서 손대지 않았다. 별도 스펙 대상이다.

---

## 9. 세션 2 종결 기록 (2026-08-23)

**범위:** `frontend/src/lib/candleGeometry.ts` · `frontend/src/hooks/useCandles.ts` · `frontend/src/components/CandleChart.tsx` · `CandleChart.module.css` · `frontend/src/lib/types.ts`(`Candle` 추가) · `frontend/src/index.css`(이평선 변수 3섹션) · `scripts/test-candle-geometry.mjs`.

### 9.1 스펙과 일치한 결정

- **§7.4 조회 계약 준수:** `useCandles` 가 `order=date.desc&limit=N` 으로 받고 로컬에서 뒤집는다. `dry_run` 필터 없음.
- **불변식 2·3 준수:** `candleGeometry` 는 `candles` 전체로 이평선을 계산하되 `displayCount` 구간의 좌표만 반환한다. 데이터가 window 수보다 적으면 빈 배열.
- **불변식 5 준수:** y축 min/max 에 stopLoss·tp1·tp2 를 포함해 손절선이 화면 밖으로 잘리지 않는다.
- **컴포넌트 props 계약:** `period` 는 prop 으로만, `useCandles` 는 `(client, ticker, period)` 시그니처로 세션 3 배선 대비.

### 9.2 세션 3 인계

- `CandleChart` 에 `displayCount` prop 기본값이 period 별로 설정돼 있다(`D=120, W=60, M=60`). 세션 3 에서 전환 버튼 UI 와 함께 조정 가능.
- 수평선 라벨이 SVG 오른쪽 60px 공간에 들어간다 — `BoardDetail` 이 가로폭을 주면 그 안에서 비율로 맞춰진다.
- 3테마·모바일 실측은 세션 3 범위.
- **W/M 60이평선은 앞 19표시봉 동안 데이터 부족으로 못 그려진다.** 저장 100봉(스펙 §1.2)에서 60이평선은 candles[59] 부터 값이 나오는데, 표시 60봉이면 candles[40..99] 를 보여주니 앞 19봉이 빈다. **세션 3 에서 "60이평선 데이터 축적 중" 을 상세 창에 작게 표기해 마감한다.** 저장 봉 수 증량은 KIS 호출 종목당 5→6~7회 증가라 (a) 로 결정(2026-08-23 사용자).

### 9.3 회귀 결과

세션 2 종결 시점의 서술("오류 0건")은 차단 2(죽은 assert) 발견 이전이었다. 리뷰 반영 후 재실행 결과:

`scripts/test-candle-geometry.mjs` — **23/23 통과** · 오프라인 · 선행 빌드 없음. (차단 2 반영: 기존 케이스 안의 죽은 assert를 살아 있는 검증으로 교체 — 케이스 수는 동일, 실질 검증 강화)
`scripts/test-track-record.mjs` — **74/74 통과** (기존 회귀 유지 확인).
`npx tsc --noEmit` — 오류 0건.

---

## 10. 세션 3 종결 기록 (2026-08-23)

**범위:** 웹 `BoardDetail` 차트 삽입 · 일/주/월 세그먼트 컨트롤 · 60이평 축적 배지 · GUI `candles.ts` IPC 핸들러 · `useCandles` IPC 훅 · `CandleChart`/`candleGeometry`/`types/candles` GUI 사본 · `StockDetail` 차트 삽입 · 이평선 CSS 변수 3테마 · 회귀 강화(46건).

### 10.1 결정 사항

**§1.8 재판단 결과: 사본 A안 확정.** CLAUDE.md 원칙("`shared/`에 코드 넣지 마라 — 넣는 순간 두 빌드가 얽힌다")이 못을 박는다. 웹·GUI 각자 자기 트리에 사본을 두고 `scripts/test-candle-geometry.mjs`가 갈림을 잡는다.

**GUI IPC 경로 선택.** `window.candles.read(ticker, period, limit)` → main `candles:read` 핸들러 → `dataRoot/state/candles/<ticker>.json`. 파일 없음·읽기 실패는 `null`로 조용히 fallback — 캔들은 표시용이라 차트만 빈다. 5초 폴링 없음(하루 1회 갱신).

**60이평선 배지 기준.** 표시 60봉 중 60이평선 점 수 < 41이면 배지 표시. W/M에서만. "60이평 축적 중" 문구 · `color-warn` 토큰 사용.

**period 초기화.** `useEffect(..., [ticker])` — 새 종목을 열 때마다 일봉으로 돌아간다(§1.7).

**`VITE_APP_MIN_SCHEMA_VERSION` 그대로 `6`.** 캔들은 표시용이라 없으면 차트만 빈다 — 올리면 헛배너가 뜨고 STOP 버튼이 잠긴다.

### 10.2 웹 배선 경로

`Main.tsx` → `PortfolioBoard(client)` → `BoardDetail(client)` → `useCandles(client, ticker, period)` → Supabase `candles` 테이블.

### 10.3 GUI 배선 경로

`StockDetail` → `useCandles(ticker, period)` → `window.candles.read()` → IPC `candles:read` → `registerCandles(roots)` → `dataRoot/state/candles/<ticker>.json`.

### 10.4 회귀 결과

`scripts/test-candle-geometry.mjs` — **46/46 통과** (23케이스 × 2사본). 웹 사본과 GUI 사본이 동일 결과를 낸다.
`scripts/test-supabase-mirror.mjs` — **300/300 통과** (기존 회귀 유지).
`scripts/test-track-record.mjs` — **74/74 통과**.
`scripts/test-glossary.mjs` — **14건 전부 통과**.
`cd frontend && npx tsc --noEmit` — 오류 0건.
`npm --prefix gui run build:renderer` — 통과.
`npm --prefix gui run build:main` — 통과.

### 10.5 실측 대기 (사용자 몫)

- 웹 브라우저에서 차트 렌더 확인 (라이트·다크·엑셀 테마)
- 모바일(좁은 화면)에서 차트 레이아웃 확인
- GUI `StockDetail`에서 차트가 뜨는지 확인 (데몬 종료 후 `state/candles/<ticker>.json` 있어야 함)
- 일/주/월 전환 버튼 동작 확인
- 60이평 축적 배지 — 주봉·월봉에서만 표시되는지 확인

---

## 11. S3 리뷰 반영 (2026-08-23 · `dashboard-designer`)

### 11.1 차단 반영 — `gui/main/candles.ts` ticker 화이트리스트

**문제:** `typeof ticker !== 'string' || !ticker.trim()` 만 검사해 `join(roots.data, 'state', 'candles', \`${ticker}.json\`)` 로 파일 경로를 구성했다. `join` 정규화로 `..\..\` 가 접혀 `roots.data` 밖 임의 `.json` 파일을 읽을 수 있었다.

**반영:** `/^[0-9]{6}$/` 정규식 상수 `TICKER_RE` 추가. 검증 순서: `typeof string` → `TICKER_RE` → `period` → `limit` → 파일 읽기. regex 실패는 로그를 남기지 않는다(DoS 로그 홍수 방지).

**리팩터:** 핸들러 로직을 순수 함수 `readCandles(roots, args)` 로 분리해 export. `registerCandles` 는 얇게 감싼다. 리팩터 범위는 최소(`candles.ts` 단일 파일).

### 11.2 신규 회귀 — `scripts/test-candles-ipc.mjs`

IPC 핸들러 입력 검증 오프라인 테스트 신설. `gui/dist/main/candles.js` 에서 `readCandles` 를 `createRequire` 로 꺼내 Electron 없이 부른다. 선행: `npm --prefix gui run build:main`.

케이스 **42건** — 정상(7) · ticker 검증(19: 5자리·7자리·문자 섞임·빈 문자열·null·객체·숫자·공백·Windows/Unix `..`·절대경로·backslash·슬래시·컨트롤 문자 2종·NFD 전각 숫자·undefined) · period 검증(6) · limit 범위(6) · args 최상위 검증(5).

### 11.3 권고 반영

| # | 위치 | 변경 |
|---|------|------|
| 1 | `frontend/src/hooks/useCandles.ts` | `.then().catch()` → async IIFE + `try/catch`. Supabase 쿼리 빌더가 `PromiseLike` 라 `.catch()` 가 없다 — `void (async () => { ... })()` 로 감싸 네트워크 단절 등 reject 시 unhandled rejection 방지. |
| 2 | `gui/renderer/src/types/daemon.d.ts` | `Window` 확장에 `candles: { read(...): Promise<Candle[] \| null> }` 추가. `Candle` 타입은 `../shared/types/candles` import. `gui/renderer/src/hooks/useCandles.ts` 에서 `(window as any).candles` 캐스팅 제거 → `window.candles` 직접 참조. |
| 3 | `gui/renderer/src/shared/components/StockDetail.tsx` | 파일 중간(L304) `import type { Candle }` 을 파일 상단 import 블록으로 이동, 중복 선언 제거. |

### 11.4 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과** (23케이스 × 2사본, 기존 유지)
- `node scripts/test-candles-ipc.mjs` — **42/42 통과** (신규)
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 12. 사용자 실측 개정 (2026-08-23 · §10.x)

세션 3 실측 후 사용자 요청 3건 반영.

### 12.1 개정 1 — 손절/익절선 강조

**근거:** 손절/익절선이 이평선과 시각적으로 구분되지 않아 눈에 잘 안 들어옴.

**반영 위치:** 웹 `frontend/src/components/CandleChart.module.css` · GUI `gui/renderer/src/shared/components/CandleChart.module.css`.

| 항목 | 변경 전 | 변경 후 |
|------|---------|---------|
| stroke-width | 1.5 | 2.5 |
| opacity | (미지정 = 1) | 1 명시 |
| strokeDasharray | "4 3" (촘촘) | "8 4" (넓은 dash) |
| 라벨 배경 | 없음(색 텍스트) | pill — `--color-up`/`--color-down` 배경 + 흰색 텍스트 |

**GUI 사본 동일 반영.** `--space-*` 토큰 잔존 없음 확인.

### 12.2 개정 2 — PriceGauge 오른편 정렬 배치 (웹 전용)

**근거:** 차트 오른편 60px 공간에 텍스트 라벨만 떠 있어 게이지와 연결성이 없었음. 차트 y축과 게이지 y축이 같은 스케일을 써야 손절선 위치가 두 뷰에서 일치함.

**핵심 구현:**

1. `CandleGeometry` 에 `axisMinPrice`·`axisMaxPrice` 필드 추가 — 손절/익절 포함해 확장된 실제 가격 범위. 웹·GUI 두 사본 동일.
2. `CandleChart` 에 `hideHLabels` prop 추가(기본 `false`). `true` 이면 HTML 라벨 숨기고 수평선을 `CVB_W` 끝까지 그린다.
3. `PriceGauge` 에 `axisMin`·`axisMax` optional prop 추가. 주어지면 12% 여유 계산 대신 이 값을 축으로 쓴다.
4. `BoardDetail` 에 `ChartWithGauge` 컴포넌트 신설 — `candleGeometry`를 직접 호출해 axisRange를 계산하고 두 컴포넌트에 전달. `flex-direction: row` 배치. `≤640px` 에서 세로 스택.
5. 보유·포착 두 패널 모두 기존 "가격 위치" + "차트" 두 섹션을 `ChartWithGauge` 하나로 대체.

**GUI는 변경 없음** — GUI StockDetail은 게이지가 없어 별도 세션 대상.

### 12.3 개정 3 — 반응형 stroke 왜곡 fix

**근거:** `preserveAspectRatio="none"` + 화면 비율 변경 시 SVG 내부 선 두께가 축 방향으로 왜곡됨.

**반영:** `vectorEffect="non-scaling-stroke"` 를 세 파일의 누락 요소에 추가.

| 파일 | 추가 요소 |
|------|-----------|
| `frontend/src/components/CandleChart.tsx` | 거래량 `<rect>` · 캔들 몸통 `<rect>` |
| `gui/renderer/src/shared/components/CandleChart.tsx` | 동일 (사본) |
| `frontend/src/components/TrackRecordChart.tsx` | `<circle>` 3개 (pointOnly · markerPeak · markerTrough) |

### 12.4 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과** (23케이스 × 2사본, `axisMinPrice`·`axisMaxPrice` 필드 추가에 회귀 무영향)
- `node scripts/test-track-record.mjs` — **74/74 통과**
- `node scripts/test-candles-ipc.mjs` — **42/42 통과**
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 13. 사용자 실측 재개정 (2026-08-23 · §12 이후)

§12 개정 실측 후 사용자 피드백 4건 반영. **§1.6·§1.7 조항 정정 포함.**

### 13.1 개정 1 — 강조 방향 반전 (캔들 흐리게 · 손절/익절 실선 원상)

**근거:** §12.1 에서 손절/익절 stroke 를 2.5px·"8 4" dash 로 굵게 했더니 오히려 무거워졌다. 캔들을 흐리게 해 대비를 잡는 방향으로 전환.

**반영 위치:** 웹 `CandleChart.module.css` · GUI `CandleChart.module.css` · 웹·GUI `CandleChart.tsx`(strokeDasharray · 이평선 opacity).

| 항목 | §12 개정 후 | 이번 재개정 |
|------|------------|-------------|
| 캔들 몸통·꼬리 opacity | (미지정 = 1) | **0.55** |
| 거래량 rect opacity | 0.4 | 0.4 (유지) |
| 이평선 opacity | 0.85 | **0.6** |
| 손절/익절 stroke-width | 2.5 | **1.5** (원상) |
| strokeDasharray | "8 4" | **"4 3"** (원상) |
| 손절/익절 opacity | 1 | 1 (유지) |
| pill 라벨 | 유지 | 유지 |

### 13.2 개정 2 — 게이지를 차트 가격 영역 75%에 정렬 (웹 전용)

**근거:** 게이지가 차트 전체 높이(가격 75% + 거래량 25%)에 걸쳐 있어 y축이 어긋남.

**반영 위치:** 웹 `BoardDetail.module.css` `.chartGaugeGauge`.

**구현:** `padding-bottom: 25%; box-sizing: border-box` — 부모 flex-row 높이의 25%를 하단 여백으로 밀어 게이지 축이 상단 75%에만 걸린다. 차트 viewBox 가 PRICE_H:VOL_H = 75:25 라 y축이 두 뷰에서 일치한다.

### 13.3 개정 3 — 반응형 찌그러짐 근본 fix (aspect-ratio 컨테이너)

**근거:** `preserveAspectRatio="none"` 이 컨테이너 비율에 SVG 를 강제 맞추기 때문에 SVG 내부 요소의 **위치**가 축 방향으로 늘어남. stroke 왜곡(§12.3)은 `vectorEffect` 로 잡았지만 위치 문제는 별건.

**반영 위치:**

| 파일 | 변경 |
|------|------|
| `frontend/src/components/CandleChart.module.css` | `.chartWrap` 에 `aspect-ratio: 3/1` · 모바일 `4/3` · `.svg` height `auto→100%` |
| `gui/renderer/src/shared/components/CandleChart.module.css` | `.chartWrap` 에 `aspect-ratio: 3/1` · `.svg` height `auto→100%` (GUI 는 모바일 breakpoint 없음) |
| `frontend/src/components/TrackRecordCard.module.css` | `.chartSlot` height 고정 삭제 → `aspect-ratio: 3/1` + `min-height: 100px` |

viewBox 600×200 = 3:1 비율. 컨테이너 폭이 정해지면 높이가 자동으로 확정돼 내부 요소 위치가 유지된다.

### 13.4 개정 4 — 줌·팬

**§1.6·§1.7 정정:**
- §1.6 "줌·팬 없음" → **줌·팬 있음**
- §1.7 "줌·팬 없음(§1.6)" → **"일/주/월 전환 + 줌·팬"**
- §2 불변식 7 은 그대로 유지 — **차트 라이브러리 도입 금지**는 이번에도 불변이다.

**반영 위치:** 웹·GUI `CandleChart.tsx`.

**구현 요점:**
- `useState<{ zoom: number; offsetX: number }>` — zoom [1, 5] · offsetX [0, CVB_W - CVB_W/zoom]
- SVG `viewBox = "${offsetX} 0 ${CVB_W/zoom} ${CVB_H}"` — 좌표 계산(candleGeometry)은 그대로.
- `vector-effect="non-scaling-stroke"` 가 이미 있어 확대해도 stroke 두께 왜곡 없음.
- **데스크톱:** `onWheel + e.ctrlKey` → zoom 조정. Ctrl 없으면 페이지 스크롤에 통과.
- **데스크톱 팬:** zoom > 1 일 때 `onPointerDown/Move/Up` 으로 offsetX 조정.
- **모바일 pinch:** `onTouchStart`(2점) → 거리·zoom 저장 → `onTouchMove`(2점) → 비율로 zoom 조정.
- **단일 터치 팬:** zoom > 1 일 때만.
- **경계:** zoom = 1 이면 offsetX 강제 0. 리셋 버튼 없음 — 사용자가 축소하면 자동 복귀.
- **period 전환 시 초기화:** `useEffect([period])` 로 zoom=1, offsetX=0.
- zoom > 1 이면 범례 끝에 배율 배지(`1.2×` 등) 표시.
- 거래량 라벨에 조작 안내(`Ctrl+휠로 줌`/`드래그로 이동`) 상태에 따라 표시.

### 13.5 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과** (좌표 계산 무관 · viewBox 만 조정)
- `node scripts/test-track-record.mjs` — **74/74 통과**
- `node scripts/test-candles-ipc.mjs` — **42/42 통과**
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 14. 사용자 실측 재재개정 (2026-08-23 · §13 이후)

§13 개정(줌·팬) 실측 후 사용자 피드백 3건 반영.

### 14.1 개정 1 — 게이지 정렬 픽셀 오차 근본 fix

**증상:** `padding-bottom: 25%`로 잡은 게이지가 두 뷰에서 미세하게 어긋남.

**원인:** CSS 명세상 `padding-bottom: %`는 **부모 요소의 폭** 기준이다. `.chartGaugeRow`가 flex-row일 때 부모 폭은 행 전체 폭(수백 px)이므로, 25%가 차트 높이의 25%보다 훨씬 크다 → 게이지 유효 영역이 차트 가격 영역과 맞지 않는다.

**해결:**

| 파일 | 변경 |
|------|------|
| `frontend/src/components/BoardDetail.module.css` | `.chartGaugeGauge`: `padding-bottom: 25%` + `box-sizing` 제거 → `position: relative; aspect-ratio: 3/1; min-width: 6rem` |
| `frontend/src/components/PriceGauge.module.css` | `.gauge`: `height:100%; min-height:10rem` → `position: absolute; top:0; bottom:25%; left:0; right:0; min-height:6rem` |

**정렬 근거:** 차트 viewBox = 600×200, 가격 영역 0~150 = 75%, 거래량 150~200 = 25%. 컨테이너 `aspect-ratio: 3/1`로 차트와 동일한 비율을 가지게 하고, `.gauge`를 `bottom:25%`로 절대 배치해 가격 영역(상단 75%)과 정확히 일치시킨다. `py()` 계산이 `PAD + (maxPrice - price) / span * (PRICE_H - PAD*2)` = 0~150 범위이고, `toPos(v) = ((v - axisMin) / axisRange) * 100` = 0~100% 범위가 `top:0; bottom:25%` 영역 안에서 동일 스케일로 매핑된다.

**세로 스택 media query 동시 삭제(→ 개정 2).**

### 14.2 개정 2 — 창이 좁아질 때 분리 방지

**결정:** 어떤 화면에서도 게이지는 차트 옆에 붙어 있어야 한다.

**반영 위치:** `frontend/src/components/BoardDetail.module.css`.

`≤640px` 세로 스택 media query 삭제. `.chartGaugeRow`는 항상 `flex-direction: row`. `.chartGaugeGauge`에 `min-width: 6rem`으로 게이지가 라벨을 수용할 최소 폭 보장.

### 14.3 개정 3 — Ctrl+휠 브라우저 확대 방지

**증상:** PC에서 Ctrl+휠을 돌리면 브라우저 자체 확대·축소가 실행돼 차트 줌이 실행되지 않음.

**원인:** React의 `onWheel`은 passive listener로 등록된다. `e.preventDefault()`가 무시되어 브라우저가 기본 동작(확대)을 실행한다.

**해결:** `useRef` + `useEffect`로 native `addEventListener('wheel', handler, { passive: false })`를 등록. 언마운트 시 `removeEventListener`로 정리. **Ctrl 조합일 때만 `preventDefault`** — Ctrl 없으면 페이지 스크롤에 통과. zoom 로직은 React `onWheel(handleWheel)`이 그대로 처리한다.

**반영 위치:** 웹 `frontend/src/components/CandleChart.tsx` · GUI `gui/renderer/src/shared/components/CandleChart.tsx` — 두 사본 동일.

```ts
const chartWrapRef = useRef<HTMLDivElement>(null)
useEffect(() => {
  const el = chartWrapRef.current
  if (!el) return
  function onNativeWheel(e: WheelEvent) {
    if (e.ctrlKey) e.preventDefault()
  }
  el.addEventListener('wheel', onNativeWheel, { passive: false })
  return () => el.removeEventListener('wheel', onNativeWheel)
}, [])
```

`<div ref={chartWrapRef} ...>`로 chartWrap에 연결.

### 14.4 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과**
- `node scripts/test-track-record.mjs` — **74/74 통과**
- `node scripts/test-candles-ipc.mjs` — **42/42 통과**
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 15. wrapper 소유 손절/익절선 (2026-08-23 · §14 이후)

§12~§14 개정으로도 게이지와 차트의 손절/익절선이 미세하게 어긋나는 문제를 근본 해결한 개정.

### 15.1 아이디어 — 오차 원천 소멸

**원인:** CandleChart 안의 SVG 라인과 PriceGauge 안의 CSS 라인이 각자의 컨테이너 크기를 기준으로 y 위치를 계산하므로 어떤 정합성 공식으로도 픽셀 단위 일치를 보장할 수 없었다.

**해결:** 손절/익절선을 CandleChart 안이나 PriceGauge 안이 아니라 **이들을 감싸는 wrapper(`ChartWithGauge`)**가 소유한다. 하나의 CSS `<div>`가 차트 왼쪽 끝에서 게이지 오른쪽 끝까지 관통하므로 오차 원천이 소멸된다.

### 15.2 구현 위치

| 파일 | 변경 |
|------|------|
| `frontend/src/components/CandleChart.tsx` | `hideHorizontalLines?: boolean` prop 추가(기본 `false`). `true`이면 SVG 수평선 + HTML overlay pill 라벨 렌더 안 함. |
| `gui/renderer/src/shared/components/CandleChart.tsx` | 같은 prop 추가(사본 갈림 방지). GUI는 prop을 넘기지 않아 기본 `false`로 기존 렌더 유지. |
| `frontend/src/components/PriceGauge.tsx` | `hideStopTakeLines?: boolean` prop 추가(기본 `false`). `true`이면 손절·tp1·tp2 라인·라벨 렌더 안 함. anchorPrice(평단/포착)·currentPrice·trailPrice는 게이지 고유 정보라 항상 유지. |
| `frontend/src/components/BoardDetail.tsx` | `ChartWithGauge` 컴포넌트가 `wrapperLines` useMemo로 손절/익절 라인 목록을 계산, `.chartGaugeRow` 안에 CSS `<div>` 3개(손절·익절1·익절2)를 `position:absolute`로 배치. `CandleChart`에 `hideHorizontalLines={true}`, `PriceGauge`에 `hideStopTakeLines={true}` 전달. |
| `frontend/src/components/BoardDetail.module.css` | `.chartGaugeRow`에 `position:relative` 추가. `.wrapperLine`·`.wrapperLineStop`·`.wrapperLineTp`·`.wrapperLinePill`·`.wrapperLinePillStop`·`.wrapperLinePillTp` 추가. |

### 15.3 y 위치 계산

```
top% = (axisMax - price) / (axisMax - axisMin) * 75
```

- 가격 영역 = wrapper 높이 상단 75% (viewBox 600×200 — 가격 150 + 거래량 50)
- `axisMin/axisMax`는 `candleGeometry`의 `axisMinPrice/axisMaxPrice`(손절/익절을 포함해 확장된 값)
- `axisRange`가 없으면(데이터 없음) 라인 렌더 없음
- `span <= 0`이면 라인 렌더 없음(0 나누기 방지)

### 15.4 확대(zoom)·팬과의 상호작용

확대(zoom)는 CandleChart SVG의 viewBox x 범위만 바뀐다. y축은 변하지 않는다. wrapper 소유 CSS 라인은 DOM 레이어이므로 확대와 완전히 무관하다 — 항상 그 자리에 있다. 이어짐이 자연스럽게 유지된다.

### 15.5 라벨 겹침 방지

top%가 3% 미만 차이인 라벨끼리는 나중 것에 `+1.1rem` 세로 offset을 부여한다. 라인 DOM 위치(`top%`)는 그대로이고 pill `<span>`의 `transform: translateY(calc(-50% + Nrem))`으로만 이동한다.

### 15.6 dash 효과

`border-top` + `border-image`는 브라우저에서 충돌해 색이 무시되므로, `repeating-linear-gradient` background + `height: 1.5px`로 구현했다. 시각 효과는 §13의 `strokeDasharray="4 3"` + `stroke-width: 1.5`와 동일.

### 15.7 사본 갈림 방지

GUI `CandleChart` 사본에 `hideHorizontalLines` prop을 추가했다. GUI `StockDetail`은 게이지가 없어 wrapper 통합 대상이 아니므로 prop을 넘기지 않는다 → 기본 `false`로 기존 렌더 유지.

### 15.8 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과**
- `node scripts/test-track-record.mjs` — **74/74 통과**
- `node scripts/test-candles-ipc.mjs` — **42/42 통과**
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 16. 잔여 결함 즉시 반영 (2026-08-23)

§15 통합 직후 실사용에서 발견된 결함 2건. 스펙 확정 후 즉시 반영(커밋 별도).

### 16.1 결함 1 — 팬 pointer 이벤트 종료 실패

**증상:** 확대(zoom > 1) 후 마우스 드래그로 슬라이드하다가 버튼을 떼거나 차트 영역 밖으로 나가도 팬이 계속 잡혀 있다. `pointermove`만 파이어되고 팬 상태가 리셋되지 않음.

**원인:** `handlePointerUp`이 인자 없는 함수였다 — `dragRef.current = null`만 하고 `releasePointerCapture`를 호출하지 않음. `onPointerCancel`도 같은 인자 없는 핸들러로 연결돼 있어 동일 결함. `setPointerCapture`는 `onPointerDown`에서 이미 올바르게 걸려 있었으나 짝인 release가 없었다.

**반영 내용:**

- `handlePointerUp(e: React.PointerEvent<...>)` — `dragRef.current`가 있으면 null로 초기화 후 `e.currentTarget.releasePointerCapture(e.pointerId)` 호출.
- `handlePointerCancel(e: React.PointerEvent<...>)` 별도 신설 — 동일 동작. `onPointerCancel`에 연결.
- 이전: `onPointerCancel={handlePointerUp}` (인자 없는 버전) → 이후: `onPointerCancel={handlePointerCancel}` (release 포함 버전).

**적용 파일:** `frontend/src/components/CandleChart.tsx` · `gui/renderer/src/shared/components/CandleChart.tsx`

### 16.2 결함 2 — zoom=1에서 축소 시 브라우저/Electron 축소 이벤트

**증상:** 차트 영역에서 Ctrl+wheel 아래(축소)를 돌리면 차트 zoom이 이미 1(최소)이라 반응 없는데 브라우저(웹) 또는 Electron(GUI) 자체 축소가 실행됨.

**원인 분석:** §14에서 `onNativeWheel`을 `{ passive: false }`로 등록하고 `if (e.ctrlKey) e.preventDefault()`를 넣었으나, 구현 내부 순서가 "ctrlKey 검사 → preventDefault"였다. zoom이 ZOOM_MIN에 clamp돼 `setZoom`/`setOffsetX`에 변화가 없는 경우와 무관하게 native listener 자체는 항상 `preventDefault`를 호출하므로 이론상 차단돼야 했다. 그러나 **조건문 구조가 `if (e.ctrlKey) { e.preventDefault() }` 단일 분기**여서, Ctrl 없는 경우 통과 → Ctrl 있는 경우 항상 차단 — 실제로 막혀 있었다.

**반영 내용:** 주석과 함수 구조를 지시서 순서(§16 명시)에 맞게 명시적으로 재정렬했다:

```
1. e.ctrlKey 검사 — Ctrl 없으면 early return (스크롤 통과)
2. e.preventDefault()  ← 항상 · zoom 계산 전
3. zoom 계산·clamp 는 handleWheel(React synthetic)이 담당
```

`onNativeWheel`이 zoom 계산을 직접 하지 않으므로 clamp 결과와 무관하게 Ctrl+wheel은 항상 차단된다.

**적용 파일:** `frontend/src/components/CandleChart.tsx` · `gui/renderer/src/shared/components/CandleChart.tsx`

### 16.3 검증 결과

- `node scripts/test-candle-geometry.mjs` — **46/46 통과**
- `node scripts/test-candles-ipc.mjs` — **42/42 통과**
- `cd frontend && npx tsc --noEmit` — 오류 0건
- `npm --prefix gui run build:main` — 통과
- `npm --prefix gui run build:renderer` — 통과

---

## 면책

본 스펙은 조회 화면과 그 데이터 수집을 정의한다. 차트와 이동평균선은 과거 시세의 표시일 뿐 매매 신호가 아니며, 투자 자문이 아니다.
