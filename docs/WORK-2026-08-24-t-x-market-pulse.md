# 후보 X — Market Pulse 패널 스펙 (2026-08-24)

**상태:** 진행 · **미완 2건 (다음 세션)** — §9 참조 · **크기:** M · **의존:** 없음(장전 브리핑 보류 트랙과 무관)

**담당 배정 (순서 있음):**

| # | 작업 | 담당 |
|---|---|---|
| 1 | 수집 스크립트 + Supabase 미러 + GUI IPC | `trading-engineer` |
| 2 | 웹 카드 3개 + GUI 카드 3개 (스파크라인 포함) | `dashboard-designer` |
| 3 | 리뷰 (money·secret·guess·live·bug 축 없음 확인) | `code-reviewer` |
| 4 | 커밋·배포 (사용자 요청 시) | `git-release-manager` |

**참조 문서:**

- 백로그 원문 §319-366 ([`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md))
- 조사 노트 부록 A ([`T-4-market-thermometer-research.md`](T-4-market-thermometer-research.md)) — 옵션 A/B/C 비교, C 채택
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
│ KOSPI  [장 마감] │ KOSDAQ [장 마감]│ QQQ    [밤새 값]    │
│                  │                  │ NASDAQ-100 ETF     │
│ 2,712.34         │ 824.46           │ 461.23 USD         │
│ ▼ -6.41%         │ ▼ -1.17%         │ ▲ 0.83%            │
│ ∿∿∿ (20일 종가)  │ ∿∿∿              │ ∿∿∿                │
└─────────────────┴─────────────────┴─────────────────────┘

* 참고 지표 · 매매 판정에는 쓰지 않습니다.
```

**신선도 배지 (2단계로 축소 · EOD 1회 결정에 맞춰 좁힘)**:

| 배지 | 조건 |
|---|---|
| `장 마감` | `lastCloseAt`이 오늘의 KST 자정 이전 · 정산 이후 시각(15:40+)에 신선한 것으로 간주 |
| `밤새 값` | QQQ 전용 배지 — 우리 장 시간과 어긋나 항상 어제 날짜 |
| `낡음` | `updatedAt`이 24시간 이상 지남. 그 뒤 카드 전체가 흐릿하게 |

**"실시간"·"실시간에 가까움" 배지는 넣지 않는다** — EOD 1회 결정이라 있을 수 없는 상태다. 백로그 원문 §337의 3단계 배지에서 좁혔다.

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
- QQQ 카드에 `밤새 값` 배지가 뜨고 `NASDAQ-100 ETF` 각주가 붙는지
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
- 신선도 배지 2단계 (`장 마감` · `밤새 값`) + `낡음`(24h 초과)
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

### 9.1 스파크라인 끝점 제거 (2026-08-25 사용자 요청)

**요구:** "실선만 보이고 끝에 점은 빼면 좋을 것 같다."

- **대상:** `frontend/src/components/MarketPulseCard.tsx` (웹) · `gui/renderer/src/shared/components/MarketPulseCard.tsx` (GUI) 양쪽
- **위치:** SVG 폴리라인 마지막에 그려지는 endpoint 원(circle/dot) 요소
- **판단:** 실선 폴리라인은 유지 · 끝점 마커만 제거. `vectorEffect="non-scaling-stroke"` 는 유지
- **담당:** `dashboard-designer`
- **검증:** 3테마·웹·GUI 육안 확인 · `npx tsc --noEmit` · `npm --prefix gui run build:renderer`
- **크기:** XS (한 요소 제거)

### 9.2 실화면 검증

**Vercel 배포 완료 후 브라우저에서 확인 (사용자 몫):**

- 상단 Market Pulse 카드 3개 렌더 (KOSPI · KOSDAQ · QQQ)
- 3테마(라이트·다크·엑셀) 대비·색 규약 (`--color-up`·`--color-down`)
- 신선도 배지 3분기 (`장 마감` · `밤새 값` · `낡음`)
- QQQ 카드에 "QQQ · NASDAQ-100 ETF" 표기 확인
- 각주 "참고 지표 · 매매 판정에는 쓰지 않습니다."
- 소스 부재(예: QQQ 실패) 시 fallback

**GUI 실화면 (`npm --prefix gui start`):**

- overview 섹션 아래 카드 3개 렌더
- rem 직접 값 스타일 정상(patding·gap 0 안 됨)
- IPC (`window.marketPulse.read()`) 60초 폴링

### 9.3 종결 절차 (미완 2건 해소 후)

1. 스펙 파일을 `docs/archive/` 로 이동
2. `docs/STATUS.md` "최근 작업 이력" 에 커밋 해시(`8b294ef` + 후속) 와 함께 한 줄 추가
3. `docs/WORK-NEXT-backlog.md` §319 후보 X 절 · 상단 후보 표에서 후보 X 제거 (스펙 완료)
4. `CLAUDE.md` 최상단 "다음 작업" 을 "미정 — 사용자가 고른다" 로 되돌림
