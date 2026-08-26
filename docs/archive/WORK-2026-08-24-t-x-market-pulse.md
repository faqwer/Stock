# 후보 X — Market Pulse 패널 스펙 (2026-08-24)

**상태:** **완료 (2026-08-25 종결)** · **크기:** M · **의존:** 없음(장전 브리핑 보류 트랙과 무관)

**커밋:** `8b294ef`(본체) · `82eaddc`(장중 곡선 + 스파크라인 왜곡) · `ed61f29`(배지 2분기) · `a8a99a0`(제약 문서화)

**2026-08-25 확장:** 장중 일중 곡선(§10) 추가 — 사용자 요청으로 "EOD 하루 1회" 결정을 **장중 시간당 1회 갱신**으로 넓혔다. §2-4 는 EOD 축에만 유효하다.

**담당 배정 (순서 있음):**

| # | 작업 | 담당 |
|---|---|---|
| 1 | 수집 스크립트 + Supabase 미러 + GUI IPC | `trading-engineer` |
| 2 | 웹 카드 3개 + GUI 카드 3개 (스파크라인 포함) | `dashboard-designer` |
| 3 | 리뷰 (money·secret·guess·live·bug 축 없음 확인) | `code-reviewer` |
| 4 | 커밋·배포 (사용자 요청 시) | `git-release-manager` |

**참조 문서:**

