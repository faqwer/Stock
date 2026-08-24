# T-2 — 운용 원칙 화면 (웹 읽기 전용)

**상태:** 완료 · 2026-08-24 (구현 + 사용자 실측 확인)
**크기:** S · 선행조건 없음 (백로그 후보 T-2)
**비용:** 0원 — 신규 인프라·의존성·마이그레이션 0, KIS 호출 증감 0

---

## §1 목적

웹에서 **"지금 데몬이 어떤 규칙으로 매매하는가"** 를 읽는다. 지금 웹은 활성 전략의
**이름**만 배지 하나로 보여준다(`StatusBar` 의 `StrategyBadge`) — 그 전략이 손절을 몇 %
에서 잡는지, 몇 종목까지 사는지, 국면이 바뀌면 어느 전략으로 갈아타는지는 **PC 앞에
앉아 GUI 를 열어야만** 알 수 있다.

참고 앱의 "핵심 운용 원칙" 화면은 **형식만** 가져온다. 저쪽 내용은 진입 신호 유형
(RSI2·터틀·골든크로스)이고 우리 것은 국면별 리스크 파라미터다.

---

## §2 데이터 출처 — 화면이 무엇을 주장하는가

| 값 | 출처 | 진실의 소유자 |
|----|------|---------------|
| 전략 파라미터 | Supabase `strategies` (v6) | 로컬 `state/strategies.json` (미러가 push) |
| 국면 → 전략 매핑 | Supabase `settings` (v6, 단일 행) | 로컬 `state/settings.json` |
| **지금 활성인 전략 키** | `daemon_heartbeat.active_strategy_key` | **데몬** |

**미러는 데몬이 부팅할 때 push 한다**(`daemon.mjs:1223` `markStrategies`/`markSettings`).
그래서 이 화면의 값은 **데몬이 마지막 기동 때 읽은 값** — 곧 *지금 실제로 매매에 쓰이는
값*이다. 사용자가 GUI 에서 파라미터를 고쳐도 데몬을 재기동하기 전까지 이 화면은 옛 값을
보이는데, **그것이 옳다.** GUI 는 "다음에 적용될 값"을, 웹은 "지금 적용 중인 값"을 말한다.
카드 각주가 이 사실을 쓴다.

**활성 전략은 유도하지 않는다.** 웹이 `regime` × `settings` 로 활성 키를 계산하면
`engine/state.mjs:resolveActiveStrategy` 의 사본이 생겨 이중 진실이 된다. 하트비트가
실어 보내는 키 하나만 믿는다 — `StrategyBadge` 와 같은 규약이다.

---

## §3 화면 위치

`Main.tsx` 의 `.sections` **맨 아래**(`TrackRecordCard` 다음, `Disclaimer` 위).
운용 원칙은 매일 바뀌지 않는 값이라 "읽고 지나가는 자리"다 — 포지션·성과보다 위에
두면 매일 보는 정보를 밀어낸다.

**별도 화면을 만들지 않는다.** 카드 하나면 되는 분량인데 화면을 가르면 `StatusBar`·
`SafetyBanners` 를 또 달아야 한다(§7 규약).

---

## §4 표시 규칙

카드 = **국면 4행**(UPTREND · SIDEWAYS · CORRECTION · DOWNTREND). 각 행은 그 국면에서
쓰이는 전략과 파라미터를 편다.

| 항목 | 표기 |
|------|------|
| 최대 보유 종목 | `5종목` |
| 종목당 비중 | `15%` |
| 손절 | `-4.0%` |
| 1차 익절 | `+6.0%` |
| 2차 익절 | `+12.0%` · null 이면 `없음` |
| 트레일링 스탑 | `3.0%` |
| 일일 손실 한도 | `-5.0%` |
| 신규 진입 | `허용` / `중단` |

**fail-honest 규칙 (전부 화면이 말한다):**

1. **활성 강조** — 하트비트의 `active_strategy_key` 와 그 국면의 매핑 키가 같은 행에만
   `지금 이 전략` 배지. **하트비트가 stale 이면 강조를 접는다** — 낡은 값으로 "지금"을
   말하면 `RunningBadge`·`StrategyBadge` 가 세운 규약이 이 카드에서 깨진다.
2. **매핑 키가 `strategies` 에 없음** — 파라미터 대신 `전략 없음 (키: xxx)` 경고. 데몬도
   같은 상태에서 `paramsFor()` fallback 으로 떨어진다(`state.mjs:152`).
3. **매핑된 전략이 `active=false`** — `비활성` 경고 배지를 함께 단다. 데몬은 `active`
   플래그를 진입 판정에 쓰지 않으므로 "안 돌아간다"고 쓰지 않는다 — 사실만 표기한다.
4. **DOWNTREND** — `settings` 에 컬럼 자체가 없다(C-3). 항상 `신규 진입 금지 · 보유분
   청산만` 한 줄. 이 행은 파라미터 표를 펴지 않는다.
5. **조회 실패·미도달** — 다른 카드와 같은 문구 규약(`불러오지 못했습니다 — …`,
   `불러오는 중…`, 빈 상태는 이유를 쓴다).

---

## §5 구현 단위

| 파일 | 내용 |
|------|------|
| `frontend/src/lib/types.ts` | `Strategy`·`Settings` row 타입 추가 (v6 컬럼 그대로) |
| `frontend/src/lib/operatingRules.ts` | **순수 함수** `buildRuleRows()` — 4행 조립 + §4 판정 |
| `frontend/src/hooks/useStrategies.ts` | `strategies`+`settings` **5분 폴링** 2쿼리 |
| `frontend/src/components/OperatingRulesCard.tsx` | 카드 |
| `frontend/src/components/OperatingRulesCard.module.css` | 스타일(3테마 토큰만 사용) |
| `frontend/src/routes/Main.tsx` | 배선 |
| `scripts/test-operating-rules.mjs` | 회귀 — 실물 `.ts` 를 esbuild 로 실행 |

**폴링 5분.** 전략은 데몬 재기동 때만 바뀐다 — 60초는 낭비다(`useFills` 와 같은 판단).
구독하지 않는다.

**스키마 변경 없음** — v6 은 이미 최소 요구선(`VITE_APP_MIN_SCHEMA_VERSION=6`)이라
배너·버전 상수를 건드리지 않는다.

---

## §6 하지 않는 것 — 재추론 금지

- **웹 편집** — `strategies`·`settings` 는 RLS 가 authenticated 에 SELECT 만 준다(v6 G-2).
  화면에 입력칸을 만들면 요청이 조용히 거부될 뿐이다. 편집은 GUI 전용(2026-08-18 재확인).
- **활성 전략 유도 계산** — §2 참조.
- **glossary 팝오버 웹 이식** — 지금 웹은 `shared/glossary.json` 을 읽지 않는다. 붙이면
  T-2 가 아니라 별건이다(용어 설명은 카드 안 한 줄 요약으로 충분).
- **GUI 변경** — `StrategiesView` 는 그대로 둔다.

---

## §7 검증

1. `npx tsc --noEmit` (frontend) 오류 0
2. `node scripts/test-operating-rules.mjs` 전건 통과
3. 사용자 실측 — 3테마 · 모바일 폭 360px · 하트비트 stale 시 강조 해제 → **2026-08-24 확인 완료**

**결과:** 1·2 통과(`tsc` 오류 0 · 회귀 14건) · 3 사용자 확인. 개정 라운드 없음.