- 백로그 원문 §319-366 ([`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md))
- 조사 노트 부록 A ([`T-4-market-thermometer-research.md`](../T-4-market-thermometer-research.md)) — 옵션 A/B/C 비교, C 채택
- `ARCHITECTURE.md` §2(토큰 예산) · §4(상태 스키마)
- `SystemDesign.md` §4(데이터 흐름)
- 선례: T-1d 캔들 (`scripts/fetch-candles.mjs` · `engine/mirror/candles.mjs` · `supabase/migrations/0010_candles.sql` · `gui/main/candles.ts`)

---

## 1. 목적

**KOSPI · KOSDAQ · QQQ(NASDAQ-100 ETF) 세 값을 한 줄에 놓고 "지금 시장이 어느 쪽인지"를 눈으로 본다.** 국면 카드가 "우리 엔진의 판정"을 말한다면, 이 패널은 **판정의 재료가 되는 바깥 상황**을 보여준다. 매매 판정에는 쓰지 않는다.

---

## 2. 사용자 확정 사항 (2026-08-24)

원 백로그에서 아래 4가지가 확정되어 스펙 범위가 좁혀졌다. **재추론 금지.**

1. **지수 3개**: KOSPI · KOSDAQ · **나스닥 (QQQ ETF로 대체)** — 원문의 비트코인은 **뺀다**
2. **나스닥 소스**: **옵션 C** — QQQ ETF를 KIS 해외 개별종목 API로 조회 (`get-price.mjs:56` 이 이미 지원)
3. **스파크라인 범위**: **최근 20영업일 종가** (일봉만 · 일중 시계열 저장 안 함)
4. **갱신 시점**: **EOD 하루 1회** — 장중 폴링 없음 · 제0원칙 걸리지 않음

---

## 3. 규칙 (결정론적 서술)

### 3.1 데이터 수집

1. **수집 시점**: 장후 정산(`scripts/settle-day.mjs`) **이 끝난 뒤 · 캔들 수집 앞에**. 데몬은 이미 내려가 있는 시점(§선례 fetch-candles.mjs §1.2와 동일 이유 — KIS rate limiter가 프로세스 단위)
2. **스크립트**: **새 파일** `scripts/fetch-market-pulse.mjs`
   - `market-indicators.mjs`를 재활용하지 **않는다** — 그쪽은 국면 판정용 지표 계산기라 이평·연속일수 등을 담고 이 패널이 안 쓰는 값을 KIS 호출로 계산한다. 스파크라인은 종가 20개만 필요하다
   - `get-price.mjs`도 재활용하지 **않는다** — 현재가 1건 CLI라 20일 종가 시계열이 없다
   - 대신 두 KIS 엔드포인트를 각각 부른다:
     - 국내: `inquire-index-daily-price` (트id `FHPUP02120000`, 이미 `market-indicators.mjs`가 씀). 100건 응답 중 앞 20건만 사용
     - 해외: **QQQ 일봉** — 트id는 개발자가 KIS 개발자센터에서 확정한다. 후보는 `HHDFS76240000`(해외주식 일봉조회). **확인 필요** — 우리 계약에서 해외 개별종목 일봉이 열려 있는지 실 호출 1회로 검증(스펙 완료 조건이 아니라 착수 첫 단계)
3. **호출량**: 하루 총 3회 (KOSPI 1 + KOSDAQ 1 + QQQ 1). 20일 종가는 각 응답이 이미 포함하므로 **추가 호출 0**
4. **가격 원천**: `get-price.mjs` 규약과 동일 — LLM 추측 금지(운영규칙 1). 조회 실패 시 fallback은 §3.5

### 3.2 로컬 저장

파일: `state/market-pulse.json` (KIS 산출물 규약 — 원자적 write · `writeJSON` 재사용)

```json
{
  "updatedAt": "2026-08-24T15:45:00.000Z",
  "asOfDateKst": "2026-08-24",
  "sources": {
    "KOSPI":  { "name": "KOSPI",  "market": "KOSPI",  "currency": "KRW", "closes": [[ "20260805", 2712.34 ], ... 20건 ], "changePct": -6.41, "prevClose": 2898.11, "lastClose": 2712.34, "lastCloseAt": "2026-08-24" },
    "KOSDAQ": { ...동일... },
    "QQQ":    { "name": "QQQ · NASDAQ-100 ETF", "market": "NASDAQ", "currency": "USD", "closes": [...20건], ... , "lastCloseAt": "2026-08-23" }
  }
}
```

- `closes`: `[YYYYMMDD, 종가]` 튜플 20개 (오래된 것부터)
- `changePct`: `(lastClose - prevClose) / prevClose * 100` — 화면 색·화살표의 유일한 원천
- `lastCloseAt`: 그 종가의 실제 날짜 (KIS 응답의 date). **QQQ는 우리 장 시간과 어긋나 어제 날짜가 정상**
- 실패한 소스는 해당 키를 통째로 생략한다 (§3.5)

### 3.3 Supabase 미러

**새 테이블 `market_pulse`** — `regime` 확장은 하지 않는다. `regime`은 오늘 판정 1건인데 이 데이터는 3소스 × 20일 = 60행/일이고 축이 다르다.

마이그레이션 파일: `supabase/migrations/0013_market_pulse.sql`

```sql
create table if not exists public.market_pulse (
  source text not null check (source in ('KOSPI','KOSDAQ','QQQ')),
  date   text not null check (date ~ '^[0-9]{8}$'),
  close  numeric not null,
  primary key (source, date)
);

create table if not exists public.market_pulse_meta (
  source text primary key check (source in ('KOSPI','KOSDAQ','QQQ')),
  name text not null,
  market text not null,
  currency text not null,
  prev_close numeric,
  last_close numeric,
  last_close_at text not null check (last_close_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  change_pct numeric,
  updated_at timestamptz not null default now()
);

-- RLS: authenticated SELECT 만 (candles·regime 규약과 동형)
alter table public.market_pulse enable row level security;
alter table public.market_pulse_meta enable row level security;
drop policy if exists market_pulse_read on public.market_pulse;
drop policy if exists market_pulse_meta_read on public.market_pulse_meta;
create policy market_pulse_read on public.market_pulse for select to authenticated using (true);
create policy market_pulse_meta_read on public.market_pulse_meta for select to authenticated using (true);

insert into public.schema_version (version) values (13) on conflict do nothing;
notify pgrst, 'reload schema';
```

**두 테이블로 나누는 이유:**
- `market_pulse`: 스파크라인 원본. 하루 3행 추가 · 화면은 최근 20건만 조회
- `market_pulse_meta`: 카드 헤더용(이름·통화·changePct·lastCloseAt). 항상 3행 · UPSERT

**Realtime 구독 없음** — 하루 1회 갱신이라 60초 폴링이면 충분. `positions`·`watchlist`처럼 Realtime을 금지한 이유(RLS 우회)와는 다른 계열이나, 어차피 구독의 이득이 없다.

**`VITE_APP_MIN_SCHEMA_VERSION`은 올리지 않는다.** CLAUDE.md 확정 결정에 따라 v7~v11 도 안 올렸다. 이 패널은 표시용이라 없으면 카드 자리만 빈다 — STOP을 잠글 이유가 아니다.

### 3.4 미러 push 경로

`engine/mirror/market-pulse.mjs` **새 파일** — `candles.mjs`와 동형(정산 프로세스가 직접 밀어 올리는 짧은 경로):

- `initMirror` 부르지 **않는다** (하트비트 오염 금지 — `candles.mjs`와 같은 이유)
- 던지지 **않는다** — 표시용이라 실패해도 다음 실행이 UPSERT로 덮는다
- `MIN_SCHEMA_VERSION = 13`으로 가드
- `market_pulse`는 `on conflict (source, date)`, `market_pulse_meta`는 `on conflict (source)`

`scripts/fetch-market-pulse.mjs`가 로컬 파일 write 후 `pushMarketPulse`를 부른다. `settle-day.mjs` 안의 `--no-candles` 분기와 나란히 `--no-market-pulse` 플래그를 새로 두지 **않는다** — 호출 3회짜리라 스킵 이득이 없다.

### 3.5 실패 처리

1. **KOSPI/KOSDAQ 실패**: 해당 소스만 로컬·미러에서 생략. 다른 소스는 정상 저장
2. **QQQ 실패**: 마찬가지. 국내 지수만이라도 카드 2개는 뜬다 (사용자 요구사항 中 회귀 테스트 계획)
3. **전 소스 실패**: `state/market-pulse.json`을 **덮지 않는다** — 이전 값을 남긴다. 프론트는 `updatedAt`으로 신선도를 판정
4. **20일 종가가 부족**(신규 상장·응답 불량): 있는 만큼만 저장. 화면은 있는 만큼 그린다
5. **정산 스크립트 종료 코드에 영향 없음** — 캔들 수집처럼 실패해도 정산은 성공으로 끝난다

### 3.6 웹 화면

**파일**: `frontend/src/components/MarketPulseCard.tsx` + `MarketPulseCard.module.css` + `frontend/src/hooks/useMarketPulse.ts`

**배치**: `frontend/src/routes/Main.tsx`에서 **`<RegimeCard>` 바로 아래**. 국면 카드가 "우리 엔진의 판정", 이 카드가 "그 판정의 재료가 된 바깥 상황"이라 인접해야 대비된다.

**구성**:

```
MARKET PULSE
지금 시장                                  갱신 15:45
┌─────────────────┬─────────────────┬─────────────────────┐
│ KOSPI  [live]    │ KOSDAQ [live]   │ QQQ    [closed]     │
│                  │                  │ NASDAQ-100 ETF     │
│ 2,712.34         │ 824.46           │ 461.23 USD         │
│ ▼ -6.41%         │ ▼ -1.17%         │ ▲ 0.83%            │
│ ∿∿∿ (20일 종가)  │ ∿∿∿              │ ∿∿∿                │
└─────────────────┴─────────────────┴─────────────────────┘

* 참고 지표 · 매매 판정에는 쓰지 않습니다.
```

**신선도 배지 — 2분기 (2026-08-25 사용자 결정 · 영문)**:

| 배지 | 조건 |
|---|---|
| `live` | 오늘 장중 5분봉 곡선을 보고 있다(§10) |
| `closed` | 그 밖 전부 — 오늘 종가든 직전 거래일 종가든 |

**배지는 "지금 보는 곡선이 오늘 장중인가"만 말한다.** 어느 날 종가인지·얼마나 낡았는지는
배지가 아니라 **값·캡션·카드 흐림**이 말한다:

- 캡션이 축을 밝힌다 — `오늘 · 5분 (09:25 기준)` / `최근 20영업일`
- `updatedAt` 이 24시간을 넘으면 카드 전체가 흐려진다(`opacity 0.55`). 판정은 남고 배지만 뺐다

**"실시간" 배지는 넣지 않는다** — 갱신이 시간당 1회라 거짓이 된다. 백로그 원문 §337의
3단계 배지에서 좁힌 뒤(2단계), 사용자 결정으로 다시 좁혔다(`장 마감`·`밤새 값`·`낡음` → 2분기 영문).

**스파크라인**:
- **SVG 직접 그리기 · 라이브러리 도입 안 함** (T-1d 캔들이 `lightweight-charts`를 쓰지만 이건 20점짜리 선 하나라 폴리라인 하나로 끝난다. 후보 P의 라이브러리 판단과 별개)
- 폭 100% · 높이 32px (카드 안 · gap `--space-2`)
- 색: **첫 점 vs 끝 점** 기준. 오르면 `--color-up`(빨강), 내리면 `--color-down`(파랑), 같으면 중립 회색
- 오늘 종가는 마지막 점에 작은 원(radius 2px)으로 강조
- 접근성: `<title>` 자식으로 "최근 20영업일 종가 흐름" 텍스트

**색 규약**: 기존 `--color-up`(빨강) · `--color-down`(파랑) 유지. 등락률 없음(null)이면 회색.

**폴링**: 60초 (`useMarketPulse`는 `useRegime`·`useSignals`와 같은 구조). Realtime 구독 없음.

**투자 자문 문구 금지 (운영규칙 9)**: 카드 하단 각주에 "참고 지표 · 매매 판정에는 쓰지 않습니다."

### 3.7 GUI 화면

**파일**: `gui/renderer/src/shared/components/MarketPulseCard.tsx` (웹과 동일 컴포넌트를 트리 컨벤션에 맞춰 복제 — `gui/renderer`에는 `--space-*` 토큰이 없으므로 CSS는 rem 직접 값으로 작성. CLAUDE.md 함정)

**데이터 경로**: **로컬 파일 직접 IPC** — T-1d 캔들과 동형

- 새 IPC: `market-pulse:read` (`gui/main/marketPulse.ts` 새 파일)
  - `dataRoot/state/market-pulse.json` 읽어 반환. 파일 없으면 `null`
  - 읽기 전용 · `initMirror` 부르지 않음 (candles.ts와 같은 이유)
  - 인자 없음 (`candles:read`처럼 ticker path traversal 방어가 필요 없다 — 파일 하나 고정)
- `preload.ts`에 `marketPulseRead: 'market-pulse:read'` 등록

**⚠️ EOD 파일이 없으면 GUI 패널이 통째로 안 뜬다.** `market-pulse:read` 는 `market-pulse.json`
이 없으면 `null` 을 돌려주고, 카드는 소스 0이면 스스로 숨는다(§3.5). EOD 는 장후 정산에서만
만들어지므로 **설치 후 첫 정산 전까지는 GUI 에 이 패널이 보이지 않는다** — 일중 곡선(§10)만
있어도 마찬가지다. 웹은 Supabase 에 이전 날짜 EOD 가 남아 있어 영향을 받지 않는다.

의도된 동작이다. 일중 곡선만으로는 이름·통화·20일 종가가 없어 카드가 반쪽이 되고, 그 반쪽을
위해 별도 렌더 경로를 두는 것이 첫날 하루보다 비싸다. 급하면 `node --env-file=.env
scripts/fetch-market-pulse.mjs --no-push` 로 로컬 파일만 한 번 만들면 된다(2026-08-25 실제로
이 경로를 밟았다 — 리포 `state/` 에 EOD 가 없어 GUI 에 패널이 안 떴다).

**Supabase에서 안 읽는가?** GUI는 자기 PC의 데몬이 방금 만든 파일을 읽으면 되므로 굳이 원격을 왕복할 이유가 없다. 웹은 자기 PC에 파일이 없어 Supabase가 유일한 원천이다 — 트리별 규약(SystemDesign §2)이 그대로 적용된다.

**배치**: GUI 메인 대시보드의 국면 요약 아래 (`gui/renderer/src/routes/` 해당 위치는 디자이너가 판단).

---

## 4. 불변식

1. **매매 판정에 넣지 않는다.** 국면 판정은 `decide-regime.mjs`의 KOSPI/KOSDAQ 이평 규칙이 소유한다 — QQQ를 진입 조건에 넣으려면 완전히 다른 스펙(리스크 로직 변경)이 필요하다.
2. **캔들 차트를 넣지 않는다.** 스파크라인 = 종가 폴리라인 하나. OHLC·거래량·이평선은 T-1d 상세 창 몫이다.
3. **클릭 상세로 들어가는 흐름 없음.** 이 패널은 "읽고 지나가는 자리"다 (백로그 §366).
4. **가격 추측 금지** (운영규칙 1). KIS 응답 없으면 null · fallback은 §3.5.
5. **`live` 승인과 무관.** paper·live 어느 모드든 같은 데이터를 본다 (지수는 시장 사실).
6. **드라이런 축 없음** — 캔들과 같은 이유(시장 사실이라 파티션 안 나눈다).
7. **QQQ 카드는 "QQQ · NASDAQ-100 ETF" 로 표기** — 지수 자체가 아님을 화면이 밝힌다 (T-4 조사 노트 부록 A 원칙).
8. **투자 자문 문구 금지** — 카드 하단 각주로 참고 지표임을 명시.

---

## 5. 토큰 영향

**LLM 호출 증감: 0회/일.** 룰 기반이라 판단 여지 없음.

**KIS 호출 증감: +3회/일** (15:40 정산 뒤). 하루 호출 예산(§9.3) 대비 무시할 수준.

**Supabase 저장 증분: +3행/일** (`market_pulse` 신규) + 3행 UPSERT (`market_pulse_meta`). Free tier 안에서 무시할 수준.

**제0원칙 걸림 없음** — 유료 인프라 0 · 유료 API 0 · 새 npm 의존성 0. 사용자 승인 이미 완료.

---

## 6. 검증 방법

### 6.1 회귀 테스트 (수집·미러)

- `node --env-file=.env scripts/fetch-market-pulse.mjs --dry-run`
  - `--dry-run`은 **KIS 실 호출 안 하고 픽스처로 처리**. Supabase 드라이런 파티션 없음 (§4-6 축 없음)
  - `state/market-pulse.dryrun.json`에 저장. 로컬 자기점검 용도
- `node --env-file=.env scripts/fetch-market-pulse.mjs`
  - 실 호출. 3소스 각 응답 · 로컬 파일 원자적 write · 미러 push 결과 로그
  - QQQ 트id 확인 이슈가 여기서 드러난다 — 실패 시 스펙 §3.1 각주 대로 개발자가 KIS 개발자센터 확인

### 6.2 실패 시나리오

- QQQ 실 호출 실패 강제 (엔드포인트 오변경) → KOSPI/KOSDAQ만 로컬·미러에 남고 웹 카드 2개만 뜨는지
- 전 소스 실패 (환경변수 KIS_APP_KEY 비우기) → 로컬 파일 안 덮이고 이전 값 유지, 정산 스크립트는 성공 종료

### 6.3 e2e (스냅샷 저장·미러·읽기)

1. `settle-day.mjs` 실행 → `market-pulse.json` 생성 확인
2. Supabase에서 `select * from market_pulse order by date desc limit 60` — 3소스 × 20일 확인
3. 웹 (로컬 dev 서버): 카드 3장이 뜨고 스파크라인이 그려지는지
4. GUI (`electron .`): 같은 카드 3장

### 6.4 통합 검증

- 60초 폴링이 실제로 도는지 (`useMarketPulse` DevTools)
- QQQ 카드에 `closed` 배지가 뜨고 `NASDAQ-100 ETF` 각주가 붙는지
- 카드 하단 "참고 지표" 각주가 웹·GUI 양쪽에 뜨는지

### 6.5 완료 조건

- [ ] `state/market-pulse.json` 생성 · 3소스 20일 종가 확인
- [ ] Supabase `market_pulse` · `market_pulse_meta` 조회 시 값 존재
- [ ] 배포된 웹에서 카드 3장 · 스파크라인 · 신선도 배지 확인
- [ ] GUI에서 같은 카드 3장 확인
- [ ] `code-reviewer` 리뷰에 차단 항목(`money:`·`bug:`·`secret:` 등) 없음
- [ ] 스펙을 `docs/archive/`로 이동, `CLAUDE.md` 다음 작업 링크 복구, 백로그 상단 갱신, `STATUS.md`에 이력 추가

---

## 7. 배정 상세

### 7.1 `trading-engineer` (엔진·수집·미러·GUI IPC)

- `scripts/fetch-market-pulse.mjs` 신규
- `engine/mirror/market-pulse.mjs` 신규 (`candles.mjs` 형태 따라)
- `engine/mirror/map.mjs`에 `marketPulseRows` · `marketPulseMetaRows` · `MARKET_PULSE_MIN_SCHEMA_VERSION = 13` 추가
- `supabase/migrations/0013_market_pulse.sql` 신규
- `scripts/settle-day.mjs`에 `fetch-market-pulse` 호출 삽입 (캔들 수집 **앞에**, `--no-candles` 분기의 영향 받지 않도록)
- `gui/main/marketPulse.ts` + `gui/main/preload.ts` 등록
- `scripts/fetch-market-pulse.mjs --dry-run` 픽스처 경로 · 실 호출 e2e까지

### 7.2 `dashboard-designer` (웹·GUI 카드)

- `frontend/src/hooks/useMarketPulse.ts` (60초 폴링)
- `frontend/src/components/MarketPulseCard.tsx` + `.module.css`
- `frontend/src/routes/Main.tsx`에 카드 삽입 (RegimeCard 아래)
- `gui/renderer/src/shared/components/MarketPulseCard.tsx` (rem 직접 값 CSS — `--space-*` 없음)
- GUI 메인 대시보드에 카드 배치
- 스파크라인은 SVG 폴리라인. 라이브러리 도입 안 함
- 신선도 배지 2분기 (`live` · `closed`) + 24h 초과 시 카드 흐림
- 각주 "참고 지표 · 매매 판정에는 쓰지 않습니다."

### 7.3 `code-reviewer`

- `guess:` — 가격을 추측으로 메우지 않는가 (§3.5 fallback이 실제로 그렇게 하는지)
- `atomic:` — `state/market-pulse.json` 원자적 write
- `secret:` — KIS 앱키가 웹 번들에 새지 않는가 (Supabase만 읽는 확인)
- `bug:` — Realtime 구독을 실수로 걸지 않았는지 · 하트비트 오염 없는지 (candles.mjs 동형)
- `shrink:`·`yagni:` — 원 백로그 대비 좁힌 결정(3단계 배지 → 2단계, 라이브러리 미도입 등)이 그대로 지켜졌는지

### 7.4 `git-release-manager`

사용자 요청 시에만. 마이그레이션 0013은 데몬이 자동 적용하므로 별도 수동 절차 없음.

---

## 8. 확인 필요 (착수 첫 단계)

**QQQ 일봉 KIS 엔드포인트·트id.** `get-price.mjs`가 쓰는 `HHDFS00000300`은 현재가 1건이라 20일 시계열은 별도 트id다. 후보는 `HHDFS76240000`(해외주식 일봉조회). **개발자가 KIS 개발자센터에서 실 응답으로 확정한 뒤 스크립트에 넣는다** — 우리 계약에서 열려 있는지 실 호출 1건으로 검증. 열려 있지 않으면 사용자에게 알리고 나스닥 카드만 제외한 축소 버전으로 진행(사용자 확정 3개 中 KOSPI·KOSDAQ 2개는 확실히 된다).

**해소 (2026-08-24 착수 첫 단계):** `HHDFS76240000` 열림 확인 · 실호출 성공 · 20일치 정상 수신 · QQQ 종가 필드 `output2[].xymd`·`output2[].clos` 로 파서 반영. 3개 지수 그대로 진행됨.

---

## 9. 미완 잔여 (다음 세션 이어서)

**커밋:** `8b294ef` (2026-08-25 00:16 KST 푸시) — 엔진·미러·마이그레이션·GUI IPC·웹·GUI 카드 · 리뷰 지적 6건 반영 완료 · 타입·GUI 빌드 통과.

### 9.1 스파크라인 끝점 제거 — **완료 (2026-08-25)**

**요구:** "실선만 보이고 끝에 점은 빼면 좋을 것 같다." + "점이 찌그러져 보였다 · 스파크라인도 찌그러지지 않게."

**원인:** `preserveAspectRatio="none"` 이었다. viewBox 가 120×32 인데 카드 실폭이 250~350px 이라
좌표계가 x 축으로만 2~3배 늘어났고, 그래서 `<circle r=2>` 가 가로로 눌린 타원이 됐다.
`vectorEffect="non-scaling-stroke"` 는 **선 두께만** 지키지 도형 모양은 지키지 못한다.

**조치 (웹·GUI 양쪽):**

- 끝점 `<circle>` 제거 — 실선 폴리라인만 남김
- `ResizeObserver` 로 래퍼 실폭을 재서 `viewBox` 를 1:1 로 맞춤 → 늘림 왜곡 자체가 사라짐
  (`preserveAspectRatio` 는 필요 없어져 제거. `vectorEffect` 는 리사이즈 중간 프레임 대비로 유지)
- 데이터 2점 미만의 빈 SVG 분기를 같은 컴포넌트로 합침 — 훅 규칙상 early return 을 훅 뒤로 옮겼다

**검증:** `npx tsc --noEmit` · `npm --prefix gui run build:renderer`·`build:main` 통과.

<details><summary>원 요구 (기록)</summary>

- **대상:** `frontend/src/components/MarketPulseCard.tsx` (웹) · `gui/renderer/src/shared/components/MarketPulseCard.tsx` (GUI) 양쪽
- **위치:** SVG 폴리라인 마지막에 그려지는 endpoint 원(circle/dot) 요소
- **판단:** 실선 폴리라인은 유지 · 끝점 마커만 제거. `vectorEffect="non-scaling-stroke"` 는 유지
- **담당:** `dashboard-designer`
- **검증:** 3테마·웹·GUI 육안 확인 · `npx tsc --noEmit` · `npm --prefix gui run build:renderer`
- **크기:** XS (한 요소 제거)

</details>

### 9.2 실화면 검증

**Vercel 배포 완료 후 브라우저에서 확인 (사용자 몫):**

- 상단 Market Pulse 카드 3개 렌더 (KOSPI · KOSDAQ · QQQ)
- 3테마(라이트·다크·엑셀) 대비·색 규약 (`--color-up`·`--color-down`)
- 신선도 배지 2분기 (`live` · `closed`) · 24h 초과 시 카드 흐림
- QQQ 카드에 "QQQ · NASDAQ-100 ETF" 표기 확인
- 각주 "참고 지표 · 매매 판정에는 쓰지 않습니다."
- 소스 부재(예: QQQ 실패) 시 fallback
- **장중(§10)**: KOSPI·KOSDAQ 카드에 `live` 배지 + 오늘 5분봉 곡선 + 캡션 `오늘 · 5분 (HH:MM 기준)`,
  QQQ 는 `closed` + `최근 20영업일` 유지

**GUI 실화면 (`npm --prefix gui start`):**

- overview 섹션 아래 카드 3개 렌더
- rem 직접 값 스타일 정상(patding·gap 0 안 됨)
- IPC (`window.marketPulse.read()`) 60초 폴링
- **장중(§10)**: 데몬이 떠 있는 상태에서 시간당 곡선이 늘어나는지 (`[pulse]` 로그 확인)

### 9.3 종결 절차 (미완 해소 후)

1. 스펙 파일을 `docs/archive/` 로 이동
2. `docs/STATUS.md` "최근 작업 이력" 에 커밋 해시(`8b294ef` + 후속) 와 함께 한 줄 추가
3. `docs/WORK-NEXT-backlog.md` §319 후보 X 절 · 상단 후보 표에서 후보 X 제거 (스펙 완료)
4. `CLAUDE.md` 최상단 "다음 작업" 을 "미정 — 사용자가 고른다" 로 되돌림


---

## 10. 확장 — 장중 일중 곡선 (2026-08-25 사용자 요청)

**요구:** "갱신이 EOD 하루 1회이잖아? 시간당 갱신할 수 있을까? 하루 흐름을 계속 보고 싶은데."

§2-4 의 "EOD 하루 1회" 결정을 **장중 시간당 1회**로 넓힌다. EOD 경로(§3.1~3.5)는 그대로 두고
축을 하나 더 얹는다 — 파일도 테이블도 분리돼 서로를 덮지 않는다.

### 10.1 사용자 확정 사항

1. **데이터**: 오늘 5분봉 곡선 (선택지 3개 중 "오늘 일중 곡선" 채택)
2. **주기**: 시간당 1회
3. **QQQ 는 EOD 유지** — 우리 장중에 미국장이 닫혀 있어 일중 곡선이 존재하지 않는다

### 10.2 KIS 엔드포인트 (2026-08-25 실호출 확인)

`inquire-time-indexchartprice` · 트id `FHKUP03500200` (국내업종 시간별지수).

| 파라미터 | 값 | 비고 |
|---|---|---|
| `FID_COND_MRKT_DIV_CODE` | `U` | 업종 |
| `FID_INPUT_ISCD` | `0001`·`1001` | KOSPI·KOSDAQ |
| `FID_INPUT_HOUR_1` | `300` | **조회 시각이 아니라 봉 간격(초)** — 300 이면 5분봉 |
| `FID_PW_DATA_INCU_YN` | `N` | |
| `FID_ETC_CLS_CODE` | `0` | **빠뜨리면 `ERROR INPUT FIELD NOT FOUND` 로 rt_cd=2** |

응답: `output2[].stck_bsop_date`(YYYYMMDD) · `stck_cntg_hour`(HHMMSS) · `bstp_nmix_prpr`(봉 종가).
**최신 봉이 앞**이다. `output1.bstp_nmix_prpr`(현재값) · `bstp_nmix_prdy_ctrt`(전일대비율)를 카드
헤더에 그대로 쓴다 — 계산으로 지어내지 않는다(운영규칙 1).

5분봉이면 하루 전체가 78봉이라 **한 응답에 오늘 곡선 전체**가 들어온다. 누적 없이 시간당 1회로 충분하다.

### 10.3 수집 — 데몬 tick 안에서

**새 파일** `engine/marketPulseIntraday.mjs`. `scripts/` 가 아니라 `engine/` 인 이유:

**KIS rate limiter 는 프로세스 단위다.** EOD 수집기가 `runningDaemonPid()` 로 데몬을 피하는 것과
정반대 이유로, 장중 수집은 **데몬 프로세스 안에서** 돈다 — 같은 큐에 서야 손절 감시 시세와
겹치지 않는다. 별도 프로세스로 빼면 `EGW00201` 이 난다.

- `engine/daemon.mjs` tick **맨 끝**에서 `maybeMarketPulseIntraday(phase)` 호출.
  손절·진입을 전부 처리한 뒤라야 limiter 큐에서 뒤로 밀린다 — "손절 우선"(§6.1)의 실제 실현
- `phase` 가 `REGULAR`·`POST_AUCTION` 일 때만. 그 밖 시간대엔 새 봉이 없다
- 주기: `MARKET_PULSE_INTRADAY_SEC` (기본 `3600`, 0 이하면 끔)
- **실패해도 시각을 갱신한다** — 매 tick 재시도하면 KIS 예산을 태우고 손절 감시를 밀어낸다
- **던지지 않는다** — 표시용 참고 지표가 tick 을 인질로 잡으면 안 된다

### 10.4 로컬 저장

`state/market-pulse-intraday.json` (원자적 write · `writeJSON` 재사용):

```json
{
  "updatedAt": "2026-08-25T00:29:14.684Z",
  "asOfDateKst": "2026-08-25",
  "sources": {
    "KOSPI":  { "date": "20260825", "points": [["0900", 6526.34], ["0905", 6504.27], ...],
                "lastValue": 6523.32, "changePct": -2.59, "asOf": "0925" },
    "KOSDAQ": { ...동일... }
  }
}
```

**이전 파일과 병합한다** — 같은 영업일이면 HHMM 키로 upsert, 날이 바뀌면 버린다.
KIS 응답 건수에 상한이 있어 장 후반에 앞부분 봉이 잘려 올 수 있는데, 통째로 덮으면 오전
곡선이 사라진다.

### 10.5 Supabase — 0014

**새 테이블 2개.** 0013 을 재사용하지 않는 이유: `market_pulse` 의 PK 가 `(source, date)` 라
오늘 종가 행이 5분마다 덮인다. 축이 다르다.

- `market_pulse_intraday` — PK `(source, date, hhmm)` · 하루 156행(2소스 × 78봉)
- `market_pulse_intraday_meta` — PK `(source)` · 항상 2행 · 장중 현재값·등락률
- RLS: `authenticated` SELECT 만 (0013·candles 와 동형) · **Realtime 구독 없음**
- 오래된 날짜 행은 지우지 않는다 — 하루 156행이면 10년에 57만행이라 free tier 에서 무시할 수준이고,
  정리 로직을 두는 쪽이 더 비싸다

미러 push 는 `engine/mirror/market-pulse.mjs` 의 `pushMarketPulseIntraday`. EOD push 와 절차를
공유하고(`pushPulsePair`) 테이블·최소 버전만 갈아 끼운다 — 절차가 두 벌로 갈라지면 스키마
재시도·부분 실패 규약이 어긋난다.

**`VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않는다** (CLAUDE.md 확정). 그래서 **웹의 일중 조회는
실패를 삼킨다** — 0014 미적용 프로젝트에서 던지면 EOD 카드 3장까지 함께 사라진다.

### 10.6 화면

**오늘 일중 곡선이 있으면 그것이 카드의 원천이 된다** — 값·등락률·스파크라인이 **함께** 옮겨간다.
절반만 옮기면 "20일 곡선 위에 장중 등락률" 같은 어긋난 카드가 된다.

| | 조건 | 값·등락률 | 스파크라인 | 배지 |
|---|---|---|---|---|
| 장중 | `intraday.date === 오늘KST` && 봉 2개 이상 | `lastValue` · `changePct` | 오늘 5분봉 | `live`(`--tone-strong-*`) |
| 그 밖 | | `lastClose` · EOD `changePct` | 최근 20영업일 | `closed`(`--tone-neutral-*`) |

- 스파크라인 아래 **캡션**이 어느 축인지 밝힌다: `오늘 · 5분 (09:25 기준)` / `최근 20영업일`
- 일중 곡선이 살아 있으면 24h 낡음 판정(카드 흐림)을 하지 않는다 — 오늘 값을 보고 있다
- **배지가 2분기가 되면서 `freshnessBadge()` 가 통째로 사라졌다** — QQQ 분기·오늘 날짜 비교가
  전부 `live` 판정에 흡수된다
- 웹은 `market_pulse_intraday(_meta)` 를 **오늘 날짜로 필터**해 60초 폴링에 얹는다
- GUI 는 IPC 채널을 늘리지 않고 `market-pulse:read` 응답에 `intraday` 를 얹는다 — 두 파일을
  같은 카드가 같은 주기로 소비하므로, 채널을 나누면 렌더러가 두 응답의 시점 차를 스스로 맞춰야 한다

### 10.7 예산 영향

- **LLM: 0회** (룰 기반)
- **KIS: +2회/시간 · 하루 최대 +14회.** limiter 예산(0.8건/초 = 48건/분) 대비 무시할 수준 —
  손절 감시 잠식 없음
- **Supabase: +156행/일.** free tier 안
- **제0원칙 걸림 없음** — 유료 인프라 0 · 새 의존성 0 · 사용자가 직접 요청한 호출량 증가

### 10.8 검증 (2026-08-25 실행)

- [x] 트id·파라미터 실호출 확인 (`FID_ETC_CLS_CODE` 누락 → rt_cd=2 재현 포함)
- [x] `collectMarketPulseIntraday()` 실호출 — KOSPI·KOSDAQ 2/2 소스 · 5분봉 수신
- [x] 0014 자동 적용 (`ensureSchema`) → `market_pulse_intraday` 12행 · `_meta` 2행 push 확인
- [x] `supabase-selftest.mjs` 전 항목 통과 (RLS·Realtime FORBIDDEN 회귀 없음)
- [x] `npx tsc --noEmit` · `build:renderer` · `build:main`
- [ ] **실화면** — 장중 웹·GUI 에서 `live` 배지 + 오늘 곡선 + 캡션 (사용자 몫 · §9.2 와 함께)
