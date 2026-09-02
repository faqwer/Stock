# 스펙 ④ — 다전략 구조 (`settings` 복수화 · 후보당 전략 배정 · 진입 당시 전략 유지 · GUI 전략 편집 · **rollover 전략 보존**)

**상태:** `13회차 개정 완료 · 리뷰 없이 구현 착수 허가 대기` — 12회차 리뷰 (2026-09-02 · `code-reviewer`) **차단 2건 · 승인 보류 · "정정 후 리뷰 없이 구현 착수 허가"** 판정 전부 반영. **12회차가 확정한 안 A 근거·G-N25b/G-N25c 성공조건 분리·§6.3 두 층 방어 표·§8.4 대칭 단락은 회귀 0건.** 이번 회차가 닫는 것은 **매매 로직이 아닌 문서 잔재 정정 둘뿐**이다 — C1(마이그레이션 파일명 `0016`→`0017` 잔재 6곳) · C2(옛 라인번호 잔재 6곳 + `daemon.mjs:405`·`:1423` 근거 인용 2곳). 리뷰어가 지목한 14곳 + grep 자체 발견 3곳(§6.4 코드주석 · §12 불변식 3c · §16 유지 확인 · §11.6 층 1 근거) 전부 실측 대체값으로 정정. 12회차 리뷰 원문은 §26 (이하 전부 보존).

**12회차 상태 (보존):** 11회차 리뷰 (2026-09-02 · `code-reviewer`) **차단 2건 · 승인 보류** 전부 반영. **11회차가 반영한 T1(§8.4 intIn·§6.3 세탁 제거·G-N25/G-N25b)·T2·T3·T4 는 회귀시키지 않았다.** 이번 회차가 닫는 것은 **② 개정 규율 ①번의 실효** (인용 grep 매치 · 리뷰 진행 중 병행 트랙이 §14 선행 3건을 종결시켰는데 문서가 따라가지 못한 지점 넷 · C1) 과 **G-N25b 성공조건이 §6.3 안전 방향 서술과 배치되는 상태** (수치 손편집은 apply-plan intIn 이 exit 1 · 비수치는 computeCapitalPlan:499 접기가 0 → risk.mjs 상한 0 = 안전 방향 · 두 경로가 다른 게이트에서 잡히는데 성공조건이 하나로 뭉쳐 있었다 · C2) 다. **§14 선행 3건 전부 종결 상태로 재작성했다** — 구현 병행 가부는 `loadSettings`·`assignByPriority`·§7.4b·§8.4 축으로 이동했다. 11회차 리뷰 원문은 §25 (이하 전부 보존).

**11회차 상태 (보존):** 10회차 리뷰 (2026-09-02 · `code-reviewer`) **차단 4건 · 권고 7건** 전부 반영. **리뷰어가 U2·U3 방향을 실측으로 승인했고**(폭발 반경 우려 불성립 · stderr 도달 축 실재 · `?.` fail-open 의 바깥 층이 닫혀 있어 시스템 관점 fail-closed), **구현 착수도 조건부 병행 가능으로 판정했다.** 남은 차단 4건 중 3건은 문서 상충이고, **1건(`money:`)만 실질 결함이다** — `apply-plan:321` 이 `regimeMaxPositions` 에 **상한을 검사하지 않아** `uptrend_max_positions: 150` 이 그대로 통과하고 `risk.mjs:320` 동시보유 상한이 사실상 해제된다. 10회차 리뷰 원문은 §24 (이하 전부 보존).

**10회차 상태 (보존):** 9회차 리뷰 차단 3건 · 권고 10건 전부 반영. **두 건은 9회차가 새로 만든 것이다** — ⓐ `intOr` 의 "범위 밖 → 기본값 복귀" 가 **위험 축에서 느슨한 쪽**이었다 (`exposure_pct: 50.5` 오타 → 기본값 **100** = 국면 노출 상한 해제 · 8회차 판에서는 apply-plan 이 그날 계획을 거부해 **시끄럽게** 실패했다) · ⓑ V2 가 **배정 축만** 닫아 계획 편성 후 전략을 끄면 그날은 그대로 진입한다. 둘 다 **안전 방향으로 되돌렸다**. 9회차 리뷰 원문은 §23 · 8회차는 §22 (이하 전부 보존).

**9회차 상태 (보존):** 8회차 리뷰 차단 2건 · 권고 10건 전부 반영. **가장 무거운 것은 전략별 `allow_new_entry` 의 무력화였다** (`order:`) — GUI 가 편집하는 진입 정지 스위치가 **다전략을 켜는 순간 조용히 죽는다** (`allowNewEntry: r.list.some(...)` 이 OR 집계라 A(true)·B(false) 조합에서 B 로 배정된 후보가 그대로 진입한다). 단수 전략인 현행에서는 `daemon.mjs:405` 가 그 전략 값을 그대로 넘겨 정지가 동작했다 — **④ 가 만드는 안전 회귀**였다. 8회차 리뷰 원문은 §22 · 7회차는 §21 · 6회차는 §20 · 5회차는 §19 · 4회차는 §18 (전부 보존).

**8회차 상태 (보존):** 7회차 리뷰 차단 4건 · 권고 13건 전부 반영. **가장 무거운 것은 `strictestOf` 의 부호 오류였다** (`money:`) — 스펙이 2회차부터 `Math.min` 으로 적어 왔는데 `max_daily_loss_pct` 는 음수라 `min` 은 **가장 느슨한 쪽**이다. 실측 `engine/risk.mjs:247` 주석 (*"둘 다 음수이므로 `Math.max` 가 엄격한 쪽이다"*) · `:275~279` 이 이미 `max` 다. 그대로 구현했으면 엄격한 전략의 한도가 무시되고 **계좌가 2%p 더 빠진 뒤에야 일일손실 청산이 떴다.** 7회차 원문은 §21 · 6회차는 §20 · 5회차는 §19 · 4회차는 §18 (전부 보존).

**7회차 상태 (보존):** 6회차 리뷰 (2026-09-02 · `code-reviewer`) 차단 6건 · 권고 8건 전부 반영. **7회차의 핵심은 배정 축을 실효화한 것이다** — 6회차까지 `matchesStrategy` 가 `candidate` 를 한 번도 참조하지 않아 **전 새틀라이트가 `list[0]` 하나에 배정되고 배열의 2번째 이후 원소가 죽는** 상태였다 (5회차 X1 이 지적한 vacuousness 를 축만 바꿔 재생산). **사용자 결정 (2026-09-02): 전략별 정원 소진 채택** — §6.3 이 이미 선언해 둔 `max_positions` 산식을 §7.2 배정 루프가 실제로 집행한다. 후보 의존 조건 없이 결정론적으로 배열이 실효를 갖는 유일한 축이고, 후보 조건은 ⑤ (백로그 W-2) 소유 그대로 남는다. 6회차 리뷰 원문은 §20 · 5회차는 §19 · 4회차는 §18 (전부 보존). ②·③ 은 구현·리뷰·아카이브 완료 상태.
**담당:** `trading-planner` (스펙) · `trading-engineer` (엔진 + rollover) · `dashboard-designer` (GUI) · `code-reviewer` (리뷰)
**성격:** 스키마 + 리스크 로직 + GUI + **rollover 재배치 규약** (워크플로우 D)
**5단계 트랙:** ①=지표 · ②=자금 · ③=월간 · **④=다전략 구조 + rollover 전략 보존** · ⑤=일간

## 개정 규율 (4회차 신설 · **11회차 확장**)

**② 절을 고치면 그 절을 가리키는 곳을 함께 grep 한다 (11회차 신설).** 8·9·10회차가 **세 회차 연속** 이 패턴으로 차단을 받았다 — 8회차는 §6.4(삭제한 §6.1 경로를 계속 지목) · 9회차는 §5.1·§5.2 절차 6·§14 · 10회차는 §15.1(G-N23 성공조건이 §4.2 와 정반대)·§6.5·§7.4. **절을 고친 뒤 `grep -n "§<번호>\|<함수명>\|<필드명>" <파일>` 로 참조 지점을 전수 확인하고, 특히 다음 넷을 매번 본다:**
1. **§14 배정표** — 구현자가 실제로 보는 표다 (8·9회차 연속으로 놓쳤다)
2. **§15.1 테스트 표** — 성공조건이 본문과 반대면 **테스트가 결함을 되살리는 구현을 요구한다** (10회차 T2)
3. **§12 불변식**
4. **§16 "유지 확인"** — 빈칸으로 넘긴 질문이 6회차를 관통한 `money:` 를 만들었다 (8회차 W1)

**① 인용 함수·라인번호·상수값은 grep 매치 후에 심는다.** 3회차가 `sendKakao` (실제 `sendText`) · `L286` (실제 `L319`) · `take_profit_1_pct=0` (실제 CHECK `>0`) 등을 실측 없이 심어 파생 결함 6건이 남았다. 이번 개정부터는 스펙에 등장하는 모든 코드 인용을 개정 착수 시 grep 으로 확증한다 (근거 로그: 각 D 항목 실측 인용문).

## 개정 이력

- **13회차 (2026-09-02 · planner)** — `code-reviewer` 12회차 반환 (차단 2 · 승인 보류 · **"정정 후 리뷰 없이 구현 착수 허가"** 판정) 반영. **매매 로직 축 신설 없음** — 문서 잔재 mechanical 대체만이고 리뷰어가 정정 대상 자리를 grep 패턴까지 확정한 상태에서 착수했다.
  - **C1 (차단 1 · `bug:` · 마이그레이션 파일명 잔재 6곳)** — `` `0016_multi_strategy_settings` `` → **`0017_multi_strategy_settings`** 로 정정 (실측: `supabase/migrations/0017_multi_strategy_settings.sql` 신설 완료 · `0016` 은 ③ `0016_monthly_track.sql` 점유). 지점: §1.5 (라인 271) · §11.1 (라인 1746 DB 배열 컬럼 승계값) · §12 불변식 17 (라인 1934) · §15.1 G-N11c (라인 2023) · §15.1 G-N14 (라인 2029) · §15.2 시나리오 G (라인 2099).
  - **C2 (차단 2 · `bug:` · `daemon.mjs:1463` 옛 라인번호 잔재)** — 실측 대체 매핑 (2026-09-02 · `strategyToParams` 이관 후 함수 삭제로 위로 올라감): `:1463` → **`:1445`** · `:1464~1466` → **`:1447`** · `:1467~1476` → **`:1449~1458`** · `:1478` → **`:1460`**. 지점: §6.4 호출 지점 헤더 (라인 1010) · §6.4 실현 지점 표 3행 (라인 1016·1017·1018) · §6.4 단수 wrapper 서술 (라인 1021) · §6.4 ④ 개정 문단 (라인 1023) · §6.4 경로 불변식 문단 (라인 1055) · §6.4 9회차 V1 정정 인용 (라인 1057) · §6.4 `resolveDailyLossLimit` 문단 (라인 1070) · §12 불변식 11 (라인 1923) · §14 배정표 `daemon.mjs:1445` 행 (라인 1966) · §15.1 G-N22 코드 지점 (라인 2055) · §17 항목 4 (라인 2483) · §6.4 상단 주석 블록 (라인 827·829) · §16 유지 확인 §6.4 항목 (라인 2429).
  - **C2 파생 · `daemon.mjs:405`·`:1423` 근거 인용 2곳** — 병행 트랙 `strategyToParams` 이관 여파. `daemon.mjs:405` `allowNewEntry: strategy.allow_new_entry` → **`state.mjs:132`** (실측 `engine/state.mjs:122 export function strategyToParams` · `:132 allowNewEntry: strategy.allow_new_entry`). `daemon.mjs:1423` `strategies = loadStrategies()` → **`daemon.mjs:1405`** (기동 1회 로드 자리 · 함수 삭제로 위로 올라감). 지점: §7.4b 배경 문단 (라인 1349) · §7.4b 비용 0 문단 (라인 1363) · §14 §7.4b 배정 행 근거 인용 2곳 (라인 1967) · §6.1 코드주석 블록 (라인 1155~1156) · §12 불변식 3c (라인 1907) · §11.6 층 1 안전망 근거 (라인 1876).
  - **G-N25c 성공조건 재작성 배제** — 12회차가 확정한 안 A (수치·비수치 축 분리) 는 유지 대상. 매매 로직 신설 아님을 다시 확인.
  - **총계 유지 (13회차 · 세는 명령 §15.3):** 12회차 57 · 신설 0 · 삭제 0 = **57**. G-N 신설 없음.
  - **⚠️ 개정 규율 ②번 위반 재발 방지 조항 (13회차 신설):** 12회차가 스스로 규율 ②번을 어겨 C1·C2 가 났다 — *"§14·§15.1·§12·§16 네 곳 매번 본다"* 는 문단명 목록이었을 뿐 **파일명·함수명·라인번호 세 축을 별도 grep 해야 잡히는 자리**들이 있었다. 13회차 착수 시 첫 단계로 `grep -rn ":1463\|:1464~1466\|:1467~1476\|:1478\|daemon\.mjs:405\|daemon\.mjs:1423\|0016_multi_strategy_settings\|마이그레이션.*\`0016\`\|\`0016\`.*마이그레이션"` 를 걸어 전수 확인했다. **파일명·함수명·라인번호 갱신 시 다음 세 축을 반드시 별도 grep 한다:** ① 파일명 (`0016_multi_strategy_settings` 등) · ② 함수명 (`strategyToParams`·`resolveActiveStrategy` 등) · ③ 라인번호 (`:1463` 등). 문단명 목록만으로는 부족하다는 것이 12회차의 교훈이다.
  - **⚠️ 착수 시 실측 grep 결과와 리뷰어 지목 목록의 차이:** 리뷰어 원문은 6+6+2=14 개 자리 지목 · grep 실측은 §6.4 주석 블록(라인 827·829) · §12 불변식 3c(라인 1907) · §16 유지 확인(라인 2429) · §11.6 층 1(라인 1876) · §6.1 코드주석(라인 1155~1156) 등 활성 조문 5자리 추가 발견. 전부 정정. **개정 이력의 리뷰 원문 인용은 원문 보존** (그 회차 시점의 실측을 남기는 것이 목적).
- **12회차 (2026-09-02 · planner)** — `code-reviewer` 11회차 반환 (차단 2 · 승인 보류) 반영. **11회차 반영분(T1 세 지점·T2 G-N23·T3 §4.2 옛 주석 삭제·T4 §7.4b 교차참조 3곳·개정 규율 ②번)은 회귀 0건.** 이번 회차 반영은 문서 상충 정정과 성공조건 축 분리 둘이고, 새 매매 로직은 만들지 않는다.
  - **병행 트랙 실측 (2026-09-02 · 착수 시 grep 재확인):**
    - **`strategyToParams` 이관·export 완료** — 실측 `engine/state.mjs:122 export function strategyToParams` · `engine/daemon.mjs:76 import { strategyToParams }` · `engine/daemon.mjs:404` 소비자 (`currentRegimeParams` 안 · 옛 `:422` 위치가 함수 삭제로 위로 올라감). daemon.mjs 안 중복 정의 0건.
    - **마이그레이션 `0017_multi_strategy_settings.sql` 신설 완료** — 실측 `supabase/migrations/0017_multi_strategy_settings.sql` 존재. `0016` 은 `0016_monthly_track.sql` (③) 이 점유 · ④ 는 다음 번호로 밀렸다.
    - **`seed-strategies.mjs::STRATEGIES` 에 `core-monthly-factor` 시딩 완료** — 실측 `scripts/seed-strategies.mjs:74~75` `'core-monthly-factor': { strategy_key: 'core-monthly-factor', ... }`. 마이그레이션 7절 값과 정확 일치.
  - **T1 (차단 1 · 개정 규율 ①번 실효 부재)** — **스펙이 아직 `strategyToParams` 를 "이관 전 상태" 로 서술한다.** 리뷰 진행 중에 구현이 완료돼 실측이 뒤집혔지만 문서가 따라가지 못했다. 어긋난 지점 넷을 함께 정정:
    - **§14 배정표 `strategyToParams` 이관 행** — *"⚠️ 다른 모든 작업의 선행 조건이다 · 미export · 소비자 `:422` 1곳"* → **"완료 (2026-09-02 실측)"** 로 재작성. 실측 인용 넷 (`state.mjs:122` export · `daemon.mjs:76` import · `daemon.mjs:404` 소비자 · 중복 정의 0건) 을 그대로 담는다.
    - **§14 마이그레이션 파일명 두 곳** — `0016_multi_strategy_settings.sql` → **`0017_multi_strategy_settings.sql`**. `0016` 은 ③ 이 점유했다는 §3.2 (라인 372) 실측을 기록으로 남기고 파일명을 바꾼다.
    - **§14 `seed-strategies.mjs` 시딩 행** — 상태를 "완료 · 실측 라인" 으로 재작성 (`:74~75` 인용). ④ 의 나머지 작업이 이 시딩을 전제로 하므로 완료 표기가 다음 회차 오독을 막는다.
    - **§16 "11회차 필수 확인"** — *"§14 선행 3건은 차단 어디에도 안 걸린다"* 판정 자체가 다음 단계로 넘어갔다. "12회차 필수 확인" 을 신설하고 11회차 문단은 보존한다.
    - **개정 이력 6회차 Y1** — 이력 항목은 원문 유지 원칙이지만 12회차 이력에 *"실측 완료"* 한 줄을 두어 다음 세션이 오독하지 않게 한다 (이 항목).
    - **⚠️ CLAUDE.md 헤더 3~4단락은 손대지 않는다** — planner 규정상 CLAUDE.md 를 직접 고치지 않는다. 12회차 개정 완료 시점 이후에 사용자가 CLAUDE.md 갱신을 요청할 수 있다.
    - **개정 규율 ①번 회귀 방지:** 12회차의 모든 신규 인용 (아래 실측 매치 후 심음) — `engine/state.mjs:122` · `engine/daemon.mjs:76` · `:404` · `:648` · `:1445` · `:1460` · `scripts/build-plan.mjs:499` · `:608` · `:618~622` · `:655` · `scripts/apply-plan.mjs:287~294` · `:321` · `:338~340` · `scripts/rollover-lines.mjs:213~215` · `supabase/migrations/0016_monthly_track.sql` · `0017_multi_strategy_settings.sql`.
  - **T2 (차단 2 · G-N25b 성공조건 상충 · `bug:`)** — **§15.1 G-N25b 가 성공조건 하나로 두 축을 뭉치고 있었다.** 리뷰가 추적한 실측 경로: `settings.json` 에 `uptrend_max_positions: "abc"` 손편집 시 → `loadSettings` 문자열 그대로 흘림 → `build-plan:655` `Number("abc") = NaN` → **`computeCapitalPlan:499` `Number.isFinite ? v : 0` 이 NaN 을 0 으로 접음** → 스냅샷 `regimeMaxPositions: 0` → **`apply-plan:321` `intIn(0,100)` 은 0 을 통과** → `risk.mjs:320` 상한 0 → 진입 없음 (안전 방향). vs. `"150"` 케이스: `Number("150") = 150` (finite) → 그대로 통과 → apply-plan **exit 1**. G-N25b 성공조건이 "apply-plan exit 1" 하나뿐이라 비수치 케이스가 조용히 exit 0 로 흐르는데 성공조건이 그것을 실패로 판정한다. **§6.3 "0 접기 = 진입 없음 = 안전 방향" 서술은 정합인데 G-N25b 가 그것을 부정하고 있었다** — 10회차 T2 (성공조건이 §4.2 U2 와 정반대) 와 같은 형태다.
    - **결정: 안 A (성공조건 축소).** G-N25b 를 **수치 손편집 케이스에만** 국한 · 성공조건 "apply-plan exit 1" 유지. **비수치 케이스는 G-N25c 로 분리 신설** — 성공조건: `computeCapitalPlan:499` 가 0 으로 접음 · apply-plan **exit 0** (안전 방향) · `risk.mjs:320` 상한 0 으로 진입 없음. **근거 셋:**
      - ⓐ §6.3 이 이미 안전 방향으로 설계된 상태 (실측 `build-plan.mjs:499` `Number.isFinite ? v : 0` 이 접기의 실현 지점이다).
      - ⓑ 실제로 방어가 여러 층에 나뉘어 있는 것이 정상 — CLAUDE.md 운영규칙 1 (*"조회 실패 시 추측으로 메우지 말고 제외하거나 사용자에게 알린다"*) 과 같은 결이다. 잘못된 설정으로 매매하는 대신 그날 안 하는 게 낫다.
      - ⓒ 안 B (fail-closed 강제) 는 `build-plan.mjs:499` 를 fail-open (비수치 → 0) 에서 fail-closed (비수치 → throw) 로 바꿔야 하는데, 그 순간 **11회차가 확정한 "T1 은 세 지점 chain 이다" 를 뒤집는다** (네 지점이 됨). `build-plan.mjs` 를 추가로 손대야 하고, 다른 필드에서도 같은 `Number.isFinite` 접기 로직이 있다면 전수 grep 정정 대상이 된다. **비용이 안 A 대비 크고 §6.3 서술도 뒤집어야 한다.**
    - **§6.3 개정 — 두 층 방어 한 단락 명시.** 지금 §6.3 은 "비수치를 0 으로 접는다" 만 말한다. 두 층이 각각 어느 케이스를 잡는지 표로 못박아 다음 회차가 뒤집지 못하게 한다: **수치 손상 (finite · 범위 밖)** → apply-plan `intIn` exit 1 (T1) · **비수치 손상 (NaN·string·null)** → `computeCapitalPlan:499` 접기가 0 → risk.mjs 상한 0 → 진입 없음 (T2 신설).
    - **§8.4 개정 — `intIn` 의 담당 범위 명시.** T1 이 잡는 것은 **수치이면서 범위 밖인 경우**이고, 비수치는 §6.3 이 이미 접었다는 한 줄을 §8.4 에 추가한다. 두 절이 같은 말을 하도록 대칭 유지.
    - **G-N25b 성공조건 재작성** — `"150"` (문자열 손편집이라도 `Number("150") = 150` finite 라 세탁 없이 흘려도 finite) · `150` (숫자 손편집) · `150.5` (소수 손편집) 세 경계 케이스 모두 apply-plan **exit 1**. 비수치 케이스는 이 테스트가 판정하지 않는다.
    - **G-N25c 신설** — `"abc"` (비수치 문자열) · `null` · `{}` (객체) · `undefined` (부재 · §4.2 가 기본값 승계로 처리) 케이스. 성공조건: `loadSettings` 그대로 흘림 (부재 제외) · `build-plan.mjs:655` `Number(...) = NaN` → `computeCapitalPlan:499` 접기 → 스냅샷 `regimeMaxPositions: 0` → **apply-plan exit 0** (0 은 intIn 범위 안) → `risk.mjs:320` 상한 0 으로 진입 0건 (안전 방향). ⚠️ 이 케이스가 "손상값을 고치는" 구현을 실패시킨다 (구현자가 §4.2 를 뒤집어 손상값을 기본값으로 되돌리면 스냅샷이 100/5 가 되어 진입이 나가고 이 테스트가 실패).
  - **총계 재산정 (12회차 · 세는 명령 §15.3):** 11회차 후 56 + 신설 1 (G-N25c) − 삭제 0 = **57**. G-N25b 는 성공조건만 재작성 (총계 무관).
  - **⚠️ 개정 규율 ①번 회귀 우려 (12회차 자체 관찰):** 리뷰가 지적한 대로 실측이 리뷰 진행 중에 뒤집힐 수 있다. 12회차의 §14 재작성은 **"완료 · 실측 라인"** 표기로 대응했지만, `strategyToParams` 처럼 다른 축이 착수 중일 가능성 (예: `assignByPriority` · §7.4b · §8.4) 이 있다. **13회차가 착수하면 §14 배정표 전 항목의 실측 grep 을 다시 걸어라** — 이 규율을 개정 규율 ①번 문단에 못박지 않고 이력에만 남긴다 (규율 자체는 "인용 = grep 매치" 로 충분).
- **11회차 (2026-09-02 · planner)** — `code-reviewer` 10회차 반환 (차단 4 · 권고 7 · 승인 불가 · **구현 조건부 병행 가능**) 반영.
  - **리뷰어가 실측으로 승인한 것 (10회차 판정 유지):**
    - **U2 방향 옳다.** 폭발 반경 우려는 **성립하지 않는다** — ③ §7.3.2 형태는 *부분 실패의 전이*인데 `settings.<regime>_*` 는 **그날 전 후보에 공통으로 걸리는 전역 파라미터**라, 손상되면 애초에 옳은 계획이 존재하지 않는다. `apply-plan` 이 잃는 것은 "잘못된 상한으로 만든 계획" 하나뿐. **카톡 승격 불필요** — 데몬 stderr 는 `gui/main/daemonControl.ts:528~535`(fd → 로그파일) → `:432 readLogTail` 로, 장전 스크립트 stderr 는 `gui/main/premarket.ts:182~185 stderrTail` 로 **이미 GUI 화면에 뜬다.**
    - **U3 옳다.** §7.4 취소(값 재계산 → 이중 진실)와 §7.4b(불리언 스위치 조회)는 다른 축 · `strategies === null` 경로 추적 확인 (§5.2 절차 3 → `{list:[]}` → §6.1 → `maxPositions:0`·`allowNewEntry:false` → `risk.mjs:319` 전면 차단) → **`?.` fail-open 의 바깥 층이 닫혀 있어 시스템 관점에서는 fail-closed** · U2(fail-closed)와 방향이 반대인 것도 정합.
    - **U1 §5 절차 잔재 0건** · 총계 54 직접 검증 ✓ · G-N21f 가 `list[0]`-only 를 실제로 실패시킨다 ✓ · **회귀 0건** · 신규 인용 전수 일치.
  - **T1 (차단 3 · `money:` · ⚠️ 유일한 실질 결함)** — **U2 의 "손상값은 apply-plan 이 거부한다" 가 `max_positions` 에서 거짓이다.** 실측 `apply-plan.mjs:321` `Number.isInteger(cp.regimeMaxPositions) && cp.regimeMaxPositions >= 0` — **상한 검사가 없다.** 경로: `uptrend_max_positions: 150` → `intOrKeep` 이 경고만 하고 흘림 → **§6.3 `Number(...) || 0` 이 세탁** (문자열 `"150"` 도 150 으로) → `computeCapitalPlan:499` 통과 → 스냅샷 150 → `:321` 통과 → **`risk.mjs:320` 동시보유 상한 150 = 사실상 해제.** 세 곳을 함께 고친다:
    - **§8.4 에 `intIn('regimeMaxPositions', 0, 100)` 신설** — 6회차 Y3 이 "§8.4 신설 없음" 으로 잠갔던 것을 **이 한 건만 연다.** `exposure_pct` 는 §8.3 에 이미 `intIn(0,100)` 이 있는데 `max_positions` 만 빠져 **대칭이 깨져 있었다.**
    - **§6.3 호출부의 `Number(...) || 0` 세탁 제거** — 손상값을 **그대로 넘긴다.** 이 표현식이 문자열·범위 밖 값을 조용히 숫자로 만들어 U2 의 "고치지 않는다" 를 무력화하고 있었다.
    - **§4.2 의 *"`loadSettings` 가 이미 정수로 정규화하므로 추가 가드는 필요 없다"* 정정** — U2 로 거짓이 됐다 (`loadSettings` 는 이제 정규화하지 않는다).
  - **T2 (차단 1 · `bug:`)** — **G-N23 성공조건이 U2 와 정반대였다.** *"`loadSettings` 가 `50.5` 를 기본값 100 으로 되돌림"* — §4.2·§14 는 "고치지 않는다" 인데 **종결 요건(§15.3 · 54개 전부 ✅)이 9회차 `money:` 결함을 되살리는 구현을 요구**하고 있었다. 성공조건을 *"`50.5` 를 그대로 반환 + stderr 1건 · `apply-plan intIn` 이 exit 1"* 로 교체.
  - **T3 (차단 2 · `bug:`)** — §4.2 코드블록 안에서 **8회차 W4 주석과 10회차 U2 주석이 정면 상충**했다 (*"정수가 아니면 국면 기본값으로 되돌린다"* vs *"고치지 않는다"*). 같은 블록을 복사하는 구현자가 어느 쪽을 고를지 정해지지 않는다 — **옛 주석 삭제** (부정문은 개정 이력에만 남긴다).
  - **T4 (차단 4 · `order:`)** — **§7.4b 를 부정하는 문장 3개가 그대로 남았다.** §6.5 (*"후보 루프에서 `strategies[c.strategyKey]` 를 재조회하지 않는다"* · *"유일한 예외 — rollover"*) · §7.4 (*"④ 는 `daemon.mjs` 후보 루프를 개정하지 않는다"* + 게이트 없는 코드블록). **§7.4 는 §7.4b 바로 앞이고 교차참조가 0건**이라, 이 셋만 읽으면 U3 정지 게이트가 통째로 빠지고 **9회차 차단 3 이 그대로 재발한다.** 세 곳에 "단, §7.4b 는 예외" 를 박았다.
  - **권고 7건 처리** — §5.1 wrapper 시그니처 `regimeData` · 개정 이력 총계 "52" → **56** (10회차가 G-N21f·G-N24c 2건을 더했는데 이력만 반쪽 정정 · **총계 정정이 네 번째로 반쪽이 됐다** · 11회차가 G-N25·G-N25b 를 더해 최종 **56**) · §6.5 말미 `candidateStrategyParams === null` 잔재 삭제 (X10 이 취소한 5번째 인자) · §7.5 *"§7.4 게이트가 뚫린 것"* → 실존 3층으로 (6회차 Y7 이 근거 목록만 바꾸고 이 문장을 놓쳤다) · **§16 유지 확인 2건 답 기입** — §6.3 *"전략별 `max_positions` 를 참고값으로"* 는 7회차 Z1 이 **실효값(정원)으로 바꿨다** · §4.2 *"승계가 마이그레이션 미실행 상태를 조용히 감추지 않나"* 는 **이번 회차가 두 번 뒤집은 바로 그 절**이라 답을 적었다 (**§6.4 빈칸이 6회차를 관통한 것과 같은 형태** — 유지 확인을 빈칸으로 넘기지 않는다) · §7.4b 에 *"`c.strategyKey` 가 `strategies` 에 없으면 통과하지만 §8.2 FK 가 장전에 잡는다"* 한 줄 추가.
  - **⚠️ 이번 회차도 "고친 절을 가리키는 곳" 을 놓쳤다** — 8회차 §6.4 · 9회차 §5.1·절차 6·§14 · **10회차 §15.1(G-N23)·§6.5·§7.4**. §14·§12 는 이번엔 맞았다. **패턴이 세 회차 연속이다** — §16 에 개정 절차로 못박았다.
- **10회차 (2026-09-02 · planner)** — `code-reviewer` 9회차 반환 (차단 3 · 권고 10 · 승인 불가) 반영. 리뷰어 확인: **V1 완전히 닫힘** (`Math.min`·`+Infinity` 는 취소선 표에만 · 빈 배열 반전 서술이 코드 추적과 일치) · **전략별 필드 전수 확인에서 `allow_new_entry` 외 추가 결함 없음** (`0006` 컬럼 14개 전수) · **회귀 0건** · **9회차 신규 인용 전수 grep 일치** · 실효 부등식 n-일반화도 산술 정합. **차단 3건 중 2건은 9회차가 만든 것이다.**
  - **U1 (차단 1 · `bug:`)** — **P9 인자명 통일이 §5.2 머리말·절차 1 에서 멈췄다.** 실측: §5.2 절차 6 이 아직 `regime.regime` · §5.1 시그니처 2곳도 `regime` 그대로. 그대로 구현하면 `regime` 미정의 **ReferenceError**, 인자명을 §5.1 대로 맞추면 절차 1 이 `undefined` → `{ list: [] }` → **매일 새틀라이트 후보 0건** — **8회차 W2 와 같은 실패 모드가 같은 절에 남았다.** §5.1·§5.2 전체를 `regimeData` 로 통일.
  - **U2 (차단 2 · `money:` · ⚠️ 9회차가 만든 결함)** — **`intOr` 의 대체 방향이 위험 축에서 느슨했다.**
    - 9회차는 "범위 밖 → 기본값 복귀 + stderr" 로 적었는데, **기본값이 가장 느슨한 값이다** — `exposure_pct` 기본 `100` = **국면 노출 상한 해제** · `max_positions` 기본 `5` (사용자가 `2` 를 의도하고 `2.5` 를 쳤으면 **더 느슨**). 8회차 판에서는 손상값이 그대로 흘러 `apply-plan intIn` 이 **그날 계획을 거부**했다 (시끄러운 실패) — 9회차가 그것을 **stderr 한 줄 + 상한 해제**로 바꿨다.
    - **결정: 부재와 손상을 가른다.**
      - **필드 부재 (`undefined`/`null`)** → 기본값. 이것이 §4.2 의 원래 목적이다 (마이그레이션 미실행 파일 승계).
      - **값이 있는데 정수 아니거나 범위 밖** → **고치지 않는다.** 그대로 흘려보내고 `apply-plan` 이 거부하게 둔다 + stderr 경고 (필드명 포함).
    - **근거:** 사용자가 값을 넣었다는 것은 **의도가 있다는 뜻**이고, 그걸 기본값으로 덮으면 **의도와 다른 값으로 매매가 나간다.** CLAUDE.md 운영규칙 1 (*"조회 실패 시 추측으로 메우지 말고 제외하거나 사용자에게 알린다"*) 과 같은 결이다. **잘못된 설정으로 매매하는 것보다 그날 안 하는 것이 낫다.**
  - **U3 (차단 3 · `order:` · ⚠️ 9회차가 절반만 닫았다)** — **V2 가 당일 소급을 덮지 못한다.** `strategyEligible` 은 **계획 편성(장전) 축**이라, 계획이 이미 편성된 뒤 사용자가 B 를 끄면 **그날은 B 태그 후보가 그대로 진입한다** — tick 게이트가 읽는 값은 §6.1 OR 이라 A(true) 면 true (`risk.mjs:319`). **현행 단수에서는 같은 조작 + 재기동으로 즉시 정지됐다** (`daemon.mjs:405`) → ④ 가 만드는 안전 회귀의 **절반이 남아 있었다.**
    - **결정: tick 진입 판정에서 전략별 스위치를 확인한다.** `daemon.mjs` 후보 루프에서 `strategies[c.strategyKey]?.allow_new_entry === false` 면 그 후보를 스킵한다 (§7.4b 신설).
    - **비용 0** — `strategies` 는 실측 `daemon.mjs:1423` 기동 시 1회 로드된 메모리 맵이라 O(1) 조회다. KIS 호출·파일 I/O 없음.
    - **⚠️ §7.4 취소와 충돌하지 않는다.** 5회차 X10 이 취소한 것은 후보별 **파라미터 재조회** (`resolveParamsForCandidate` · embedded 값과 이중 진실이 되는 축) 였다. 이것은 **정지 스위치 확인**이고, 값을 다시 계산하지 않는다. 안전장치는 간결성 대상이 아니다 (CLAUDE.md).
    - **반영 시점은 현행과 같다** — `strategies` 가 기동 1회 로드이므로 **끄고 재기동해야** 반영된다. §10.5 가 데몬 가동 중 전략 편집을 잠그므로 사용자 동선은 STOP → 편집 → START 이고, 그것이 곧 재기동이다. **현행 단수와 동일한 UX 를 유지한다.**
  - **권고 10건 처리** — §14 배정표의 실효 부등식을 **n-일반화로 정정** (§7.2 는 고쳤는데 §14 가 8회차 판 `list[0]` 그대로였다 · **구현자가 보는 표가 §14 다** — 8회차 "둘뿐" 에 이어 §14 를 두 번째로 놓쳤다) · **G-N21e 에 3전략 축 추가** (2전략 케이스만으로는 `list[0]`-only 구현을 실패시키지 못해 P5 가 테스트로 안 잠긴다) · **총계를 52 로 통일** (§15.3·§17 은 52 · 개정이력·§16 은 50 잔재 — 리뷰어 실측도 **표 데이터 행 54 − 취소 2 = 52**) · **G-N24 에 A 정원 구체값 고정** (A 정원 ≥ 6 이면 그 줄 없는 구현도 통과해 동어반복이 된다 · G-N21 방식) · 경고 문구의 `<k>` 정의 (접두합이 상한에 **처음 도달하는** 인덱스) · `intOr` stderr 에 **필드명** 포함 (6개 필드 공용이라 어느 국면·어느 상한인지 알 수 없었다) · §16 "유지 확인" 의 §6.4 항목에 **W1 이 답한 사실 기입** (*"이 빈칸이 6회차를 관통한 원인이었다"*) · §6.3 `max_positions` **tick 게이트 축 변경 의도 명시** (권고 8 · 아래) · V2 의미론 한 줄 (④ 에서 술어는 후보를 보지 않으므로 *"B 를 끈다"* = *"B 파라미터로 사지 않는다"* 이지 *"덜 산다"* 가 아니다 · GUI 배지가 `진입 잠금` 이라 사용자는 건수 감소를 기대할 수 있다) · 하트비트 `activeStrategyKey` 가 **정지된 전략일 수 있음** 명시 (§5.2 는 이 필드를 거르지 않는다 · 표시 축).
    - **권고 8 답변 (`max_positions` tick 게이트):** ④ 후 `risk.mjs:320` 이 읽는 상한의 원천이 전략값 → `settings.<regime>_max_positions` 로 바뀐다. 이월 보유가 있는 날 실효 동시보유 상한이 느슨해질 수 있다 (전략 정원 2 · 국면 상한 5 · 전일 보유 3 → 오늘 2건 추가 가능 · 현행은 차단). **의도된 분리다** — 전략 정원은 **그날 편성**에서 전략별 몫을 나누는 축이고, `risk.mjs:320` 은 **포트폴리오 동시보유** 상한이다. 다전략에서 후자를 전략값으로 두면 어느 전략 값을 쓸지 정의 불가다. 출하 기본값이 `5 = 5` 라 즉시 영향은 없고, 사용자가 국면 상한을 전략 정원보다 크게 잡는 순간이 그 차이가 나는 시점 — §6.3 에 명시했다.
- **9회차 (2026-09-02 · planner)** — `code-reviewer` 8회차 반환 (차단 2 · 권고 10 · 승인 불가) 반영. 리뷰어 판정: **부호·방향 전수 확인 "이상 없음"** (§6.2 `min` · §7.2 정원 감소 시점 · §8.3 `!==`/`KRW_TOL` 혼재 · §11.2 상향 · §11.3 "위 = 더 엄격" 전부 정확) · **W1~W4 전부 반영** · **회귀 0건** · **8회차 신규 인용 전수 grep 일치**. 남은 것은 W1 의 잔재 한 문단과, 다전략이 만드는 안전 회귀 하나였다.
  - **V1 (차단 1 · `bug:`)** — §6.4 "경로 불변식" 문단이 **8회차가 삭제한 §6.1 정상 경로**를 `strictestOf` 의 유일한 호출 지점으로 여전히 지목하고, `Math.min()`·`+Infinity` 서술도 그대로였다. 같은 절 위쪽 · §12 불변식 11 · §14 는 이미 `daemon.mjs:1463` 인데 **§6.4 내부가 자기모순**이라, 이대로 구현하면 `strictestOf` 가 `currentRegimeParams` 로 되돌아가고 `:1463` 이 단수로 남아 **W1·Z2 가 통째로 재발한다.** 문단을 `:1463` 기준으로 재작성.
    - **함께 기록:** `Math.max` 로 바뀌면서 **빈 배열의 실패 방향이 뒤집혔다** — `Math.min()` = `+Infinity` (즉시 청산) → `Math.max()` = `-Infinity` (**청산 영구 미발동**). 실측 `risk.mjs:235~237` `isSaneLossPct` 의 `Number.isFinite` 가 접어 주지만 (→ `warnings` + env 폴백), 8회차는 그 근거를 적지 않았다. 이번에 명시한다.
  - **V2 (차단 2 · `order:` · ⚠️ ④ 가 만드는 안전 회귀)** — **전략별 `allow_new_entry = false` 가 다전략에서 무력화된다.**
    - 실측 경로: §6.1 이 `allowNewEntry: r.list.some((x) => x.strategy.allow_new_entry)` 로 **OR 집계** → tick 게이트 `risk.mjs:319` 는 이 포트폴리오 단위 값만 읽는다 → `strategyEligible` 은 이 필드를 **보지 않는다** (8회차까지 주석이 *"allowNewEntry 는 tick 시점 게이트이지 배정 단계 게이트가 아님"* 으로 명시적 제외). **결과: A(true)·B(false) 조합에서 B 로 배정된 후보가 그대로 진입한다.**
    - **현행(단수)에서는 동작했다** — 실측 `daemon.mjs:405` `allowNewEntry: strategy.allow_new_entry` 가 활성 전략 값을 그대로 넘긴다. **즉 ④ 가 안전장치를 깨는 쪽이다.**
    - **GUI 편집 대상이다** — 실측 `gui/main/strategyFile.ts:196~197` 검증 · `:233` 저장 · `StrategiesView.tsx:345` 가 `!s.allow_new_entry` 일 때 배지까지 렌더한다. 사용자가 끄고 "정지됐다" 고 믿는 화면이 이미 있다.
    - **결정: `strategyEligible` 에 `allow_new_entry` 를 넣는다.** 근거 — ⓐ 같은 함수가 **이미 `strategy.active === false` 를 거른다.** `active`(전략 자체 off)와 `allow_new_entry`(신규 진입만 off)는 **같은 종류의 전략별 스위치**이고, 하나만 배정에서 존중하는 것이 일관성 위반이었다. ⓑ 진입 금지 스위치는 **진입을 막아야 한다** (CLAUDE.md 운영규칙 3 과 같은 결). ⓒ §7.2 L1076 이 이미 `max_positions = 0` 을 "그 전략을 잠시 끄는 수단" 으로 선언했으므로, 두 정지 수단 중 하나가 거짓말하는 상태였다.
    - **§6.1 의 OR 집계는 유지한다** — 층이 다르다. 배정 단계는 **전략별** 정지를, tick 게이트는 **국면 전체** 정지를 담당한다 (전 전략이 false → `list` 의 모든 원소가 배정에서 빠져 후보 0건 + OR 도 false → 이중). 8회차까지의 *"배정 시점에 false 여도 사용자가 GUI 로 켤 수 있다"* 는 5회차 근거는 **국면 단위 `allowNewEntry` 에 대한 것**이었고 전략별 필드에는 해당하지 않는다 — `active` 를 이미 배정에서 거르는 것이 그 증거다.
  - **권고 10건 처리** — §9.1 L1349 (*"웹은 배열을 조회해 표시(신설)"*) 삭제 (같은 절 8회차 신설 문단이 이미 부정하고 있었다 · §10.6 만 정정됐던 것) · **§10.3 에 GUI 경고 조항 신설** (W3 의 두 번째 다리가 §7.2·§14·§17 에서 가리키기만 하고 §10.3 에 착지하지 않았다) · **테스트 총계 정정 — 실제 표 행 52 − 취소 2 (`G-N7`·`G-N9c`) = `54개`** (7회차 "44" · 8회차 "43" 둘 다 틀렸다 · 종결 요건이 검증 불가였다) · `strictestOf` 에 **"음수 필드 전용" 금지 명시** (범용 시그니처라 양수 필드 `take_profit_1_pct`·`max_positions` 에 쓰면 `Math.max` 가 **가장 느슨한 쪽**을 고른다) · **실효 부등식을 n전략으로 일반화** (`sum(list[0..n-2].max_positions) < <regime>_max_positions` — 8회차 조건은 `list[0]` 만 봐서 **3전략 사용자는 경고 없이 3번째가 죽는다**) · `intOr` 에 **범위 인자 추가** (`150`·`-3` 이 정수라 통과 → apply-plan `intIn(0,100)` 이 그날 계획 거부 · W4 가 막으려던 실패 모드와 동일) · §5.2 파라미터명을 `regimeData` 로 통일 (`regime` 이 §5.2 에서는 객체 · §7.2 에서는 문자열이라 W2 재발 여지) · 인용 잔재 2건 (`rollover-lines.mjs:41`→`:40` · `build-plan.mjs:479~480`→`:478`·`:479` — 8회차가 고치기로 했으나 누락) · 테스트 표 중간 빈 줄 제거 (표가 둘로 쪼개져 G-N17b~G-N23 이 헤더 없이 렌더된다) · **W3 경고가 `warnings[]` 화이트리스트 대상이 아님을 명시** (실측 `build-plan.mjs:523` `skipped` · `:942` stderr 는 code 없는 평문 축 · code 를 갖는 `warnings` 는 `:666`·`:681` 뿐 → §12 불변식 16 유지).
- **8회차 (2026-09-02 · planner)** — `code-reviewer` 7회차 반환 (차단 4 · 권고 13 · 승인 불가) 반영. 리뷰어 판정: *"7회차 신규 인용은 전수 grep 일치"* · Z1 정원 소진 로직 자체는 건전 (`Number(x) || 0` 이 NaN/음수를 0 으로 접어 fail-closed) · Z4 shadow 는 TDZ 없이 성립 · Z5·Z6 정합 · 회귀 0건. 이번 회차가 닫는 것은 **부호 오류 1건 + 실행 불가 2건 + 열려 있던 네 번째 타입 지점 1건**이다.
  - **W1 (차단 1 · `money:` · ⚠️ 이번 회차에서 가장 무겁다)** — **`strictestOf` 가 `Math.min` 이었다.** `max_daily_loss_pct` 는 음수이므로 `min(-5, -3) = -5` 는 **가장 느슨한 쪽**이다 (5% 빠질 때까지 청산이 안 뜬다). 실측 `engine/risk.mjs:240` (*"더 엄격한(0에 가까운) 쪽"*) · `:247` (*"둘 다 음수이므로 `Math.max` 가 엄격한 쪽이다"*) · `:275~279` `return regimePct > envPct ? ... : ...` (= `max`) 가 **이미 정답을 갖고 있었다.** 7회차가 신설한 G-N22 의 성공조건 (`-3`) 이 §6.4 코드블록 (`min` → `-5`) 과 정면 상충해 드러났다. **`Math.max` 로 정정 + 주석 (*"-5 < -3 이므로 min 이 가장 엄격"*) 삭제.** ⚠️ 이 오류는 2회차 C6 부터 6회차를 관통해 살아남았고, **리뷰어가 §16 "유지 확인" 에 *"`Math.min` 이 음수 값의 최솟값을 취하는데 이것이 '가장 엄격' 인가?"* 로 이미 물어봤으나 아무도 답하지 않았다** — 유지 확인 항목을 빈칸으로 넘기지 않는다.
  - **W2 (차단 2 · `bug:`)** — §7.2 코드블록의 `regime` 인자 타입이 실측과 어긋났다. 실측 `scripts/build-plan.mjs:608` `const regime = regimeData.regime` — **문자열**이고, 객체는 `regimeData` 다 (`:618~622` 이 `resolveActiveStrategy` 에 `regimeData` 를 넘긴다). 스펙은 `resolveActiveStrategies(regime, ...)` 로 **객체**를 기대하고 `regime.regime` 을 다시 꺼냈다 → §5.2 절차 1 이 `regime.regime === undefined` 로 즉시 `{ list: [] }` → `strategyEligible` 이 `allowed_regimes.includes(undefined)` 로 전부 false → **매일 새틀라이트 후보 0건 (조용한 진입 정지).** `resolveActiveStrategies(regimeData, ...)` · `assignByPriority(..., regime, ...)` (문자열) 로 정정.
  - **W3 (차단 3 · `bug:`)** — **출하 기본값에서 배열 2번째 전략이 여전히 도달 불가.** 7회차 Z1 이 vacuousness 를 술어에서 **파라미터 기본값으로 옮겼을 뿐**이라는 지적이 정확하다. 실측 `seed-strategies.mjs:30` `default-uptrend.max_positions: 5` · §3.1 `uptrend_max_positions default 5` → **전략1 정원(5) = 국면 상한(5)** 이라 6번째 이후 후보가 `strat-b` 로 가도 `allocateCandidates:524~527` 이 전부 잘라낸다. **배열이 실효를 갖는 조건은 부등식 하나뿐이다:**
    ```
    strategies[list[0]].max_positions  <  settings.<regime>_max_positions
    ```
    §7.2 경계 규약에 이 부등식을 **못박고**, GUI 가 위반 시 경고하고 (§10.3), `apply-plan` 이 아니라 **build-plan 경고 로그**로 남긴다 (매매를 막을 일이 아니다 — 사용자가 단일 전략만 쓰는 것도 정상이다). **기본값은 바꾸지 않는다** — 마이그레이션 승계가 배열을 원소 1개로 만들므로 출하 직후에는 이 부등식이 무의미하고, 사용자가 GUI 에서 2번째 전략을 **추가하는 순간**이 경고 시점이다.
  - **W4 (차단 4 · `money:` · Z3 의 네 번째 지점)** — §4.2 `loadSettings` 가 `typeof s.<regime>_exposure_pct !== 'number'` 로만 본다 → 손편집한 `50.5` 가 통과 → `computeCapitalPlan` 스냅샷 → `apply-plan:287~294 intIn` 이 **그날 계획 전체를 거부.** **GUI 가 아직 없는 구간에서 `state/settings.json` 은 유일한 편집 경로다.** `<regime>_max_positions` 도 같다 — `apply-plan:321` 은 `Number.isInteger` 인데 `build-plan:655` `Number(...) || 0` 은 `3.5` 를 그대로 통과시킨다. §4.2 를 **`Number.isInteger` 계약**으로 올려 **네 곳** (DB `int` · GUI `Number.isInteger` · `loadSettings` · `apply-plan intIn`) 을 맞춘다.
  - **권고 13건 처리** — `maxDailyLossPct` 를 `currentRegimeParams` 반환에서 제거 (`yagni:` · tick 소비자 0건 · Z2 로 원천이 `daemon.mjs:1463` 으로 확정된 이상 중복이고, 이것이 §6.4 "호출 지점 한 곳" ↔ §12-11 ↔ §14 **3중 상충**의 원인이었다) · §14 배정표 "손대는 곳은 둘뿐" → **"셋"** (§8.1 포함 · 구현자가 보는 표가 §14 다) · §9.1·§10.6 웹 표시 축 정정 (미러가 배열을 push 하지 않으므로 웹은 배열을 표시할 수 없다 · `frontend/src/lib/operatingRules.ts:24` 는 옛 단수 키를 읽는다 · **표시 축이지 매매 축이 아니다**) · `rolloverParamsFor` 시그니처 2인자로 통일 (4인자 선언 삭제) · ⑤ 확장 지점 근거를 *"세 가드가 전부 conjunctive `continue` 라 순서는 선택 결과를 바꾸지 않는다 (평가 비용만 다르다)"* 로 정정 · **G-N21b 를 테스트 ID 에서 내린다** (`yagni:` · G-N21 의 `T3·T4·T5 = strat-b` 단언이 이미 naive 구현을 실패시킨다 → 주석으로 강등 · 총계 44 → 43) · §6.3 안쪽 `min` 산식을 불변식 3b (`배정 수 ≤ max_positions`) 표현으로 정정 · G-N23 의 *"DB int 라 50.5 INSERT 시 절삭/거부"* 정정 (**Postgres 는 반올림해 조용히 저장한다 — DB 는 방어축이 아니다**) · 인용 오차 4건 (`map.mjs:346`→`:386` · `daemon.mjs:655`→`:666` · `rollover-lines.mjs:41`→`:40` · `build-plan.mjs:479~480`→주석 `:478`·코드 `:479`) · §14 build-plan 행에 `:617~623` 단수 호출 교체와 `strategies` 지역 바인딩 추가 (7회차 "호출부 `:886~897` 두 인자만" 은 과소 서술).
- **7회차 (2026-09-02 · planner)** — `code-reviewer` 6회차 반환 (차단 6 · 권고 8 · 승인 불가) 반영. **6회차의 삭제·격하 판정은 리뷰어 전수 재확인에서 오독 0건**으로 확인됐다 (§8.3 표 10행 · `?? 0` 잔존 0건 · `|| 0` 계열 매치도 0건). 이번 회차가 닫는 것은 **그 아래에서 드러난 배정 축의 vacuousness** 다.
  - **Z1 (차단 1·2·3 · ⚠️ 이번 회차의 본체)** — **§7.2 배정 술어가 후보를 보지 않았다.** 6회차까지 `matchesStrategy(candidate, strategy, regimeName)` 의 검사 4종은 전부 `strategy.active`·`allowed_regimes`·`strategy_key`·`take_profit_2_pct` 로 **`candidate` 를 한 번도 참조하지 않는다.** 술어가 후보 무관이면 첫 전략이 전 후보를 가져가고 `<regime>_strategy_keys` 의 2번째 이후 원소가 매매에 도달하지 않는다 — `build-plan.mjs:896` `strategyKey: activeStrategyKey` 현행 동작과 동치다. **사용자 결정: 전략별 정원 소진 (2026-09-02).**
    - 술어를 **`strategyEligible(strategy, regimeName)`** 으로 개명 — 후보 인자를 지운다. 이름이 후보 매칭을 약속하면 다음 세션이 또 밟는다.
    - §7.2 절차 4 를 **정원 소진 루프**로 재작성: 전략별 잔여 정원 `left[key] = strategies[key].max_positions` · 후보를 입력 순서로 순회하며 **정원이 남은** 첫 적격 전략에 배정 · 배정 시 `left[key]--`. 이것이 **§6.3 산식의 실현 지점**이다 (차단 3 해소).
    - 시나리오 A 를 정원 기준으로 재작성 (차단 2 해소) — 6회차 시나리오는 배열 순서상 6종 전부 `default-uptrend` 라 **어떤 구현으로도 통과 불가**였다.
    - ⑤ 확장 지점은 그대로 유지 — `strategyEligible` 뒤에 후보 의존 술어 `matchesCandidate(candidate, strategy)` 를 **추가**하는 자리로 명시 (백로그 W-2).
  - **Z2 (차단 4)** — `strictestOf` 소비자 0건 정정. 실측 `engine/daemon.mjs:1463` `resolveActiveStrategy(regimeRaw, settings, strategies)` (**단수 wrapper**) → `:1464~1466` `strategyLossPct = strategy.max_daily_loss_pct` → `:1478` `resolveDailyLossLimit`. 다전략에서 일일손실 한도가 `list[0]` 값이 되어 §6.4 "가장 엄격" 규약이 성립하지 않는다. §6.4 에 실현 지점을 명시하고 §14 배정표에 `daemon.mjs:1463` 교체 행을 신설.
  - **Z3 (차단 5 · `money:`)** — `<regime>_exposure_pct` 타입이 세 곳에서 갈렸다: §3.1·§3.3 `numeric` · §10.4 `Number.isFinite` (소수 허용) · §8.3 `intIn` (정수만 · **6회차가 도입**). GUI 에서 `50.5` 를 저장하면 DB CHECK 를 통과하고 스냅샷에 실려 **apply-plan 이 그날 계획 전체를 거부**한다. G-N9h 가 `50.5 → exit 1` 을 성공조건으로 못박은 이상 의도는 정수다. ② 선례 (`0015_capital_structure.sql:27~28` `core_pct int not null default 0`) 대로 **`int` 로 통일** · §10.4 를 `Number.isInteger` 로 정정.
  - **Z4 (차단 6)** — §11.6 자기모순 정정. *"L131 `const params = regime.params` 를 **삭제**"* 와 *"기존 `PARAM_RULES` (L140~156) 는 그대로 유지"* 가 상충한다. 실측 `:145~146` 이 모듈 스코프 `params[k]` 를 읽으므로 삭제하면 **ReferenceError 로 rollover 가 통째로 안 돌고 그날 손절선 재배치가 유실된다.** "삭제" → **"모듈 스코프 `params` 는 층 2 fallback 원천으로 유지 · 함수 안에서 지역 원천으로 가린다"** 로 정정.
  - **Z5 (권고 · 판정 요청 답변 = `yagni:`)** — `regimeExposurePct` 를 tick 파라미터에서 걷어낸다. 실측 `grep -rn "regimeExposurePct" engine/ scripts/` 매치 **0건**. 6회차가 근거로 삼은 §6.1 정당화 문장 (*"주입 없이 반환하면 build-plan 이 `undefined/100 = NaN`"*) 은 **사실이 아니다** — `currentRegimeParams` 는 `daemon.mjs:418` 내부 함수 (미export) 이고 build-plan 은 이 객체를 보지 않는다 (`regime.params` + `settings` 를 직접 읽는다). §6.1 정상 경로·fallback · §12 불변식 7 · G-N6b · 시나리오 F 네 곳에서 함께 제거. 정상 경로의 `regimeMaxPositions` 중복 필드도 같은 이유로 제거 (`risk.mjs:320` 은 `maxPositions` 만 읽는다).
  - **Z6 (Z5 파생 · 4회차 B-12 잔여)** — fallback 이 `...base` 로 `paramsFor(실제 국면)` 의 `maxPositions` (UPTREND=5) 를 물려받고 있었다. `regimeMaxPositions: 0` 은 `risk.mjs:320` 이 읽지 않는 필드라 **실제 방어는 `allowNewEntry: false` 하나뿐**이었다 — 4회차 B-12 가 요구한 `maxPositions: 0` 을 이제 명시한다. 이래야 §6.1 말미의 "이중 방어" 서술이 참이 된다.
  - **권고 6건 처리** — §8.3 `expSatCap` 을 `intIn` 결과로 게이트 (부재 시 `NaN !== NaN` 항상 참 → 같은 원인 에러 2건) · §8.1 을 셋째 신설분으로 인정하고 "둘뿐" → **"셋"** 정정 (근거: 실측 `:421~423` 은 `:417~419` `continue` 뒤라 `capitalBucket` 이상 후보에서 도달하지 않으므로 중복이 아니다) · §11.6 층 1 근거를 DB CHECK → **층 3 (`risk.mjs:156~158` `newStop < refPrice`)** 으로 교체 (rollover 가 읽는 것은 로컬 파일이고 미러는 push 전용이라 DB CHECK 가 이 파일을 구속하지 않는다) · 인용 정정 4건 (`:220`→`:221` 본전 상향 · `:270`→`:266` 탈출가 · `:73`→`:72` 비배열 거부 · `apply-plan.mjs:72`→`:74` DOWNTREND 게이트) · §11.6 `rollover()` 시그니처는 실측 `:163 function rollover(pos)` **1인자**.
  - **⚠️ 6회차가 남긴 개정 규율 위반 4건을 기록한다** — 위 인용 정정은 전부 6회차가 sed 창에서 눈으로 센 라인번호다. 이 스펙 자신이 헤더에 잠근 규율 (*"인용 함수·라인번호·상수값은 grep 매치 후에 심는다"*) 위반이고, 3회차가 같은 방식으로 파생 결함 6건을 남겼다. **7회차의 모든 신규 인용은 grep 매치를 거쳤다.**
- **6회차 (2026-09-02 · planner)** — `code-reviewer` 5회차 반환 (차단 3 · 권고 5 · 승인 불가) 반영. 이번 개정은 **실측이 스펙보다 앞서 있던 자리를 걷어내는 것**이 핵심이다 (C3 축). 인용은 전부 grep 매치 후에 심었다 (개정 규율).
  - **Y1 (C1)** — `strategyToParams` 이관·export 조항 신설. 실측: `engine/daemon.mjs:395` 정의 · 소비자 `:422` 1곳 · **`export` 없음** (`grep -n "^export" engine/daemon.mjs` 매치 5건 어디에도 없다). `build-plan.mjs`·`rollover-lines.mjs` 가 import 하면 SyntaxError. **이관처는 `engine/state.mjs`** — 그 파일이 이미 `loadStrategies`(:83)·`loadSettings`(:101)·`resolveActiveStrategy`(:135)·`capitalPcts`(:173) 를 소유하고, 두 소비자가 **이미 이 모듈을 import 하고 있다** (`build-plan.mjs:40` · `rollover-lines.mjs:40`) — import 줄에 이름만 더하면 된다. `daemon.mjs:422` 소비자도 import 로 전환 (§14 배정표 신규 행).
  - **Y2 (C2)** — §6.2 초과 처리 절차 1 정렬 규약 정정. “conviction 순서 정렬” → **“입력 순서 그대로”** (§7.2 X4 와 통일). 실측 `build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩 · `:768` 주석 *“입력 순서를 우선순위로 본다 — 재정렬하지 않는다”*.
  - **Y3 (C3)** — §8.3 **“신설” 취소 · 실측 지목으로 재작성.** 5회차가 놓친 것: ② 구현의 `apply-plan.mjs:273~380` `validateCapitalPlan` 이 **이미 fail-closed** 다. 지목 결과 — 필수 필드 잠금 `:274~285`·`:312~317` · `unsetFallback` 분기 `:325~341` · 산술 정합 재계산 `:342~356` · ② §647 부등식 `:362~367` · ② §684 부등식 `:467~469` **전부 이미 있다.** **`?? 0` fail-open 잔존은 0건** — `grep -n "?? 0" scripts/apply-plan.mjs` 매치 3건은 `:80`(루프 길이 가드) · `:152`(합계 100 검증이라 누락 시 거부) · `:447`(**주석** — *“여기서 `?? 0` 으로 접으면 `0+0 ≤ 0` 이 항상 참이 되어 거짓 보증이 된다”*) 이다. 5회차 코드 블록을 그대로 구현하면 이중이거나 `unsetFallback` 분기·산술 정합이 유실된다 (리뷰어 “유실 위험” 이 정확).
  - **Y4 (C3 파생 · 자체 발견)** — §6.2·§6.3 국면 상한의 **실현 지점 정정.** 실측 `build-plan.mjs:479~480` 주석: *“④ 이전: 국면 노출 상한 컬럼이 없으므로 새틀라이트 몫 그대로가 상한이다(§3.4)”* — **② 가 ④ 를 위해 `regimeSatelliteCapKRW` 자리를 비워 뒀다.** ④ 는 apply-plan 에 검증을 신설하지 않고 `computeCapitalPlan` 산식 한 줄 + 인자 2개만 바꾼다. 그러면 `allocateCandidates`(:518~549 · 입력 순서 순회 · 후보 제외 · 비례 축소 아님) 와 `apply-plan.mjs:459~460`·`:370~373` 이 **이미 있는 코드로** 상한을 집행한다.
  - **Y5 (C3 파생 · ⚠️ “유실 위험” 의 실체)** — `unsetFallback` 분기 정합 조항 신설. 실측 `apply-plan.mjs:338~340` 은 미설정 모드에서 `regimeSatelliteCapKRW === baseEquityKRW` 를 **등호로** 요구한다. Y4 로 산식이 `min(satelliteBudgetKRW, floor(base × exposurePct/100))` 이 되면 **미설정 사용자의 정상 계획이 통째로 거부된다.** ④ 가 이 한 분기를 함께 고친다 (§8.3 · G-N9g 신설).
  - **Y6 (C3 파생 · 자체 발견)** — §6.2 `plan.capitalPlan.baseEquityKRW` **“④ 가 심는다” 취소.** 실측 `build-plan.mjs:639`(`baseEquityKRW = orderableCash + holdingsValue`) → `:649~658` `computeCapitalPlan({ baseEquityKRW, ... })` → `:488` 반환 객체에 포함 → 계획 파일 저장. ② 구현이 이미 심었다. ④ 는 소비만 한다 (§12 불변식 10 은 검증 축이라 유지 · 이행 주체는 `apply-plan.mjs:280~285`).
  - **Y7 (자체 발견 · X10 잔재)** — §7.5 경로 불변식 절차 1 이 **5회차가 취소한 §7.4 `resolveParamsForCandidate` 게이트**를 근거로 들고 있었다 (§12 불변식 8 은 취소 처리됐는데 §7.5·§16 두 곳만 남았다). 근거를 실존 게이트 3층으로 교체 — §7.2 배정 단계 · `planCandidate:211~213` · `apply-plan.mjs:421~423`.
  - **Y8 (자체 발견)** — §7.2 절차 5 · §14 배정표의 **“`planCandidate` 확장”** 표현 정정. 실측 `build-plan.mjs:196~207` 이 이미 `params`·`strategyKey`·`baseEquityKRW` 를 **인자로** 받는다 — 확장 대상은 **호출부 `:886~897`** 뿐이다 (`params` → `strategyToParams(strategies[key])` · `strategyKey: activeStrategyKey` → 배정된 키). 함수 본문은 손대지 않는다.
  - **P1** — §11.2 에 `rollover()` **4분기 구조** 명시. `grep -n "params\." scripts/rollover-lines.mjs` 매치는 `:239 :246 :252 :258` 4곳뿐 — `pnlPct >= 6` 본전 상향(`:220` `newStop = pos.avgPrice`) 과 `< -2` 탈출가(`:270` `pos.avgPrice * 1.02`) 는 **params 무관** 이라 ④ 개정 대상이 아니다.
  - **P2** — §11.2 트레일링 문구 정정. 실측 `:229~230` `patch.trailingStop = { ...pos.trailingStop, active: true, peakPrice: closingPrice }` — `params.trailingStopPct` 를 **참조하지 않는다.** “params 승계” 문구 삭제 · `rolloverParamsFor` 반환에서도 `trailingStopPct` 제거 (소비자 0건).
  - **P3** — `matchesStrategy` 에 새틀라이트 `take_profit_2_pct > 0` 사전 필터 추가. 실측 탈락 사유 문자열은 리뷰어가 적은 “가격 계산 유한하지 않음”(`:243`) 이 아니라 **`params.takeProfit2Pct 없음/비수치`**(`:230`) 다 — 그래도 “어느 전략이 왜 배정되지 않았나” 는 남지 않으므로 사전 필터로 로그를 명확히 한다.
  - **P4** — §7.2 절차 5 기준가 변수명 `entryPrice` → **`ref`** (실측 `planCandidate` 인자명 · `:237~239`).
  - **P5** — §11.4 층 2 정당화에 손절선 상향 규약과의 상호작용 문장 추가 (안전 방향은 지켜지나 옛 포지션 관측에 놀랄 여지).
- **5회차 (2026-09-01 · planner)** — `code-reviewer` 4회차 반환 (차단 14건 · 권고 6건 · 승인 불가) 반영. 이번 개정은 **② · ③ 구현 완료 후 실측** 상태에서 착수 (`grep -rn "capitalPlan" engine/ scripts/` 매치 존재 · `rollover-lines.mjs:207` 코어 선행 가드 실존 확인). **사용자 결정 (2026-08-31): rollover 전략 보존을 ④ 범위에 편입** (R-3).
  - **X1** — §7.2 **전면 재작성** (D4 순환 해소). 3회차·4회차가 "종목 단위 순회 → 첫 통과 전략" 을 반복 지시했으나 `evaluateEntry` 가 요구하는 `entry.splits[0]`·`minPrice`·`maxPrice`·`budgetKRW` 자체가 "배정된 전략 파라미터로 계산" 되는 순환이라 실행 불가. 5회차는 **전략 배정을 `evaluateEntry` 에서 분리** — 배정은 순수 술어 `matchesStrategy(candidate, strategy)` (전략 사전 필터: `allowed_regimes` · 코어 상수 배제만) 로 하고, embedded 값 계산 (§7.2 절차 5) 은 배정 확정 후 `planCandidate` 가 소유한다. **`evaluateEntry` 는 tick 시점 진입 게이트 (전략 무관)** 로 그대로 두고 시그니처 확장 (§6.5) 을 취소한다. B-1·B-2·B-3 (포트폴리오 게이트 이중) 이 함께 해소.
  - **X2** — §7.2 호가단위 방향 정정 (B-4). 스펙 `round()` → 실측 `build-plan.mjs:237~239` `floorToTick(손절) · ceilToTick(익절)` 로 통일. `round` 로 쓰면 손절이 한 틱 위·익절이 한 틱 아래에 놓여 진입 즉시 체결 방향으로 밀린다.
  - **X3** — §7.2 `take_profit_2_pct` null 처리 (B-5). 코어 상수 `take_profit_2_pct = null` 이 apply-plan (`sellPctOfPosition` 합계 100 요구) 을 거부시키는 문제. **tp2 는 새틀라이트 전략에서 필수 · 코어 후보는 tp2 자체가 없다** (기존 `build-plan.mjs::planCoreCandidate` 흐름 유지 · 코어는 `takeProfit` 배열이 비어 있음). ④ 시딩 상수도 `take_profit_2_pct: 0.01` 로 잠근다 (실질 미소비 · 스키마 CHECK 통과용).
  - **X4** — §7.2 정렬 규약 정정 (B-6). "conviction 순서 정렬" 이 실측 `build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩과 어긋난다. **"입력 순서 = 배정 순서"** 로 다시 쓰고 §6.2 초과 처리 절차도 통일 (스크리너 입력 순서 · 재정렬 없음).
  - **X5** — §8.3 D6 **fail-closed 정정** (B-10). `?? 0` fail-open 을 제거. ② 구현이 이미 있으므로 `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 를 **필수 필드로 잠근다** — 부재 시 exit 1. 값을 조작해야만 검증이 도달하는 vacuous 상태를 해소.
  - **X6** — §3.3 CHECK 정정 (B-14). `array_length(x, 1) >= 1` 은 빈 배열에서 NULL → CHECK 통과. **`coalesce(array_length(x, 1), 0) >= 1`** 로 잠근다 (3벌 전부).
  - **X7** — §7 시딩 조항 (B-8). `core-monthly-factor` 를 `0016` 마이그레이션에만 시딩하면 `apply-plan.mjs §8.2` FK 가 읽는 **로컬 `state/strategies.json`** 은 비어 있다. 실측 (`engine/mirror/index.mjs` · `map.mjs`) 미러는 push 전용 · `.select(` 0건. **`scripts/seed-strategies.mjs::STRATEGIES` 상수에도 시딩** 조항 신설 (§14 배정표에 명시).
  - **X8** — §11 (신설) **rollover 전략 보존 규약** (B-9 · R-3 · 사용자 결정으로 ④ 범위 편입). 실측 (`scripts/rollover-lines.mjs:207~215`) 코어 선행 가드는 ③ 이 이미 넣었음 · **새틀라이트 쪽만 ④ 소유**. `positions[].strategy_key` 로 `strategies[key]` 조회 → 그 전략의 `stop_loss_pct`·`take_profit_1_pct`·`trailing_stop_pct` 로 재계산. 손절선 **상향만 허용·하향 금지** (운영규칙 2) 그대로. `strategy_key` 부재 (옛 포지션) · strategies 조회 실패 시 fail-safe 승계 (기존 국면값 유지 + 경고 로그).
  - **X9** — §12 불변식 18 신설 — **rollover 재배치는 진입 당시 `strategy_key` 를 원천으로 삼는다** (SystemDesign §5.2.1 의 rollover 축 실현 메커니즘). 이 축이 없으면 §5.2.1 이 하루 만에 깨진다 (B-9 재발 방지).
  - **X10** — §6.5 `evaluateEntry` 시그니처 확장 **취소** (X1 부수 · 순환 원인). 4회차 §6.5 의 5번째 인자 `candidateStrategyParams` 는 §7.2 순환의 발단이었다. `evaluateEntry` 는 §7.2 배정 결과 (`c.stopLoss`·`c.takeProfit`·`c.budgetKRW` embedded 값) 만 소비하며 시그니처 4인자 그대로 유지. 이렇게 하면 §6.5 는 삭제 대신 "시그니처 변경 없음" 으로 남고, `daemon.mjs:622` (§7.4) 도 `resolveParamsForCandidate` 를 부르지 않는다. §7.4 도 함께 취소.
  - **B-7·B-11·B-12·B-13 실측 결과** — 스펙 표현만 어긋난 조항으로 확인 (§18.2 인용 지점에 코드 실측 주석 추가):
    - **B-7** (`plan.capitalPlan` 부재로 TypeError) → ② 구현 완료로 자동 해소 · 스펙 인용 표현 유지
    - **B-11·B-12** (fallback try/catch·`maxPositions:0` 부재) → 실측 `engine/daemon.mjs:428~432` 이미 try/catch · `paramsFor('DOWNTREND')` = `{ maxPositions: 0, allowNewEntry: false, ...}` 정합. 스펙은 이 두 정합을 인용 정확도 축 (개정 규율 1) 으로 명시만 강화.
    - **B-13** (apply-plan `plan.candidates.reduce` 무가드) → 실측 `apply-plan.mjs:80·588·643` 이미 `plan.candidates?.length ?? 0` 옵셔널 가드. 스펙 §8.3 예시 코드도 이 패턴을 따라 개정.
  - **권고 6건 처리** — R-1 (P3 wrapper warning 승계 되돌림 · 소비자 0건 실측) · R-2 (§10.4 D5 정당화 근거만 정정) · R-3 (§11 신설 · X8) · R-4 (§4.1 실재하지 않는 필드 예시 삭제) · R-5 (§3.1 default 통일) · R-6 (§9.1 라벨 문구 고정 · 총계 정정)
- **4회차 (2026-08-30 · planner)** — `code-reviewer` 3회차 반환 (차단 6건 · 권고 4건 · 승인 불가) 반영. 개정 규율 (인용 = grep 매치) 신설. 3회차가 방향은 옳게 잡았으나 실측 부재로 파생 결함이 남았다:
  - **D1** — §3.3 §7 (L322~324) 코어 상수 시딩 CHECK 위반 정정. 실측 (`0006_strategies_and_settings.sql:48·50`): `take_profit_1_pct > 0` · `trailing_stop_pct > 0` CHECK 존재 → 시딩값 `0` 은 마이그레이션 실행 즉시 exit → apply-plan §8.2 FK 검증에서 코어 후보 전부 exit 1. **(a) 안 채택** — 극소 양수 `0.01` 시딩 (스키마 안정 · 코어는 embedded 값 우선이라 실질 소비 없음 · §1.5 §3.3 주석에 실질 미소비 명시). (b) 안 (0006 CHECK 완화) 반려 사유: 규모 크고 다른 소비자 위험.
  - **D2** — §12 불변식 5 잔재 정정. 3회차 D3 가 `plan.baseEquityKRW` (탑레벨) → `plan.capitalPlan.baseEquityKRW` 로 §6.2 §8.3 §14 통일했으나 §12 불변식 5 (L1146) 한 곳만 놓침. **한 줄 정정** — 불변식 5 를 `plan.capitalPlan.baseEquityKRW` 로 통일.
  - **D3** — §6.1 (L570) `sendKakao` 미존재 정정. 실측 (`engine/notify/kakao.mjs`): `sendKakao` export **없음** · `sendText` 만 export (L123). 데몬 실측 (`engine/daemon.mjs:175`): `const notifySafe = (msg) => sendText(msg).catch(...)`. **정정:** `notifyKakaoBlock` wrapper 가 감싸는 대상 함수를 `sendText` 로 정정 · `notifySafe` 패턴과 정합 표기.
  - **D4** — §7.2 (L730~737) 우선순위 배타 절차 embedded 계산 순서 모호 정정. 전략별 파라미터 (`stop_loss_pct` 등) 가 다르면 후보 embedded 값 (`stopLoss`·`takeProfit`) 도 전략마다 달라져야 하는데 어느 전략 파라미터로 embedded 를 심을지 3회차 스펙이 정의 안 함. **절차 재작성** (§7.2): 종목당 순회 · 우선순위 순서로 각 전략 시도 (`evaluateEntry(candidate, strategy)`) · 첫 통과 전략의 파라미터로 embedded 값 계산 (`stopLoss = entryPrice × (1 - strategy.stop_loss_pct/100)` 등) · 그 전략의 `strategyKey` 를 `candidate.strategyKey` 에 심음. `build-plan.mjs::planCandidate` 확장 대상 · §14 배정표 명시.
  - **D5** — §5.2 (L500~508) `resolveActiveStrategies` 절차 6 코어 상수 필터 부재 정정. `validateMapping` 뚫리거나 수동 SQL 로 새틀라이트 배열에 `core-monthly-factor` 상수 유입 시 새틀라이트 후보가 코어 상수 (stop -8%) 로 태그돼 진입 → SystemDesign §5.2.1 유지 규약 회복 어려움. **절차 6 에 코어 상수 필터 추가:** `if (key === 'core-monthly-factor') { warnings.push('새틀라이트 배열에 코어 상수 유입 · 제외'); continue }` — 이중 방어 축 (`validateMapping` + `resolveActiveStrategies` 필터).
  - **D6** — §8.3 (L606~616) ② §647 · §684 부등식 검증 미배정 정정. ② 잠근 부등식 (`coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1` · `Σ candidates[].budgetKRW ≤ baseEquityKRW ± 1`) 이 ② 아카이브 §620 에서 "실구현 없음" 명시. ④ 가 `baseEquityKRW` 실구현 이행하는 이상 부등식 검증도 함께 이행해야 정합 (② 재개정 아님 · ② 잠근 계약의 ④ 실구현). `push('capitalPlan.baseEquityKRW', 'coreBudgetKRW + satelliteBudgetKRW > baseEquityKRW ± 1')` 등 apply-plan §8.3 신설 조항 · G-N 표에 검증 시나리오 추가.
  - **P1** — §6.1 (L572) 라인번호 오기 정정. 실측 (`engine/risk.mjs`): `evaluateEntry` 정의 **L318** · `!allowNewEntry` 검사 **L319**. 3회차 스펙 `L286` 오기 → **`L319`** 로 정정. 문서 정확성 축 (개정 규율 신설 근거).
  - **P2** — §6.2 5% 임계 관측 축 실효 부족 정정. 로그만 있어 사용자 도달 축 없음 · 임계값 자의적. **(b) 안 채택** — 카톡 rate limit 하루 1회로 승격 (build-plan 계산 오류를 데몬 기동 시 catch 할 유일한 축이다). (a) 안 (삭제) 반려 사유: 관측 축 자체 취소 시 세 원천 확산 감지 경로 없음.
  - **P3** — §5.1 (L485) 옛 `resolveActiveStrategy` wrapper `warning` 손실 정정. `list[0]` 만 감싸고 배제된 전략들의 warning 을 잃음. 소비자 daemon L419·L1412·L1444 가 warning 로그 축 사용 중 → 정보 손실. **정정:** `warnings` 배열 첫 원소를 wrapper 반환에 승계 (`warning: r.warnings[0] ?? null`).
  - **P4** — §6.1 (L549) `_list` 필드 소비자 0건 삭제. 실측 grep: 스펙 문서 안에서만 매치 (`engine/`·`scripts/`·`gui/` 매치 0). "하위호환 필드" 주석뿐 어떤 옛 코드 대상인지 미명시 · 소비자 없으면 삭제 (안전장치 아니므로 shrink 대상). §6.1 fallback 반환 객체에서 `_list: []` 제거 · G-N6b 시나리오에서 `_list === []` 검증 제거.
- **3회차 (2026-08-30 · planner)** — `code-reviewer` 2회차 반환 (차단 7건 · 권고 2건 · 승인 불가) 반영. 이번 개정은 **② · ③ 아카이브 계약과의 정합 회복**이 핵심. 사용자와 방향 결정 완료 — **(a) ④ 가 ③ 계약을 수용** 채택:
  - **D1** — §6.1·§12 불변식 7 fallback 안전 방향 정정. `regimeMaxPositions: Infinity`·`regimeExposurePct: 100` → **`regimeMaxPositions: 0`·`regimeExposurePct: 0`** (fail-closed 정합). §5.3 · §6.1 카톡 경보 · fallback 원인 로그 명시. 2회차 C4 반영 방향 오답 정정.
  - **D2** — §6.2·§8.3 `baseEquityKRW` 세 원천 (build-plan · apply-plan · daemon) 확산 해소. 실측 (2026-08-30 · `engine/daemon.mjs:1305~1336` `establishBaseEquity`) 확인: 데몬이 이미 `orderableCash + Σ 보유가치` 를 계산해 `state/daily-risk-YYYY-MM-DD.json` 에 저장한다. **원천은 `build-plan.mjs::planCandidate` 지역변수 하나** — 계획 파일 저장 필드 이름은 D3 로 정정 · apply-plan 재계산 축은 **비교가 아니라 재산정** 으로 축소 (5% 괴리 검증 → **필드 존재·값 sanity 만**).
  - **D3** — §6.2·§8.3·§12 불변식 5·§14 배정표 **필드 이름 정정**. ② 아카이브 §354 (`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:354`) 가 `plan.capitalPlan.baseEquityKRW` 를 잠갔음 — 2회차 C5 가 신설한 `plan.baseEquityKRW` (탑레벨) 는 명명 충돌. **탑레벨 신설 취소 · ② 잠금 필드 `plan.capitalPlan.baseEquityKRW` 그대로 채움** (② 는 문서로만 잠갔고 실구현이 없다 · ④ 가 실구현 이행).
  - **D4** — §8.3 예시 코드 미존재 함수 인용 정정. 실측 (`scripts/apply-plan.mjs`): `sumHoldingsValue`·`orderableCashFromKIS` 함수 없음. `engine/state.mjs::loadPositions` 도 없음 (`positionsPath` 만 존재). `getOrderableCash()` 만 실존. 예시 코드를 실존 함수명으로 정정 · **미존재 함수는 신설 조항으로 명시**.
  - **D5·D6** — **§1.5·§7.2·§7.3·§10.3·§12 불변식 17 재작성.** ③ 아카이브 §229·§232·§293·§315·§1023 이 `strategyKey === 'core-monthly-factor'` 상수 고정 계약을 잠갔음. 2회차 스펙은 GUI 에서 코어 전략을 사용자가 지정하고 ③ 이 배열 첫 원소를 심는다고 재정의 — **③ 계약 정면 위반**. (a) 안 채택: `settings.<regime>_strategy_keys` 배열을 **새틀라이트 후보 전략 우선순위 목록** 으로 재정의 · 코어 후보 `strategyKey` 는 ③ 소유 상수 `'core-monthly-factor'` 로 고정 · ④ 는 통과만. **④ 마이그레이션 `0016` (원래 `0015` · ② 가 점유해 밀림) 에 `core-monthly-factor` strategies 테이블 시딩 추가** (실측: 0006 이 시딩한 3전략에 이 상수 없음 · ④ 가 안 넣으면 apply-plan §8.2 FK 검증에서 코어 후보 전부 차단). GUI 는 새틀라이트 배열 편집 UI 만 제공 · 코어 지정 UI 는 만들지 않는다.
  - **D7** — §6.2·§8.3 국면 노출 상한 검증 순서 명시. 실측 (`apply-plan.mjs:277` `for c of plan.candidates c.budgetKRW = floor(c.budgetKRW × factor)`): 주문가능현금 부족 시 예산 비례 축소가 있다. **축소 전 검증 채택** — 원 계획이 상한 안이어야 하는 것이 사용자 의도의 계획 자체를 검증하는 자연 규약. 축소 후는 항상 더 작으므로 재검증 불필요.
  - **P1** — §6.1 fallback 주석 축소 (D1 이 0 채택으로 정정하면 Infinity 정당화 주석 20줄이 통째로 무의미해짐).
  - **P2** — §10.4 배열 요소 검증 3중 경로 유지 (2회차 답변 그대로 · GUI 저장 시점 축이 없으면 사용자 경험이 깨진다).
- **2회차 (2026-08-30 · planner)** — `code-reviewer` 1회차 반환 (차단 6건 · 권고 5건) 반영:
  - **C1** — 마이그레이션 번호 `0012` → **`0015`** (실측 재확인: `0014_market_pulse_intraday.sql` 까지 존재)
  - **C2** — §10.4 `validateMapping` 시그니처 복원 (`input, strategies` 2인자 유지 · 배열 원소별 `strategies[k]` 존재 검증)
  - **C3** — §8.2 `strategies` 로드 실패 fail-open 을 **fail-closed** 로 변경 (`apply-plan` exit 1 · 저장 안 함)
  - **C4** — §6.1 `paramsFor` fallback shape 에 `regimeMaxPositions` · `regimeExposurePct` 강제 주입 (fallback 시 상한 없음 = `Infinity` · `100`)
  - **C5** — §6.2 `baseEquityKRW` 원천을 **④ 가 계산** ((b) 안 채택 · `orderableCash + Σ 보유가치` · `plan.cashKRW` 폴백 제거) · 계획 파일에 `plan.baseEquityKRW` 필드 신설
  - **C6** — §6.4 `strictestOf` 경로 불변식 명시 · §7.5 `c.strategyKey === undefined` 도달 불가 근거 명시
  - **R1** — §7.3 코어 `strategyKey` 소유권을 **③ ↔ ④ 인터페이스 조항** 으로 신설 (§1.5)
  - **R2** — §9.1 하트비트 `activeStrategyKey = list[0]?.key` 의 해석 축 명시
  - **R5** — §15.1 G-N1~G-N15 표에 검증 방식 열 (unit/scenario/sql) 추가
  - R3 · R4 는 지적 아님 (현행 유지)
- **1회차 (2026-08-30 · planner)** — 초안 작성 · 리뷰 반환 (차단 6건 · 권고 5건 · 승인 불가)

## 근거 · 선행 스펙

- [`WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §6 (5단계 트랙 분해) · §B-3 (다전략 병행 확정 · 국면당 사용자 복수 선택)
- [`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md`](archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md) — ② 승인 완료 · **인터페이스 계약 6조항** (§11-D-1·§11-D-2·§11-D-3·§11-D-4·§11-D-0·§12)
- [`docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md`](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) — ③ 승인 완료 · **④가 잠글 대상**: 트리거·warnings·`holdingDays` 코어 예외의 다전략 확장 지점
- [`docs/SystemDesign.md`](SystemDesign.md) **§5.2.1** — 진입 당시 전략 유지 (2026-08-10 사용자 결정 · 재추론 금지)
- `CLAUDE.md` 확정 결정 — **"GUI 는 웹의 상위집합"** (2026-08-25) · **전략 선택·편집은 GUI 전용** (2026-08-18 재확인)

## 이번 스펙의 범위 (§6 표 · 성격: 스키마 + GUI)

1. `settings` 스키마 복수화 (`<regime>_strategy_key` 3벌 → **배열 컬럼 3벌 + 국면 상한 컬럼 3벌 + 국면 노출 상한 컬럼 3벌**)
2. `resolveActiveStrategy` 복수화 (단일 반환 → 활성 전략 목록)
3. 후보당 전략 배정 규약 (`plan.candidates[].strategyKey` — ④ 가 새로 정의) · `apply-plan.mjs` 검증 확장
4. `positions[].strategy_key` 소비 규약 (진입 시점 확정 · 이후 불변 · SystemDesign §5.2.1 실현 메커니즘)
5. GUI 전용 전략 복수 선택 화면 (`운용 원칙 · 전략 관리` 탭 안 · 웹에 만들지 않음)
6. `currentRegimeParams` 원천 변경 (`paramsFor` fallback → `settings.<regime>_strategy_keys` 목록)

## 이번 스펙이 손대지 않는 것 (배정 없음)

- `capitalPlan.forcedRebalance` — **③ 월간 축 소유.** ④ 가 건드리지 않는다.
- 트리거 판정 로직 (`isMonthlyTriggerDay`) — ③ 소유
- 팩터 스코어링·마스터 파일·아카이빙 — ③ 소유
- `capitalBucket` 컬럼 자체 — ② 소유 · ③ 이 소비 (④ 는 `strategyKey` 배정 후 `capitalBucket` 을 **참고**하지만 컬럼을 정의하지 않는다)
- ⑤ 일간 전략의 진입·청산 로직 — ⑤ 소유
- LLM 호출 증가 — 0 (모든 배정은 결정론적 룰)

---

## 0. 결정 사다리 (기획자 판단)

**Q1: 이게 만들어질 필요가 있나?** — YES.
- 원문 카탈로그 §4-2단계가 "다전략 병행" 을 명시하고 사용자가 2026-08-26 에 채택했다.
- 다전략 없이 ⑤ 일간 전략을 착수하면 국면당 전략 1개 강제라 일간 전략 8종 중 1종만 태울 수 있다.
- 아카이빙 (③) 은 이미 시작됐고, 다전략 활성 없이는 팩터가 뽑은 종목이 코어 밖 전략으로 배정될 자리가 없다.

**Q2: 왜 지금인가?** — ② (자금 구조) · ③ (월간 축) 이 인터페이스를 잠갔다. ④ 가 그 위에 얹는다:
- ② §11-D-4 `warnings[]` code 화이트리스트 — ④ 가 새 code 를 추가하면 스펙 개정 대상
- ③ §7 트리거 판정 · ③ §8 `holdingDays` 코어 예외 — ④ 가 다전략 확장 시 준수
- ⑤ 일간 전략은 다전략 구조 위에서만 의미가 있다 (한 국면에 8종을 동시 태우는 것이 원문의 목적)

**Q3: 하지 않을 것은?** (사다리 1번 YAGNI)
- ~~전략 순위·점수 시스템~~ → 배제. 사용자가 GUI 에서 **순서** 를 정한다 (배열 순서 = 우선순위). 점수는 관측 후 도입.
- ~~전략 자동 선택 (국면 자동 매핑)~~ → 배제. `settings` 는 사용자가 명시 편집. 자동 매핑은 사용자 편집을 덮는 위험.
- ~~전략별 슬리피지·수수료 파라미터~~ → 배제. 현재 엔진에 슬리피지 파라미터 자리가 없다.
- ~~웹 편집 화면~~ → 배제. CLAUDE.md 확정 결정 (2026-08-18 재확인).

---

## 1. 인터페이스 계약 (③ 이 잠근 조항 · ④ 가 준수)

### 1.1 `capitalPlan.forcedRebalance` — ④ 는 읽지도 쓰지도 않는다

③ §4.1 · §7.4 가 소유한다. ④ 는 이 필드의 **존재를 알 뿐** 값에 반응하지 않는다.
- `build-plan.mjs` 의 `maybeMonthlyCoreRefresh()` (③ §7.2) 는 ④ 이전에 실행된다.
- ④ 가 소비하는 시점의 `plan.capitalPlan` 은 이미 확정 상태 — ④ 는 `candidates[]` 배열만 편집한다.

### 1.2 `warnings[]` code 화이트리스트 — ④ 가 신규 추가 시 스펙 개정 (② §11-D-4 준수)

④ 가 추가하는 code 는 **없다** (초안 시점).
- 다전략 로직이 발생시키는 실패는 기존 `SETTINGS_UNSET` (② 소유) 로 커버된다.
- 새 code 필요 시 이 스펙을 개정하고 ② §4.3-D 화이트리스트를 확장한다.

### 1.3 `holdingDays > 5` 룰 코어 예외 — ④ 는 확장하지 않는다

③ §8 이 소유한다. ④ 는 `capitalBucket === 'core'` 예외를 그대로 유지한다.
- 다전략에서 **새틀라이트 안에서 여러 전략이 공존해도** `holdingDays > 5` 룰은 새틀라이트 전 포지션에 그대로 적용된다.
- 전략별 `holdingDays` 예외를 도입하려면 별도 스펙 (리스크 로직 변경).

### 1.4 `pricePerTicker` 조회 규약 — ④ 는 확장 대상이 아니다

② §11-B-1 이 소유한다. ④ 는 `apply-plan` 검증에 이 규약을 준수하는 신규 필드를 요구하지 않는다.

### 1.5 코어 후보의 `strategyKey` 소유권 — ③ ↔ ④ 인터페이스 조항 (3회차 D5·D6 정정 · (a) 안 채택)

**③ 이 상수를 심는다 · ④ 는 통과시킨다 · ④ 는 상수를 `strategies` 테이블에 시딩한다.**

**③ 아카이브 잠금 계약 (실측):**
- [`docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md:229`](archive/WORK-2026-08-30-strategy-engine-03-monthly-track.md) *"③ 마감 시점 코어는 **단일 로직** (팩터 상위 N) 이라 전략 키가 필요 없다. 계획의 `candidates[i].strategyKey` 에는 별도 상수 `'core-monthly-factor'` 를 채워 두면 ④ 가 그 자리를 다전략으로 확장할 수 있다."*
- 같은 문서 §232 *"계약: ③ 이 만드는 계획의 코어 후보는 `strategyKey === 'core-monthly-factor'` 로 고정 (§4.3)."*
- 같은 문서 §293 예시 JSON — `"strategyKey": "core-monthly-factor"` 명시
- 같은 문서 §315 *"`strategyKey === 'core-monthly-factor'` 고정. ④ 가 다전략을 열면 이 상수의 소비 규약이 바뀐다."*
- 같은 문서 §1023 *"④ 를 기다려 다전략으로 만들면 되지 않나?" 에 답: ② §4.3 이 `strategyKey` 를 필수로 요구한다 · ③ 마감 시점에도 값이 있어야 한다.*

**규약:**
- 코어 편성 (`capitalBucket === 'core'`) 은 ③ `maybeMonthlyCoreRefresh()` (③ §7.2) 안에서 팩터 스코어링 결과에 대해 실행된다. 이 시점에 각 코어 후보에 **`strategyKey === 'core-monthly-factor'` 고정 상수** 가 심긴다 (③ 소유 상수 · 사용자 GUI 편집 대상 아님).
- ④ 가 소비하는 시점 (`build-plan.mjs` 후보 편성 · §7.2) 의 `capitalBucket === 'core'` 인 후보는 이미 이 상수가 채워져 있다 — ④ 는 **재배정하지 않고 그대로 통과시킨다** (우선순위 배타 규약이 코어를 건드리지 않도록 §7.2 절차 1 앞에서 `capitalBucket === 'core'` 후보를 분리).
- 검증 축 (`apply-plan` §8.2) 은 코어/새틀라이트 구분 없이 모든 후보의 `strategyKey` FK 를 검증한다 — ③ 이 잘못된 상수를 심으면 ④ 의 apply-plan 이 잡는다.

**④ 가 `strategies` 테이블에 상수 시딩 (D5·D6 신설 · 실측 근거):**

실측 (`supabase/migrations/0006_strategies_and_settings.sql:104~117`): 0006 이 시딩한 3전략은 `default-uptrend`·`default-sideways`·`default-correction` 뿐이다. `core-monthly-factor` 상수는 **어느 마이그레이션에도 시딩되지 않았다.** ④ apply-plan §8.2 가 FK 검증을 하는데 상수가 `strategies` 테이블에 없으면 코어 후보가 매번 exit 1 — ③ 이 못 잡은 회로다.

**④ 마이그레이션 `0017` 에 시딩 조항 추가 (§3.2 참조):**

```sql
-- 3-B. core-monthly-factor 전략 시딩 (③ 소유 상수 · ④ 가 FK 통과 위해 실체를 만든다)
--
-- ⚠️ 4회차 D1 정정 — 0006 CHECK 제약 정합.
-- 실측 (supabase/migrations/0006_strategies_and_settings.sql:48·50):
--     take_profit_1_pct numeric not null check (take_profit_1_pct > 0)
--     trailing_stop_pct numeric not null check (trailing_stop_pct > 0)
-- 3회차 시딩값 0 은 CHECK 위반 → 마이그레이션 실행 즉시 exit → apply-plan §8.2 FK
-- 검증에서 코어 후보 전부 exit 1. 극소 양수 0.01 로 시딩해 CHECK 통과.
-- 코어는 embedded 값 (positions[].stopLoss · takeProfit) 이 우선이라 이 파라미터가
-- 실질 소비되지 않음 — 실체가 있으면 FK 검증 통과가 목적. (b) 안 (0006 CHECK 완화)
-- 반려: 규모 크고 다른 소비자 위험.
--
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('core-monthly-factor', '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
     0,      -- max_positions: ④ 새틀라이트 규약과 무관 · 코어는 별도 상한 (② coreExposureCapKRW)
     0,      -- position_size_pct: ④ 새틀라이트 규약과 무관 · 코어는 별도 예산 (② coreBudgetKRW)
     -8.0,   -- stop_loss_pct: 코어용 넓은 폭 손절 (③ §4.5 예시) · CHECK (<0) 통과
     0.01,   -- take_profit_1_pct: 극소 양수 (CHECK >0 정합 · 실질 미소비 · 4회차 D1)
     null,   -- take_profit_2_pct: null 허용 (0006 스키마)
     0.01,   -- trailing_stop_pct: 극소 양수 (CHECK >0 정합 · 실질 미소비 · 4회차 D1)
     -5.0,   -- max_daily_loss_pct: 새틀라이트와 동일 (포트폴리오 단위 지표) · CHECK (<0) 통과
     true,   -- allow_new_entry
     array['UPTREND', 'SIDEWAYS', 'CORRECTION']  -- 모든 국면 허용 (코어는 국면 필터 축이 다름)
  )
on conflict (strategy_key) do nothing;
```

**주의 (4회차 D1 정정):** `take_profit_1_pct` 와 `trailing_stop_pct` 값은 0006 CHECK (`> 0`) 통과 목적 극소 양수 (`0.01`) 이며 **실질 소비되지 않는다.** 근거:
- 코어 후보는 `evaluateEntry` 호출 대상이 아니다 (팩터 스코어 결과 · 진입 조건 판정 없음).
- 매도 판정은 `positions[].stopLoss` · `positions[].takeProfit` embedded 값을 사용 (③ 이 진입 시점에 심음).
- `strategies['core-monthly-factor']` 조회는 apply-plan §8.2 FK 검증 통과가 목적이다.

`stop_loss_pct = -8.0` 은 ③ 아카이브 §4.5 예시 기반 초기값이고 이 값이 실제 사용되는 자리는 없다 — 만약 향후 소비 경로가 생기면 그 시점에 별도 스펙으로 값을 재검토한다.

**GUI UI 규약 (§10.3 재작성 근거):** `core-monthly-factor` 는 사용자가 편집하지 않는다. GUI 는 새틀라이트 배열 (`settings.<regime>_strategy_keys`) 편집 UI 만 제공하고 코어 지정 UI 는 만들지 않는다. `strategies` 테이블 조회 화면에서 `core-monthly-factor` 는 "③ 소유 · GUI 편집 대상 아님" 라벨과 함께 표시 (편집 불가).

**이 조항이 없으면:**
1. ③ 이 심은 후보의 `strategyKey` 를 ④ 가 우선순위 순서로 재배정할 위험 — 사용자가 코어 전용으로 지정한 전략이 아닌 다른 전략으로 태그돼 SystemDesign §5.2.1 (진입 당시 전략 유지) 이 국면 전환 시 깨진다.
2. ④ 가 상수를 `strategies` 테이블에 시딩하지 않으면 apply-plan §8.2 FK 검증이 코어 후보 전부를 exit 1 — 브리핑 재개일에 계획이 통째로 거부된다 (CLAUDE.md 함정 항목의 "리뷰어 전제가 룰 경로에서만 참" 사례와 동일 구조).

---

## 2. 실측 결과 (착수 전 전제 확인 · CLAUDE.md 함정 항목)

**5회차 착수 시점 재확인 (2026-09-01 · ②·③ 구현·아카이브 완료 상태):**

| 지점 | 실측 결과 (5회차 재확인) | ④ 에 미치는 영향 |
|---|---|---|
| `engine/state.mjs::resolveActiveStrategy` | 단일 `{strategy, key, warning}` 반환 · 국면당 `<regime>_strategy_key` 1개 조회 | **§3 복수화 대상** |
| `engine/daemon.mjs:418~433` `currentRegimeParams` | 이미 `try/catch` 로 `paramsFor` throw 를 잡음 · `paramsFor('DOWNTREND')` = `{ maxPositions: 0, allowNewEntry: false, ... }` 정합 | **B-11·B-12 는 스펙 표현 오류 · 코드는 정합** |
| `engine/daemon.mjs:666` `strategy_key: activeStrategyKey` | **모든 진입 포지션이 tick 시점 활성 전략 1개로 태그** · 코드 주석 (L658~665) 이 "④ 가 전략 시딩과 함께 여는 지점" 임을 명시 | **§7.5 후보 배정 규약 대상 (핵심)** |
| `engine/risk.mjs:318~348` `evaluateEntry` | 6개 게이트 (allowNewEntry · maxPositions · 중복보유 · price 유한 · min/max 창 · mode 트리거) · **전부 전략 무관** · `entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 embedded 값으로 소비 | **X1: `evaluateEntry` 를 배정에 쓰지 않는다 (순환 원인)** · §6.5 시그니처 확장 취소 |
| `scripts/build-plan.mjs::planCandidate` (L196~) | 이미 `strategyKey`·`capitalBucket` 을 인자로 받음 · `capitalBucket` default `'satellite'` · 호가 `floorToTick(손절)` / `ceilToTick(익절)` 사용 (L237~239) · `strategyKey` 필수 필드 검증 (L211~213) | **§7.1 후보 스키마 확장은 완료 · §7.2 는 배정 알고리즘 신설** |
| `scripts/build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩 | 전 후보에 동일값 · **"conviction 순서 정렬" 근거 없음** | **X4: §6.2·§7.2 "입력 순서 = 배정 순서"** |
| `scripts/build-plan.mjs:769` `held = new Set(...)` | 이미 중복보유 검사가 있음 · `evaluateEntry` 의 중복보유 게이트와 이중 | **§7.2 배정 술어에서 포트폴리오 게이트 전체 제외 (build-plan 안에서 이미 잡힘)** |
| `scripts/apply-plan.mjs:80·588·643` `plan.candidates?.length ?? 0` | 이미 옵셔널 가드 패턴 사용 중 | **B-13 은 스펙 표현 오류 · 코드는 정합. §8.3 예시도 이 패턴으로 정정** |
| `scripts/apply-plan.mjs:277` `factor` 축소 | `for c of plan.candidates { c.budgetKRW = floor(c.budgetKRW × factor) }` | **§6.2 검증 순서 (D7) 그대로 유지** |
| `scripts/rollover-lines.mjs:213~215` 코어 선행 가드 | `if (pos.capitalBucket === 'core') return { ...pos, rolloverChanges: ['코어 — 라인 재배치 없음'] }` · **③ §4.5.1 로 이미 코드에 존재** | **§11 (신설): 새틀라이트 쪽만 ④ 소유** |
| `scripts/rollover-lines.mjs:131·239·252` `params = regime.params` | 새틀라이트 재배치가 **국면 파라미터** 로 손절·익절 재계산 · `strategy_key` 조회 0건 (`grep "strategy"` = 0) | **X8: §11 새틀라이트 재배치를 진입 당시 `strategy_key` 원천으로 전환** |
| `scripts/seed-strategies.mjs::STRATEGIES` (L26~69) | 3전략 (`default-uptrend`·`default-sideways`·`default-correction`) 만 시딩 · **`core-monthly-factor` 없음** | **X7: ④ 가 이 상수에 시딩 추가 · §14 배정표 명시** |
| `scripts/seed-strategies.mjs::SETTINGS` (L72~83) | 이미 `core_pct: 0`·`satellite_pct: 0` 포함 (② 구현 완료) · `<regime>_strategy_keys` 배열 필드는 **없음** | **§4.2 fail-safe 승계 대상** |
| ② 자금 구조 (`capitalPlan`·`coreBudgetKRW`·`satelliteBudgetKRW`) | grep 매치 존재 (`engine/mirror/map.mjs`·`engine/daemon.mjs`·`scripts/build-plan.mjs`·`apply-plan.mjs`·`core-monthly.mjs`·`settle-day.mjs`) | **B-7 자동 해소** · §8.3 fail-closed 잠금 가능 (X5) |
| `gui/renderer/src/App.tsx` "운용 원칙 · 전략 관리" 탭 | 이미 존재 · `StrategiesView` 컴포넌트 · GUI 전용 | **§10 이 탭 안에서 확장** |
| `gui/renderer/src/hooks/useStrategies.ts::Mapping` | `<regime>_strategy_key: string` 3개 필드 | **§10.2 shape 확장 대상** |
| `gui/main/strategyFile.ts::validateMapping` | 단일 key 검증 | **§10.4 검증 로직 확장 대상** |
| `engine/notify/kakao.mjs:123` `export async function sendText(...)` | `sendKakao` export 없음 (4회차 D3 정정 유지) | §6.1 `notifyKakaoBlock` wrapper 가 감쌀 대상 |
| `engine/daemon.mjs:175` `notifySafe` 패턴 | `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` | wrapper 도 이 패턴 준수 |

**전제 확증 결과 (5회차):**
- 후보 스키마 (`strategyKey`·`capitalBucket`) 는 이미 존재 · **④ 는 배정 알고리즘 (§7.2) 신설**
- 진입 시점 `strategy_key` 결정 지점은 `daemon.mjs:666` 한 곳 · 이미 tick 활성값을 심고 있음 · **④ 는 후보 배정값 (`c.strategyKey`) 을 심도록 정정**
- `evaluateEntry` 는 **전략 무관 tick 게이트** · 배정에 쓰지 않는다 (X1 순환 해소의 핵심)
- **rollover 새틀라이트 재배치가 국면값을 그대로 씀** — SystemDesign §5.2.1 이 하루 만에 깨진다 (§11 신설로 해소)
- ② 는 이미 코드로 존재 · §8.3 을 fail-closed 로 잠글 수 있는 상태

---

## 3. `settings` 스키마 복수화

### 3.1 신구 대조

**② 승인 시점 (0006 마이그레이션):**
```sql
create table public.settings (
  id                       int primary key check (id = 1),
  uptrend_strategy_key     text not null references strategies(strategy_key),
  sideways_strategy_key    text not null references strategies(strategy_key),
  correction_strategy_key  text not null references strategies(strategy_key),
  updated_at               timestamptz not null default now()
);
```

**④ 후 (신설 컬럼 3벌 × 3국면 = 9벌 + 폐기 유예 3벌):**
```sql
-- 3벌: 활성 전략 배열 (신설)
uptrend_strategy_keys     text[]                              -- 우선순위 순서
sideways_strategy_keys    text[]
correction_strategy_keys  text[]

-- 3벌: 국면 단위 최대 포지션 상한 (신설 · ② §12 이관 · B-3 안전장치)
uptrend_max_positions     int  not null default 5             -- 초기값: 옛 UPTREND 국면값
sideways_max_positions    int  not null default 3
correction_max_positions  int  not null default 2

-- 3벌: 국면 단위 노출 상한 % (신설 · ② §12 이관 · B-3 안전장치)
-- ⚠️ 7회차 Z3 (`money:`) — 타입은 **int** 다 (numeric 아님). ② 선례 `0015:27~28`
--    (`core_pct int not null default 0`) 와 통일하고, §8.3 `intIn(0,100)` · §10.4
--    `Number.isInteger` 와 세 곳이 같은 계약을 말하게 한다. numeric 이면 GUI 가 50.5 를
--    저장 → DB CHECK 통과 → 스냅샷 50.5 → **apply-plan 이 그날 계획 전체를 거부**한다.
uptrend_exposure_pct      int not null default 100            -- 초기값 100 = 예산 전체 허용
sideways_exposure_pct     int not null default 100
correction_exposure_pct   int not null default 100
```

### 3.2 마이그레이션 파일

**신규 파일:** `supabase/migrations/0017_multi_strategy_settings.sql` (12회차 실측 정정 · 신설 완료)

- 실측 (2026-08-30): 최신은 `0014_market_pulse_intraday.sql` 이라 다음 번호가 **`0015`** 였다. **2026-08-31 정정: 스펙 ② 구현이 `0015_capital_structure.sql` 을 점유했다 — ④ 는 `0016` 으로 밀렸다.** **2026-09-02 (12회차) 재정정: ③ 구현이 `0016_monthly_track.sql` 을 점유했다 — ④ 는 `0017` 이다.** 12회차 시점 실측: `supabase/migrations/0017_multi_strategy_settings.sql` **신설 완료** (병행 트랙). 착수 시 `supabase/migrations/` 를 다시 실측하라 — 다른 트랙이 ④ 착수 전에 새 번호를 점유할 수 있다.
- 스키마 버전 (`schema_version`) 은 미러 소비자·프론트 `VITE_APP_MIN_SCHEMA_VERSION` (CLAUDE.md 확정: `6` 유지) 과 독립이며, ⑤ 완료 후 사용자가 UI 개편을 승인할 때 함께 올린다. **④ 는 `schema_version` 을 올리지 않는다** — 배포 안 한 사용자에게 헛배너가 뜨고 STOP 이 잠긴다.

### 3.3 마이그레이션 순서 (기존 데이터 보전)

**§3.1 `not null default` 표기와 이 절 순서의 관계 (5회차 R-5 정정):** §3.1 은 **마이그레이션 완료 후 최종 스키마 shape** · 이 절은 **적용 절차** 다. 절차 1 은 default 없이 add 하고 (기존 행이 이미 있으므로 default 적용 시점을 UPDATE 로 명시적 제어) · 절차 2 가 승계 UPDATE · 절차 3 이 set not null. **적용 후 최종 상태에서 default 는 §3.1 표기값 (5·3·2·100·100·100)** 이 살아 있어야 한다 — 신규 INSERT 경로에서 default 가 없으면 애플리케이션이 값을 명시해야 하는데 그것을 강제할 곳이 없다. 절차 3 이후 절차 4 CHECK 앞에 default 부여를 명시적으로 추가한다.

```sql
-- 1. 신규 컬럼 추가 (nullable · default 없이 시작)
alter table public.settings
  add column if not exists uptrend_strategy_keys     text[],
  add column if not exists sideways_strategy_keys    text[],
  add column if not exists correction_strategy_keys  text[],
  add column if not exists uptrend_max_positions     int,
  add column if not exists sideways_max_positions    int,
  add column if not exists correction_max_positions  int,
  add column if not exists uptrend_exposure_pct      int,
  add column if not exists sideways_exposure_pct     int,
  add column if not exists correction_exposure_pct   int;   -- 7회차 Z3: numeric → int

-- 2. 기존 단일 값을 배열로 승계 (id=1 단일 행 · 무손실)
update public.settings
set
  uptrend_strategy_keys    = coalesce(uptrend_strategy_keys,    array[uptrend_strategy_key]),
  sideways_strategy_keys   = coalesce(sideways_strategy_keys,   array[sideways_strategy_key]),
  correction_strategy_keys = coalesce(correction_strategy_keys, array[correction_strategy_key]),
  uptrend_max_positions    = coalesce(uptrend_max_positions,    5),
  sideways_max_positions   = coalesce(sideways_max_positions,   3),
  correction_max_positions = coalesce(correction_max_positions, 2),
  uptrend_exposure_pct     = coalesce(uptrend_exposure_pct,     100),
  sideways_exposure_pct    = coalesce(sideways_exposure_pct,    100),
  correction_exposure_pct  = coalesce(correction_exposure_pct,  100)
where id = 1;

-- 3. NOT NULL · default 부여 (승계 완료 후 · 5회차 R-5)
--    default 는 신규 INSERT 경로에서 필요 (기존 행은 절차 2 UPDATE 로 이미 채워짐).
--    ⚠️ `strategy_keys` 배열에는 default 를 주지 않는다 — 사용자가 명시적으로 편집해야 하는 필드.
--       배열 default 를 두면 정책 변경이 조용히 감춰진다.
alter table public.settings
  alter column uptrend_strategy_keys    set not null,
  alter column sideways_strategy_keys   set not null,
  alter column correction_strategy_keys set not null,
  alter column uptrend_max_positions    set not null,
  alter column uptrend_max_positions    set default 5,
  alter column sideways_max_positions   set not null,
  alter column sideways_max_positions   set default 3,
  alter column correction_max_positions set not null,
  alter column correction_max_positions set default 2,
  alter column uptrend_exposure_pct     set not null,
  alter column uptrend_exposure_pct     set default 100,
  alter column sideways_exposure_pct    set not null,
  alter column sideways_exposure_pct    set default 100,
  alter column correction_exposure_pct  set not null,
  alter column correction_exposure_pct  set default 100;

-- 4. CHECK: 배열 원소는 최소 1개 · max_positions 는 0 이상 · exposure_pct 는 0~100
--
-- ⚠️ 5회차 X6 (B-14): `array_length('{}', 1)` 는 **NULL** 을 반환하고 CHECK 는 NULL 을 FALSE 로
--    보지 않아 통과시킨다. 4회차까지의 `>= 1` 만으로는 빈 배열이 통과했다. `coalesce(..., 0)`
--    로 NULL 을 0 으로 정규화해 진짜 잠근다. 3벌 전부 동일.
alter table public.settings
  add constraint uptrend_strategy_keys_nonempty
    check (coalesce(array_length(uptrend_strategy_keys, 1), 0) >= 1),
  add constraint sideways_strategy_keys_nonempty
    check (coalesce(array_length(sideways_strategy_keys, 1), 0) >= 1),
  add constraint correction_strategy_keys_nonempty
    check (coalesce(array_length(correction_strategy_keys, 1), 0) >= 1),
  add constraint uptrend_max_positions_nonneg    check (uptrend_max_positions    >= 0),
  add constraint sideways_max_positions_nonneg   check (sideways_max_positions   >= 0),
  add constraint correction_max_positions_nonneg check (correction_max_positions >= 0),
  add constraint uptrend_exposure_pct_range      check (uptrend_exposure_pct     between 0 and 100),
  add constraint sideways_exposure_pct_range     check (sideways_exposure_pct    between 0 and 100),
  add constraint correction_exposure_pct_range   check (correction_exposure_pct  between 0 and 100);

-- 5. 옛 단일 컬럼 폐기 유예 (⑤ 완료 후 별도 마이그레이션에서 drop)
--    §3.4 하위호환 규약 참조.

-- 6. FK 배열 검증 — 배열 원소 각각이 strategies.strategy_key 에 존재하는지
--    PostgreSQL 은 배열 원소 FK 를 기본 지원하지 않으므로 트리거로 강제한다.
create or replace function public.check_strategy_keys_exist() returns trigger
language plpgsql as $$
declare k text;
begin
  foreach k in array new.uptrend_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'uptrend_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.sideways_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'sideways_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  foreach k in array new.correction_strategy_keys loop
    if not exists (select 1 from public.strategies where strategy_key = k) then
      raise exception 'correction_strategy_keys 원소 % 가 strategies 에 없음', k;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists settings_strategy_keys_fk on public.settings;
create trigger settings_strategy_keys_fk
  before insert or update on public.settings
  for each row execute function public.check_strategy_keys_exist();

-- 7. core-monthly-factor 상수 시딩 (§1.5 · 3회차 D5·D6 신설 · 4회차 D1 CHECK 정정)
--    ③ 소유 상수이지만 실체가 있어야 apply-plan §8.2 FK 검증이 코어 후보를 통과시킨다.
--    실측 (2026-08-30): 0006 이 시딩한 3전략에 이 상수 없음 · ④ 가 안 넣으면 코어 편성 전부 exit 1.
--    ⚠️ 4회차 D1: take_profit_1_pct · trailing_stop_pct 는 CHECK (>0) → 극소 양수 0.01
--       (0006:48·50 실측 · 코어는 embedded 값 우선 · 실질 미소비 · §1.5 상세 근거).
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  ('core-monthly-factor', '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)',
     0, 0, -8.0, 0.01, null, 0.01, -5.0, true,
     array['UPTREND', 'SIDEWAYS', 'CORRECTION'])
on conflict (strategy_key) do nothing;

-- schema_version: 이 마이그레이션은 올리지 않는다 (개정 이력 C1 참조 · frontend 헛배너 방지)
notify pgrst, 'reload schema';
```

### 3.4 하위호환 (옛 단일 컬럼)

**폐기 유예.** ⑤ 완료 · 데몬 24시간 실운영 통과까지 다음을 유지한다:

- `uptrend_strategy_key` 3벌 컬럼: **NOT NULL 유지** · 값은 `<regime>_strategy_keys[1]` (첫 번째) 과 항상 일치
- 데몬 · GUI · 웹은 배열 컬럼만 읽는다 (옛 컬럼 참조 코드 전부 제거)
- 배열 편집 시 트리거로 `[1]` 값을 옛 컬럼에 동기화 (하위호환 축)

```sql
-- 배열 → 옛 컬럼 동기화 트리거 (폐기 전까지)
create or replace function public.sync_legacy_strategy_key() returns trigger
language plpgsql as $$
begin
  new.uptrend_strategy_key    := new.uptrend_strategy_keys[1];
  new.sideways_strategy_key   := new.sideways_strategy_keys[1];
  new.correction_strategy_key := new.correction_strategy_keys[1];
  return new;
end $$;

drop trigger if exists settings_sync_legacy on public.settings;
create trigger settings_sync_legacy
  before insert or update on public.settings
  for each row execute function public.sync_legacy_strategy_key();
```

**폐기 시점:** ⑤ 완료 후 별도 마이그레이션 (0016+) 에서:
```sql
alter table public.settings drop column uptrend_strategy_key;
-- ... 3벌 전부 drop
drop function public.sync_legacy_strategy_key();
drop trigger settings_sync_legacy on public.settings;
```

### 3.5 RLS 정책 (변경 없음)

`settings` 테이블은 이미 `authenticated: SELECT` 만 허용 (0006). ④ 는 RLS 를 건드리지 않는다.
- 편집은 여전히 `service_role` (GUI main 프로세스) 만 · 웹은 조회만.

---

## 4. `state/settings.json` 로컬 파일 shape 확장

`engine/state.mjs::loadSettings` 가 읽는 파일. GUI 편집이 저장하고, 데몬이 로드한다.

### 4.1 신구 대조

**② 승인 시점 (실측 `scripts/seed-strategies.mjs:72~83` 반영 · 5회차 R-4 정정):**
```json
{
  "settings": {
    "id": 1,
    "uptrend_strategy_key": "default-uptrend",
    "sideways_strategy_key": "default-sideways",
    "correction_strategy_key": "default-correction",
    "core_pct": 0,
    "satellite_pct": 0,
    "updated_at": "2026-08-30T00:00:00.000Z"
  }
}
```

**⚠️ `core_pct: 0`·`satellite_pct: 0` 이 초깃값 (2026-09-01 실측):** 시딩이 자동으로 자금 배분을 바꾸지 않기 위한 ② 안전장치 · 사용자가 GUI 편집 화면 (④ 소유) 에서 설정한다. 4회차까지 예시에 있던 `40/60` 은 실재하지 않는 값이었다 (R-4 정정).

**④ 후:**
```json
{
  "settings": {
    "id": 1,
    "uptrend_strategy_keys":    ["default-uptrend"],
    "sideways_strategy_keys":   ["default-sideways"],
    "correction_strategy_keys": ["default-correction"],
    "uptrend_max_positions":    5,
    "sideways_max_positions":   3,
    "correction_max_positions": 2,
    "uptrend_exposure_pct":     100,
    "sideways_exposure_pct":    100,
    "correction_exposure_pct":  100,
    "core_pct": 0,
    "satellite_pct": 0,
    "updated_at": "2026-08-30T00:00:00.000Z",
    "_legacy": {
      "uptrend_strategy_key":    "default-uptrend",
      "sideways_strategy_key":   "default-sideways",
      "correction_strategy_key": "default-correction"
    }
  }
}
```

- `_legacy` 는 폐기 유예 기간 동안 하위호환 · ⑤ 완료 후 제거.
- `loadSettings` 는 배열 없으면 옛 단일 값에서 배열 승계 (fail-safe · 부팅 초 파일 이월).

### 4.2 fail-safe 승계 로직

```javascript
// engine/state.mjs::loadSettings 확장
export function loadSettings() {
  const data = readJSON(statePath('settings.json'))
  if (!data?.settings) return null
  const s = data.settings

  // 배열 컬럼이 없으면 옛 단일 값에서 승계 (마이그레이션 미실행 파일 대비)
  if (!Array.isArray(s.uptrend_strategy_keys)) {
    if (typeof s.uptrend_strategy_key === 'string') {
      s.uptrend_strategy_keys = [s.uptrend_strategy_key]
    } else {
      return null // fail-closed
    }
  }
  // sideways / correction 동일 처리

  // ⚠️ **`Number.isInteger` 계약이다** (8회차 W4). `typeof === 'number'` 로만 보면 손편집한
  //    `50.5` 가 통과해 computeCapitalPlan 스냅샷에 실리고 매매에 쓰인다.
  //    **GUI 가 아직 없는 구간에서 `state/settings.json` 은 유일한 편집 경로다** (CLAUDE.md).
  // ⚠️ 10회차 U2 (`money:`) — **부재와 손상을 가른다.** 9회차는 "범위 밖 → 기본값 복귀" 로
  //    적었는데, **기본값이 가장 느슨한 값이다**: `exposure_pct` 기본 100 = **국면 노출 상한
  //    해제** · `max_positions` 기본 5 (사용자가 2 를 의도하고 `2.5` 를 쳤으면 **더 느슨**).
  //    8회차 판에서는 손상값이 그대로 흘러 `apply-plan intIn` 이 **그날 계획을 거부**했다
  //    (시끄러운 실패) — 9회차가 그것을 stderr 한 줄 + 상한 해제로 바꿨다. 되돌린다.
  //
  //    · **필드 부재 (`undefined`/`null`)** → 기본값. 이것이 이 절의 원래 목적이다
  //      (마이그레이션 미실행 파일 승계 · 값이 아예 없으면 옛 국면 기본이 맞다).
  //    · **값이 있는데 정수 아니거나 범위 밖** → **고치지 않는다.** 그대로 흘려보내
  //      `apply-plan` 이 거부하게 둔다 + stderr 경고.
  //      사용자가 값을 넣었다는 것은 **의도가 있다는 뜻**이고, 기본값으로 덮으면
  //      **의도와 다른 값으로 매매가 나간다.** CLAUDE.md 운영규칙 1 과 같은 결 —
  //      **잘못된 설정으로 매매하는 것보다 그날 안 하는 것이 낫다.**
  const intOrKeep = (field, v, dflt, lo, hi) => {
    if (v === undefined || v === null) return dflt          // 부재 → 승계
    if (Number.isInteger(v) && v >= lo && v <= hi) return v  // 정상
    // 손상 — 고치지 않는다. apply-plan 이 거부한다 (fail-closed · 시끄러운 실패).
    process.stderr.write(`⚠️ settings.${field}=${JSON.stringify(v)} 은(는) ${lo}~${hi} 정수가 아니다 — 값을 고치지 않는다 (apply-plan 이 계획을 거부한다 · GUI 에서 수정하라)\n`)
    return v
  }

  // max_positions — 부재면 옛 국면 기본값 (paramsFor) 승계 · 손상이면 그대로
  s.uptrend_max_positions    = intOrKeep('uptrend_max_positions', s.uptrend_max_positions, 5, 0, 100)
  s.sideways_max_positions   = intOrKeep('sideways_max_positions', s.sideways_max_positions, 3, 0, 100)
  s.correction_max_positions = intOrKeep('correction_max_positions', s.correction_max_positions, 2, 0, 100)

  // exposure_pct — 부재면 100 (전액 허용 = 별도 상한 없음 · 현행 동작) · 손상이면 그대로
  s.uptrend_exposure_pct    = intOrKeep('uptrend_exposure_pct', s.uptrend_exposure_pct, 100, 0, 100)
  s.sideways_exposure_pct   = intOrKeep('sideways_exposure_pct', s.sideways_exposure_pct, 100, 0, 100)
  s.correction_exposure_pct = intOrKeep('correction_exposure_pct', s.correction_exposure_pct, 100, 0, 100)

  return s
}
```

**⚠️ 타입 계약은 네 곳이 함께 갖는다 (8회차 W4 · 7회차 Z3 의 네 번째 지점):**

| 지점 | 계약 | 비고 |
|---|---|---|
| DB `0016` 컬럼 | `int` | ② 선례 `0015:27~28` · **방어축이 아니다** — Postgres 는 `50.5` 를 반올림해 **조용히 저장**한다 (8회차 정정) |
| GUI `validateMapping` (§10.4) | `Number.isInteger` | 사용자 입력의 첫 관문 |
| **`loadSettings` (§4.2 · 이 절)** | **부재 → 기본값 승계 · 손상 → 값 유지 + stderr** (10회차 U2 · clamp 금지 · **기본값 복귀도 금지**) | 손편집을 **관측**하는 자리이지 **고치는** 자리가 아니다. 고치면 기본값(가장 느슨한 값)으로 매매가 나간다 |
| `apply-plan` (§8.3·§8.4) | `intIn(0,100)` · `Number.isInteger` | 마지막 게이트 (여기서 걸리면 그날 계획이 통째로 거부된다) |

**⚠️ 11회차 T1 정정 — `build-plan.mjs:655` 에 가드가 필요하다.** 8회차까지 이 자리는 *"`loadSettings` 가 이미 정수로 정규화하므로 추가 가드는 필요 없다"* 였는데, **10회차 U2 로 `loadSettings` 는 더 이상 정규화하지 않는다** (손상값을 그대로 흘린다). 그래서 세 지점이 함께 움직인다:

| 지점 | 11회차 후 동작 |
|---|---|
| `loadSettings` (§4.2) | 부재 → 기본값 승계 · **손상 → 고치지 않고 흘린다** + stderr |
| `build-plan.mjs:655` (§6.3) | **`Number(...) || 0` 세탁 제거** — 손상값을 그대로 넘긴다 (T1-a) |
| `apply-plan` (§8.3·§8.4) | **`intIn` 이 잡는다** — `exposure_pct` 는 이미 있었고 `max_positions` 를 신설 (T1-b) |

**셋 중 하나라도 값을 "고치면" 나머지 둘이 무의미해진다.** 손상값은 **끝까지 손상인 채로 흘러야** 마지막 게이트가 잡는다.

---

## 5. `resolveActiveStrategy` 복수화

### 5.1 신구 시그니처

**⚠️ 10회차 U1 — 첫 인자는 `regimeData` (객체) 다.** 실측 `build-plan.mjs:608` `const regime = regimeData.regime` 이 **문자열**이고, `:618~622` 가 `resolveActiveStrategy` 에 넘기는 것은 **객체** (`regimeData`) 다. 9회차 P9 가 §5.2 머리말·절차 1 만 고치고 **§5.1 시그니처와 §5.2 절차 6 을 놓쳐**, 인자명이 절 안에서 두 뜻으로 갈렸다 — 그대로 구현하면 `regime` 미정의 **ReferenceError** 이고, §5.1 대로 맞추면 절차 1 이 `undefined` 를 봐 **매일 새틀라이트 후보 0건**이 된다 (8회차 W2 와 같은 실패 모드).

**② 승인 시점 (`engine/state.mjs:135`):**
```javascript
resolveActiveStrategy(regimeData, settings, strategies)   // regimeData = { regime, params, ... }
  → { strategy: object|null, key: string|null, warning: string|null }
```

**④ 후:**
```javascript
resolveActiveStrategies(regimeData, settings, strategies)
  → {
      list: Array<{ strategy: object, key: string }>,   // 우선순위 순서 · 배열 순서 유지
      warnings: string[],                                // 배제된 key 마다 이유 1건
      regimeMaxPositions: number,                        // settings.<regime>_max_positions
      regimeExposurePct: number,                         // settings.<regime>_exposure_pct
    }
```

**옛 `resolveActiveStrategy` 는 유지한다** — 폐기 유예 기간 · 하트비트 표시 (§9) · `paramsFor` fallback 경로가 여전히 참조한다. 옛 함수는 신규 함수의 `list[0]` 을 감싼다.

```javascript
// 5회차 R-1 정정: 4회차 P3 (warnings 첫 원소 승계) 되돌림.
//   실측 (2026-09-01 · engine/daemon.mjs) 소비자 3곳 (:419 fallback 분기만 로그 ·
//   :1412 `const { key }` · :1444 `const { strategy, key }`) 이 wrapper 반환에서
//   warning 필드를 destructure 하지 않는다 · 정상 경로 (list.length > 0) 에서
//   승계할 필요 없음. warnings 는 신규 함수 소비자에게만 유효.
//   ⑤ 완료 시 wrapper 자체가 삭제 대상이므로 형태를 단순하게 유지.
export function resolveActiveStrategy(regime, settings, strategies) {
  const r = resolveActiveStrategies(regimeData, settings, strategies)
  if (r.list.length === 0) {
    return { strategy: null, key: null, warning: r.warnings[0] ?? null }
  }
  return {
    strategy: r.list[0].strategy,
    key: r.list[0].key,
    warning: null,  // 5회차 R-1: 정상 경로 승계 없음 (소비자 0건 실측)
  }
}
```

### 5.2 `resolveActiveStrategies` 결정론적 규칙

**입력:** `regimeData`(`state/regime.json` 로드 결과 **객체** — `{ regime, params, ... }`) · `settings`(§4 shape) · `strategies`(strategy_key → strategy)

> **⚠️ 9회차 P9 — 파라미터명을 `regimeData` 로 통일했다.** 8회차까지 §5.2 는 이 인자를 `regime`(객체) 으로, §7.2 는 같은 이름을 `regimeName`(문자열) 으로 썼다 — **같은 이름이 두 뜻을 갖는 상태**였고, 그것이 8회차 W2(`resolveActiveStrategies(regime, ...)` 로 문자열을 넘겨 매일 후보 0건) 의 발단이다. 실측: `build-plan.mjs:608` `const regime = regimeData.regime`(문자열) · `:618~622` 가 `resolveActiveStrategy` 에 넘기는 것은 `regimeData`(객체) · `daemon.mjs:483` · `rollover-lines.mjs:126` 도 객체다.

**출력 순서:** `settings.<regime>_strategy_keys` 배열 순서 그대로 (사용자 GUI 편집 순서 = 우선순위)

**절차:**
1. `regimeData.regime` 이 없거나 `DOWNTREND` 면 → `{ list: [], warnings: [], regimeMaxPositions: 0, regimeExposurePct: 0 }` 반환 (`DOWNTREND` 자연 스킵 · SystemDesign §5.2.1 · CLAUDE.md 운영규칙 3)
2. `settings` 없으면 → `{ list: [], warnings: ['settings 없음'], regimeMaxPositions: 0, regimeExposurePct: 0 }` (fail-closed)
3. `strategies` 없으면 → `{ list: [], warnings: ['strategies 없음'], ... }` (fail-closed)
4. `keys = settings[<regime>_strategy_keys]` (배열)
5. `list = []` · `warnings = []`
6. `keys` 를 순서대로 순회:
   - **`key === 'core-monthly-factor'` 이면** → `warnings.push('새틀라이트 배열에 코어 상수 유입: ${key} 제외')` · **다음 key 로** (4회차 D5 · 이중 방어 축 · §1.5 코어 소유권 위반 방지)
   - `strategies[key]` 존재하지 않으면 → `warnings.push('strategy_key=... 가 strategies 에 없음')` · **다음 key 로**
   - `strategy.active === false` 면 → `warnings.push('strategy_key=... 비활성')` · **다음 key 로**
   - `strategy.allowed_regimes` 에 `regimeData.regime` 미포함이면 → `warnings.push('strategy_key=... 국면 미허용')` · **다음 key 로** (10회차 U1 인자명 통일)
   - 그 외 → `list.push({ strategy, key })`
7. `regimeMaxPositions = settings[<regime>_max_positions]` · `regimeExposurePct = settings[<regime>_exposure_pct]`

**중복 제거:** 같은 `key` 가 두 번 나오면 첫 등장만 유지 (사용자 실수 방어).

**코어 상수 필터 (4회차 D5 · 이중 방어 축):** 절차 6 첫 검사가 `key === 'core-monthly-factor'` 배제다. `validateMapping` (§10.4) 이 GUI 저장 시점에서 이 상수를 거부하지만, 다른 경로 (수동 SQL · 미러 재적용 · 옛 파일 이월) 로 새틀라이트 배열에 유입될 수 있다. 이 필터가 없으면 새틀라이트 후보가 코어 상수 파라미터 (`stop_loss_pct=-8.0`) 로 태그돼 진입 → SystemDesign §5.2.1 (진입 당시 전략 유지) 이 잘못된 방향으로 잠긴다.

### 5.3 배제 후에도 유지되는 불변식

- `list` 가 비면 → `activeStrategyKey = null` · 하트비트 fail-safe · 신규 진입 자연 스킵
- `regimeMaxPositions === 0` 이면 → 신규 진입 0 (fail-closed)
- **⚠️ `regimeExposurePct` 는 별도 산식 대상이다** — `positionSizePct` 합계 상한 아니고 **원금 대비 예산 상한**. §6.2 산식 참조.

---

## 6. `currentRegimeParams` · `evaluateEntry` 시그니처 확장

### 6.1 `currentRegimeParams` 원천 변경 (`engine/daemon.mjs:418`)

**② 승인 시점:** 단일 `regimeParams` 반환 (`resolveActiveStrategy` → `paramsFor` fallback).

**④ 후:** **후보별 `regimeParams` 를 반환하는 것이 아니다** — 후보의 전략별 값은 계획 편성 시점에 embedded 로 확정되고 (§7.2 절차 5), tick 은 그 embedded 값만 소비한다. `currentRegimeParams` 는 **포트폴리오 단위 파라미터** (§6.3) 만 반환하도록 축소:

> **6회차 Y7 정정:** 5회차까지 이 문장은 *"`daemon.mjs` 는 후보 루프에서 `resolveParamsForCandidate(c)` 를 부른다 (§7.4)"* 였다. **§7.4 는 5회차 X10 이 취소한 조항**이라 존재하지 않는 함수를 규범 문장이 가리키고 있었다.

```javascript
function currentRegimeParams(regime) {
  const r = resolveActiveStrategies(regimeData, settings, strategies)
  activeStrategyKey = r.list[0]?.key ?? null  // 하트비트 표시용 첫 번째 (§9)

  // list 가 비면 fallback — settings 로드 실패 · 다전략 판정 실패 · 활성 전략 0 상황.
  // fallback 규약: regimeMaxPositions=0 · regimeExposurePct=0 (fail-closed 정합).
  //   §5.3 · §12 불변식 7 · CLAUDE.md 운영규칙 2 (손절 우선 · 보수적) 정합.
  //   신규 진입 0 이 안전 방향이다. 원인 은폐 방지는 카톡 경보 축이 담당한다.
  if (r.list.length === 0) {
    const cause = r.warnings.length > 0 ? r.warnings.join(' · ') : '활성 전략 없음'
    log(`⚠️ 활성 전략 결정 실패 — ${cause} · fail-closed (신규 진입 0)`)
    notifyKakaoBlock({
      title: '활성 전략 결정 실패',
      cause,
      guide: '`state/settings.json` · `state/strategies.json` 확인 · GUI 전략 관리 탭에서 재설정',
    })  // 카톡 경보 축 (사용자가 원인을 알아야 GUI 로 복구 가능 · fail-closed 은폐 방지)
    const base = paramsFor(regime?.regime ?? 'DOWNTREND')
    return {
      ...base,
      // ★ 7회차 Z6 (4회차 B-12 잔여) — `maxPositions: 0` 을 **명시**한다.
      //   `...base` 는 `paramsFor(실제 국면)` 이라 UPTREND 면 5 를 물려받는다. `risk.mjs:320`
      //   이 읽는 필드는 `maxPositions` 이므로, 이걸 안 덮으면 실제 방어는 `allowNewEntry`
      //   하나뿐이고 아래 "이중 방어" 서술이 거짓이 된다.
      maxPositions:  0,       // fallback: 신규 진입 0 (fail-closed · risk.mjs:320 이 읽는 필드)
      allowNewEntry: false,   // 명시적 차단 (risk.mjs:319 · 첫 게이트)
      // 4회차 P4: `_list` 필드 삭제 — 스펙 안 매치만 있고 코드 소비자 0건 (grep 실측).
      // 7회차 Z5: `regimeMaxPositions`·`regimeExposurePct` 삭제 — tick 소비자 0건 (아래 근거).
    }
  }

  // 포트폴리오 단위 파라미터 (전략 무관)
  return {
    maxPositions:  r.regimeMaxPositions,   // 원천 = settings.<regime>_max_positions (④ 신설)
    // ⚠️ 이 OR 은 **국면 전체 정지** 축이다 (전 전략이 false → 국면 진입 0).
    //    **전략별 정지는 두 곳이 담당한다** (10회차 U3 로 완결):
    //      · §7.2 `strategyEligible` — 계획 편성(장전) 축. 꺼진 전략에 후보를 배정하지 않는다.
    //      · §7.4b 후보 루프 — tick 축. **편성 후에 껐을 때** 그날 진입을 막는다.
    //    이 OR 값만으로는 A(true)·B(false) 조합에서 B 가 막히지 않는다 (8·9회차 리뷰 · `order:`).
    //    세 층은 역할이 다르므로 전부 남긴다.
    allowNewEntry: r.list.some((x) => x.strategy.allow_new_entry), // 하나라도 true 면 true
    // 4회차 P4: `_list` 삭제 · 7회차 Z5: `regimeMaxPositions`·`regimeExposurePct` 삭제.
    // 8회차: `maxDailyLossPct` 도 삭제 — tick 소비자 0건 (`risk.mjs` 는 `:319 allowNewEntry`·
    //   `:320 maxPositions` 둘만 읽는다) 이고, Z2 로 일일손실 원천이 `daemon.mjs:1445` 로
    //   확정된 이상 여기 두면 **두 벌**이 된다. 이 중복이 §6.4 ↔ §12-11 ↔ §14 3중 상충의
    //   원인이었다 (7회차 리뷰 권고). `strictestOf` 의 유일한 호출 지점은 `:1445` 이다.
  }
}
```

**`paramsFor()` 반환 shape (실측):** `{ maxPositions, positionSizePct, stopLossPct, takeProfit1Pct, takeProfit2Pct, maxDailyLossPct, allowNewEntry, trailingStopPct }` (`scripts/decide-regime.mjs::REGIME_TABLE` 실측).

**⚠️ 7회차 Z5 — `regimeMaxPositions`·`regimeExposurePct` 주입을 취소한다.** 6회차까지 이 자리에 있던 정당화 (*"주입 없이 반환하면 `build-plan` 이 `undefined / 100 === NaN` 을 만나 후보 편성이 통째로 fail 한다"*) 는 **사실이 아니었다:**

| 검증 | 실측 (2026-09-02) |
|---|---|
| tick 소비자 | `grep -rn "regimeExposurePct" engine/ scripts/` → **매치 0건** |
| `evaluateEntry` 가 읽는 필드 | `risk.mjs:319` `allowNewEntry` · `:320` `maxPositions` — **둘뿐** |
| build-plan 이 이 객체를 보는가 | **아니다.** `currentRegimeParams` 는 `daemon.mjs:418` **내부 함수 (미export)** 이고, build-plan 은 `regime.params` (`:609`) 와 `settings` (`:617`) 를 직접 읽는다 |

노출 상한의 실효 축은 §6.2 Y4 대로 `computeCapitalPlan` → `allocateCandidates` → `apply-plan` 이 이미 소유한다. 소비자 없는 필드를 fail-closed 라는 이름으로 남기면 **4회차 B-12 와 같은 거짓 보증**이 된다. ⑤ 가 이 필드의 tick 소비자를 만들 때 그 회차에서 함께 넣는다 (개정 규율).

**카톡 경보 축 (D1 반영 · 4회차 D3 함수명 정정):** `notifyKakaoBlock` 은 신규 헬퍼가 아니다 — `engine/notify/kakao.mjs::sendText` 를 감싸는 이번 스펙 신설 wrapper (경보 severity 라벨링 목적). 실측 (`engine/notify/kakao.mjs:123`): 실제 export 는 `sendText` 만 존재 (3회차 스펙 `sendKakao` 오기 정정). 데몬 실측 (`engine/daemon.mjs:175`): `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` — `notifyKakaoBlock` 도 이 `notifySafe` 패턴을 따라 catch 를 붙여 매매 경로를 막지 않는다. 부팅 초 `settings.json` 파일 부재 상태에서 fallback 이 뜨는 정상 시나리오도 있으므로 하루 1회 (`state/notif-strategy-fallback-<date>.json` 마커) 로 rate limit. 하루 첫 발화만 카톡 · 이후는 로그만.

**`allowNewEntry=false` 이중 방어 (4회차 P1 · 7회차 Z6 로 실효화):** 실측 `engine/risk.mjs` — `evaluateEntry` 정의 **L318** · `!allowNewEntry` 검사 **L319** · `positionsCount >= regimeParams.maxPositions` 검사 **L320**.

**6회차까지 이 "이중 방어" 는 거짓이었다.** fallback 이 심던 것은 `regimeMaxPositions: 0` 인데 `:320` 이 읽는 필드는 **`maxPositions`** 이고, 그 값은 `...base` (= `paramsFor(실제 국면)`) 에서 UPTREND=5 를 그대로 물려받았다 — 실제 방어는 `allowNewEntry: false` **하나뿐**이었다 (4회차 B-12 가 정확히 이 지적이었고 5회차가 "코드 정합" 으로 닫았으나 스펙 fallback shape 은 고쳐지지 않았다). 7회차는 **`maxPositions: 0` 을 명시**한다. 이제 두 축이 서로 다른 이유로 잡히므로, 정상 경로에서 상한을 실수로 0 으로 심은 경우와 진짜 fallback 을 구분할 수 있다.

### 6.2 `regimeExposurePct` 산식 (신설 · B-3 안전장치)

**목적:** 국면 총 노출을 원금 대비 % 로 제한 · 전략 수에 비례한 노출 증가 차단.

**적용 지점:** `build-plan.mjs` 후보 편성 단계 · 계획 확정 전.

**`baseEquityKRW` 원천 — ② 잠금 필드에 build-plan 이 심는다 · 세 원천 확산 해소 (D2·D3):**

**실측 (2026-08-30 · 3회차 개정 착수 전):**
| 지점 | 실측 결과 |
|---|---|
| `scripts/build-plan.mjs:371` | `const baseEquityKRW = orderableCash + holdingsValue` (지역변수) |
| `scripts/build-plan.mjs:447~458` | 계획 파일에 저장 **안 됨** (`cashKRW: orderableCash` 만 저장) |
| `scripts/apply-plan.mjs` | `baseEquityKRW` 참조 **0건** (grep 매치 없음) |
| `engine/daemon.mjs:1305~1336` `establishBaseEquity` | 기동 시 1회 · `orderableCash + Σ(avgPrice × qty)` 계산 · `state/daily-risk-YYYY-MM-DD.json` 에 저장 |
| ② 아카이브 `WORK-2026-08-26-strategy-engine-02-capital-structure.md:354` | `plan.capitalPlan.baseEquityKRW` 필드 잠금 (문서로만 · 실구현 없음) |
| ② 아카이브 §152 | 산식 `baseEquityKRW = orderableCash + Σ(보유 qty × 보유 avgPrice)` 명시 (`daemon.mjs::establishBaseEquity` 와 동일) |

**결론 — 원천 하나로 통일:** 계산 로직은 이미 두 곳 (`build-plan.mjs:371` · `daemon.mjs:1305~1336`) 에 있고 산식이 정확히 같다 · 사라진 것은 계획 파일 저장 뿐. **④ 는 계산 로직을 신설하지 않고**, `build-plan.mjs` 지역변수를 **② 가 잠근 `plan.capitalPlan.baseEquityKRW` 필드에 심어서 저장한다**. 데몬은 기동 시 `establishBaseEquity` 로 별개 계산 (이월 재기동 대비 · 원천 정합은 시각적으로 확인 가능).

**⚠️ 6회차 Y6 — 이 조항은 이행 완료됐다. ④ 는 심지 않는다.** ② 구현이 실측으로 이미 심고 있다:

| 지점 | 실측 (2026-09-02 grep) |
|---|---|
| `scripts/build-plan.mjs:639` | `const baseEquityKRW = orderableCash + holdingsValue` |
| `scripts/build-plan.mjs:649~658` | `computeCapitalPlan({ baseEquityKRW, ... })` 호출 |
| `scripts/build-plan.mjs:488` | 반환 객체 첫 필드가 `baseEquityKRW` — 계획 파일에 그대로 저장된다 |
| `scripts/apply-plan.mjs:280~285` | 부재·비양수면 `push` 후 **`return`** (fail-closed · *"이후 산식이 전부 기준자산을 분모로 쓴다"*) |

**④ 의 잔여 작업: 없음.** §12 불변식 10 (필드 부재 → exit 1) 은 **검증 축**이라 그대로 유지하되, 그 이행 주체는 ② 구현 (`apply-plan.mjs:280~285`) 이다 — ④ 가 다시 쓰지 않는다. 위 실측표는 3회차 D2·D3 이 세운 "원천 하나" 결론이 코드로 실현됐음을 확인해 준다.

**apply-plan.mjs 검증 축 — 6회차 Y3: ④ 신설분 없음.** ② 구현의 `validateCapitalPlan` (`apply-plan.mjs:273~380`) 이 필드 필수·산술 정합·부등식을 전부 fail-closed 로 잠갔다. 라인별 지목과 ④ 가 손대는 단 한 곳 (`unsetFallback` 분기) 은 §8.3.

**세 원천 시각 정합 (관측 축 · 4회차 P2 카톡 하루 1회 승격):** 데몬 기동 시 `establishBaseEquity` 가 계산한 값과 계획 파일의 `capitalPlan.baseEquityKRW` 가 5% 이상 벌어지면:
- **로그 경고** (`⚠️ baseEquityKRW 괴리 감지 · 계획 <A>KRW · 데몬 계산 <B>KRW · 괴리율 <X>%`)
- **카톡 경보 하루 1회** (`notifyKakaoBlock` · 마커 `state/notif-base-equity-diverge-<date>.json`)
- **exit 하지 않음** — 데몬 기동 시각과 build-plan 실행 시각이 다르면 이월 보유·현금 변동으로 5% 이내 자연 괴리는 흔하다.

**5% 임계·카톡 승격 근거 (4회차 P2 반영):** 3회차는 로그만이라 사용자 도달 축이 없었다 (관측 후 대응 불가). build-plan 계산 오류를 데몬 기동 시 catch 할 유일한 축이라 카톡으로 승격 — 하루 1회 rate limit 은 fallback 경보와 동일 패턴. 5% 임계는 자연 괴리를 걸러내는 첫 값이며, 관측 후 데이터로 조정 대상. (a) 안 (관측 축 삭제) 반려: 세 원천 확산 감지 경로가 남지 않음.

**② 소유권과의 조율 (D3 · 6회차 Y6 로 종결):** ② 아카이브 §354 가 `plan.capitalPlan.baseEquityKRW` 를 잠갔고, **② 구현이 그 잠금을 스스로 이행했다** (`build-plan.mjs:488`). 3·4·5회차가 "④ 가 실구현을 담당한다" 로 적어 둔 것은 ② 미구현 시점의 판단이었고, 지금은 **④ 의 작업이 아니다.** 2회차 스펙이 탑레벨 `plan.baseEquityKRW` 로 신설한 것은 명명 충돌이라 정정 (그 표현은 개정 이력·부정문에만 남는다).

**산식:**
```
regimeExposureCap        = plan.capitalPlan.baseEquityKRW × (regimeExposurePct / 100)
sum(새틀라이트 candidates[].budgetKRW) ≤ regimeSatelliteCapKRW = min(satelliteBudgetKRW, regimeExposureCap)
```
코어 몫은 이 상한 밖이다 — 코어는 `coreNewEntryCapKRW` (③ §7.3.1) 가 따로 자른다. B-3 이 막으려는 것은 **전략 수에 비례한 새틀라이트 노출 증가**이므로 축이 맞다.

**실현 지점 (6회차 Y4 · ⚠️ apply-plan 신설이 아니다):**

실측 `scripts/build-plan.mjs:478~479` (주석 `:478` · 코드 `:479` · 8회차 라인 정정):
```javascript
// ④ 이전: 국면 노출 상한 컬럼이 없으므로 새틀라이트 몫 그대로가 상한이다(§3.4).
const regimeSatelliteCapKRW = satelliteBudgetKRW
```
**② 가 ④ 를 위해 이 자리를 비워 뒀다.** ④ 가 바꾸는 것은 이 한 줄과 `computeCapitalPlan` 인자 하나다:

```javascript
// scripts/build-plan.mjs::computeCapitalPlan — ④ 가 인자 `regimeExposurePct` 를 더한다
const regimeExposureCapKRW  = Math.floor((baseEquityKRW * regimeExposurePct) / 100)
const regimeSatelliteCapKRW = Math.min(satelliteBudgetKRW, regimeExposureCapKRW)
//   ↑ 미설정 모드 분기가 따로 필요 없다 — 그 모드는 `satelliteBudgetKRW === baseEquityKRW` 라
//     같은 식이 `min(base, cap)` 으로 자연히 떨어진다 (⚠️ 단 apply-plan 등호 검사는 함께
//     고쳐야 한다 — §8.3 (1) · 6회차 Y5).
//
// 반환 객체에 `regimeExposurePct` 를 **스냅샷**한다 (② 의 `regimeMaxPositions` 와 같은 규약 ·
// `:495~497` 주석 "계획 파일에는 편성 시점의 근거를 스냅샷해 둔다"). apply-plan 은 이 스냅샷으로
// 산술 정합만 재계산한다 — 라이브 `settings` 를 다시 읽지 않는다 (세 원천 확산 회피 · 3회차 D2).
```
**`regimeExposurePct` 원천:** `settings.<regime>_exposure_pct` (§3 · GUI 편집값). **부재 시 `100`** — 미설정이 매매 정책을 바꾸지 않는다는 ② §6.1 규약과 같은 방향이다 (`100` 이면 `min` 이 `satelliteBudgetKRW` 로 떨어져 현행 동작 그대로).

**그 다음은 이미 있는 코드가 집행한다 (④ 가 새로 쓰지 않는다):**
- `build-plan.mjs:518~549` `allocateCandidates` — `satLeft` 잔액으로 후보 제외 (§6.2 초과 처리 절차 1~3 원문)
- `apply-plan.mjs:459~460` — `satSum > cp.regimeSatelliteCapKRW + KRW_TOL` → 계획 거부
- `apply-plan.mjs:357~359` — `regimeSatelliteCapKRW > satelliteBudgetKRW` 상한 정합 (`min` 이라 항상 성립)

**초과 처리 (② §5-A 옵션 A 경계와 정합 · 6회차 Y2 정정):**
1. **입력 순서 그대로 — 재정렬하지 않는다** (§7.2 X4 와 같은 규약). 실측 `build-plan.mjs:768` 주석 *"입력 순서를 우선순위로 본다 — 재정렬하지 않는다"* · `:291` `conviction: 'MEDIUM'` 하드코딩이라 `conviction` 은 정렬 키가 될 수 없다. **5회차까지의 "conviction 순서로 정렬" 은 폐기한다** (5회차 C2 — §7.2 X4 와 정면 상충이었다).
2. 누적 `budgetKRW` 가 `regimeExposureCap` 을 초과하는 후보부터 **제외** (비례 축소가 아니라 후보 제외 · R:R 파괴 방지)
3. 로그 (실측 문자열 그대로): `<ticker> 새틀라이트 예산 잔액 <A>원 < 요구 <B>원 — 후보 제외(축소하지 않는다)`

**⚠️ 이 절차는 신설이 아니다 (6회차 Y4).** 실측 `build-plan.mjs:518~549` `allocateCandidates` 가 절차 1~3 을 **이미 그대로** 구현하고 있다 — 입력 순서 순회 · `need > left` 면 후보 통째 제외 · 위 로그 원문. ④ 가 하는 일은 이 함수에 넘기는 `regimeSatelliteCapKRW` **값의 산식을 바꾸는 것** 하나다 (아래 "실현 지점").

**apply-plan 검증 (§8.3) — 6회차 Y4 정정:** 신설하지 않는다. 위 산식으로 심긴 `regimeSatelliteCapKRW` 를 실측 `apply-plan.mjs:459~460` 이 이미 검증한다 (`새틀라이트 예산 합계(<A>)가 새틀라이트 상한(<B>)을 넘음` → exit 1). ④ 가 §8.3 에 더하는 것은 **스냅샷 필드 `regimeExposurePct` 의 산술 정합 검증 한 줄** 뿐이다.

**검증 순서 (D7 반영 · 6회차 확인):** 이 검증은 `factor` 축소 (실측 `apply-plan.mjs:672` `for (const c of plan.candidates) c.budgetKRW = Math.floor(c.budgetKRW * factor)`) **이전** 에 수행한다. 실측상 `validateCapitalPlan`·`validateCandidateBudgets` 는 이미 축소 지점보다 앞에서 돈다 — ④ 가 순서를 바꿀 일이 없다. 근거:
- 축소는 주문가능현금 부족 상황에서 예산 비례 축소 (`c.budgetKRW = floor(c.budgetKRW × factor)`) 이므로, 축소 후 합계는 항상 축소 전 합계 이하다.
- 원 계획이 상한 안이어야 사용자 의도의 계획 자체가 검증된다. 축소 후 검사만 하면 "축소 덕에 통과한 것" 을 못 잡는다.
- 축소 후 상한 초과는 산술적으로 발생 불가 (`factor ≤ 1`) — 재검증 불필요.

### 6.3 `regimeMaxPositions` 합산 규칙 (② §12 이관 · B-3 안전장치)

**② 승인 시점:** `regimeParams.maxPositions` 원천 = `paramsFor(regime)` (코드 상수).
**④ 후:** 원천 = `settings.<regime>_max_positions` (사용자 GUI 편집값).

**⚠️ 두 상한은 축이 다르다 (10회차 Q8 · 9회차 리뷰 권고 8 답변):**

| 상한 | 축 | 원천 (④ 후) |
|---|---|---|
| **전략 정원** (`strategies[k].max_positions`) | **그날 편성** — 전략별 몫을 나눈다 (§7.2 정원 소진) | 전략 필드 |
| **국면 상한** (`regimeParams.maxPositions`) | **포트폴리오 동시보유** — `risk.mjs:320` 이 매 tick 본다 | `settings.<regime>_max_positions` |

**의도된 분리다.** 다전략에서 `risk.mjs:320` 의 원천을 전략값으로 두면 **어느 전략 값을 쓸지 정의 불가**다 (후보마다 다르다). 부수 효과를 명시해 둔다 — **이월 보유가 있는 날 실효 동시보유 상한이 현행보다 느슨해질 수 있다**: 전략 정원 2 · 국면 상한 5 · 전일 보유 3 → 오늘 2건 추가 진입 가능 (현행은 전략값 2 가 상한이라 차단). **출하 기본값은 `5 = 5` 라 즉시 영향이 없고**, 사용자가 국면 상한을 전략 정원보다 크게 잡는 순간이 차이가 나는 시점이다. 그 조합은 §7.2 실효 부등식 경고가 이미 화면·로그로 알린다.

**적용:**
- `risk.mjs:320` `if (portfolio.positionsCount >= regimeParams.maxPositions) return null` — 그대로 (매 tick 게이트 · 원천만 교체)
- `build-plan.mjs` 후보 편성 시: `plan.candidates.length ≤ regimeMaxPositions` (초과 시 우선순위 하위 후보 제외)

**실현 지점 (6회차 Y4 · ⚠️ 신설 아님):** ② 가 여기도 자리를 비워 뒀다. 실측 `build-plan.mjs:495~497` 주석:
> *"② 마감 시점의 원천은 현행 `regimeParams.maxPositions`(단수 전략 시대 값)다. **④ 가 `settings.<regime>_max_positions` 로 원천을 바꾼다.** 계획 파일에는 편성 시점의 근거를 스냅샷해 둔다 — 데몬은 매 tick 원천을 다시 본다(§4.3 규약)."*

④ 가 바꾸는 것은 `computeCapitalPlan` 호출 인자 한 줄이다:
```javascript
// scripts/build-plan.mjs:655 — ④ 개정
// ⚠️ 11회차 T1 (`money:`) — `Number(...) || 0` **세탁을 쓰지 않는다.**
//    실측 `:655` 의 `Number(v) || 0` 은 문자열 `"150"` 을 150 으로, 범위 밖 150 을 그대로
//    통과시킨다. §4.2 U2 가 손상값을 **고치지 않고 흘리기로** 한 이상, 여기서 숫자로
//    만들면 그 결정이 무력화되고 `apply-plan` 이 잡을 기회를 잃는다.
//    손상값은 **그대로 넘기고** §8.4 의 `intIn` 이 계획을 거부하게 둔다.
regimeMaxPositions: settings?.[`${regime.toLowerCase()}_max_positions`] ?? params.maxPositions,
```
`computeCapitalPlan` 은 실측 `:499` `Number.isFinite(regimeMaxPositions) ? regimeMaxPositions : 0` 으로 **비수치를 0 으로 접는다** — 0 은 "진입 없음" 이라 안전 방향이고, 유한한 손상값(150)은 그대로 스냅샷에 실려 §8.4 가 잡는다.
집행은 이미 있는 두 곳이 한다 — `allocateCandidates:524~527` (`accepted.length >= maxN` 이면 후보 제외 · 로그 `국면 포지션 상한 <N>건 초과 (우선순위 하위)`) · `apply-plan.mjs:370~373` (`plan.candidates.length > cp.regimeMaxPositions` → 계획 거부).

**⚠️ 12회차 T2 (`bug:`) — 손상 케이스가 두 축으로 갈리고, 두 층이 각각 잡는다.** 11회차 T1 이 신설한 "세 지점 chain" 은 정합인데, `computeCapitalPlan:499` 의 `Number.isFinite` 분기 때문에 **수치 손상과 비수치 손상이 다른 게이트에서 잡힌다.** 이것을 표로 못박아 다음 회차가 뒤집지 못하게 한다:

| 손상 유형 | 예시 | `loadSettings` (§4.2) | `build-plan:655` (§6.3) | `computeCapitalPlan:499` | 스냅샷 값 | `apply-plan:321` (§8.4) | `risk.mjs:320` | 종결 |
|---|---|---|---|---|---|---|---|---|
| **수치 · 범위 밖** | `150` · `"150"` · `150.5` | 흘림 + stderr | 세탁 없이 흘림 (문자열 `"150"` 은 `Number("150") = 150` finite) | `Number.isFinite(150) → 150` | `regimeMaxPositions: 150` | **`intIn(0,100)` exit 1** | 도달 안 함 | **계획 거부** |
| **비수치** | `"abc"` · `null` · `{}` | 흘림 + stderr | 세탁 없이 흘림 (`Number("abc") = NaN`) | `Number.isFinite(NaN) → 0` | `regimeMaxPositions: 0` | `intIn(0,100)` 0 통과 · **exit 0** | **상한 0 = 진입 없음** | **안전 방향** |
| **부재** | `undefined` · `null` (필드 없음) | 기본값 승계 (5·3·2) | `?? params.maxPositions` fallback | `Number.isFinite(5) → 5` | 정상값 | 통과 | 정상 상한 | **정상 진입** (§4.2 목적) |

**두 층 방어의 근거:** ⓐ `Number.isFinite` 접기는 이미 있는 실측 코드 (`build-plan.mjs:499`) 로 손대지 않는다. ⓑ **비수치를 fail-closed (`throw`) 로 강제하면** ⑧ 11회차가 확정한 "T1 은 세 지점 chain 이다" 를 뒤집는다 (네 지점이 됨) — `build-plan.mjs:499` 를 추가로 손대야 하고, 다른 필드의 `Number.isFinite` 접기도 전수 grep 정정 대상이 된다. ⓒ 실제로 방어가 여러 층에 나뉘는 것이 정상 — CLAUDE.md 운영규칙 1 (*"조회 실패 시 추측으로 메우지 말고 제외하거나 사용자에게 알린다"*) 과 같은 결이다. 잘못된 설정으로 매매하는 대신 그날 안 하는 게 낫다.

**§15.1 G-N25b (수치 케이스) · G-N25c (비수치 케이스 · 12회차 신설) 가 이 표를 잠근다.**

**전략별 `max_positions` 는 어떻게 되는가?** 개별 전략의 `max_positions` 는 **그 전략의 정원**이다 (7회차 Z1 로 "참고값" → 실효값). 산식:
```
전략 j 에 배정된 후보 수 ≤ strategies[key_j].max_positions   ← §7.2 절차 4 (불변식 3b)
국면 총 후보 수          ≤ regimeMaxPositions                 ← allocateCandidates:524~527
```

> **8회차 표현 정정 (7회차 리뷰 권고).** 7회차는 안쪽을 `min(전략 j 의 후보 수, max_positions)` 로 적었으나, **술어가 후보 무관이라 "전략 j 의 후보 수" 라는 값이 존재하지 않는다** (모든 후보가 모든 적격 전략의 후보다). 그리디 분할이 실제로 보장하는 것은 **부등식** 이다 — 불변식 3b 가 정확한 표현이다.

**⚠️ 실현 지점 (7회차 Z1 · 6회차 리뷰 차단 3):** 6회차까지 이 산식은 **스펙에만 있고 집행하는 코드가 없었다** — §7.2 절차 4 는 전략별 카운트를 세지 않고 첫 적격 전략에서 `break` 했고, §14 배정표에도 이 산식을 집행할 행이 없었다. 두 `min` 의 소유자를 못박는다:

| 산식 | 집행 지점 | 상태 |
|---|---|---|
| 안쪽 `min` (전략별 정원) | **§7.2 절차 4 `assignByPriority` 의 `left` Map** | ④ 신설 (7회차 Z1) |
| 바깥 `min` (국면 총합) | 실측 `build-plan.mjs:524~527` (`accepted.length >= maxN` → 후보 제외) | **이미 있음** — ④ 는 `regimeMaxPositions` 값의 원천만 교체 (Y4) |

**로그:** 전략별 정원 소진은 §7.2 절차 4 의 `skipped` 문자열 (`<ticker> 활성 전략 <N>개 정원 소진/미적격 — 배정 실패`) · 국면 총합 초과는 실측 `allocateCandidates` 문자열 (`<ticker> 국면 포지션 상한 <N>건 초과 (우선순위 하위)`) 이 각각 남긴다. 새 로그 형식을 만들지 않는다.

### 6.4 `maxDailyLossPct` — 가장 엄격한 값 채택 (전략 수와 무관)

포트폴리오 단위 지표 · 다전략에서 하나의 값만 유효.

**호출 지점은 `engine/daemon.mjs:1445` **한 곳**이다** (8회차 정정 — 7회차는 §6.1 정상 경로에도 `strictestOf` 를 남겨 §6.4·§12 불변식 11·§14 가 서로 다른 말을 했다. §6.1 쪽을 삭제해 한 곳으로 모았다).

**⚠️ 실현 지점 (7회차 Z2 · 6회차 리뷰 차단 4):** 6회차까지 `strictestOf` 는 **소비자가 0건**이었다. 실측 (2026-09-02):

| 지점 | 실측 |
|---|---|
| `engine/daemon.mjs:1445` | `const { strategy, key } = resolveActiveStrategy(regimeRaw, settings, strategies)` — **단수 wrapper** |
| `engine/daemon.mjs:1447` | `strategyLossPct = strategy.max_daily_loss_pct` (전략 **하나**의 값) |
| `engine/daemon.mjs:1460` | `const limit = resolveDailyLossLimit(ENV_MAX_DAILY_LOSS_PCT, strategyLossPct)` |
| `grep -n "regimeParams\." engine/risk.mjs` | `:319 allowNewEntry` · `:320 maxPositions` — **`maxDailyLossPct` 소비 없음** |

즉 일일손실 한도의 원천은 `currentRegimeParams` 가 아니라 **`daemon.mjs:1445` 의 단수 wrapper** 다. 다전략에서 이 값이 `list[0]` 것이 되면 "가장 엄격한 값 채택" 규약이 성립하지 않는다 — 느슨한 전략을 배열 첫 자리에 두면 **엄격한 전략의 일일손실 한도가 통째로 무시된다.**

**④ 개정:** `daemon.mjs:1445` 를 `resolveActiveStrategies` (복수) 로 바꾸고 `strategyLossPct = strictestOf(r.list, 'max_daily_loss_pct')` 로 심는다. `list` 가 비면 기존 `paramsFor(regime)` fallback 경로 (`:1449~1458`) 그대로 — **fallback 을 건드리지 않는다** (§12 불변식 11: `strictestOf` 는 `list.length > 0` 이 보장된 지점에서만 호출된다). §14 배정표 신규 행.
**⚠️ 8회차 W1 (`money:`) — 2회차부터 7회차까지 이 함수가 `Math.min` 이었다. 부호가 뒤집혀 있었다.**

`max_daily_loss_pct` 는 **음수**다. `min(-5, -3) = -5` 는 "5% 빠질 때까지 청산하지 않는다" 는 뜻이라 **가장 느슨한 쪽**이다. 엄격한 쪽은 **0 에 가까운 `-3`** 이고 그것은 `Math.max` 다.

**실측이 이미 정답을 갖고 있었다** (`engine/risk.mjs`):

| 라인 | 원문 |
|---|---|
| `:240` | *"당일 손실 한도를 확정한다. 원천이 둘이라 **더 엄격한(0에 가까운) 쪽**을 쓴다."* |
| `:247` | *"둘 다 음수이므로 **`Math.max` 가 엄격한 쪽이다**."* |
| `:275~279` | `// 둘 다 유효 — 엄격한(0에 가까운) 쪽` / `return regimePct > envPct ? {regime} : {env}` — **`max` 다** |

**그대로 구현했으면:** `[-5, -3]` 전략 조합에서 한도가 `-5` 로 잡혀 **엄격한 전략의 -3% 한도가 무시되고, 계좌가 2%p 더 빠진 뒤에야 일일손실 청산이 뜬다.** `resolveDailyLossLimit` 이 env 쪽으로 다시 조여 줄 수는 있으나 그것은 운영자 하드 상한이지 전략 조임이 아니다 — 국면별 조임이 죽는 것이 정확히 `risk.mjs:245~247` 이 *"이 결함이 실재했다 — DOWNTREND에서 -2%를 의도했는데 -5%로 동작했다"* 로 기록한 사고다.

**드러난 경로:** 7회차가 신설한 G-N22 의 성공조건 (`-3`) 이 이 코드블록 (`min` → `-5`) 과 정면 상충했다. **테스트를 먼저 쓴 것이 오류를 잡았다.**

**⚠️ 재발 방지 — 유지 확인 항목을 빈칸으로 넘기지 않는다.** 리뷰어가 §16 "유지 확인" 에 *"`Math.min` 이 음수 값의 최솟값을 취하는데 (-5 vs -3 → -5), 이것이 '가장 엄격' 인가?"* 를 **2회차부터 적어 뒀고 아무도 답하지 않았다.** 6회 동안 살아남은 `money:` 결함이다.

```javascript
// ⚠️ **음수 필드 전용이다** (9회차 · 8회차 리뷰 권고). 범용 시그니처지만 부호 규약은
//    `max_daily_loss_pct` 같은 **음수** 필드에서만 성립한다 — 양수 필드
//    (`take_profit_1_pct`·`max_positions`·`position_size_pct`) 에 그대로 쓰면
//    `Math.max` 가 **가장 느슨한 쪽**을 고른다. 다른 필드에 쓰려면 그 필드의 부호를
//    먼저 정하고 별도 헬퍼를 만든다.
function strictestOf(list, field) {
  // ⚠️ max_daily_loss_pct 는 **음수**다. 0 에 가까울수록 엄격하므로 `Math.max` 다.
  //    (`risk.mjs:247` · `:275~279` 와 같은 규약 — 두 곳이 갈라지면 한쪽만 고쳐진다.)
  return Math.max(...list.map((x) => x.strategy[field]))
}
```

**경로 불변식 (C6 · 9회차 V1 재작성):** `strictestOf` 는 **`list.length > 0` 이 보장된 지점에서만** 호출된다. **호출 지점은 `engine/daemon.mjs:1445` 한 곳뿐이다** — `if (!regimeStale && regimeRaw?.regime)` 안에서 `resolveActiveStrategies(...).list` 를 받고, `list` 가 비면 기존 `paramsFor(regimeRaw.regime)` fallback (`:1449~1458`) 으로 떨어져 `strictestOf` 는 호출되지 않는다.

> **⚠️ 9회차 V1 정정 — 8회차까지 이 문단은 취소된 §6.1 정상 경로를 호출 지점으로 지목하고 `Math.min()`·`+Infinity` 서술을 그대로 갖고 있었다.** 같은 절 위쪽 · §12 불변식 11 · §14 는 이미 `:1445` 이라 **§6.4 내부가 자기모순**이었고, 이대로 구현하면 `strictestOf` 가 `currentRegimeParams` 로 되돌아가 **W1(부호)·Z2(복수화) 가 통째로 재발한다.**

**⚠️ 빈 배열의 실패 방향이 `Math.max` 로 바뀌면서 뒤집혔다 (9회차 신설 근거):**

| 구현 | 빈 배열 반환 | 결과 |
|---|---|---|
| ~~`Math.min()`~~ (8회차 이전) | `+Infinity` | 한도가 양수 → **즉시 청산** (시끄러운 실패) |
| **`Math.max()`** (8회차~) | **`-Infinity`** | 한도가 -∞ → **일일손실 청산이 영구 미발동** (조용한 실패) |

**방어는 실측에 이미 있다** — `engine/risk.mjs:235~237` `isSaneLossPct(v)` = `Number.isFinite(v) && v <= MAX_SANE_LOSS_PCT && v >= MIN_SANE_LOSS_PCT` 가 `±Infinity` 를 거르고, `resolveDailyLossLimit` (`:257`) 이 `warnings` 를 남기며 env 값으로 폴백한다 (`:273` `if (!regimeOk) return { pct: envPct, source: 'env', warnings }`). **그래도 위 불변식(`list.length > 0`)을 지켜라** — 방어가 있다는 것과 도달해도 된다는 것은 다르다.

**보수 축:** 향후 `strictestOf` 호출 지점을 신설할 경우 **호출 직전에 `list.length > 0` 을 확인하고**, 대상 필드가 **음수인지 먼저 확인한다** (§16 리뷰 지침 항목).

`resolveDailyLossLimit` (실측 `daemon.mjs:1460` 호출 · 정의 `risk.mjs:257`) 은 이 원천을 그대로 소비 · **로직 변경 없음** (④ 는 `:1445` 의 원천만 복수화한다 · 9회차 라인 정정 — 8회차까지의 `daemon.mjs:1439~1452` 는 주석 블록이었다).

### 6.5 `evaluateEntry` 시그니처 변경 **취소** (5회차 X10)

**5회차 결정:** 4회차의 5번째 인자 (`candidateStrategyParams`) 를 취소 · **시그니처 4인자 그대로 유지**.

```javascript
evaluateEntry(candidate, price, portfolio, regimeParams)  // ② 승인 시점 그대로
```

**근거 (X10):**
- **`evaluateEntry` 는 tick 시점 진입 게이트** — 손절·익절·수량은 이미 후보의 embedded 값 (`entry.splits[0]`·`stopLoss`·`takeProfit`·`budgetKRW`) 에 있고, `evaluateEntry` 는 그것을 **소비** 만 한다 (`risk.mjs:324~348` 실측).
- 배정된 전략의 파라미터는 §7.2 절차 5 에서 **embedded 값으로 이미 변환** 됐다 · tick 시점에 다시 조회할 필요 없음.
- 4회차가 `candidateStrategyParams` 를 도입한 것은 §7.2 순환의 발단이었다 (X1 참조). 시그니처를 원상복구하면 순환이 자연 해소된다.

**§7.4 (`resolveParamsForCandidate`) 도 취소:** 후보 루프에서 `strategies[c.strategyKey]` 의 **파라미터를 재조회하지 않는다.** tick 판정 원천은 embedded 값 · SystemDesign §5.2.1 (진입 당시 전략 유지) 도 그것으로 실현된다 (매 tick 파라미터 재조회는 이중 진실).

> **⚠️ 단, §7.4b 는 예외다 (10회차 U3 · `order:`).** 후보 루프는 `strategies?.[c.strategyKey]?.allow_new_entry === false` **불리언 스위치 하나**를 확인한다. **값을 다시 계산하지 않으므로 이중 진실이 아니고**, 이것이 없으면 계획 편성 후 전략을 껐을 때 그날 진입이 안 막힌다 (9회차 리뷰 차단 3). 취소된 것은 **파라미터 재조회**이지 **정지 스위치 확인**이 아니다.

**⚠️ `strategies` 를 조회하는 두 예외:**
1. **rollover (§11):** 익일 재배치는 embedded 값이 아니라 `positions[].strategy_key` 로 `strategies[key]` 를 조회해 **파라미터**를 얻는다. tick 게이트가 아니라 EOD 배치라 성능 문제 없음.
2. **§7.4b 전략별 진입 정지 (10회차 U3):** tick 후보 루프가 `allow_new_entry` **불리언 하나**를 본다. 파라미터가 아니므로 이중 진실이 아니고, 기동 시 로드된 메모리 맵 조회라 비용 0.

~~**Fail-closed:** `candidateStrategyParams === null` 이면 `evaluateEntry` 는 후보 스킵~~ **삭제 (11회차 · 5회차 X10 잔재)** — 5번째 인자 자체가 취소됐으므로 이 조항은 존재하지 않는 파라미터를 규범으로 남기고 있었다. 후보 스킵의 실제 축은 **§7.4b** (전략별 정지) 와 §7.2 배정 실패다.

---

## 7. 후보당 전략 배정 규약 (`plan.candidates[].strategyKey`)

### 7.1 후보 스키마 확장

**② 승인 시점:** 후보에 `strategyTag`(사람 문자열) 만 있음 · `strategyKey`(FK) 는 없음.

**④ 후:**
```json
{
  "ticker": "005930",
  "name": "삼성전자",
  "market": "KOSPI",
  "capitalBucket": "satellite",     // ② 소유
  "strategyKey": "default-uptrend", // ④ 신설 (필수 · strategies FK)
  "strategyTag": "UPTREND · 20일선 +2.1%", // 사람 표시 · 자유 문자열
  "budgetKRW": 1000000,
  "entry": { ... },
  "stopLoss": { ... },
  "takeProfit": [ ... ],
  ...
}
```

- `strategyKey` 는 `apply-plan` 이 검증한다 (§8.2)
- `strategyTag` 는 검증 대상이 아니다 (사람 표시)

### 7.2 배정 규약 (build-plan.mjs · trade-strategist · 5회차 X1·X2·X3·X4 재작성)

**`settings.<regime>_strategy_keys` 배열의 재정의:**

이 배열은 **새틀라이트 후보 전략 우선순위 목록** 이다. 코어 후보는 이 배열의 영향을 받지 않는다 (§1.5 참조). 배열 순서 = 우선순위 (사용자 GUI 편집 순서).

**Q: 새틀라이트 종목이 여러 전략 조건을 만족하면 어느 전략에 배정하나?**

**결정론적 규칙 — 우선순위 순서 배타 · 종목 단위 순회 (`capitalBucket !== 'core'` 후보만):**

**5회차 X1 순환 해소:** 3·4회차 스펙은 배정 술어로 `evaluateEntry(candidate, price, portfolio, regimeParams, strategy)` 를 지목했으나 `evaluateEntry` 는 `entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 요구하고, 이 값들은 배정 확정 후 embedded 계산 (아래 절차 5) 대상이라 순환이었다. 또한 `evaluateEntry` 게이트 6종 (`allowNewEntry` · `maxPositions` · 중복보유 · price 유한 · min/max 창 · mode 트리거 · `qty>0`) 은 전부 **전략 무관** 이라 실제로는 모든 후보가 우선순위 1번 전략으로 배정되어 다전략이 no-op 이었다. 5회차는 **`evaluateEntry` 를 배정에 쓰지 않는다** — 배정을 순수 술어로 분리하고, 배정 확정 후 embedded 값을 계산한다. **⚠️ 7회차 Z1: 5회차가 세운 술어 (`matchesStrategy`) 는 후보를 보지 않아 "모든 후보가 우선순위 1번 전략으로" 라는 이 문단의 지적을 **축만 바꿔 그대로 재생산**했다 — 술어에서 `evaluateEntry` 를 뺀 것은 옳았으나, 배열을 실효화하는 축(전략별 정원)이 없었다. 아래 개명·정원 소진이 그것을 닫는다.

**배정 술어 (`strategyEligible` · 7회차 Z1 로 개명 · 전략 적격성만 본다):**

> **⚠️ 7회차 Z1 — 이름과 시그니처를 바꿨다.** 6회차까지 이 함수는 `matchesStrategy(candidate, strategy, regimeName)` 였는데 **본문이 `candidate` 를 한 번도 참조하지 않았다** (검사 4종 전부 전략 필드). 이름이 후보 매칭을 약속하면 다음 세션이 "후보별 배정이 이미 있다" 고 읽는다. **후보 인자를 지우고 `strategyEligible(strategy, regimeName)` 로 개명한다** — 이 함수는 *"이 전략이 지금 국면에서 새틀라이트 배정에 쓸 수 있는가"* 만 답한다. **후보를 전략에 나누는 일은 아래 절차 4 의 정원 소진이 한다.**

```javascript
// build-plan.mjs 내부 순수 함수 · 전략 하나의 적격성만 판정 (후보 무관 · 7회차 Z1)
// ⚠️ **포트폴리오** 게이트 (positionsCount·중복보유) 는 검사하지 않는다 —
//    build-plan.mjs:769 held Set 과 tick 시점 evaluateEntry 가 이미 소유한다 (이중 X).
// ⚠️ 그러나 **전략별 스위치는 여기서 존중한다** (9회차 V2) — `active` 와 `allow_new_entry` 둘 다.
function strategyEligible(strategy, regimeName) {
  // 1. 전략 자체가 활성이고 이 국면을 허용해야 한다 (resolveActiveStrategies §5.2 가 이미 걸러내지만
  //    이중 방어 — 국면 전환 사이 창에서 통과할 수 있음)
  if (strategy.active === false) return false
  if (!Array.isArray(strategy.allowed_regimes) || !strategy.allowed_regimes.includes(regimeName)) return false

  // 2. ⚠️ **전략별 신규 진입 정지** (9회차 V2 · `order:` · 8회차 리뷰 차단 2).
  //    이 줄이 없으면 GUI 가 편집하는 정지 스위치가 **다전략을 켜는 순간 죽는다** —
  //    §6.1 의 `allowNewEntry: r.list.some(...)` 은 **OR 집계**라 A(true)·B(false) 조합에서
  //    포트폴리오 값이 true 가 되고, tick 게이트 `risk.mjs:319` 는 그 값만 읽는다 →
  //    **B 로 배정된 후보가 그대로 진입한다.**
  //    현행(단수)에서는 `state.mjs:132` `allowNewEntry: strategy.allow_new_entry` 가 활성
  //    전략 값을 그대로 넘겨 정지가 동작했다 (병행 트랙 `strategyToParams` 이관 후 소유주
  //    이동 — 옛 위치는 `daemon.mjs:405`) — 즉 **④ 가 안전장치를 깨는 쪽**이었다.
  //    바로 위 `active === false` 와 **같은 종류의 전략별 스위치**다. 하나만 존중하면
  //    일관성이 깨지고, 그것이 이 결함의 발단이었다.
  //    ⚠️ **의미론 (10회차 Q9):** ④ 시점의 술어는 후보를 보지 않으므로 "B 를 끈다" 는
  //       **"B 파라미터로 사지 않는다"** 이지 **"덜 산다"** 가 아니다 — B 자리에 올 후보는
  //       다음 전략으로 넘어간다 (총 진입 건수는 Σ 정원만큼 줄 뿐 늘지 않는다).
  //       GUI 배지가 `진입 잠금` (실측 `StrategiesView.tsx:345~347`) 이라 사용자는 건수
  //       감소를 기대할 수 있다 — §10.3 이 이 문구를 함께 설명한다.
  //       ⑤ 가 `matchesCandidate` 를 붙이면 의미가 바뀐다 (그 후보는 아예 탈락한다).
  if (strategy.allow_new_entry === false) return false

  // 3. 코어 상수는 새틀라이트 배정에 쓰지 않는다 (§1.5 코어 소유권 위반 방지 · §5.2 필터와 이중)
  if (strategy.strategy_key === 'core-monthly-factor') return false

  // 4. 새틀라이트 전략은 tp2 가 필수다 (X3). 사전 필터가 없으면 이 후보는 **배정된 뒤**
  //    `planCandidate:230` 에서 `params.takeProfit2Pct 없음/비수치` 로 탈락하는데, 그 로그는
  //    "어느 전략이 왜 배정되지 않았는가" 를 남기지 않는다 (6회차 P3 · 로그 추적성 축).
  //    ⚠️ 매매 안전 축이 아니라 진단 비용 축이다 — 이 줄이 없어도 잘못된 계획은 통과하지 않는다.
  if (!(Number(strategy.take_profit_2_pct) > 0)) return false

  // 5. ⑤ 확장 지점 — ⚠️ **이 함수를 고치는 것이 아니라 술어를 하나 더 세우는 자리다.**
  //    ⑤ 는 후보 의존 술어 `matchesCandidate(candidate, strategy)` (팩터·기술적 지표) 를
  //    신설해 절차 4 의 정원 검사 **뒤에** 끼운다. 이 함수는 전략 적격성만 계속 소유한다
  //    (백로그 W-2 · 두 술어를 한 함수에 합치면 7회차 Z1 의 혼동이 재발한다).
  return true
}
```

**절차 (종목 단위 순회):**

1. **입력 순서 = 배정 순서** (X4 정정). `build-plan.mjs:768` 주석 *"입력 순서를 우선순위로 본다 — 재정렬하지 않는다"* 와 정합. `conviction` 은 실측 (`build-plan.mjs:291`) 전 후보 `'MEDIUM'` 하드코딩이라 정렬 키로 쓸 수 없다. 스크리너 (`stock-screener`) 출력 순서가 이미 우선순위.
2. `assigned = []`
3. `activeStrategies = resolveActiveStrategies(regimeData, settings, strategies).list` (우선순위 순서)

   > **⚠️ 8회차 W2 (차단 2) — 인자는 `regimeData` (객체) 이고 `regime` 은 문자열이다.** 실측 `build-plan.mjs:608` `const regime = regimeData.regime` · `:618~622` 이 `resolveActiveStrategy(regimeData, ...)` 로 **객체**를 넘긴다. 7회차까지 스펙은 `resolveActiveStrategies(regime, ...)` 로 적고 안에서 `regime.regime` 을 다시 꺼냈다 — 그대로 구현하면 §5.2 절차 1 이 `regime.regime === undefined` 로 즉시 `{ list: [] }` 를 반환하고, `strategyEligible` 이 `allowed_regimes.includes(undefined)` 로 전부 false 가 되어 **매일 새틀라이트 후보 0건 (조용한 진입 정지)** 이 된다.
4. **전략별 정원 소진 (7회차 Z1 · 차단 1·2·3 · §6.3 산식의 실현 지점):**

   ```javascript
   // scripts/build-plan.mjs — §7.2 배정 (순수 함수 · 테스트 가능)
   // ⚠️ 8회차 W2: `regimeName` 은 **문자열**이다 (`build-plan.mjs:608` `regimeData.regime`).
   //    객체 (`regimeData`) 를 받는 것은 `resolveActiveStrategies` 쪽이다 — 둘을 섞지 마라.
   function assignByPriority(satelliteCandidates, activeStrategies, regimeName, skipped) {
     // 전략별 잔여 정원. 원천은 strategies[key].max_positions — §6.3 이 선언한 산식
     //   "전략 j 의 실제 후보 수 = min(전략 j 의 후보 수, strategies[key_j].max_positions)"
     // 이 여기서 집행된다. 6회차까지 이 산식은 스펙에만 있고 실현 지점이 없었다.
     const left = new Map(
       activeStrategies.map((x) => [x.key, Number(x.strategy.max_positions) || 0]),
     )
     const assigned = []
     for (const c of satelliteCandidates) {        // ① 입력 순서 (X4 · 재정렬 없음)
       let placed = null
       for (const x of activeStrategies) {         // ② 우선순위 순서
         if ((left.get(x.key) ?? 0) <= 0) continue // ★ 정원 소진 → 다음 전략으로 넘어간다
         if (!strategyEligible(x.strategy, regimeName)) continue
         // ⑤ 확장 지점: `if (!matchesCandidate(c, x.strategy)) continue` 를 여기에 더한다.
         //   ⚠️ 위치는 선택 결과를 바꾸지 않는다 — 세 가드가 전부 conjunctive `continue` 라
         //      순서를 바꿔도 같은 전략이 뽑힌다 (평가 비용만 다르다 · 8회차 근거 정정).
         //      정원 검사를 앞에 두는 이유는 **가장 싼 검사**이기 때문이다.
         placed = x
         break
       }
       if (!placed) {
         skipped.push(`${c.ticker} 활성 전략 ${activeStrategies.length}개 정원 소진/미적격 — 배정 실패`)
         continue
       }
       c.strategyKey = placed.key
       left.set(placed.key, left.get(placed.key) - 1)
       assigned.push(c)
     }
     return assigned
   }
   ```

   **이 루프가 배열을 실효화한다.** 정원이 없으면 첫 전략이 전 후보를 가져가고 `<regime>_strategy_keys` 의 2번째 이후 원소가 매매에 도달하지 않는다 — 그 상태는 `build-plan.mjs:896` `strategyKey: activeStrategyKey` (현행 단수 동작) 과 동치이고, ④ 가 no-op 이 된다 (6회차 리뷰 차단 1).

   **왜 정원인가 (후보 의존 조건이 아니라):** 후보별 진입 조건 (팩터·기술적 지표) 은 ⑤ 와 백로그 W-2 가 소유하기로 이미 잠갔다 (§7.2 X1 · §16). 정원 소진은 **후보 조건 없이 결정론적으로** 배열을 실효화하는 유일한 축이고, 사용자가 GUI 에서 정한 순서 + 전략별 `max_positions` 만으로 완결된다. 사용자 결정 (2026-09-02).

   **⚠️ 실효 부등식 (8회차 W3 · 7회차 리뷰 차단 3) — 정원만으로는 부족하다:**

   ```
   전략 n 이 도달하려면:  Σ (list[0..n-2] 의 max_positions)  <  settings.<regime>_max_positions
   ⇒ 2번째 전략의 조건:   strategies[list[0]].max_positions   <  settings.<regime>_max_positions
   ```

   **⚠️ 9회차 — n 전략으로 일반화했다.** 8회차는 `list[0]` 만 봐서 **3전략 사용자는 경고 없이 3번째가 죽었다** (앞 두 전략의 정원 합이 국면 상한을 채우면 3번째는 배정돼도 `allocateCandidates` 가 잘라낸다). 경고는 **가장 뒤 전략 기준**으로 판정한다 — `Σ(list[0..n-2].max_positions) >= <regime>_max_positions` 이면 발화.

   **이 부등식이 깨지면 해당 전략은 여전히 매매에 도달하지 않는다.** 첫 전략의 정원이 국면 총 상한 이상이면, 정원이 넘어가 2번째 전략에 배정된 후보를 **`allocateCandidates:524~527` (`accepted.length >= maxN`) 가 전부 잘라내기** 때문이다. 7회차 Z1 은 vacuousness 를 술어에서 **파라미터 기본값으로 옮겼을 뿐**이었다.

   **출하 기본값이 정확히 그 상태다:** 실측 `seed-strategies.mjs:30` `default-uptrend.max_positions: 5` · §3.1 `uptrend_max_positions default 5` → `5 < 5` 는 거짓.

   **④ 의 조치 (기본값은 바꾸지 않는다):**
   - **`build-plan` 경고 로그** — 배열 원소가 2개 이상인데 위 부등식이 거짓이면: `⚠️ 국면 <regime> · 앞선 전략 정원 합 <M> ≥ 국면 상한 <N> — <k>번째 이후 전략에 배정된 후보는 전부 잘린다 (GUI 에서 정원 또는 국면 상한을 조정하라)`.
     - **`<k>` 정의 (10회차 Q5):** 정원 **접두합이 국면 상한에 처음 도달하는** 인덱스의 **다음** 순번 (1-based). 예: 정원 `[2, 3, 2]` · 상한 `5` → 접두합 `2, 5` 에서 두 번째가 `5 >= 5` 이므로 `<k> = 3` (3번째 전략부터 잘린다). `<M>` 은 그 접두합, `<N>` 은 국면 상한이다. **계획을 막지 않는다** — 사용자가 단일 전략만 쓰는 것도 정상이고, 여기서 exit 하면 그날 매매가 통째로 없어진다 (안전 축 초과 반응).
     - **⚠️ 이 경고는 `plan.warnings[]` 가 아니라 stderr 로그다** (9회차 · 8회차 리뷰 회귀 확인 반영). 실측 `build-plan.mjs:523` `const skipped = []` · `:942` stderr 는 **code 없는 평문 축**이고, code 를 갖는 `warnings` 는 `:666`·`:681` 뿐이다. 따라서 **② 가 잠근 `warnings[]` code 화이트리스트를 확장하지 않는다** (§1.2 · §12 불변식 16 유지).
   - **GUI 경고 (§10.3)** — 사용자가 **2번째 전략을 추가하는 순간**이 이 부등식이 의미를 갖는 시점이다. 저장은 막지 않고 카드에 경고를 띄운다.
   - **기본 시딩은 그대로** — 마이그레이션 승계 (`uptrend_strategy_keys = [uptrend_strategy_key]`) 가 배열을 **원소 1개**로 만들므로 출하 직후에는 이 부등식이 무의미하다. 기본값을 건드리면 단일 전략 사용자의 매매 동작이 바뀐다 (비범위).

   **나머지 경계 규약:**
   - 전 전략의 정원 합이 후보 수보다 작으면 **남는 후보는 탈락한다** (계획에 안 들어감). 예산 축 (`allocateCandidates`) 과 같은 방향 — 억지로 끼워 넣지 않는다.
   - `max_positions = 0` 인 전략은 배열에 있어도 후보를 받지 않는다 (`0006:45` CHECK 가 `>= 0` 이라 합법값이다). 사용자가 그 전략을 잠시 끄는 수단이 된다.
   - **국면 총 상한 (`regimeMaxPositions`) 과는 별개 축이다** — 전략별 정원은 여기서, 국면 총합은 `allocateCandidates:524~527` 이 자른다.
   - **첫 전략 정원이 다 안 차는 날에는 2번째 전략이 0건이다 — 의도된 동작이다** (우선순위 목록의 자연스러운 의미 · 라운드로빈은 사용자가 정한 순서를 무시한다). 7회차 리뷰가 이 판정을 *"의미론으로서는 옳다"* 로 확인했다.
5. **embedded 값 계산 (6회차 Y8·Y1·P4 정정 · ⚠️ `planCandidate` 본문은 손대지 않는다):** 실측 `build-plan.mjs:196~207` 이 이미 `params`·`strategyKey`·`baseEquityKRW` 를 **인자로** 받고, `:237~264` 가 이미 그 파라미터로 embedded 값을 계산한다. **④ 가 고치는 것은 호출부 `:886~897` 뿐이다** — 지금은 전 후보에 같은 `params`(국면값) 와 같은 `strategyKey: activeStrategyKey` 를 넘긴다.
   ```javascript
   // scripts/build-plan.mjs:886~897 — ④ 가 바꾸는 두 인자 (함수 시그니처 변경 없음)
   const params = strategyToParams(strategies[c.strategyKey])   // ← 국면 params 대신 배정 전략
   const r = planCandidate({ ..., params, strategyKey: c.strategyKey, ... })
   ```
   - **`strategyToParams` 는 `engine/state.mjs` 에서 import 한다 (6회차 Y1 · 5회차 C1).** 실측 `engine/daemon.mjs:395` 정의는 **미export** 라 그대로 import 하면 SyntaxError 다 — ④ 가 `engine/state.mjs` 로 이관·export 하고 `daemon.mjs:422` 소비자를 import 로 전환한다 (§14 배정표).
   - **호가단위 방향 (X2 · 실측 `:237~239` 그대로 · 기준가 변수명은 `ref` — 6회차 P4 정정):**
     - `stopPrice = floorToTick(ref × (1 + params.stopLossPct/100), market)` — 손절은 **아래** 로
     - `tp1 = ceilToTick(ref × (1 + params.takeProfit1Pct/100), market)` — 익절은 **위** 로
     - `tp2 = ceilToTick(ref × (1 + params.takeProfit2Pct/100), market)` (X3: 새틀라이트 tp2 필수 · null 불가)
   - `budgetKRW = Math.floor(baseEquityKRW × params.positionSizePct / 100)` — 실측 `:264` 그대로
   - `trailingStop = { activateAtPct: takeProfit1Pct, trailPct: trailingStopPct }` — 실측 `:306` 그대로 · `:235` 가 이미 양수 검사를 한다
   - **부등호·R:R 검사 (`:243~262`) 도 기존 그대로** — `stopPrice < ref < tp1 < tp2` · R:R < `MIN_RISK_REWARD` 위반 시 후보 탈락 (호가 반올림 **이후** 계산이라는 규약 포함).

**X3 tp2 null 처리:** ④ 시딩 상수 `core-monthly-factor.take_profit_2_pct` 는 스키마 CHECK (`> 0`) 통과용으로 극소 양수 `0.01` 을 유지 · 실질 미소비 (코어는 `planCoreCandidate` 로 별도 편성 · `takeProfit` 배열이 비어 있어 `apply-plan` `sellPctOfPosition` 합계 검증 대상이 아님). **새틀라이트 전략은 tp2 필수** — `null` 이면 apply-plan §8.2 FK 통과해도 `sellPctOfPosition` 합계 100 이 안 맞아 계획 거부. 사용자 GUI 편집 시점 `validateStrategy` (§10.4) 가 새틀라이트 전략에 대해 `take_profit_2_pct > 0` 을 요구한다 (신설 조항).

**X4 정렬 규약:** 스크리너 입력 순서 그대로. `conviction` 은 전 후보 `'MEDIUM'` 이라 정렬 키가 아니다. §6.2 초과 처리도 같은 순서 (누적 `budgetKRW` 가 상한 초과하는 후보부터 제외).

**§7.2 절차 앞 필터 (§1.5 코어 통과 규약 실현):**

```javascript
// build-plan.mjs 후보 편성 단계 · 코어/새틀라이트 분리
const coreCandidates      = allCandidates.filter((c) => c.capitalBucket === 'core')
const satelliteCandidates = allCandidates.filter((c) => c.capitalBucket !== 'core')

// 코어 후보의 strategyKey 는 ③ 이 이미 심었다 (§1.5 · 'core-monthly-factor' 상수)
// ④ 는 재배정하지 않고 그대로 통과 · 상수 검증만 수행 (fail-closed 축)
for (const c of coreCandidates) {
  if (c.strategyKey !== 'core-monthly-factor') {
    // ③ 이 잘못된 상수를 심은 경우 · fail-closed 로 편성 중단
    throw new Error(`코어 후보 ${c.ticker} strategyKey 이상 (${c.strategyKey}) · 기대 'core-monthly-factor'`)
  }
}

// §7.2 정원 소진 배정은 satelliteCandidates 에만 적용 (7회차 Z1 · 8회차 W2 인자 정정)
//   ⚠️ `regimeData` = 객체 (`:600~608` 로드 결과) · `regime` = 문자열 (`:608`). 실측 `:618~622`
//      가 `resolveActiveStrategy` 에 넘기는 것도 `regimeData` 다.
const activeStrategies = resolveActiveStrategies(regimeData, settings, strategies).list
const assignedSatellites = assignByPriority(satelliteCandidates, activeStrategies, regime, skipped)
const finalCandidates = [...coreCandidates, ...assignedSatellites]
```

**근거:**
- SystemDesign §5.2.1 (진입 당시 전략 유지) — 종목당 1전략이 자연 요구
- `positions[].stopLoss` · `takeProfit` · `trailingStop` 이 embedded 값이라 한 종목이 두 전략일 수 없음
- 사용자가 GUI 에서 정한 순서가 우선순위 (자동 점수 시스템 미도입)
- ③ 아카이브 §315 계약 준수 — 코어 상수는 ④ 가 재배정하지 않는다
- **`evaluateEntry` 는 tick 시점 게이트 (전략 무관)** · 배정에는 참여하지 않음 (X1 순환 해소)
- **배열을 실효화하는 것은 전략별 정원이다** (7회차 Z1) — 술어는 전략 적격성만 보고, 후보를 나누는 일은 정원 소진이 한다. 후보 의존 조건은 ⑤ 소유
- **포트폴리오 게이트 (positionsCount·중복보유) 는 배정 술어에 없다** — build-plan 의 `held` Set 과 tick 시점 `evaluateEntry` 가 소유 (이중 방지 · B-3 해소)
- **그러나 전략별 스위치 (`active`·`allow_new_entry`) 는 배정 술어가 소유한다** (9회차 V2) — 국면 단위 OR 집계로는 전략별 정지가 성립하지 않는다

### 7.3 `capitalBucket` 과의 관계 (3회차 D5·D6 재작성)

② 가 정의한 `capitalBucket` 은 코어/새틀라이트 자금 축이고, ④ 가 정의한 `strategyKey` 는 **판정 규칙 축** · 두 축은 독립.

- **코어 (`capitalBucket === 'core'`):** ③ 팩터 스코어링이 뽑은 종목 · **`strategyKey === 'core-monthly-factor'` 고정 상수** (③ §315 잠금 계약) · `settings.<regime>_strategy_keys` 배열의 영향 없음 · ③ 이 심는다 · **④ 는 상수 검증만 · 재배정 불가.**
- **새틀라이트 (`capitalBucket === 'satellite'`):** 일간 선발이 뽑은 종목 · **`strategyKey` 는 `settings.<regime>_strategy_keys` 배열 원소 중 하나** · 후보별 배정 (§7.2 우선순위 배타).

**⚠️ 코어 예외 (§1.5 인터페이스 조항):** 코어 편성은 ③ 이 소유하며 ③ 이 코어 후보의 `strategyKey` 를 `'core-monthly-factor'` 상수로 심는다. ④ 는 §7.2 의 우선순위 배타 절차를 **`capitalBucket !== 'core'` 후보에만** 적용하고, 코어 후보의 `strategyKey` 는 상수 검증만 하고 그대로 통과시킨다.

**사용자 GUI 편집 대상 명확화 (D5·D6):**
- ✅ 편집 가능: `settings.<regime>_strategy_keys` 배열 (새틀라이트 전략 우선순위 · 국면별 3벌)
- ✅ 편집 가능: `settings.<regime>_max_positions` (국면 상한 · 국면별 3벌)
- ✅ 편집 가능: `settings.<regime>_exposure_pct` (국면 노출 상한 · 국면별 3벌)
- ❌ 편집 불가: 코어 상수 `'core-monthly-factor'` (③ 소유)
- ❌ 편집 불가: 코어 자금 배분 `core_pct`·`satellite_pct` (② 소유 · § 별도)

### 7.4 데몬의 후보 루프 (`daemon.mjs:622` 지점) **취소** (5회차 X10)

**5회차 결정:** ④ 는 후보 루프에서 **파라미터 재조회를 하지 않는다.** §6.5 시그니처 변경이 취소된 이상 후보별 `resolveParamsForCandidate` 도 취소.

> **⚠️ 11회차 T4 — 이 절만 읽고 넘어가지 마라. 바로 아래 §7.4b 가 후보 루프에 게이트 한 줄을 더한다** (10회차 U3 · `order:`). 취소된 것은 **파라미터 재조회**이고, §7.4b 는 **정지 스위치 확인**이다. 이 교차참조가 없어서 10회차 리뷰가 *"이 절만 읽으면 U3 게이트가 통째로 빠지고 9회차 차단 3 이 재발한다"* 로 차단했다.

**② 승인 시점 그대로 유지:**
```javascript
const regimeParams = currentRegimeParams(regime)
for (const c of candidates) {
  // ⬇️ §7.4b 가 여기에 게이트 한 줄을 더한다 (10회차 U3 · 이 블록만 복사하지 마라)
  if (strategies?.[c.strategyKey]?.allow_new_entry === false) continue
  const sig = evaluateEntry(c, q.price, portfolio, regimeParams)   // ← 파라미터 재조회 없음
}
```

**근거:** 후보의 embedded 값 (`c.stopLoss`·`c.takeProfit`·`c.trailingStop`·`c.budgetKRW`) 이 §7.2 절차 5 에서 이미 배정된 전략 파라미터로 계산됐다 · tick 시점에 `strategies[c.strategyKey]` 의 **파라미터**를 다시 조회할 필요 없다. 이중 진실 회피. (**정지 스위치 확인은 별개다 — §7.4b.**)

**⚠️ 하지만 §7.5 (`positions[].strategy_key`) 는 여전히 개정 대상** — 진입 시점 `strategy_key` 를 후보 배정값으로 심어야 SystemDesign §5.2.1 이 실현된다. embedded 값은 tick 판정 원천이고, `strategy_key` 는 rollover (§11) · 감사·표시 원천.

### 7.4b 전략별 진입 정지의 tick 축 (10회차 U3 신설 · `order:`)

**해결 대상 (9회차 리뷰 차단 3):** §7.2 `strategyEligible` 의 `allow_new_entry` 필터는 **계획 편성(장전) 축**이다. 계획이 이미 편성된 뒤 사용자가 전략 B 를 끄면 **그날은 B 태그 후보가 그대로 진입한다** — tick 게이트가 읽는 값은 §6.1 의 OR 집계라 A(true) 가 하나라도 있으면 `true` 다 (`risk.mjs:319`). **현행 단수에서는 같은 조작 + 재기동으로 즉시 정지됐다** (실측 `engine/state.mjs:132` `allowNewEntry: strategy.allow_new_entry` 가 활성 전략 값을 그대로 넘긴다 · 병행 트랙에서 `strategyToParams` 이관 후 소유주 이동) — 즉 ④ 가 만드는 안전 회귀의 **절반이 남아 있었다.**

**규약 — 후보 루프에서 전략별 스위치를 확인한다:**

```javascript
// engine/daemon.mjs 후보 루프 · evaluateEntry 호출 **앞**
for (const c of candidates) {
  // ⚠️ 전략별 진입 정지 (10회차 U3). 계획은 장전에 편성됐고, 그 뒤 사용자가 이 전략을
  //    껐을 수 있다. §6.1 의 포트폴리오 `allowNewEntry` 는 OR 집계라 이 축을 못 잡는다.
  if (strategies?.[c.strategyKey]?.allow_new_entry === false) continue
  const sig = evaluateEntry(c, q.price, portfolio, regimeParams)
}
```

**비용 0** — `strategies` 는 실측 `daemon.mjs:1405` `strategies = loadStrategies()` 로 **기동 시 1회 로드된 메모리 맵**이다. O(1) 조회이고 KIS 호출·파일 I/O 가 없다.

**⚠️ §7.4 취소와 충돌하지 않는다.** 5회차 X10 이 취소한 것은 후보별 **파라미터 재조회** (`resolveParamsForCandidate` — embedded 값과 이중 진실이 되는 축) 다. 이것은 **정지 스위치 확인**이고 **값을 다시 계산하지 않는다.** 안전장치는 간결성 대상이 아니다 (CLAUDE.md).

**반영 시점은 현행과 같다** — `strategies` 가 기동 1회 로드이므로 **끄고 재기동해야** 반영된다. §10.5 가 데몬 가동 중 전략 편집을 잠그므로 사용자 동선은 **STOP → 편집 → START** 이고 그것이 곧 재기동이다. 즉 이 조항은 **현행 단수와 동일한 UX 를 유지한다** (새 기대를 만들지 않는다).

**`c.strategyKey` 가 `strategies` 에 없으면?** `undefined?.allow_new_entry === false` 는 `false` 라 **게이트를 통과한다.** 도달하기 어렵다 — §8.2 FK 검증이 **장전에** `strategies` 에 없는 `strategyKey` 를 가진 계획을 거부하기 때문이다 (`apply-plan` exit 1 · 계획 파일이 저장되지 않으므로 데몬이 받지 못한다). 통과시키는 쪽이 맞는 이유도 같다 — 여기서 막으면 FK 가 이미 보증한 것을 두 번 검사하면서, 정작 `strategies` 가 통째로 없을 때(아래)와 구분이 안 된다.

**`?.` 를 쓰는 이유:** `strategies` 로드 실패 시 `null` 이고 (`daemon.mjs:1425` 가 경고 후 `paramsFor` fallback 을 태운다), 그때는 이 게이트가 **통과**한다 — 정지 정보를 모르는 상태에서 매매를 멈추면 `strategies.json` 손상 하나가 그날 진입을 통째로 없앤다. 그 경우의 방어는 §6.1 fallback (`allowNewEntry: false`) 이 이미 담당한다.

### 7.5 데몬 진입 시점 태그 (`daemon.mjs:666` 지점)

**② 승인 시점:**
```javascript
strategy_key: activeStrategyKey,  // tick 시점 국면 활성 전략 (단일)
```

**④ 후:**
```javascript
strategy_key: c.strategyKey,  // 후보에 배정된 전략 (§7.2 결과) · 진입 당시 확정 · 이후 불변
```

**이 한 줄이 SystemDesign §5.2.1 의 실제 실현 메커니즘이다** (개정 근거 반드시 명시).

**경로 불변식 (C6 반영 · `c.strategyKey === undefined` 도달 불가 근거):**

이 대입 지점에 도달한 후보 `c` 는 다음 두 게이트를 순서대로 통과했다:
1. **§7.2 배정 단계** — 적격 전략의 **정원을 잡은** 후보만 `assigned` 에 들어가고, 들어갈 때 `candidate.strategyKey` 가 대입된다. 정원을 못 잡은 후보는 계획에 포함되지 않는다 (7회차 Z1).
2. **`planCandidate:211~213` (실측)** — `typeof strategyKey !== 'string' || strategyKey.length === 0` 이면 `{ ok: false, reason: 'strategyKey 없음' }` 으로 후보를 버린다. `priced` 배열에 들어간 후보는 전부 문자열 `strategyKey` 를 갖는다.
3. **`apply-plan.mjs:421~423` (실측) + §8.2 FK 검증 (④ 신설)** — 비문자열이면 거부 · strategies 에 없으면 거부. 계획 파일이 저장되지 않으면 데몬은 받지 못한다.

**결론:** `c.strategyKey === undefined` 는 도달 불가 · defensive assert 불필요.

**⚠️ 6회차 Y7 정정:** 5회차까지 이 근거의 1번은 **X10 이 취소한 §7.4 `resolveParamsForCandidate` 게이트**를 가리키고 있었다 (§12 불변식 8 은 취소 처리됐는데 여기만 남았다 — 존재하지 않는 게이트에 도달 불가 근거를 걸어 둔 상태였다). 위 3층으로 교체한다 — 셋 다 실측으로 존재한다.

**만일 이 불변식이 깨지면:** `positions[].strategy_key = undefined` 가 저장돼 rollover-lines · settle-day 가 전략 조회에서 `strategies[undefined]` 를 만난다. 매도 판정은 embedded 값이라 위험 없지만 로그·미러가 `active_strategy_key = null` 로 조용히 채워진다. **이 경로가 관측되면 위 3층 (§7.2 배정 · `planCandidate:211~213` · `apply-plan.mjs:421~423`) 중 하나가 뚫린 것** · 즉시 스펙 개정 대상 (11회차 정정 — 6회차 Y7 이 근거 목록만 3층으로 바꾸고 이 문장은 취소된 §7.4 를 가리킨 채 남았다).

---

## 8. `apply-plan.mjs` 검증 확장

### 8.1 신규 필수 필드 검증

`scripts/apply-plan.mjs` 후보 검증 절 (§78~) 에 추가:

```javascript
// strategyKey — ④ 신설 · 필수 필드
if (typeof c.strategyKey !== 'string' || c.strategyKey.length === 0) {
  push(at('strategyKey'), '문자열 필수 (strategies FK)')
}
```

### 8.2 `strategyKey` FK 검증 (strategies 조회 · fail-closed)

`apply-plan` 은 로컬 `state/strategies.json` 을 로드해 검증:
```javascript
const strategies = loadStrategies()  // engine/state.mjs 재사용

// ⚠️ fail-closed: strategies 로드 실패는 exit 1 · 계획 저장 금지 (6회차 Y7 로 근거 교체)
//   근거: strategies 없이 계획을 통과시키면 §7.2 배정 자체가 성립하지 않는다
//   (`activeStrategies` 가 0개 → 정원도 0 → 전 후보 배정 실패 → 후보 0건). 사용자는
//   "계획 확정" 카톡을 받은 뒤 장이 열려도 진입 0건이 된다. ②③ fail-closed 축과 충돌.
//   ⚠️ 옛 근거 (§7.4 `resolveParamsForCandidate` → null → continue) 는 5회차 X10 이
//      취소한 함수를 가리키고 있었다.
if (!strategies) {
  push('root', 'strategies 로드 실패 · 계획 검증 불가 (`state/strategies.json` 확인 필요)')
  // apply-plan.mjs 는 errors.length > 0 이면 exit 1 · 계획 파일 저장 안 함
}

if (typeof c.strategyKey === 'string' && strategies) {
  const s = strategies[c.strategyKey]
  if (!s) push(at('strategyKey'), `strategies 에 없음: ${c.strategyKey}`)
  else if (s.active === false) push(at('strategyKey'), `비활성 전략: ${c.strategyKey}`)
  else if (!s.allowed_regimes.includes(plan.regime)) {
    push(at('strategyKey'), `국면 ${plan.regime} 미허용: ${c.strategyKey}`)
  }
}
```

**부팅 초·마이그레이션 직후 대비:** `strategies.json` 은 `0006_strategies_and_settings.sql` 이 시딩 · 미러가 첫 tick 에 로컬로 복제한다. `state/strategies.json` 이 비어 있는 상태는 최초 설치 직후 데몬이 한 번도 안 돌아본 순간뿐 — 이 상태에서 `build-plan` 을 돌리는 것 자체가 오류이므로 fail-closed 가 맞다. 사용자에게 명확한 exit 문구로 안내한다.

### 8.3 자금·노출 상한 검증 — **④ 신설분은 `unsetFallback` 분기 한 곳뿐** (6회차 Y3·Y5 전면 재작성)

**5회차까지의 이 절은 폐기한다.** 5회차는 여기에 `baseEquityKRW` 필수 검증 · ② §647 · ② §684 부등식을 **신설 코드**로 적었다. 리뷰어 지적 (5회차 C3) 이 정확하다 — **② 구현이 이미 전부 잠갔고, 스펙대로 새로 쓰면 `unsetFallback` 분기와 산술 정합 재계산이 유실된다.**

**실측 지목 (2026-09-02 · `scripts/apply-plan.mjs`) — "신설" 로 적혀 있던 것들의 현재 위치:**

| 5회차가 "신설" 이라 적은 검증 | 실측 지점 | 판정 |
|---|---|---|
| `capitalPlan` 객체 필수 | `:274~278` (`push` 후 `return`) | **이미 있음** |
| `baseEquityKRW` finite·양수 필수 | `:280~285` (`push` 후 `return` · 파생 오류 차단 주석) | **이미 있음** |
| `coreBudgetKRW`·`satelliteBudgetKRW` 필수 (`?? 0` 제거) | `:312~317` `finiteGte0` 5종 (두 예산 + `coreExposureCapKRW`·`regimeSatelliteCapKRW`·`coreNewEntryCapKRW`) | **이미 있음** |
| ② §647 `coreBudget + satelliteBudget ≤ base` | `:362~367` | **이미 있음** |
| ② §684 `Σ candidates[].budgetKRW ≤ base` | `:467~469` | **이미 있음** |
| 산술 정합 재계산 (`floor(base × pct/100)` 등호) | `:342~356` | **이미 있음 · 5회차 스펙에는 없다 = 유실 위험의 실체** |
| `unsetFallback` 분기 값 검증 | `:325~341` | **이미 있음 · 5회차 스펙에는 없다 = 유실 위험의 실체** |
| 국면 노출 상한 (`satSum ≤ regimeSatelliteCapKRW`) | `:459~460` | **이미 있음** — ④ 는 상한 **값**만 바꾼다 (§6.2 Y4) |
| 국면 포지션 상한 (`candidates.length ≤ regimeMaxPositions`) | `:370~373` | **이미 있음** — ④ 는 상한 **값**만 바꾼다 (§6.3 Y4) |
| `plan.regime.toLowerCase()` 무가드 (4회차 B-13) | `:71` 이 `VALID_REGIMES` 로 먼저 거른다 · ④ 가 `settings` 를 읽지 않게 되어 **호출 자체가 사라진다** | **소멸** |

**`?? 0` fail-open 잔존 = 0건.** `grep -n "?? 0" scripts/apply-plan.mjs` 매치 3건 전수 확인:

| 매치 | 원문 | 판정 |
|---|---|---|
| `:80` | `for (let i = 0; i < (plan.candidates?.length ?? 0); i++)` | 루프 길이 가드 — 비배열은 `:72` 가 따로 거부 (fail-closed · 7회차 라인 정정) |
| `:152` | `s + Number(x.pctOfBudget ?? 0)` | 누락 → 합계 100 미달 → **거부** (fail-closed) |
| `:447` | **주석**이다: *"★ 여기서 `?? 0` 으로 접으면 `0+0 ≤ 0` 이 항상 참이 되어 **거짓 보증**이 된다"* | ② 구현이 4회차 D6 의 fail-open 을 **명시적으로 거부한 자리** |

`:445~451` 은 상한 필드 4종 (`coreExposureCapKRW`·`coreNewEntryCapKRW`·`regimeSatelliteCapKRW`·`baseEquityKRW`) 이 전부 finite 가 아니면 **`push` 후 `return`** 한다 — 4회차 D6 이 요구한 fail-closed 가 이미 이 형태로 존재한다.

---

**따라서 ④ 가 §8 에서 실제로 손대는 코드는 셋이다** (7회차 정정 — 6회차는 "둘뿐" 이라 적어 §8.1 을 빠뜨렸다. 그 문장대로면 구현자가 Y3 을 근거로 §8.1 을 건너뛴다).

**(0) §8.1 `strategyKey` 필수 필드 검증 — 중복이 아니다.** 실측 `apply-plan.mjs:421~423` 이 같은 검사를 하지만, 그것은 `:417~419` (`VALID_BUCKETS` 위반 시 `continue`) **뒤**라 **`capitalBucket` 이 이상한 후보에서는 도달하지 않는다.** 두 필드가 동시에 깨진 계획이 `strategyKey` 사유 없이 거부되면 사용자가 원인을 절반만 본다. §8.1 은 그 앞에 선다.

**(1) `unsetFallback` 분기 정합 — ⚠️ 6회차 Y5 (이걸 놓치면 미설정 사용자의 정상 계획이 통째로 거부된다):**

실측 `apply-plan.mjs:338~340`:
```javascript
if (cp.regimeSatelliteCapKRW !== base) {
  push(at('regimeSatelliteCapKRW'), `미설정 모드에서는 기준자산(${base})과 같아야 함: ${cp.regimeSatelliteCapKRW}`)
}
```
④ 가 `regimeSatelliteCapKRW = min(satelliteBudgetKRW, floor(base × regimeExposurePct/100))` 로 바꾸면 (§6.2 Y4), 미설정 모드에서는 `satelliteBudgetKRW === base` 이므로 상한이 `base` **이하**가 된다 — 위 **등호** 검사가 정상 계획을 거부한다. 함께 고친다:

```javascript
// ④ 개정 — 미설정 모드에서도 국면 노출 상한은 걸린다 (등호 → 산술 정합)
// ★ 7회차 — `expOk` 로 게이트한다. 필드가 없으면 `Math.floor(NaN)` → `!== NaN` 이 **항상 참**
//   이라 같은 원인으로 에러가 2건 찍힌다 (범위 검증 1 + 여기 1). 실측 `:304` `pctsOk` 패턴과
//   같은 규약 — 선행 검증이 실패하면 파생 검사를 돌리지 않는다.
const expOk = intIn('regimeExposurePct', 0, 100)
if (expOk) {
  const expSatCap = Math.min(base, Math.floor((base * cp.regimeExposurePct) / 100))
  if (cp.regimeSatelliteCapKRW !== expSatCap) {
    push(at('regimeSatelliteCapKRW'), `미설정 모드 상한 ${expSatCap} 과 어긋남: ${cp.regimeSatelliteCapKRW}`)
  }
}
```

**정상 모드 (`:342~356` else 분기) 에도 같은 산술 정합 한 줄을 더한다 (같은 `expOk` 게이트 안에서):**
```javascript
const expSatCap = Math.min(cp.satelliteBudgetKRW, Math.floor((base * cp.regimeExposurePct) / 100))
if (Math.abs(cp.regimeSatelliteCapKRW - expSatCap) > KRW_TOL) {
  push(at('regimeSatelliteCapKRW'), `새틀라이트 몫과 국면 상한의 min(${expSatCap}) 과 어긋남: ${cp.regimeSatelliteCapKRW}`)
}
```
**두 분기가 같은 식이다** — 미설정 모드는 `satelliteBudgetKRW === base` 이므로 `min(base, cap)` 과 `min(satelliteBudgetKRW, cap)` 이 같은 값이다. 분기를 두 벌로 두되 식은 하나로 유지한다 (한쪽만 고쳐지는 것을 막는다).

- `regimeExposurePct` 는 **계획 파일 스냅샷 필드**다 — 라이브 `settings` 를 읽지 않는다 (세 원천 확산 회피 · 3회차 D2). 따라서 5회차 §8.3 의 `const settings = loadSettings()` 조항도 **삭제**된다.
- 범위 검증은 실측 `:287~294` `intIn` 헬퍼 재사용 (`intIn('regimeExposurePct', 0, 100)`) — `corePct`·`satellitePct` 와 같은 패턴. **`intIn` 이라 정수만 통과한다** — DB 컬럼도 `int`, GUI 도 `Number.isInteger` 여야 세 곳이 같은 계약을 말한다 (7회차 Z3 · `money:`).
- `:357~359` (`regimeSatelliteCapKRW > satelliteBudgetKRW` 거부) 는 손대지 않는다 — `min` 이라 항상 성립하지만, 두 함수의 실행 순서에 안전을 의존시키지 않는다는 실측 주석 (`:442~443`) 의 규약과 같은 이유로 남긴다.

**(2) §8.2 `strategyKey` FK 검증 — ④ 의 유일한 신설 검증:** 실측 `grep -n "loadStrategies" scripts/apply-plan.mjs` 매치 **0건**. 이 절의 유일한 신설분이며, 로드 실패는 fail-closed (2회차 C3 · exit 1 · 계획 저장 안 함).

**`--no-price-check` · `--no-cash-check` 와의 관계:** 두 플래그는 KIS 조회만 건너뛴다. `capitalPlan` 계열 검증은 로컬 계획 파일만 필요하므로 어떤 플래그와도 무관하게 수행된다 (실측 `validateCapitalPlan` 은 플래그를 보지 않는다). KIS 조회 실패가 회피 경로가 되지 않는다.

### 8.4 국면 상한 검증 (§6.3) — **신설 없음** (6회차 Y4)

실측 `apply-plan.mjs:370~373`:
```javascript
if (maxPosOk && Array.isArray(pl.candidates) && pl.candidates.length > cp.regimeMaxPositions) {
  // build-plan 은 절차 4 로 자르지만 LLM 경로는 그 알고리즘을 돌지 않는다.
  push('candidates', `국면 포지션 상한 ${cp.regimeMaxPositions}건 초과: ${pl.candidates.length}건`)
}
```
**⚠️ 11회차 T1 (`money:`) — 여기에 상한 검증 한 줄을 신설한다.** 실측 `apply-plan.mjs:321`:
```javascript
const maxPosOk = Number.isInteger(cp.regimeMaxPositions) && cp.regimeMaxPositions >= 0
```
**상한이 없다.** `uptrend_max_positions: 150` 이 손편집으로 들어오면 (§4.2 U2 로 `loadSettings` 는 고치지 않고, T1-a 로 `build-plan` 도 세탁하지 않는다) 이 검증을 **그대로 통과**하고 `risk.mjs:320` 의 동시보유 상한이 150 — **사실상 해제**된다. `exposure_pct` 는 §8.3 이 `intIn(0, 100)` 으로 잠갔는데 **`max_positions` 만 빠져 대칭이 깨져 있었다.**

```javascript
// ④ 신설 — `:321` 을 `intIn` 으로 교체 (실측 `:287~294` 헬퍼 재사용)
const maxPosOk = intIn('regimeMaxPositions', 0, 100)
```
**⚠️ 6회차 Y3 의 "§8.4 신설 없음" 을 이 한 건만 연다.** Y3 의 취지는 *"② 가 이미 잠근 검증을 다시 쓰지 마라"* 였고, 이것은 **② 가 잠그지 않은 축**이다 (상한 없음이 실측으로 확인됐다). 상한 `100` 은 §3.1 CHECK (`0~100`) · §10.4 GUI · §4.2 `intOrKeep` 과 같은 값이다 — **네 곳이 같은 계약을 말한다.**

**⚠️ 12회차 T2 — `intIn` 이 담당하는 범위는 "수치이면서 범위 밖" 이다.** 비수치 손상 (`"abc"`·`null`·`{}`) 은 이 검증에 도달하기 전에 `computeCapitalPlan:499` `Number.isFinite ? v : 0` 이 **이미 0 으로 접었다** (§6.3 표) — 스냅샷 `regimeMaxPositions: 0` 이 되어 여기서 `intIn(0,100)` 을 통과하고 (0 은 범위 안) `risk.mjs:320` 이 상한 0 으로 진입 자체를 막는다 (안전 방향). 두 층이 각각 다른 케이스를 잡는 것이 설계다 — 이 게이트가 잡는 것은 오직 **수치이면서 범위 밖** 인 경우 (`150`·`"150"`·`150.5` 등 `Number.isFinite` 를 통과하는 손상값) 다.

그 외에는 ② 구현이 이미 잠갔다. **④ 는 `cp.regimeMaxPositions` 의 원천만 바꾼다** — `build-plan.mjs:655` `regimeMaxPositions: Number(params.maxPositions) || 0` → `settings.<regime>_max_positions` (§6.3 실현 지점). ② 가 이 교체를 예고한 주석이 `:495~497` 에 그대로 있다. **라이브 `settings` 를 apply-plan 에서 다시 읽지 않는다** (스냅샷 규약 · 5회차 §8.4 의 `loadSettings` 조항 삭제).

### 8.5 `DOWNTREND` 게이트 유지 (변경 없음)

실측 `apply-plan.mjs:74` 의 `plan.regime === 'DOWNTREND' && Array.isArray(plan.candidates) && plan.candidates.length > 0` 거부는 그대로 (7회차 라인 정정 · 6회차는 `:72` 로 적었으나 그 줄은 `candidates` 비배열 거부다). `strategyKey` 필드 여부와 무관.

---

## 9. 하트비트 표시 (`activeStrategyKey`)

### 9.1 다전략 상황에서 하트비트가 뭐를 보여주나

**② 승인 시점:** `daemon_heartbeat.active_strategy_key` = 국면 활성 전략 1개.
**④ 후:** 여전히 **첫 번째 전략 1개** 를 심는다 (`resolveActiveStrategies(...).list[0]?.key`).

**해석 축 명시 (R2 반영):** 이 필드가 심는 값은 **"사용자가 우선순위로 지정한 첫 번째 활성 전략"** 이다. 국면에 활성 전략이 3개면 그 중 첫 번째만 하트비트에 뜬다. 이 값은:
- **하트비트 관측용 로그** — 데몬이 어느 국면에서 뭘 우선순위로 두고 있는지 요약.
- **진입 판정 원천이 아니다** — 실제 진입은 `plan.candidates[].strategyKey` 별로 결정 (§7.2).
- **매도 판정 원천이 아니다** — 매도는 `positions[].strategy_key` 진입 당시 값 (SystemDesign §5.2.1).
- **`list.length === 0` 이면 `null`** — 하트비트는 null 을 그대로 미러 push · 웹은 "활성 전략 없음" 뱃지 표시.
- **⚠️ `list[0]` 이 `allow_new_entry === false` 인 전략일 수 있다 (10회차 Q10 · 표시 축).** §5.2 는 이 필드를 거르지 않는다 (거르는 곳은 §7.2 배정과 §7.4b tick 이다). 즉 하트비트의 "우선순위 첫 번째" 가 **신규 진입이 정지된 전략**을 가리킬 수 있다. **정상이다** — 그 전략은 여전히 기존 포지션을 관리하고, 우선순위 목록의 첫 자리이기도 하다. GUI 는 같은 화면에서 `진입 잠금` 배지를 함께 보여주므로 오독 여지가 작다. **웹은 배지가 없으므로** 이 조합에서 "이 전략으로 매매 중" 으로 읽힐 수 있다 — 백로그 Z-1 (웹 표시 정합) 과 같은 자리에서 본다.

**"활성 전략 목록 전체" 는 어디에?** `settings.<regime>_strategy_keys` 배열이 소유. **GUI 가 이 배열을 조회해 목록을 표시하고 편집한다** (§10.3). **웹은 못 본다** (9회차 · 아래 실측 문단).

**이유 (하트비트를 배열로 안 바꾸는 이유):**
- 하트비트는 로그성 표시 · 진짜 진입 규칙 원천이 아님 (SystemDesign §5.2.1)
- 다전략 전체를 하트비트에 심으면 스키마가 `text[]` 로 바뀌고 mirror · 웹 · GUI 전 소비자가 개정 대상
- 사용자가 GUI 에서 국면별 활성 전략 목록을 언제든 볼 수 있음 (§10 화면)

**웹 표시 (`shared/components/OperatingRulesCard.tsx` · 5회차 R-6 라벨 정정):**
- **라벨: "우선순위 첫 번째"** (기존 "지금 사용 중" 은 단수 전략 시대 표현이라 다전략에서 오독) = `activeStrategyKey` 1개 표시
- ~~이 국면의 전체 활성 목록 = `settings.<regime>_strategy_keys` 배열 표시~~ **삭제 (9회차 · 8회차 리뷰 권고)** — 아래 실측대로 **웹은 이 배열을 볼 수 없다.** 8회차가 §10.6 만 정정하고 이 줄을 남겨, 같은 절 안에서 서로를 부정하고 있었다

### 9.2 mirror push (변경 없음)

`engine/mirror/map.mjs:386` `active_strategy_key: str(activeStrategyKey)` 그대로.

**⚠️ 8회차 — 웹은 배열을 볼 수 없다 (표시 축 · 매매 무관).** 실측: `mirror/map.mjs` 의 settings push (`:319~`) 는 **옛 단수 키** (`uptrend_strategy_key` 등) 만 올리고 배열 컬럼을 push 하지 않는다. DB 의 배열 컬럼은 `0016` 승계값에 고정되고, `frontend/src/lib/operatingRules.ts:22~26` `MAPPING_COLUMN` 도 단수 키를 읽는다. 따라서 **웹은 사용자가 GUI 에서 편집한 배열을 반영하지 못하고 옛 단수 값을 계속 보여준다.**

**④ 는 이것을 고치지 않는다 (범위 밖 · 표시 축).** 매매 경로는 로컬 파일이 소유하므로 (미러는 push 전용) 이 불일치가 주문·리스크에 닿지 않는다. **다만 §10.6 이 "웹은 배열 shape 을 조회 전용으로 표시한다" 고 적으면 거짓이 된다** — 아래처럼 정정한다.
- 배열 push 하지 않음 (스키마 변경 회피)

---

## 10. GUI 전략 편집 화면 확장

### 10.1 화면 위치 (신설 탭 없음)

`gui/renderer/src/App.tsx:278` 의 `운용 원칙 · 전략 관리` 탭 안 · 기존 `<StrategiesView />` 컴포넌트를 개정.

**신설 탭을 만들지 않는 이유:**
- CLAUDE.md 확정: **"새 화면은 카드가 아니라 탭으로 더한다"** — 이 규약은 **웹·GUI 대칭이 있는 화면에 대해서만** 성립. 전략 편집은 GUI 전용이므로 탭 신설이 대칭 강제를 위반.
- 옛 `StrategiesView` 가 이미 이 탭 안에 있음 · 확장이 자연.

### 10.2 GUI 화면 shape 확장

**② 승인 시점 (`gui/renderer/src/hooks/useStrategies.ts:33`):**
```typescript
export interface Mapping {
  id: 1
  uptrend_strategy_key: string
  sideways_strategy_key: string
  correction_strategy_key: string
}
```

**④ 후:**
```typescript
export interface Mapping {
  id: 1
  uptrend_strategy_keys:    string[]
  sideways_strategy_keys:   string[]
  correction_strategy_keys: string[]
  uptrend_max_positions:    number
  sideways_max_positions:   number
  correction_max_positions: number
  uptrend_exposure_pct:     number
  sideways_exposure_pct:    number
  correction_exposure_pct:  number
}
```

### 10.3 화면 UX (StrategiesView 확장 · 3회차 D5·D6 재작성)

**국면별 새틀라이트 전략 편집 카드 3벌 (UPTREND · SIDEWAYS · CORRECTION):**

각 카드는 **새틀라이트 전략만** 편집한다 (`settings.<regime>_strategy_keys` 배열). 코어 전략은 편집 UI 대상이 아니다 (§1.5 · §7.3 GUI 편집 대상 명확화).

각 카드는:
1. **활성 새틀라이트 전략 목록** (우선순위 순서 · 드래그로 순서 변경 · 각 행에 삭제 버튼)
2. **전략 추가 셀렉트** — 다음 조건을 모두 만족하는 `strategies` 원소:
   - `allowed_regimes` 에 해당 국면 포함
   - `active === true` (또는 필드 미존재)
   - `strategy_key !== 'core-monthly-factor'` (**코어 상수는 배열 편집 대상 아님** · D5·D6)
   - 이미 목록에 없음
3. **국면 상한** (숫자 입력 · `<regime>_max_positions`)
4. **국면 노출 상한 %** (숫자 입력 · **0~100 정수** · `<regime>_exposure_pct` · 7회차 Z3 `Number.isInteger`)
5. **⚠️ 실효 부등식 경고 (9회차 P2 신설 · W3 의 두 번째 다리):** 목록 원소가 **2개 이상**이고 `Σ(list[0..n-2].max_positions) >= <regime>_max_positions` 이면 카드에 경고를 띄운다:
   > ⚠️ 앞선 전략의 정원 합(<M>)이 국면 상한(<N>) 이상입니다 — **&lt;k&gt;번째 이후 전략은 후보를 배정받아도 전부 잘립니다.** 각 전략의 최대 종목 수를 줄이거나 국면 상한을 늘리세요.
   - **저장을 막지 않는다** — 사용자가 의도적으로 그렇게 둘 수 있고(예비 전략), 막으면 편집 자체가 불가능해진다.
   - **여기가 이 부등식이 의미를 갖는 시점이다** — 사용자가 2번째 전략을 **추가하는 순간** 화면에서 보여야 한다. build-plan 경고(§7.2)는 다음 장전에야 stderr 로 나오므로 사용자 도달 축이 늦다.
   - 8회차는 이 조항을 §7.2·§14·§17 에서 "GUI 경고(§10.3)" 로 **가리키기만 하고 §10.3 에 만들지 않았다** (8회차 리뷰 권고).

**저장 버튼 = 4개 필드 (배열 · 상한 2벌) 한 번에 커밋.**

**코어 전략 표시 영역 (별도 · 편집 불가):**
- `strategies` 테이블 조회 화면에 `core-monthly-factor` 를 별도 카드로 표시
- 배지: "③ 월간 팩터 코어 · GUI 편집 대상 아님"
- 파라미터 (stop_loss_pct 등) 는 read-only 표시
- 이 카드는 어느 국면 카드에도 속하지 않는다 (모든 국면 공통 · `allowed_regimes: ['UPTREND', 'SIDEWAYS', 'CORRECTION']`)

**DOWNTREND 는 편집 카드에서 제외** (0006 `no_downtrend_strategy` check 정합).

### 10.4 GUI main 검증 (`gui/main/strategyFile.ts::validateMapping` 확장)

**시그니처 유지 (실측 · `gui/main/strategyFile.ts:244~278`):** 옛 함수는 `(input: unknown, strategies: Record<string, Strategy>)` 2인자를 받고 `{ ok: true; value: Mapping } | { ok: false; error: string }` 를 반환한다. L264 에서 `if (!strategies[trimmed])` 로 배열 원소가 실재 strategies 에 있는지 검증 — GUI 저장 시점에 잘못된 key 를 잡아 데몬 재기동 후 fail-closed 로 늦게 관측되는 것을 막는다. ④ 는 이 시그니처를 유지하고 배열 컬럼 · 상한 컬럼 검증만 추가한다.

```typescript
export function validateMapping(
  input: unknown,
  strategies: Record<string, Strategy>,
): { ok: true; value: Mapping } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '매핑 객체가 필요합니다.' }
  }
  const mm = input as Record<string, unknown>
  if (mm.id !== 1) return { ok: false, error: 'mapping.id 는 1 이어야 합니다.' }

  const out: Record<string, unknown> = { id: 1 }

  for (const regime of ['uptrend', 'sideways', 'correction'] as const) {
    // 배열 컬럼
    const arr = mm[`${regime}_strategy_keys`]
    if (!Array.isArray(arr) || arr.length === 0) {
      return { ok: false, error: `${regime}_strategy_keys: 원소 1개 이상 배열이 필요합니다.` }
    }
    const trimmedArr: string[] = []
    for (const k of arr) {
      if (typeof k !== 'string' || k.trim() === '') {
        return { ok: false, error: `${regime}_strategy_keys: 비어있지 않은 문자열이 필요합니다.` }
      }
      const trimmed = k.trim()
      // 코어 상수는 새틀라이트 배열에 넣을 수 없음 (3회차 D5·D6 · §1.5 · §7.3)
      // 코어는 ③ 이 심는 상수 · 사용자 GUI 편집 대상 아님
      if (trimmed === 'core-monthly-factor') {
        return { ok: false, error: `${regime}_strategy_keys: 'core-monthly-factor' 는 코어 상수 · 새틀라이트 배열에 넣을 수 없음` }
      }
      // 실측 시그니처 유지: 배열 원소 각각이 strategies 에 실재하는지 검증
      // (기존 함수 L264 규약 · GUI 저장 시점에 잡아야 데몬 재기동 후 fail-closed 를 피한다)
      if (!strategies[trimmed]) {
        return { ok: false, error: `${regime}_strategy_keys: '${trimmed}' 전략이 존재하지 않습니다.` }
      }
      trimmedArr.push(trimmed)
    }
    // 중복 검사 (trim 후)
    if (new Set(trimmedArr).size !== trimmedArr.length) {
      return { ok: false, error: `${regime}_strategy_keys: 중복된 전략 키가 있습니다.` }
    }
    out[`${regime}_strategy_keys`] = trimmedArr

    // 국면 상한 (정수 · 0 이상)
    const maxP = mm[`${regime}_max_positions`]
    if (typeof maxP !== 'number' || !Number.isInteger(maxP) || maxP < 0) {
      return { ok: false, error: `${regime}_max_positions: 0 이상 정수가 필요합니다.` }
    }
    out[`${regime}_max_positions`] = maxP

    // 국면 노출 상한 (0~100)
    const expP = mm[`${regime}_exposure_pct`]
    // 7회차 Z3 (`money:`) — `Number.isFinite` 는 50.5 를 통과시킨다. DB 는 int 이고
    //   apply-plan 은 `intIn(0,100)` 이라, 소수를 저장하면 그날 계획이 통째로 거부된다.
    //   세 곳(DB `int` · GUI · apply-plan)이 같은 계약을 말해야 한다.
    if (typeof expP !== 'number' || !Number.isInteger(expP) || expP < 0 || expP > 100) {
      return { ok: false, error: `${regime}_exposure_pct: 0~100 정수가 필요합니다.` }
    }
    out[`${regime}_exposure_pct`] = expP
  }

  return { ok: true, value: out as Mapping }
}
```

**두 축 방어 (GUI + DB · 5회차 R-2 정당화 근거 정정):**
- **GUI main (`validateMapping`)** — 저장 시점 축 · shape · `strategies[k]` 존재 · 중복 · 상한 범위를 모두 잡는다. **매매 경로의 유일한 방어축** — 데몬은 로컬 `state/strategies.json`·`state/settings.json` 만 읽고 Supabase 를 조회하지 않으며 (`engine/mirror/` 는 push 전용 · `.select(` 0건 실측), GUI 저장 실패가 곧 로컬 파일 저장 실패다. 사용자가 UI 에서 저장 성공 응답을 받고도 데몬 재기동 시 fail-closed 로 잡히는 최악 시나리오 방지.
- **DB 트리거 (`check_strategy_keys_exist`)** — **웹 표시본 보호축** · 매매 경로가 아니다. 데몬은 이 트리거를 통과하지 않는다 · 하지만 웹 조회 (다른 사용자 화면·미러 push 후 재조회) 가 잘못된 배열을 보면 안 되므로 필요. 수동 SQL·미러 재적용 등 GUI 를 우회하는 경로도 이 축이 잡는다.
- 두 축은 중복이 아니라 **경로 분리** — GUI 저장 시점 축이 없으면 매매가 깨지고, DB 트리거가 없으면 웹 표시본이 오염된다. **D5 (§5.2 코어 상수 필터) 도 마찬가지 근거** — GUI 저장을 우회한 경로 (수동 SQL · 옛 파일 이월) 로 새틀라이트 배열에 코어 상수가 들어와도 `resolveActiveStrategies` 절차 6 첫 검사가 잡는다.

### 10.5 데몬 가동 중 잠금 유지

`StrategiesView.tsx` 헤더 주석: **"데몬 가동 중 잠금 (§⑦ `race:` 방어)"** — ④ 도 그대로 유지.
- 데몬이 부팅 시점 캐시 (`strategies` · `settings`) 를 사용하므로 편집 즉시 반영되지 않음 · 재기동 유도.

### 10.6 웹에는 만들지 않는다 (변경 없음)

`frontend/` 에는 다전략 편집 UI 를 신설하지 않는다 (편집은 GUI 전용 · CLAUDE.md 확정).

**⚠️ 8회차 정정 (7회차 리뷰 권고) — 웹은 배열을 조회할 수 없다. ④ 는 웹을 손대지 않는다.**

7회차까지 이 절은 *"웹은 국면별 활성 전략 배열을 읽기 전용으로 표시한다"* 고 적었는데 **실측과 다르다:**

| 실측 지점 | 결과 |
|---|---|
| `engine/mirror/map.mjs:319~` settings push | **옛 단수 키만** (`uptrend_strategy_key` 등) · 배열 컬럼 push 없음 |
| DB 배열 컬럼 | `0017` 승계값에 고정 (미러가 갱신하지 않는다) |
| `frontend/src/lib/operatingRules.ts:22~26` `MAPPING_COLUMN` | **단수 키를 읽는다** |

즉 웹에 배열을 표시하려면 **미러 push 확장 + DB 갱신 + 프런트 소비 지점** 세 곳을 함께 열어야 한다. **④ 는 그렇게 하지 않는다:**

- **매매 경로가 아니다.** 데몬은 로컬 파일만 읽고 미러는 push 전용이라, 이 불일치가 주문·리스크에 닿지 않는다 (표시 축).
- **④ 의 범위는 GUI 편집이다** (CLAUDE.md "GUI ⊇ 웹" 은 *GUI 에 웹의 화면이 다 있어야 한다* 는 방향이지, 웹이 GUI 의 모든 편집 대상을 표시해야 한다는 뜻이 아니다).
- **그러나 웹이 옛 단수 값을 "현재 전략" 으로 보여주는 것은 사실이다** — 다전략을 켠 사용자가 밖에서 볼 때 오독한다. **백로그로 넘긴다** (표시 정합 · `live` 전환 선결 과제 아님).

**④ 가 웹에서 하는 일: 없음.** `frontend/` 변경 0줄 · §14 배정표의 `dashboard-designer` 웹 행도 삭제한다.

---

## 11. Rollover 전략 보존 규약 (5회차 X8·R-3 · 사용자 결정으로 ④ 범위 편입)

**목적:** SystemDesign §5.2.1 "진입 당시 전략 유지" 의 **rollover 축 실현 메커니즘**. `scripts/rollover-lines.mjs` 가 새틀라이트 포지션의 익일 손절·익절선을 재배치할 때, `regime.params` (국면값) 이 아니라 **진입 당시 `positions[].strategy_key`** 로 조회한 전략 파라미터를 원천으로 삼는다.

**해결 대상 (B-9):** 실측 (`scripts/rollover-lines.mjs:131`) `params = regime.params` · L239 `newStop = closingPrice × (1 + params.stopLossPct/100)` · L252 `newTp1 = avgPrice × (1 + params.takeProfit1Pct/100)`. 서로 다른 전략으로 진입한 새틀라이트 포지션의 embedded 손절·익절이 익일 전부 **국면값으로 덮인다** — ④ 가 §5.2.1 의 "실현 메커니즘" 이라 선언한 축이 하루 만에 깨진다. 시나리오 E (§15.2) 는 현행 코드에서 실패.

**⚠️ 코어는 ③ 이 이미 소유:** 실측 (`rollover-lines.mjs:213~215`) `if (pos.capitalBucket === 'core') return { ...pos, rolloverChanges: [...] }` 선행 가드 존재 · **④ 는 새틀라이트 쪽만 개정**.

### 11.1 새 원천 규약

```javascript
// scripts/rollover-lines.mjs — rollover() 함수 안 · 코어 가드 (:213) 통과 후
// 기존: const params = regime.params (파일 상단 :131 에서 로드)
// ④ 후: 진입 당시 전략 파라미터로 대체

// ⚠️ 8회차: 시그니처는 **2인자** 다 (`regime`·`log` 는 모듈 스코프에 이미 있다 · §11.6 과 통일).
function rolloverParamsFor(pos, strategies) {
  // 층 1: 정상 경로 — 진입 당시 strategy_key 로 조회
  const key = pos.strategy_key
  if (typeof key === 'string' && key.length > 0 && strategies?.[key]) {
    // 6회차 Y1 (5회차 C1): `strategyToParams` 는 **`engine/state.mjs` 에서 import 한다** —
    //   `engine/daemon.mjs:395` 정의는 미export 라 그대로 쓰면 SyntaxError 다 (§14 배정표).
    //   이 파일은 `:40` 에서 이미 `engine/state.mjs` 를 import 하고 있다 — 이름만 더한다.
    // 6회차 P2: `trailingStopPct` 는 반환하지 않는다 — 실측 `:229~230` 이 params 를
    //   참조하지 않고 `pos.trailingStop` 을 스프레드한다 (소비자 0건).
    const p = strategyToParams(strategies[key])
    return { source: `strategy:${key}`, stopLossPct: p.stopLossPct, takeProfit1Pct: p.takeProfit1Pct }
  }

  // 층 2: fail-safe 승계 — strategy_key 없음 · strategies 조회 실패 → 국면값
  //   옛 포지션 (② 이전 · strategy_key 문자열/null) · 미러 이월 등에서 발생.
  //   기존 params 을 유지하는 것이 안전 방향 — 리스크 로직을 급변시키지 않고
  //   경고만 남긴다. eodExit 로 이 포지션은 자연 청산되거나 다음 tick 손절이 잡음.
  log(`⚠️ ${pos.ticker} rollover: strategy_key=${key} 조회 실패 · 국면값으로 fallback`)
  return {
    source: `regime-fallback:${regime.regime}`,
    stopLossPct:    regime.params.stopLossPct,
    takeProfit1Pct: regime.params.takeProfit1Pct,
  }
}
```

### 11.2 손절·익절선 재배치 (기존 계산식은 그대로 · 원천만 교체)

**손절선 (기존 `rollover-lines.mjs:239·246` 계산식 유지):**
```javascript
const params = rolloverParamsFor(pos, strategies)  // ④ 신설 (8회차: 2인자 통일)
// ... 기존 로직 그대로 ...
const newStop = closingPrice * (1 + params.stopLossPct / 100)
if (!isValidStop(newStop, closingPrice)) { /* 층 2 유지 */ }
else if (!pos.stopLoss?.price || newStop > pos.stopLoss.price) {
  //  ★ 손절선 상향만 허용 · 하향 금지 (운영규칙 2 · ARCHITECTURE §6.4) — 유지
  patch.stopLoss = { price: floorToTick(newStop, pos.market), pct: params.stopLossPct, rolledOver: true }
}
```

**익절선 (기존 `rollover-lines.mjs:252` 계산식 유지):**
```javascript
// pnlPct -2~0 분기 — 익절만 재계산
if (pos.takeProfit?.[0] && !pos.takeProfit[0].filled) {
  const newTp1 = pos.avgPrice * (1 + params.takeProfit1Pct / 100)  // strategy params 원천
  if (!isValidTp(newTp1, pos.avgPrice)) { /* 층 2 유지 */ }
  else {
    patch.takeProfit = pos.takeProfit.map((t, i) =>
      i === 0 ? { ...t, price: ceilToTick(newTp1, pos.market), pct: params.takeProfit1Pct, rolledOver: true } : t,
    )
  }
}
```

**⚠️ `rollover()` 는 4분기다 — ④ 가 손대는 것은 2개뿐 (6회차 P1):**

| 분기 | 실측 지점 | 계산 원천 | ④ 개정 |
|---|---|---|---|
| `pnlPct >= 6` — 손절 본전 상향 + 트레일링 활성 | `:219~233` (`:221` `newStop = pos.avgPrice`) | 평단·종가 | **없음 (params 무관)** |
| `pnlPct >= 0` — 손절 재계산 | `:239·246` `params.stopLossPct` | 국면값 | **원천 교체** |
| `pnlPct >= -2` — 익절1 재계산 | `:252·258` `params.takeProfit1Pct` | 국면값 | **원천 교체** |
| `pnlPct < -2` — 익절1 탈출가 | `:266` `pos.avgPrice * 1.02` | 상수 | **없음 (params 무관)** |

`grep -n "params\." scripts/rollover-lines.mjs` 매치는 정확히 위 4곳 (`:239 :246 :252 :258`) 이다 — ④ 의 원천 교체 범위가 그만큼이고 그 이상이 아니다. **본전 상향·탈출가 두 분기를 전략 파라미터화하지 마라** — 전자는 §6.4 가 "평단" 으로 못 박은 값이고, 후자는 손실 구간의 탈출 규약이라 전략 축이 아니다.

**트레일링 (6회차 P2 정정):** 실측 `:229~230` 은 `patch.trailingStop = { ...pos.trailingStop, active: true, peakPrice: closingPrice }` 로 **`params.trailingStopPct` 를 참조하지 않는다** — 진입 시점에 심긴 `pos.trailingStop.trailPct` 가 이미 진입 당시 전략값이다 (`build-plan.mjs:306`). 5회차의 *"활성 시 `params.trailingStopPct` 를 승계"* 는 실측과 다르므로 삭제한다. **기존 코드를 그대로 두고, `rolloverParamsFor` 반환에서도 `trailingStopPct` 를 뺀다** (소비자 0건).

### 11.3 국면 변경 처리

**Q: 국면이 UPTREND → SIDEWAYS 로 바뀌면 새틀라이트 포지션의 손절·익절은?**

- **A (④ 확정):** 진입 당시 전략 (`positions[].strategy_key`) 파라미터로 계속 재배치. 국면 변경은 **신규 진입** 게이트에만 영향 (§6.1 `currentRegimeParams`) · 이미 잡힌 포지션은 SystemDesign §5.2.1 로 보호.
- **손절선 상향 규약은 국면 무관:** 국면이 바뀌어 새 전략의 손절폭이 좁아졌더라도 (예: UPTREND -4% → SIDEWAYS -3%) 이미 진입한 포지션의 손절선은 **기존 전략 -4%** 로 재계산하고 상향만 허용. 좁힌 값이 기존 값보다 위면 (더 엄격) 상향 적용 · 아래면 (더 느슨) 유지.

### 11.4 fail-safe 층별 정의

| 층 | 조건 | 동작 | 로그 |
|---|---|---|---|
| 층 1 | `strategy_key` 유효 · `strategies[key]` 존재 | 그 전략 파라미터로 재계산 | `strategy:<key>` |
| 층 2 | `strategy_key` 부재/null · 또는 조회 실패 | 국면 파라미터 (`regime.params`) 로 재계산 · 경고 로그 | `regime-fallback:<regime>` |
| 층 3 | 재계산 결과가 `isValidStop`/`isValidTp` 실패 (기존 규약) | 기존 값 유지 · 경고 | `기존 값 유지` |

**층 2 정당화:** 옛 포지션 (② 마이그레이션 이전 · `strategy_key = null` 또는 사람 문자열) 은 강제 청산 없이 자연 청산 (`holdingDays > 5 && pnlPct < 2`) 으로 회수된다. 국면값 fallback 은 **급변 아닌 유지 방향** — 4회차까지 이 코드가 이미 국면값을 썼기 때문에 옛 포지션 입장에서는 동작 변화 0. 신규 포지션만 층 1 이 우선한다.

**⚠️ 층 2 × 손절선 상향 규약의 상호작용 (6회차 P5):** 국면이 조여지면 (예: UPTREND -4% → CORRECTION -2.5%) 층 2 로 떨어진 옛 포지션의 새 손절선이 기존보다 **위**에 놓여 상향이 적용된다 — 즉 옛 포지션이 어느 날 갑자기 더 엄격해질 수 있다. **안전 방향은 지켜진다** (상향만 허용 · 운영규칙 2). 다만 사용자 관측에는 놀랄 여지가 있으므로, 층 2 로 재계산해 **상향이 실제로 발생한 경우** `rolloverChanges` 로그에 원천을 명시한다: `손절 <A> → <B> (regime-fallback:<regime> · 진입 전략 미상)`. 이 문구가 없으면 사용자는 "왜 손절선이 조여졌나" 를 추적할 수 없다.

### 11.5 `strategies` 로드 실패 시

**규약:** `rollover-lines.mjs` 는 `strategies` 로드 실패 시 **exit 하지 않고** 전 포지션이 층 2 (국면값) 로 재배치. 근거:
- rollover 는 EOD 배치 · 실패 시 다음 날 매매가 조용히 국면값으로 돌아가면 진입 당시 전략 유지가 깨지는데, exit 하면 손절선 재배치 자체가 안 되어 더 위험 (전일 값 그대로 남으면 갭 상황 대응 불가).
- 경고 카톡 하루 1회 (`state/notif-rollover-strategies-fail-<date>.json` 마커).

### 11.6 코드 지점

**개정 대상:** `scripts/rollover-lines.mjs`
- **파일 상단 로드 확장 (6회차 정정 · 판독 사본 금지):** `engine/state.mjs::loadStrategies()` 를 **그대로 재사용한다** — 실측 `:83~95` 에 이미 있고 export 돼 있으며 손상 JSON 을 `null` 로 접는다 (*"손상된 JSON 하나가 데몬을 죽이지 않는다"*). `rollover-lines.mjs:40` 이 이미 같은 모듈을 import 하므로 **import 줄에 `loadStrategies`·`strategyToParams` 두 이름만 더한다.** 직접 `readJSON(statePath('strategies.json'))` 을 다시 쓰지 않는다 — 판독 규칙이 두 벌이 되면 한쪽만 고쳐진다 (CLAUDE.md `daemonPid.mjs` 사례와 같은 축).
- **`rollover()` 함수 시그니처:** 실측 `:163` `function rollover(pos)` — **1인자**다 (6회차까지 스펙은 "기존 `pos, regime` 만 받던 것" 이라 적었다 · 7회차 정정). `rollover(pos, strategies)` 로 확장한다 (`regime`·`log` 는 모듈 스코프에 이미 있다).
- **계산 원천 (⚠️ 7회차 Z4 · 6회차 리뷰 차단 6):** 6회차까지 이 자리는 *"L131 `const params = regime.params` 를 **삭제**"* 와 *"기존 `PARAM_RULES` 는 그대로 유지"* 가 **동시에** 적혀 있었다. 실측 `:145~146` 이 모듈 스코프 `params[k]` 를 읽으므로 **삭제하면 `ReferenceError` 로 rollover 가 통째로 안 돌고 그날 손절선 재배치가 유실된다** (갭 대응 불가 · `stoploss:` 축). 정정:
  - **`:131` `const params = regime.params` 는 유지한다** — 층 2 fallback 의 원천이자 `PARAM_RULES` 검증 대상이다.
  - `rollover()` **함수 안에서** `const params = rolloverParamsFor(pos, strategies)` 로 **가린다** (지역 선언이 모듈 스코프를 shadow). 아래 `:239·246·252·258` 네 지점의 표현식은 **한 글자도 바뀌지 않는다.**
- **매개변수 검증:** 기존 `PARAM_RULES` (`:140~156`) 는 층 2 fallback 원천 검증용이라 그대로 유지.
- **층 1 의 안전망 (7회차 정정):** 6회차까지 *"층 1 은 strategies FK 로 이미 CHECK 통과 (마이그레이션 `0006`·`0017`)"* 라고 적었으나 **근거가 틀렸다** — rollover 가 읽는 것은 로컬 `state/strategies.json` 이고 미러는 push 전용이라 **DB CHECK 가 이 파일을 구속하지 않는다** (CLAUDE.md · 5회차 X7 이 같은 축을 이미 지적했다). 층 1 의 실제 안전망은 **층 3** 이다 — 실측 `engine/risk.mjs:156~158` `isValidStopPrice` 가 `newStop < refPrice` 를 요구하고, 위반 시 기존 값을 유지한다.

---

## 11B. 옛 포지션 시나리오 (마이그레이션 직후)

**① `positions[].strategy_key` 가 `default-uptrend` (② 승인 후 값):**
- ④ 마이그레이션 후에도 `default-uptrend` 는 여전히 `strategies` 에 존재 (0006 시딩)
- 매도 판정 파라미터는 embedded 값 (`positions[].stopLoss` · `takeProfit`) 이므로 영향 없음
- `holdingDays > 5` 룰 · ③ 코어 예외 그대로 적용
- **§11 rollover:** 층 1 (`strategy:default-uptrend`) 로 재배치 — 정상 경로

**② `positions[].strategy_key` 가 사람 문자열 (예: `"UPTREND · 20일선 +2.1%"` · 미러 도입 이전 값):**
- ② 마이그레이션에서 이미 정규화 대상 · ④ 는 추가 처리 없음
- 정규화 미완 포지션은 옛 규약대로 `holdingDays > 5` 룰로 자연 청산 (③ §8 코어 예외 미해당)
- **§11 rollover:** `strategies[key]` 조회 실패 → 층 2 (`regime-fallback`) · 4회차까지 동작과 동일 · 경고 로그만 추가

**③ `positions[].strategy_key` 가 `null` (0001 시절 · FK 부재):**
- FK NOT VALID 로 부여됨 (0006) · 새로 INSERT 되는 값만 강제
- 매도 판정은 embedded 값 사용 → 영향 없음
- **§11 rollover:** `typeof key === 'string'` 검사 실패 → 층 2 (`regime-fallback`) · 4회차까지 동작과 동일

---

## 12. 불변식

**진입 규약:**
1. 후보 `strategyKey` 는 계획 편성 시점에 확정 · `apply-plan` 이 검증 · 데몬은 그대로 소비 (임의 재배정 금지)
2. `positions[].strategy_key` 는 진입 시점 확정 · 이후 어떤 코드도 UPDATE 하지 않음 (SystemDesign §5.2.1)
3. 종목당 1전략 (같은 종목이 두 후보로 나오지 않음 · §7.2 정원 소진 배정에서 후보당 `break`)
3b. **전략 j 에 배정된 후보 수 ≤ `strategies[key_j].max_positions`** (7회차 Z1 · §6.3 안쪽 `min` 의 실현 · `assignByPriority` 의 `left` Map 이 보장)
3c. **`strategies[k].allow_new_entry === false` 인 전략에는 후보가 배정되지 않고 (§7.2 `strategyEligible` · 장전 축), 이미 배정된 후보도 진입하지 않는다 (§7.4b · tick 축)** — 9회차 V2 + 10회차 U3 · `order:`. 국면 단위 OR 집계 (§6.1) 로는 어느 쪽도 성립하지 않는다. **`active === false` 와 같은 종류의 전략별 스위치**이고, **두 축이 다 있어야 현행 단수(`state.mjs:132` · 병행 트랙 `strategyToParams` 이관 후 소유주 이동) 와 같은 정지 동작이 된다**

**국면 상한:**
4. `plan.candidates.length ≤ plan.capitalPlan.regimeMaxPositions` · 그 값의 원천이 `settings.<regime>_max_positions` (④ 개정 · 검증은 실측 `apply-plan.mjs:370~373` 이 이미 이행 · 6회차 Y4)
5. `sum(새틀라이트 candidates[].budgetKRW) ≤ plan.capitalPlan.regimeSatelliteCapKRW = min(satelliteBudgetKRW, floor(baseEquityKRW × regimeExposurePct / 100))` (검증은 실측 `apply-plan.mjs:459~460` 이 이미 이행 · ④ 는 상한 **값의 산식**과 `unsetFallback` 분기 정합만 개정 · 6회차 Y4·Y5)
5b. **`plan.capitalPlan.regimeExposurePct` 는 편성 시점 스냅샷이다** — apply-plan 은 이 필드로 산술 정합만 재계산하고 라이브 `settings` 를 다시 읽지 않는다 (② `regimeMaxPositions` 와 같은 규약 · 세 원천 확산 회피 · 3회차 D2 · 6회차 Y4)
6. `DOWNTREND` 게이트 유지 (`plan.regime === 'DOWNTREND'` → candidates 비어야 함 · CLAUDE.md 운영규칙 3)

**Fail-closed:**
7. `resolveActiveStrategies(...).list` 가 비면 → 신규 진입 0 · `activeStrategyKey === null` · `currentRegimeParams` 는 `paramsFor()` + **`maxPositions=0` + `allowNewEntry=false`** 주입 · **카톡 경보 하루 1회**. **7회차 Z5·Z6 정정:** 주입 필드가 `regimeMaxPositions`·`regimeExposurePct` 에서 **`maxPositions`** 로 바뀌었다 — `risk.mjs:320` 이 읽는 필드가 그것이고, 옛 두 필드는 tick 소비자가 0건이라 거짓 보증이었다 (4회차 B-12 와 같은 형태)
8. ~~`resolveParamsForCandidate(c)` 가 null 이면 → 후보 스킵~~ **삭제 (5회차 X10 · §7.4 취소)** — 후보 루프에서 strategies 재조회 없음. 대신 §7.2 배정 단계에서 이미 걸러진다 (적격 전략의 정원을 못 잡은 후보는 계획에 포함되지 않음).
9. `strategies` 로드 실패 → `apply-plan` exit 1 · 계획 파일 저장 안 함 (C3 반영 · fail-open 폐기)
10. `plan.capitalPlan.baseEquityKRW` 필드 부재 · 이상값 · finite/양수 위반 → `apply-plan` exit 1 (3회차 D3 정정 · 2회차 C5 필드명 오답 · ② §354 잠금 필드 준수)
10b. `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 필드 부재 · 이상값 · finite/음수 위반 → `apply-plan` exit 1. **⚠️ 6회차 Y3: 이것은 ④ 의 신설분이 아니다** — ② 구현 `apply-plan.mjs:312~317` `finiteGte0` 5종이 이미 이행했고, `:445~451` 이 `?? 0` fail-open 을 **명시적으로 거부**한다. 불변식으로는 유지하되 ④ 가 다시 쓰지 않는다 (5회차 X5 의 "필수 필드로 잠근다" 조항 폐기).

**경로 불변식 (C6 반영):**
11. `strictestOf(list, field)` 는 `list.length > 0` 이 보장된 지점에서만 호출된다 (§6.4). **호출 지점은 `daemon.mjs:1445` 한 곳뿐이다** (7회차 Z2 로 원천 확정 · **8회차: §6.1 정상 경로의 중복 호출을 삭제해 3중 상충을 해소**) — `list` 가 비면 기존 `paramsFor` fallback (`:1449~1458`) 으로 떨어지고 `strictestOf` 는 호출되지 않는다
11b. **`strictestOf` 는 `Math.max` 다** (8회차 W1 · `money:`). `max_daily_loss_pct` 는 음수이므로 0 에 가까운 쪽이 엄격하다 — 실측 `risk.mjs:247`·`:275~279` 와 같은 규약. **`Math.min` 으로 쓰면 엄격한 전략의 한도가 무시된다**
12. `positions[].strategy_key = c.strategyKey` 대입 지점에서 `c.strategyKey === undefined` 는 **실존 게이트 3층**으로 도달 불가 — §7.2 배정 (`assigned` 에 들어간 후보만 `strategyKey` 를 가짐) · `planCandidate:211~213` (비문자열 후보 폐기) · `apply-plan.mjs:421~423` (계획 저장 거부). **6회차 Y7: 취소된 §7.4 `resolveParamsForCandidate` 를 근거로 들지 않는다** (§7.5)

**하위호환:**
13. `settings._legacy` 는 폐기 유예 기간 유지 · ⑤ 완료 후 별도 마이그레이션에서 제거
14. 옛 `resolveActiveStrategy` 함수는 `resolveActiveStrategies(...).list[0]` 을 감싸는 wrapper 로 유지 (⑤ 후 삭제)

**독립성:**
15. `capitalPlan.forcedRebalance` 는 ④ 가 읽지도 쓰지도 않음 (③ 소유)
16. `warnings[]` code 화이트리스트는 ④ 가 확장하지 않음 (② 소유 · 필요 시 스펙 개정)
17. **코어 후보의 `strategyKey` 는 ③ 이 `'core-monthly-factor'` 고정 상수로 심고 ④ 는 상수 검증만 후 통과시킨다** (§1.5 · §7.2·§7.3 · 3회차 D5·D6 · ③ §315 잠금 계약 준수). ④ 는 이 상수를 마이그레이션 `0017` 에서 `strategies` 테이블에 시딩한다. 사용자 GUI 편집 대상이 아니다.

**Rollover 축 (5회차 X9 신설):**
18. **`rollover-lines.mjs` 새틀라이트 재배치는 `positions[].strategy_key` 를 원천으로 삼는다** (§11 · SystemDesign §5.2.1 의 rollover 축 실현). 층 1 (`strategies[key]`) → 층 2 (국면값 fallback + 경고) → 층 3 (기존 값 유지). 코어는 ③ §4.5.1 선행 가드로 재배치 없음.
19. **손절선 상향만 허용·하향 금지 (운영규칙 2 · ARCHITECTURE §6.4) 는 rollover 원천 변경과 무관하게 유지** — 국면 변경으로 새 전략의 손절폭이 좁아졌더라도 (더 엄격) 상향 · 넓어졌더라도 (더 느슨) 유지.
20. **`rollover-lines.mjs` 는 `strategies` 로드 실패 시 exit 하지 않는다** — 전 포지션이 층 2 (국면값) 로 재배치 · 카톡 경보 하루 1회. 근거는 §11.5.

---

## 13. 토큰 영향

**LLM 호출 증감:** **0회/일** (룰 기반)

- `resolveActiveStrategies` 순수 함수
- `apply-plan` 검증 확장 결정론적
- 후보 배정 규약 (§7.2) 결정론적 — `strategyEligible` 순수 술어 + **전략별 정원 소진** · 사용자 GUI 편집 순서 = 우선순위 · 후보 조건 판정 없음 (⑤ 소유)
- **rollover 전략 보존 (§11 · 5회차 신설)** 결정론적 — `positions[].strategy_key` 로 조회 + fail-safe 층 2 국면값 fallback · LLM 호출 없음
- `trade-strategist` 프롬프트 개정 필요 (**후보에 `strategyKey` 필드를 채우도록 지시** · 채우는 규칙: "국면 활성 전략 목록 중 우선순위 순서로 각 후보 조건 만족하는 첫 전략") · 호출 횟수 증가 없음

---

## 14. 배정

| 작업 | 담당 에이전트 | 세부 |
|------|---------------|------|
| 스펙 확정·개정 (리뷰 반영) | `trading-planner` | 리뷰어 차단·권고 반영 후 재작성 |
| DB 마이그레이션 `0017_multi_strategy_settings.sql` **[완료 · 12회차 실측]** | `trading-engineer` | **⚠️ 12회차 실측 (2026-09-02): 파일 신설 완료** — `supabase/migrations/0017_multi_strategy_settings.sql` 존재 (0016 은 ③ `0016_monthly_track.sql` 이 점유). §3.3 마이그레이션 스크립트 · FK 트리거 · 하위호환 컬럼 유지 · **`core-monthly-factor` 상수 시딩 (§3.3 §7 · 3회차 D5·D6)** · **`coalesce(array_length, 0) >= 1` CHECK (5회차 X6)** · **default 부여 순서 (5회차 R-5)** · **⚠️ `<regime>_exposure_pct` 는 `int` 다 (7회차 Z3 · `money:`) — `numeric` 으로 만들면 GUI 의 `50.5` 가 DB CHECK 를 통과해 스냅샷에 실리고 apply-plan 의 `intIn` 이 그날 계획 전체를 거부한다. ② 선례 `0015:27~28` 과 통일** · `schema_version` 은 올리지 않음 (C1) |
| **`scripts/seed-strategies.mjs::STRATEGIES` 상수에 `core-monthly-factor` 시딩 (5회차 X7 · B-8) [완료 · 12회차 실측]** | `trading-engineer` | **⚠️ 12회차 실측 (2026-09-02): 완료** — `scripts/seed-strategies.mjs:74~75` `'core-monthly-factor': { strategy_key: 'core-monthly-factor', ... }` 존재. 마이그레이션 7절 값과 정확 일치 확인. **로컬 SSOT · 미러는 push 전용이라 이 상수가 없으면 apply-plan §8.2 FK 검증에서 코어 후보 전부 exit 1** · `ensureLocalSeed` 는 기존대로 파일 존재 시 유지 (사용자 편집 보호) |
| **`strategyToParams` → `engine/state.mjs` 이관·export (6회차 Y1 · 5회차 C1) [완료 · 12회차 실측]** | `trading-engineer` | **⚠️ 12회차 실측 (2026-09-02): 이관 완료.** 실측: `engine/state.mjs:122 export function strategyToParams` · `engine/daemon.mjs:76 import { strategyToParams }` · `engine/daemon.mjs:404` 소비자 (`currentRegimeParams` 안 · 옛 `:422` 위치가 함수 삭제로 위로 올라감). **`daemon.mjs` 안 중복 정의 0건** (grep `^function strategyToParams|^export function strategyToParams` 매치는 `state.mjs:122` 하나뿐). 새 소비자 둘이 import 로 소비할 준비 완료 (`build-plan.mjs`·`rollover-lines.mjs` 는 `engine/state.mjs` 를 이미 import 중이라 import 줄에 이름만 더하면 된다). 함수 본문 snake→camel 8필드 매핑 유지 |
| `engine/state.mjs::loadSettings` 확장 | `trading-engineer` | §4.2 fail-safe 승계 로직 · **⚠️ 10회차 U2 (`money:`): 부재는 기본값 승계 · 손상(정수 아님/범위 밖)은 `고치지 않고` 그대로 흘려보낸다** (stderr 경고 + `apply-plan` 이 거부 = 시끄러운 실패). **기본값 복귀도 clamp 도 금지** — 기본값이 가장 느슨한 값이라 (`exposure_pct` 100 = 상한 해제) 고치는 순간 위험 축이 완화된다. **⚠️ 11회차 T1: 이 결정은 세 지점 연쇄다** — `loadSettings`(고치지 않음) → `build-plan:655`(**`Number(...) || 0` 세탁 제거**) → `apply-plan intIn`(거부). **하나라도 값을 고치면 나머지 둘이 무의미해진다** (G-N25b 가 이 연쇄를 잠근다) |
| `engine/state.mjs::resolveActiveStrategies` 신설 | `trading-engineer` | §5 · 옛 함수 wrapper 유지 (5회차 R-1: 정상 경로 warning 승계 없음) |
| `engine/daemon.mjs::currentRegimeParams` 개정 | `trading-engineer` | §6.1 · §6.3 · **fallback 시 `maxPositions=0`·`allowNewEntry=false` + 카톡 경보 하루 1회** (3회차 D1 · **7회차 Z5·Z6: `regimeMaxPositions`·`regimeExposurePct` 주입 삭제 · `maxPositions` 로 교체** — 앞의 둘은 tick 소비자 0건이고 `risk.mjs:320` 이 읽는 필드는 `maxPositions` 다) |
| **`engine/daemon.mjs:1445` 일일손실 원천 복수화 (7회차 Z2 · 6회차 리뷰 차단 4)** | `trading-engineer` | §6.4 · **`strictestOf` 의 유일한 소비자다.** 실측 `:1445` `resolveActiveStrategy` (단수) → `:1447` `strategy.max_daily_loss_pct` → `:1460` `resolveDailyLossLimit`. 복수 `resolveActiveStrategies` + `strictestOf(r.list, 'max_daily_loss_pct')` 로 교체. **`list` 가 비는 fallback 경로 (`:1449~1458` `paramsFor`) 는 건드리지 않는다** (§12 불변식 11). 이 행이 없으면 다전략에서 느슨한 전략을 배열 첫 자리에 두는 것만으로 **엄격한 전략의 일일손실 한도가 무시된다** |
| ~~`engine/daemon.mjs` 후보 루프 — §7.4 `resolveParamsForCandidate`~~ **취소 (5회차 X10)** · **단, §7.4b 는 신설 (10회차 U3)** | `trading-engineer` | ~~후보별 파라미터 재조회~~(embedded 값과 이중 진실) 는 취소 그대로. **신설: 후보 루프 `evaluateEntry` 앞에 `if (strategies?.[c.strategyKey]?.allow_new_entry === false) continue`** (§7.4b · `order:`) — 계획 편성 후 전략을 껐을 때 **그날 진입을 막는 유일한 축**이다. 없으면 현행 단수(`state.mjs:132` `allowNewEntry: strategy.allow_new_entry` · 병행 트랙 `strategyToParams` 이관 후 소유주 이동)에서 동작하던 정지가 ④ 로 깨진다. 비용 0 (`daemon.mjs:1405 strategies = loadStrategies()` 기동 1회 로드된 메모리 맵 · O(1)) · `?.` 필수 (로드 실패 시 통과 · 방어는 §6.1 fallback) · **§7.5 `strategy_key: c.strategyKey` 도 함께 개정** |
| ~~`engine/risk.mjs::evaluateEntry` 시그니처 확장~~ **취소 (5회차 X10)** | — | ~~§6.5 `candidateStrategyParams` 인자 추가~~ · **4인자 그대로 유지** · embedded 값이 tick 판정 원천 |
| ~~`scripts/build-plan.mjs` `plan.capitalPlan.baseEquityKRW` 필드 심기~~ **취소 (6회차 Y6)** | — | ② 구현이 이미 이행 — `build-plan.mjs:639` → `:649~658` → `:488`. ④ 는 소비만 한다 |
| **`scripts/build-plan.mjs::computeCapitalPlan` 국면 상한 원천 교체 (6회차 Y4)** | `trading-engineer` | §6.2·§6.3 · **인자 2개 + 산식 1줄이 전부다.** `regimeExposurePct` 인자 신설 → `regimeSatelliteCapKRW = Math.min(satelliteBudgetKRW, floor(base × regimeExposurePct/100))` (실측 `:478` 주석·`:479` 코드 교체 · ② 가 비워 둔 자리) · `regimeMaxPositions` 인자 원천을 `settings.<regime>_max_positions` 로 (`:655` · ② 가 `:495~497` 주석으로 예고) · 반환 객체에 `regimeExposurePct` **스냅샷** 추가. 집행은 `allocateCandidates`(:518~549) 와 `apply-plan.mjs:459~460`·`:370~373` 이 **이미 한다 — 신설 금지** |
| `scripts/build-plan.mjs` 후보 편성 개정 (5회차 X1~X4 · 6회차 Y8·P3·P4 · **7회차 Z1**) | `trading-engineer` | **§7.2 `strategyEligible(strategy, regimeName)` 술어 + `assignByPriority` 정원 소진 루프 신설 (7회차 Z1)** — 술어는 전략 적격성만 보고(후보 인자 없음 · **`active`·`allow_new_entry` 전략별 스위치 둘 다 존중** · 9회차 V2 · `order:` · tp2 > 0 사전 필터 포함), **후보를 전략에 나누는 것은 `left` Map 의 정원 소진이 한다.** · **⚠️ 8회차 W2: `resolveActiveStrategies` 에 넘기는 것은 `regimeData` (객체) 이고 `assignByPriority` 의 `regimeName` 은 `regime` (문자열 · 실측 `:608`) 이다** — 섞으면 매일 후보 0건이 된다 · **⚠️ 실효 부등식 경고 로그 신설 — `Σ(list[0..n-2].max_positions) < <regime>_max_positions`** (8회차 W3 · **10회차 Q1: n-일반화** — §7.2 는 고쳤는데 이 표가 8회차 판 `list[0]` 그대로였다. **구현자가 보는 표가 이것이다**). 배열 2원소 이상일 때만 · **계획을 막지 않는다** · `plan.warnings[]` 아니라 **stderr** · **⚠️ 8회차: 호출부 교체는 `:886~897` 두 인자만이 아니다** — `:617~623` 단수 `resolveActiveStrategy` 호출을 복수로 바꾸고 `strategies` 를 지역 바인딩해야 한다 (현재 `:621` 이 `loadStrategies()` 를 인라인으로 넘긴다) · **⚠️ `planCandidate` 함수 본문은 손대지 않는다 (6회차 Y8)** — 실측 `:196~207` 이 이미 `params`·`strategyKey` 를 인자로 받으므로 **호출부 `:886~897` 두 인자만 교체**한다 (`params` → `strategyToParams(strategies[c.strategyKey])` · `strategyKey` → 배정 키). 호가 `floorToTick(손절)`·`ceilToTick(익절)` 은 `:237~239` 가 이미 그렇다 (기준가 변수명 `ref` · 6회차 P4) · 입력 순서 = 배정 순서 (X4) · `capitalBucket !== 'core'` 만 · 코어 후보는 `'core-monthly-factor'` 상수 검증 후 통과 (3회차 D5·D6) |
| `scripts/apply-plan.mjs` 검증 확장 — **범위 축소 (6회차 Y3·Y5 · 8회차 "셋" · 11회차 T1 로 넷)** | `trading-engineer` | **⚠️ 11회차 T1 (`money:`) 추가 — §8.4 `:321` 을 `intIn('regimeMaxPositions', 0, 100)` 으로 교체.** 실측 `:321` 은 `Number.isInteger && >= 0` 뿐이라 **상한이 없다** → `150` 통과 → `risk.mjs:320` 동시보유 상한 해제. 6회차 Y3 의 "§8.4 신설 없음" 을 **이 한 건만 연다**. **④ 가 손대는 곳은 넷이다** (8회차 — 7회차는 "둘뿐" 이라 적어 §8.1 을 빠뜨렸다. **구현자가 보는 표가 이것이다**). **(0) §8.1 `strategyKey` 필수 필드 검증** — 실측 `:421~423` 과 중복이 아니다. 그것은 `:417~419` (`VALID_BUCKETS` 위반 시 `continue`) **뒤**라 `capitalBucket` 이 이상한 후보에서는 도달하지 않는다. (1) **`unsetFallback` 분기 정합** — 실측 `:338~340` 이 `regimeSatelliteCapKRW === base` 를 **등호로** 요구하는데, Y4 산식 교체 후에는 상한이 `base` 이하가 되어 **미설정 사용자의 정상 계획을 거부한다.** `min(base, floor(base × regimeExposurePct/100))` 산술 정합으로 교체하고 정상 분기(`:342~356`)에도 같은 한 줄 추가 · `regimeExposurePct` 범위 검증은 `:287~294` `intIn` 재사용. (2) **§8.2 `strategyKey` FK 검증 신설** (`loadStrategies` 매치 0건 · 로드 실패 fail-closed · 2회차 C3). **⛔ 신설 금지 (전부 실측 존재):** 필수 필드 잠금 `:274~285`·`:312~317` · `unsetFallback` 분기 `:325~341` · 산술 정합 `:342~356` · ② §647 `:362~367` · ② §684 `:467~469` · 노출 상한 `:459~460` · 포지션 상한 `:370~373`. **`loadSettings()` 조항도 삭제** (스냅샷 필드로 검증) |
| **`scripts/rollover-lines.mjs` 전략 보존 재배치 (5회차 X8 · §11 · **7회차 Z4**)** | `trading-engineer` | **⚠️ 7회차 Z4: `:131` `const params = regime.params` 를 삭제하지 마라** — 실측 `:145~146` `PARAM_RULES` 가 그 변수를 읽어 삭제하면 `ReferenceError` 로 rollover 가 통째로 안 돌고 **그날 손절선 재배치가 유실된다**. `rollover()` 함수 **안에서** 지역 선언으로 가린다 (시그니처는 실측 `:163` `function rollover(pos)` **1인자** → `rollover(pos, strategies)`) · **새틀라이트 재배치 원천을 `positions[].strategy_key` 로 전환 · `rolloverParamsFor` 함수 신설 · 코어 선행 가드 (`:213~215`) 는 ③ 이 이미 심었음 · 손절선 상향만 허용·하향 금지 유지 · `strategies` 로드 실패 fail-safe (층 2 국면값 fallback + 카톡 하루 1회 경보 · exit 없음)** · **⚠️ 원천 교체 범위는 `params.` 매치 4곳뿐 (`:239 :246 :252 :258`) — 본전 상향(`:221`)·탈출가(`:266`) 두 분기는 params 무관이라 건드리지 않는다 (6회차 P1 · 라인은 7회차 정정)** · **트레일링(`:229~230`)도 그대로 — `rolloverParamsFor` 가 `trailingStopPct` 를 반환하지 않는다 (6회차 P2)** · 로드는 `engine/state.mjs::loadStrategies()` 재사용 (판독 사본 금지) |
| `engine/notify/kakao.mjs::notifyKakaoBlock` wrapper 신설 (3회차 D1) | `trading-engineer` | §6.1 fallback 경보 · 하루 1회 rate limit (`state/notif-strategy-fallback-<date>.json` 마커) · **rollover strategies 로드 실패 경보도 이 wrapper 재사용 (`state/notif-rollover-strategies-fail-<date>.json`)** |
| `trade-strategist` 프롬프트 개정 | `trading-planner` (프롬프트만) | 후보에 `strategyKey` 채우는 규칙 명시 (**새틀라이트만 · 코어는 ③ 이 상수 심음 · 3회차 D5·D6**) · tp2 필수 (X3) |
| `gui/main/strategyFile.ts::validateMapping` 확장 | `trading-engineer` | §10.4 · **코어 상수 `'core-monthly-factor'` 는 배열 원소로 거부 (§10.3 · 3회차 D5·D6)** · **`validateStrategy` 신설 (5회차 X3): 새틀라이트 전략의 `take_profit_2_pct > 0` 요구** · **`<regime>_exposure_pct` 는 `Number.isInteger` 로 검사 (7회차 Z3 · `Number.isFinite` 면 소수가 통과해 계획이 거부된다)** |
| `gui/renderer/src/hooks/useStrategies.ts` shape | `trading-engineer` (타입만) | §10.2 `Mapping` interface |
| `gui/renderer/src/components/StrategiesView.tsx` 다전략 UI | `dashboard-designer` | §10.3 국면별 새틀라이트 편집 카드 · 코어 별도 표시 카드 (편집 불가 · 3회차 D5·D6) · **`exposure_pct` 는 0~100 정수 입력** (7회차 Z3) · **실효 부등식 경고 (9회차 P2 · §10.3 항목 5)** — 목록 2원소 이상 + `Σ(앞선 정원) >= 국면 상한` 이면 카드 경고 · **저장은 막지 않는다** |
| ~~`frontend/` settings 표시 확장 (배열 shape)~~ **취소 (8회차)** | — | 미러가 배열을 push 하지 않아 웹이 배열을 볼 수 없다 (§10.6 실측). 표시 축이고 매매 경로가 아니므로 백로그로 넘긴다 — **④ 의 `frontend/` 변경은 0줄** |
| `engine/mirror/map.mjs` — 다전략 필드 push 여부 확인 | `trading-engineer` | 하트비트는 첫 번째 1개만 push (§9.2) · 배열 push 하지 않음 |
| 테스트 (test-gate.mjs G-N1~G-N15) | `trading-engineer` | §15 |
| 구현 리뷰 | `code-reviewer` | §16 |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

---

## 15. 검증 방법 (스펙 종결 요건)

### 15.1 `test-gate.mjs` 신설 케이스

**검증 방식 열 (R5 반영):**
- **unit** — `test-gate.mjs` 안에서 순수 함수 · 순수 상태 테스트로 완결. mock 설정만 있으면 됨.
- **scenario** — 드라이런 파일 시스템 준비 필요 (temp `STOCK_ROOT` · positions·plan·strategies 파일 조립). §15.2 시나리오 세트와 연동 가능.
- **sql** — `supabase/tests/` 또는 `supabase-selftest.mjs` · 실제 마이그레이션 실행 + INSERT/UPDATE 관측.

| ID | 검증 대상 | 코드 지점 | 성공 조건 | 방식 |
|---|---|---|---|---|
| G-N1 | `resolveActiveStrategies` 배열 순서 유지 | `engine/state.mjs` | `settings.uptrend_strategy_keys = ['a', 'b']` → `list[0].key === 'a'` | unit |
| G-N2 | 비활성 전략 배제 | 같음 | `strategies.a.active = false` → `list` 에서 제외 + warning | unit |
| G-N3 | 국면 미허용 전략 배제 | 같음 | `strategies.a.allowed_regimes = ['SIDEWAYS']` 인데 regime=UPTREND → 제외 | unit |
| G-N4 | 중복 key 제거 | 같음 | `['a', 'a', 'b']` → `list[0].key === 'a'` · `list.length === 2` | unit |
| G-N5 | DOWNTREND 자연 스킵 | 같음 | `regime.regime = 'DOWNTREND'` → `list.length === 0` · warnings 없음 · `regimeMaxPositions === 0` · `regimeExposurePct === 0` | unit |
| G-N6 | `settings` 로드 실패 fail-closed | 같음 | `settings = null` → `list.length === 0` · warnings 1건 (`'settings 없음'`) | unit |
| G-N6b | `currentRegimeParams` fallback shape (3회차 D1 · 4회차 P4 · **7회차 Z5·Z6 재작성**) | `engine/daemon.mjs` | `list.length === 0` 상태 → **`maxPositions === 0`** (Z6 · `risk.mjs:320` 이 읽는 필드) · `allowNewEntry === false` · **`regimeMaxPositions`·`regimeExposurePct`·`_list` 필드 부재** (Z5 · 소비자 0건) · **카톡 wrapper 1회 호출** (fake spy). ⚠️ 국면이 `UPTREND` 인 상태로 fallback 을 태워라 — `...base` 가 `maxPositions: 5` 를 물려주는지 확인하는 것이 이 케이스의 요점이다 (4회차 B-12 회귀) | unit |
| G-N6c | fallback 카톡 rate limit (3회차 D1) | 같음 | 하루 첫 fallback → 카톡 1건 · 두 번째 fallback → 카톡 0건 (로그만) · 마커 파일 존재 확인 | scenario |
| ~~G-N7~~ | ~~`resolveParamsForCandidate` fail-closed~~ **취소 (6회차 Y7 · X10 잔재)** | — | 함수 자체가 취소됐다 (§7.4). 대체 축: **G-N7b** | — |
| G-N7b | `planCandidate` `strategyKey` 폐기 게이트 (6회차 Y7) | `scripts/build-plan.mjs:211~213` | `strategyKey: undefined`·`''` → `{ ok: false, reason: 'strategyKey 없음 (...)' }` · `priced` 에 안 들어감 | unit |
| G-N8 | `apply-plan` `strategyKey` 필수 | `scripts/apply-plan.mjs` | 후보에 `strategyKey` 없으면 exit 1 | scenario |
| G-N8b | `apply-plan` `strategies` 로드 실패 fail-closed (C3) | 같음 | `state/strategies.json` 파일 없음 → exit 1 · 계획 파일 저장 안 됨 | scenario |
| G-N9 | 국면 노출 상한 초과 거부 (6회차 Y4 — **회귀 테스트**) | `scripts/apply-plan.mjs:459~460` | `satSum > regimeSatelliteCapKRW` → exit 1 · **④ 는 이 검증을 신설하지 않는다** — `regimeSatelliteCapKRW` 산식만 바꾸므로 이 케이스는 ② 구현이 이미 통과시킨다. ④ 후에도 통과하는지만 확인 (factor 축소 `:672` 이전 수행도 함께) | scenario |
| G-N9g | **`unsetFallback` 분기 정합 (6회차 Y5 · ⚠️ 유실 방지 축)** | `scripts/apply-plan.mjs:338~340` | `unsetFallback=true` · `regimeExposurePct=60` · `base=10M` → `regimeSatelliteCapKRW=6M` 인 **정상 계획이 통과**해야 한다. **④ 개정 전 코드로 돌리면 이 케이스가 거부된다** (등호 `=== base` 검사) — 그것이 이 테스트의 존재 이유다. 반대로 `regimeSatelliteCapKRW=7M` 은 exit 1 | scenario |
| G-N9h | 스냅샷 필드 `regimeExposurePct` 범위 검증 (6회차 Y4) | `scripts/apply-plan.mjs:287~294` | `regimeExposurePct = -1`·`101`·`50.5`·부재 → exit 1 (`intIn(0, 100)` 재사용) · 라이브 `settings` 를 읽지 않음 (파일 삭제해도 검증 결과 동일) | scenario |
| G-N9b | `apply-plan` `plan.capitalPlan.baseEquityKRW` 필드 검증 (3회차 D3) | 같음 | 필드 없음 · 음수 · Infinity → exit 1 (`plan.cashKRW` 폴백 없음 · 탑레벨 `plan.baseEquityKRW` 도 폴백 아님) | scenario |
| G-N9c | ~~apply-plan 재계산 괴리 (2회차 C5)~~ **삭제됨 (3회차 D2)** | — | 재계산 축 제거 · 세 원천 확산 회피 · 대신 관측 축 (데몬 로그 경고) 은 G-N9d 로 이관 | — |
| G-N9d | 데몬 `establishBaseEquity` 관측 (3회차 D2 · 4회차 P2 카톡 승격) | `engine/daemon.mjs:1305` | 계획 파일 값과 데몬 계산 값이 5% 이상 벌어지면 **로그 경고 + 카톡 하루 1회** (exit 없음 · 마커 `state/notif-base-equity-diverge-<date>.json` 생성 · 두 번째 tick 은 카톡 0건) | scenario |
| G-N9e | ② §647 부등식 (6회차 Y3 — **회귀 테스트로 격하**) | `scripts/apply-plan.mjs:362~367` | `coreBudgetKRW + satelliteBudgetKRW = baseEquityKRW + 2` → exit 1 · `± 1` 오차 내는 통과. **④ 신설분 아님** — ② 구현이 이미 이행 (에러 문구는 실측 `기준자산(<base>)을 넘음` 이지 스펙이 지어낸 `② §647 위반` 이 아니다) | scenario |
| G-N9f | ② §684 부등식 (6회차 Y3 — **회귀 테스트로 격하**) | `scripts/apply-plan.mjs:467~469` | `Σ candidates[].budgetKRW = baseEquityKRW + 2` → exit 1 · `± 1` 통과. **④ 신설분 아님** (실측 문구 `총 예산(<A>)이 기준자산(<B>)을 넘음`) | scenario |
| G-N10 | 국면 포지션 상한 초과 거부 (6회차 Y4 — **회귀 테스트**) | `scripts/apply-plan.mjs:370~373` | `candidates.length > capitalPlan.regimeMaxPositions` → exit 1. ④ 는 그 값의 **원천만** `settings.<regime>_max_positions` 로 바꾼다 — 상한이 실제로 settings 값을 따라가는지 build-plan 쪽에서 확인 | scenario |
| G-N10b | `resolveActiveStrategies` 코어 상수 필터 (4회차 D5) | `engine/state.mjs` | `settings.uptrend_strategy_keys = ['core-monthly-factor', 'default-uptrend']` (수동 SQL 우회 시나리오) → `list` 에 코어 상수 미포함 · warnings 1건 (`'새틀라이트 배열에 코어 상수 유입'`) · `default-uptrend` 만 통과 | unit |
| G-N11 | `positions[].strategy_key = c.strategyKey` | `engine/daemon.mjs:666` | 진입 시점 후보 배정값이 그대로 태그됨 (`c.strategyKey === 'aggressive-momentum'` → `positions[0].strategy_key === 'aggressive-momentum'`) | scenario |
| G-N11e | 종목 단위 배정 embedded 계산 (4회차 D4 · 6회차 Y8: **호출부** 검증) | `scripts/build-plan.mjs:886~897` (`planCandidate` 본문 아님) | `settings.uptrend_strategy_keys = ['strat-a', 'strat-b']` · `strat-a.stop_loss_pct = -4` · `strat-b.stop_loss_pct = -2` · 후보 X 가 두 전략 조건 모두 만족 → `X.strategyKey === 'strat-a'` (우선순위 첫 통과) · `X.stopLoss.price ≈ entry × 0.96` (strat-a 파라미터로 embedded) · `X.strategyKey` 로 다른 전략 파라미터 조회 시 다른 값 확인 | scenario |
| G-N11b | 코어 후보 통과 (§7.3 · R1 · 3회차 D5·D6) | `scripts/build-plan.mjs` | `capitalBucket === 'core'` 후보의 `strategyKey === 'core-monthly-factor'` 상수를 우선순위 배타가 재배정하지 않음 · **상수 아니면 throw** (fail-closed) | scenario |
| G-N11c | 코어 상수 시딩 확인 (3회차 D5·D6) | `0017_multi_strategy_settings.sql` | 마이그레이션 실행 후 `select * from strategies where strategy_key = 'core-monthly-factor'` 가 1행 반환 | sql |
| G-N11d | 새틀라이트 배정에서 코어 상수 제외 (3회차 D5·D6) | `scripts/build-plan.mjs` | `settings.uptrend_strategy_keys` 에 `'core-monthly-factor'` 가 실수로 들어가도 새틀라이트 후보 배정에서는 이 키가 사용되지 않음 (validateMapping 에서 거부되는 것이 정상 · 우회 진입 시 로그만) | unit |
| G-N12 | 옛 `resolveActiveStrategy` wrapper 정합 | `engine/state.mjs` | `list[0]` 이 있으면 `{ strategy, key }` · 없으면 warning | unit |
| G-N13 | GUI `validateMapping` 배열 형식 거부 | `gui/main/strategyFile.ts` | 빈 배열 · 중복 · 잘못된 상한 값 전부 error 반환 | unit |
| G-N13b | GUI `validateMapping` `strategies[k]` 존재 검증 (C2) | 같음 | `uptrend_strategy_keys = ['nonexistent']` + `strategies = { default: ... }` → `ok: false` · 에러 메시지에 `'nonexistent'` 포함 | unit |
| G-N13c | GUI `validateMapping` 코어 상수 거부 (3회차 D5·D6) | 같음 | `uptrend_strategy_keys = ['core-monthly-factor', 'default-uptrend']` → `ok: false` · 에러 메시지: `'core-monthly-factor 는 코어 상수 · 새틀라이트 배열에 넣을 수 없음'` | unit |
| G-N14 | 마이그레이션 승계 로직 | `0017_multi_strategy_settings.sql` | 실행 후 배열 컬럼에 옛 단일 값이 승계됨 (`uptrend_strategy_keys === [uptrend_strategy_key]`) | sql |
| G-N15 | FK 트리거 위반 시 저장 거부 | 같음 | `uptrend_strategy_keys = ['nonexistent']` → INSERT 실패 · `strategies` 에 실재하는 key 3개면 통과 | sql |
| G-N15b | **빈 배열 CHECK (5회차 X6 · B-14)** | 같음 | `uptrend_strategy_keys = '{}'::text[]` → `coalesce(array_length,0) >= 1` FALSE → INSERT 실패 (4회차 이전 규칙은 통과했음) | sql |
| G-N16 | **rollover 층 1 (5회차 X8 · §11)** | `scripts/rollover-lines.mjs` | 새틀라이트 `pos.strategy_key = 'default-uptrend'` · 국면 `SIDEWAYS` · 종료가격 계산 시 `strategies['default-uptrend'].stop_loss_pct = -4` 사용 (SIDEWAYS 국면값 -3 이 아님) · `rolloverChanges` 에 `strategy:default-uptrend` 명시 | scenario |
| G-N16b | **rollover 층 2 fallback (5회차 X8 · §11.4)** | 같음 | `pos.strategy_key = null` (옛 포지션) 또는 `strategies` 에 없는 key → 국면값 재계산 · 경고 로그 `regime-fallback:<regime>` · 4회차까지 동작과 동일 | scenario |
| G-N16c | **rollover 손절선 상향만 (5회차 X9 · 운영규칙 2)** | 같음 | 국면 UPTREND (-4) → 익일 SIDEWAYS (-3) 전환 · 진입 당시 전략 `default-uptrend` 유지 · 새 손절선 = `종가 × (1-4/100)` · 기존 손절선보다 낮으면 **기존 유지** · 위면 상향 | scenario |
| G-N16d | **rollover strategies 로드 실패 (5회차 §11.5)** | 같음 | `state/strategies.json` 파일 없음 · rollover **exit 0** (실패 아님) · 전 포지션 층 2 fallback · 카톡 wrapper 1건 호출 (spy) · 마커 파일 존재 확인 | scenario |
| G-N16e | **rollover 코어 선행 가드 유지 (③ §4.5.1)** | 같음 | `pos.capitalBucket = 'core'` · `pos.strategy_key = 'core-monthly-factor'` → `rolloverChanges: ['코어 — 라인 재배치 없음']` · 손절·익절 unchanged (④ 가 이 축을 건드리지 않았음 검증) | scenario |
| G-N17 | **§7.2 X1 순환 해소 (`strategyEligible` 순수 술어)** | `scripts/build-plan.mjs` | `strategyEligible` 이 `entry.splits[0]`·`minPrice`·`budgetKRW` 를 참조하지 않음 (grep) · **시그니처에 `candidate` 인자가 없음** (7회차 Z1) · 전략 적격성만 (`active`·**`allow_new_entry`**·`allowed_regimes`·코어 배제·tp2 · 9회차 V2) | unit |
| **G-N24** | **전략별 `allow_new_entry` 정지 — 장전 축 (9회차 V2 · `order:`)** | `scripts/build-plan.mjs::strategyEligible` | `list = [A(allow_new_entry=true, **max_positions=2**), B(false, max_positions=3)]` · 후보 6종 → **A 에 2종만 배정 · B 는 0건 · 나머지 4종 탈락** (`assigned.length === 2`). ⚠️ **A 정원을 2로 고정하는 것이 이 테스트의 핵심이다** (10회차 Q4) — 정원을 안 박으면 A 가 6종을 다 가져가 **그 줄 없는 구현도 통과**한다 (동어반복) | unit |
| **G-N25** | **`max_positions` 상한 검증 (11회차 T1 · `money:` · 10회차 차단 3)** | `scripts/apply-plan.mjs` §8.4 | `plan.capitalPlan.regimeMaxPositions = 150` → **exit 1** (`intIn('regimeMaxPositions', 0, 100)`). ⚠️ **11회차 이전 구현(`Number.isInteger && >= 0`)은 이 케이스를 통과시킨다** — 그러면 `risk.mjs:320` 동시보유 상한이 150 = 사실상 해제. 경계: `100` 통과 · `101` 거부 · `-1` 거부 · `3.5` 거부 | scenario |
| **G-N25b** | **수치 손상은 끝까지 수치 손상인 채로 흐른다 (11회차 T1 · 3지점 연쇄 · **12회차 T2: 수치 케이스만**)** | `state.mjs`·`build-plan.mjs`·`apply-plan.mjs` | **수치 손편집 3케이스 전부 apply-plan exit 1:** `uptrend_max_positions: "150"` (문자열이지만 `Number("150") = 150` finite) · `uptrend_max_positions: 150` (숫자) · `uptrend_max_positions: 150.5` (소수). 경로: `loadSettings` **고치지 않음** + stderr 1건 → `build-plan:655` **`Number(...) \|\| 0` 세탁 없음** → `computeCapitalPlan:499` `Number.isFinite ? v : 0` 이 유한값 유지 (150 · 150.5 는 finite) → 스냅샷 `regimeMaxPositions: 150 / 150.5` → `apply-plan:321` `intIn(0,100)` **exit 1**. ⚠️ **세 지점 중 하나라도 값을 "고치면" 이 테스트가 실패한다** — 그것이 이 케이스의 존재 이유다. **⚠️ 12회차 T2 정정: 비수치 케이스 (`"abc"`·`null`·`{}`) 는 이 테스트가 판정하지 않는다** — 그것은 G-N25c 가 잡는다 (§6.3 표 · 두 층 방어) | scenario |
| **G-N25c** | **비수치 손상은 `computeCapitalPlan:499` 접기가 안전 방향으로 종결 (12회차 T2 신설)** | 같음 + `engine/risk.mjs:320` | 비수치 손편집 3케이스: `uptrend_max_positions: "abc"` (비수치 문자열) · `null` · `{}` (객체). 경로: `loadSettings` 그대로 흘림 + stderr → `build-plan:655` `Number("abc") = NaN` (세탁 없음) → `computeCapitalPlan:499` `Number.isFinite(NaN) → 0` **접기** → 스냅샷 `regimeMaxPositions: 0` → `apply-plan:321` `intIn(0,100)` 0 통과 · **exit 0** (계획 저장) → `risk.mjs:320` 매 tick `positionsCount >= 0` 참 → **진입 0건** (안전 방향). ⚠️ **§4.2 를 뒤집어 손상값을 기본값 5 로 되돌리는 구현은 스냅샷이 5 가 되어 진입이 나가고 이 테스트가 실패한다** — 그것이 이 케이스의 존재 이유다 (10회차 U2 · 11회차 T2 회귀 방지). ⚠️ **§6.3 `Number.isFinite` 접기를 fail-closed (throw) 로 바꾸는 구현은 apply-plan 을 태우지 못하고 build-plan 이 예외로 죽어 계획 자체가 생성되지 않는다** — 그 방향은 11회차 확정 chain 을 뒤집으므로 채택하지 않는다 (§6.3 두 층 방어 표 · 개정 이력 12회차 T2 근거 ⓑ) | scenario |
| **G-N24c** | **전략별 `allow_new_entry` 정지 — tick 축 (10회차 U3 · `order:`)** | `engine/daemon.mjs` 후보 루프 | 계획에 `strategyKey='B'` 후보가 실려 있고 `strategies['B'].allow_new_entry === false` → **`evaluateEntry` 가 호출되지 않는다** (그 후보 스킵) · `strategies['A'].allow_new_entry === true` 후보는 정상 판정. ⚠️ **`strategies === null` (로드 실패) 이면 게이트를 통과해야 한다** — `?.` 규약 · 그 경우 방어는 §6.1 fallback 이 담당 | unit |
| **G-N24b** | **전 전략 정지 = 국면 진입 0 (9회차 V2 · 층 2)** | 같음 + `engine/daemon.mjs` | 전 전략 `allow_new_entry=false` → `strategyEligible` 이 전부 false → **후보 0건** · 동시에 §6.1 OR 도 false → tick 게이트도 차단 (이중). 두 층이 각각 독립으로 잡는지 확인 | unit |
| **G-N21** | **전략별 정원 소진 (7회차 Z1 · 6회차 차단 1 회귀 축)** | `scripts/build-plan.mjs::assignByPriority` | `uptrend_strategy_keys = ['strat-a','strat-b']` · `strat-a.max_positions = 2` · `strat-b.max_positions = 3` · 후보 6종 (입력 순서 T1~T6) → **T1·T2 = `strat-a`** · **T3·T4·T5 = `strat-b`** · **T6 은 배정 실패** (전 전략 정원 소진 · `skipped` 에 사유) · `assigned.length === 5`. ⚠️ **`T3·T4·T5 = strat-b` 단언이 동어반복 방지 축이다** — `left` Map 을 뺀 naive 구현은 6종 전부 `strat-a` 가 되어 이 단언에서 실패한다 (8회차: 7회차의 G-N21b 를 별도 ID 로 세지 않고 이 주석으로 강등 · 리뷰어 `yagni:`) | unit |
| **G-N21e** | **실효 부등식 경고 — 2전략 (8회차 W3)** | `scripts/build-plan.mjs` | 배열 원소 2개 + `strategies[list[0]].max_positions = 5` + `<regime>_max_positions = 5` → **경고 로그 1건** · **계획은 정상 저장** (exit 0) · 부등식이 참 (`3 < 5`) 이면 경고 0건 · 배열 원소 1개면 경고 0건 | unit |
| **G-N21f** | **실효 부등식 경고 — 3전략 (10회차 Q2 · P5 를 테스트로 잠근다)** | 같음 | 배열 3원소 · `max_positions = [2, 3, 2]` · `<regime>_max_positions = 5` → **`Σ(list[0..1]) = 5 >= 5` 이므로 경고 발화** (`<k>` = **3**). ⚠️ **`list[0]`-only 구현은 `2 < 5` 로 보고 경고를 내지 않아 이 케이스에서 실패한다** — 그것이 이 테스트의 존재 이유다 (동어반복 방지). `max_positions = [2, 2, 2]` · 상한 7 이면 `Σ = 4 < 7` 이라 경고 0건 | unit |
| **G-N21c** | **`max_positions = 0` 전략은 후보를 받지 않는다** | 같음 | `strat-a.max_positions = 0` (`0006:45` CHECK 가 `>= 0` 이라 합법) → 전 후보가 `strat-b` 로 · `strat-a` 배정 0건 · 에러 아님 | unit |
| **G-N21d** | **전략별 정원 vs 국면 총 상한은 별개 축** | `scripts/build-plan.mjs` | 전략 정원 합 5 · `regimeMaxPositions = 3` → 배정은 5종이지만 `allocateCandidates:524~527` 이 3종으로 자른다 (§6.3 바깥 `min`) · 반대로 정원 합 2 · `regimeMaxPositions = 5` → 2종 | unit |
| G-N17b | **§7.2 X2 호가 방향 (loss=floor · profit=ceil)** | 같음 | 배정된 후보의 `stopLoss.price` 가 KOSDAQ 종목에서 `floorToTick` 방향 (틱 아래) · `takeProfit[0].price` 가 `ceilToTick` (틱 위) 확인 · `round` 로 계산 시 실패해야 함 | unit |
| G-N17c | **§7.2 X3 새틀라이트 tp2 필수 (6회차 P3 · 사전 필터)** | 같음 | 새틀라이트 전략 `take_profit_2_pct = null` → **`strategyEligible` 이 false** (그 전략은 배정 대상에서 빠지고 후보는 다음 전략으로) · 사전 필터가 없으면 `planCandidate:230` 에서 `params.takeProfit2Pct 없음/비수치` 로 후보가 탈락해 원인이 안 남는다 | unit |
| G-N17d | **§7.2 X4 입력 순서 = 배정 순서** | 같음 | 스크리너 출력 순서 (`inputs` 배열) 를 유지 · `conviction` 기반 재정렬 없음 · 실측 `build-plan.mjs:768` 주석 + `:855` 후보 루프 (`for (const c of inputs)`) 순서 그대로 배정 확인 | unit |
| G-N18 | **필수 필드 fail-closed (6회차 Y3 — 회귀 테스트)** | `scripts/apply-plan.mjs:312~317` | `coreBudgetKRW`·`satelliteBudgetKRW` 부재 → exit 1. **④ 신설분 아님** (② `finiteGte0` 5종이 이미 이행) · `grep -n "?? 0" scripts/apply-plan.mjs` 매치 3건이 전부 fail-closed 임을 함께 확인 (`:80` 루프 가드 · `:152` 합계 100 · `:447` **주석**) | scenario |
| G-N20 | **`strategyToParams` export 실효 (6회차 Y1 · 5회차 C1)** | `engine/state.mjs` | `import { strategyToParams } from '../engine/state.mjs'` 가 `build-plan.mjs`·`rollover-lines.mjs` 에서 **SyntaxError 없이** 해석됨 · `engine/daemon.mjs` 안에 중복 정의가 남아 있지 않음 (grep 매치 1건) · snake→camel 8필드 매핑 결과가 이관 전과 동일 | unit |
| G-N19 | **§6.5 X10 시그니처 유지** | `engine/risk.mjs` | `evaluateEntry` 시그니처가 4인자 (`candidate, price, portfolio, regimeParams`) 그대로 유지 · 5인자 호출은 코드에 없음 (grep) | unit |
| **G-N22** | **일일손실 한도 = 가장 엄격 (7회차 Z2 · 8회차 W1 `money:`)** | `engine/daemon.mjs:1445` | `list = [느슨(-5), 엄격(-3)]` 순서 (느슨이 배열 첫 자리) → **`-3`** (`Math.max` · §6.4 · **8회차 W1: `Math.min` 이면 `-5` 가 나와 실패해야 한다**) · 순서를 뒤집어도 `-3` · `list` 가 비면 `paramsFor` fallback 경로로 떨어지고 `strictestOf` 미호출 (§12 불변식 11). ⚠️ **이 테스트가 6회 동안 살아남은 부호 오류를 잡았다** — 회귀 축으로 반드시 남긴다 | unit |
| **G-N23** | **`exposure_pct` 타입 계약 3곳 일치 (7회차 Z3 · `money:`)** | `0017` · `strategyFile.ts` · `apply-plan.mjs` | GUI `validateMapping` 에 `50.5` → `ok: false` (`Number.isInteger`) · **`loadSettings` 는 `50.5` 를 그대로 반환하고 stderr 1건만 남긴다** (10회차 U2 · ⚠️ **기본값 100 으로 되돌리면 실패해야 한다** — 그것이 9회차 `money:` 결함이었다 · 11회차 T2 정정) · **`build-plan` 도 세탁하지 않는다** (T1-a) · apply-plan `intIn(0,100)` 이 `50.5` → **exit 1** (계획 저장 안 됨). **⚠️ DB 는 방어축이 아니다** — Postgres `int` 컬럼은 `50.5` 를 **반올림해 조용히 저장**한다 (8회차 정정 · 7회차의 "절삭/거부" 는 틀렸다). **네 곳 중 실효 방어는 GUI·loadSettings·apply-plan 셋이다** | sql + unit |

### 15.2 드라이런 시나리오

**시나리오 A: 다전략 활성 (2개) · 정상 편성 (7회차 Z1 재작성 — 6회차 시나리오는 통과 불가였다)**
1. `settings.uptrend_strategy_keys = ['default-uptrend', 'aggressive-momentum']` (배열 순서 = 우선순위) · 두 전략 모두 `allowed_regimes` 에 `UPTREND` 포함 · `take_profit_2_pct > 0`
2. `strategies['default-uptrend'].max_positions = 3` · `strategies['aggressive-momentum'].max_positions = 3` · `settings.uptrend_max_positions = 6`
3. `regime = UPTREND` · 후보 6종목 (스크리너 출력 순서 T1~T6)
4. `build-plan --dry-run` → **T1·T2·T3 = `default-uptrend`** (첫 전략이 정원 3을 채운다) · **T4·T5·T6 = `aggressive-momentum`** (정원이 넘어간다)
5. `apply-plan --dry-run` 통과 · `plan.candidates[].strategyKey` 가 3+3 으로 갈리는지 검증 · 각 후보의 `stopLoss.price` 가 **배정된 전략의 `stop_loss_pct`** 로 계산됐는지 확인 (embedded 분기)

> **⚠️ 6회차 시나리오 A 는 어떤 구현으로도 통과할 수 없었다.** *"후보 6종 (aggressive 조건 3종 · default 조건 3종) → 처음 3종은 `aggressive-momentum`"* 이라 적었는데, 배열 순서는 `['default-uptrend', 'aggressive-momentum']` 이고 술어는 후보를 보지 않으므로 실제 결과는 **6종 전부 `default-uptrend`** 다. 시나리오가 스펙의 vacuousness 를 스스로 증명하고 있었다 (6회차 리뷰 차단 2).

**시나리오 B: 국면 상한 초과**
1. `settings.uptrend_max_positions = 3`
2. 후보 5종목 편성 시 → build-plan 이 후순위 2종 제외
3. `apply-plan` 이 5종을 억지로 넣으면 → exit 1

**시나리오 C: 국면 노출 상한 (6회차 Y4 재작성 — 상한이 어디서 걸리는지가 바뀌었다)**
1. `settings.uptrend_exposure_pct = 50` · `baseEquityKRW = 10M` · `satellitePct = 100` → `regimeSatelliteCapKRW = min(10M, 5M) = 5M`
2. 후보 3종 각 4M · 합계 12M
3. **정상 경로:** `build-plan` 의 `allocateCandidates` 가 잔액 부족으로 2·3번 후보를 제외한다 (로그 `<ticker> 새틀라이트 예산 잔액 1,000,000원 < 요구 4,000,000원 — 후보 제외(축소하지 않는다)`) → 계획에는 1종만 남고 `apply-plan` **통과**
4. **LLM 경로 (억지 계획):** 3종을 그대로 담은 계획을 넣으면 `apply-plan.mjs:459~460` 이 거부 → exit 1 · 로그 `새틀라이트 예산 합계(12000000)가 새틀라이트 상한(5000000)을 넘음`
5. 두 축 모두 **④ 가 새로 쓴 코드가 아니다** — `regimeSatelliteCapKRW` 값만 바뀌었다

**시나리오 C-2: 미설정 모드 + 국면 노출 상한 (6회차 Y5 · 회귀 축)**
1. `core_pct = 0`·`satellite_pct = 0` (실측 `seed-strategies.mjs:72~76` 기본값) → `unsetFallback = true` · `satelliteBudgetKRW = base`
2. `settings.uptrend_exposure_pct = 60` · `base = 10M` → `regimeSatelliteCapKRW = 6M`
3. `apply-plan` **통과해야 한다.** ④ 가 `:338~340` 등호 검사를 고치지 않으면 여기서 `미설정 모드에서는 기준자산(10000000)과 같아야 함: 6000000` 으로 **정상 계획이 거부된다**

**시나리오 C': `plan.capitalPlan.baseEquityKRW` 필드 부재 (3회차 D3)**
1. `build-plan` 이 `plan.capitalPlan.baseEquityKRW` 필드를 누락한 계획 파일 (수동 조립)
2. `apply-plan` → exit 1 · `plan.cashKRW` 도 탑레벨 `plan.baseEquityKRW` 도 폴백 아님 (② §354 잠금 필드 준수)

**시나리오 F: 활성 전략 결정 실패 fallback (3회차 D1)**
1. `state/settings.json` 삭제 or `<regime>_strategy_keys = []`
2. 데몬 기동 → `currentRegimeParams` fallback 경로 진입
3. 반환값: **`maxPositions === 0`** · `allowNewEntry === false` · `regimeMaxPositions`·`regimeExposurePct` **필드 부재** (7회차 Z5·Z6)
4. 카톡 wrapper 1건 호출 (spy) · `state/notif-strategy-fallback-<date>.json` 마커 생성
5. 두 번째 tick 에서 다시 fallback 발생해도 카톡 0건 (rate limit) · 로그만
6. 신규 진입 0 확인 (다른 게이트도 걸리지만 이 fallback 이 첫 게이트)

**시나리오 G: 코어 상수 시딩 부재 (3회차 D5·D6 회귀 방지)**
1. `0017` 마이그레이션에서 `core-monthly-factor` 시딩 조항을 임시 제거 (수동 실험)
2. ③ 이 코어 후보에 상수 심음 · `apply-plan` §8.2 FK 검증
3. → exit 1 · 에러: `strategies 에 없음: core-monthly-factor`
4. 이 시나리오가 통과해서는 안 됨을 확인하고 시딩 조항 복원 · 재실행 시 통과

**시나리오 D: `strategyKey` 미존재 fail-closed**
1. 후보에 `strategyKey: 'nonexistent'`
2. `apply-plan` → exit 1 (`strategies 에 없음: nonexistent`)
3. 데몬 소비 시나리오: `apply-plan` 이 잡음 · 데몬은 못 받음

**시나리오 E: 진입 당시 전략 유지 — tick + rollover (SystemDesign §5.2.1 · 5회차 X8 강화)**
1. `default-uptrend` 로 진입 · `positions[0].strategy_key === 'default-uptrend'`
2. `settings.uptrend_strategy_keys = ['aggressive-momentum']` 로 변경 · 데몬 재기동
3. **tick 축:** 매 tick 손절 판정이 `positions[0].stopLoss` embedded 값 사용 (전략 조회 없음)
4. **rollover 축 (5회차 신설):** 익일 `rollover-lines.mjs` 가 `strategies['default-uptrend']` 로 재계산 (aggressive-momentum 이 아님) · `patch.stopLoss.pct === -4` (default-uptrend 값) · **`SIDEWAYS` 국면값 -3 도 아님** (진입 당시 전략의 국면 파라미터 유지)
5. 청산까지 `default-uptrend` 규칙으로 관리됨 확인 · tick 축·rollover 축 **둘 다** 진입 당시 전략을 원천으로 삼음

**시나리오 H (신설 · 5회차 X8): rollover 층 2 fallback (옛 포지션)**
1. `positions[0].strategy_key = null` (② 이전 진입)
2. `state/strategies.json` 정상 로드 · 그 안에 조회할 키가 없음
3. rollover 실행 → 층 2 (`regime-fallback:UPTREND`) 진입 · 국면값 (`regime.params.stopLossPct = -4`) 로 재계산
4. 경고 로그 `⚠️ <ticker> rollover: strategy_key=null 조회 실패 · 국면값으로 fallback` · exit 0
5. 4회차까지 (전 포지션이 국면값 대상) 와 동작 동일 · 신규 포지션만 층 1 우선

**시나리오 I (신설 · 5회차 §11.5): rollover strategies 로드 실패**
1. `state/strategies.json` 삭제
2. `rollover-lines.mjs` 실행 → 전 포지션 층 2 fallback · exit 0 · 카톡 1건
3. 다시 실행 → 층 2 fallback · 카톡 0건 (rate limit · 마커 `state/notif-rollover-strategies-fail-<date>.json`)

### 15.3 실운영 통과 조건

- ⑤ 착수 전 데몬 24시간 드라이런 정상 (사용자 파티션)
- G-N1~G-N25c (하위 항목 포함 · **실측 57개** · 13회차 유지) 전부 ✅.
  > **⚠️ 총계는 세어서 적는다 (9회차 P3 · 10회차 Q3 · 11회차 재산정 · 12회차 재산정 · **13회차 유지**).** 7회차 "44" · 8회차 "43" · 9회차 "50/52" · 10회차 이력 "52" 는 **전부 증감만 더한 값이었고 틀렸다** (8·9·10회차 리뷰가 세 번 연속 지적했다). **13회차 시점: §15.1 표의 데이터 행 59 − 취소 표기 2 (`~~G-N7~~` · `G-N9c`) = 57.** 13회차는 문서 잔재 정정만 이라 총계 무관 (신설 0 · 삭제 0 · 12회차 값 그대로). 종결 요건이 숫자로 검증 가능해야 하므로 **표를 고칠 때마다 다시 센다** — `awk '/^\| ID \| 검증 대상/,/^### 15.2/' <파일> | grep -cE "^\| \*?\*?~?~?G-N"` 에서 취소 2건을 뺀다. **동어반복 방지 축은 G-N21 의 `T3·T4·T5 = strat-b` 단언과 G-N22 의 `-3` 단언 둘이다** — 전자는 정원 없는 구현을, 후자는 `Math.min` 부호 오류를 실제로 실패시킨다 (③ 이 G-M35·G-M44 로 쓴 방식). **12회차 신설: G-N25c 는 §4.2 를 뒤집는 구현을 실제로 실패시킨다** (스냅샷 값 조사). **G-N9·G-N9e·G-N9f·G-N10·G-N18 은 ④ 신설분이 아니라 ② 구현의 회귀 테스트다** (6회차 Y3·Y4) — ④ 개정 후에도 통과해야 한다는 뜻이지, ④ 가 그 코드를 쓴다는 뜻이 아니다.
- `supabase-selftest.mjs` 통과 · **`schema_version` 은 올리지 않음** (개정 이력 C1 참조 · `postgres_changes` 3종 유지)
- 옛 포지션 시나리오 (§11B) 3종 전부 정상 · **rollover 시나리오 (G-N16~G-N16e) 전부 정상**

---

## 16. 리뷰어에게

### 13회차 필수 확인 (이번 개정 초점)

**12회차 리뷰 판정 인용:** *"정정 후 리뷰 없이 구현 착수 허가"*. 이 회차가 지목한 C1·C2 는 매매 로직 축이 아니라 문서 잔재 정정 (파일명·라인번호 대체) 이라 별도 리뷰 없이 진행 가능 판정.

**13회차가 반영한 것:**
- **C1 (마이그레이션 파일명 잔재 6곳)** — `0016_multi_strategy_settings` → **`0017_multi_strategy_settings`**. 지점: §1.5·§11.1 DB 배열 컬럼·§12 불변식 17·§15.1 G-N11c·G-N14·§15.2 시나리오 G. 실측 근거: `supabase/migrations/0017_multi_strategy_settings.sql` 신설 완료 · `0016_monthly_track.sql` ③ 점유.
- **C2 (옛 라인번호 잔재 6곳 + 근거 인용 2곳)** — `:1463`→**`:1445`** · `:1464~1466`→**`:1447`** · `:1467~1476`→**`:1449~1458`** · `:1478`→**`:1460`** (실측 근거: `strategyToParams` 이관 후 함수 삭제로 위로 올라감). `daemon.mjs:405`→**`state.mjs:132`** (allow_new_entry 소유주 이동). `daemon.mjs:1423`→**`daemon.mjs:1405`** (loadStrategies 기동 1회 로드 자리).
- **grep 자체 발견 5자리** — §6.4 코드주석 (라인 827·829) · §6.1 코드주석 (라인 1155~1156) · §12 불변식 3c (라인 1907) · §16 유지 확인 §6.4 항목 (라인 2429) · §11.6 층 1 근거 (라인 1876) 전부 정정.

**착수 시 실행한 grep (11회차 규율 ②번 실효 검증 겸):**
```
grep -rn ":1463\|:1464~1466\|:1467~1476\|:1478\|daemon\.mjs:405\|daemon\.mjs:1423\|0016_multi_strategy_settings\|마이그레이션.*`0016`\|`0016`.*마이그레이션" docs/WORK-2026-08-30-strategy-engine-04-multi-strategy.md
```

**개정 규율 ②번 위반 재발 방지 (13회차 신설 조항):** *"라인번호·파일명·함수명 갱신 시 다음 세 축을 반드시 별도 grep 한다: ① 파일명 · ② 함수명 · ③ 라인번호."* 문단명 목록 (§14·§15.1·§12·§16) 만으로는 부족하다는 것이 12회차의 교훈. 개정 이력 13회차 항목에 명시.

**⚠️ 확인 지점:**
- **회귀 0건.** 12회차 확정 조항 (안 A 근거 · G-N25b/G-N25c 성공조건 분리 · §6.3 두 층 방어 표 · §8.4 대칭 단락) 이 뒤집힌 곳 없음. 11회차 이전 승인 항목 (T1~T4·U1~U3) 도 유지.
- **총계 유지 (G-N: 57).** 신설 0 · 삭제 0. 세는 명령 §15.3.
- **매매 로직 축 신설 0건.** mechanical 대체만이라 별도 리뷰 없이 구현 착수 가능 판정 재확인. **남는 실질 결함이 없다면 구현 착수 허가 확정**을 명시해 달라.

### 12회차 필수 확인 (이전 개정 · 보존)

**11회차 리뷰가 실측으로 확인한 것 (재확인 불필요):**
- **T1 세 지점 chain 실효** (§4.2 `intOrKeep` · §6.3 `Number(...) || 0` 세탁 제거 · §8.4 `intIn`) — 하나라도 값을 "고치면" 나머지 둘이 무의미. 이 chain 을 뒤집는 결함은 12회차에 만들지 않았다.
- **T2 G-N23 성공조건 정정** (50.5 그대로 반환 + stderr + apply-plan exit 1).
- **T3 §4.2 8회차 옛 주석 삭제** (남은 주석이 한 방향만 말한다).
- **T4 §7.4b 교차참조 3곳** (§6.5·§7.4 본문·코드블록) — U3 게이트가 §7.4 만 읽어도 빠지지 않는다.
- **개정 규율 ②번** (절 고치면 참조 지점 grep · 매번 볼 네 곳: §14·§15.1·§12·§16) 명시.

**⚠️ 이번 회차의 무게중심은 T2 (G-N25b 성공조건 상충) 하나다.** T1 (문서·실측 어긋남) 은 규율 ①번의 실효 문제이고 매매 로직을 만들지 않는다.

**병행 트랙 실측 (2026-09-02 · 착수 시 재확인 필수):**
- `engine/state.mjs:122 export function strategyToParams` · `engine/daemon.mjs:76 import` · `:404` 소비자 · daemon.mjs 안 중복 정의 0건
- `supabase/migrations/0017_multi_strategy_settings.sql` 신설 완료 (0016 은 ③)
- `scripts/seed-strategies.mjs:74~75 'core-monthly-factor': { ... }` 시딩 완료

**차단 2건 반영 확인 지점:**
- **T1 (개정 규율 ①번 실효)** — §14 배정표 세 행 (`strategyToParams` 이관 · 마이그레이션 · seed 시딩) 이 **"완료 · 실측 라인"** 로 재작성됐는가? 마이그레이션 파일명이 §3.2·§14 둘 다 **`0017`** 인가? 개정 이력 12회차 항목이 실측 인용을 담고 있는가? **12회차의 신규 인용이 전부 grep 매치 후에 심어졌는가** (§14 3행·§6.3 표 6열·§8.4 한 단락·G-N25c 성공조건 6단계 경로)?
- **T2 (G-N25b 상충 · `bug:`)** — §15.1 G-N25b 성공조건이 **수치 케이스만** 담는가 (`"150"`·`150`·`150.5` 세 경계 apply-plan exit 1)? G-N25c 신설이 **비수치 케이스** (`"abc"`·`null`·`{}`) 를 다루고, **apply-plan exit 0 + risk.mjs 상한 0 = 진입 없음** 을 성공조건으로 잡는가? §6.3 "두 층 방어" 표가 세 손상 유형 (수치 · 비수치 · 부재) 을 각각 잡는가? §8.4 에 *"비수치는 §6.3 이 이미 접었다"* 한 단락이 있는가?

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **안 A (성공조건 축소) 가 옳은 방향인가.** 대안 안 B (`build-plan.mjs:499` 를 fail-closed 로 강제) 는 11회차가 확정한 "T1 은 세 지점 chain 이다" 를 뒤집는다. **§6.3 두 층 방어 근거 3개 (ⓐ ⓑ ⓒ) 가 성립하는가**? 특히 ⓑ 의 "다른 필드의 `Number.isFinite` 접기도 전수 grep 정정 대상" 이 사실인가 (`build-plan.mjs` 다른 자리에 같은 접기 패턴이 몇 곳 있는가)?
- **G-N25c 가 결함 되살리기를 실제로 실패시키는가.** 성공조건이 "§4.2 를 뒤집어 손상값을 기본값 5 로 되돌리는 구현" 을 잡는 축과 "§6.3 접기를 throw 로 바꾸는 구현" 을 잡는 축 둘 다를 담아야 한다.
- **12회차가 새로 만든 결함이 없는가.** §6.3 표 · G-N25c · §8.4 대칭 한 단락 · §14 재작성 3행 · §3.2 파일명 정정은 전부 이번 회차 신설분이다.
- **승인 가능한 상태인가.** 12회차다. 차단 추이 6·6·7·14·3·6·4·2·3·4·**?**. 남으면 목록을, 남지 않으면 **승인 + 구현 전면 착수 허가** 를 명시해 달라.

### 11회차 필수 확인 (이전 개정 · 보존)

**10회차 리뷰가 실측으로 승인한 것 (재확인 불필요):**
- **U2 방향 옳다** — 폭발 반경 우려 불성립 (`settings.<regime>_*` 는 전역 파라미터라 손상되면 애초에 옳은 계획이 없다) · **카톡 승격 불필요** (stderr 가 `gui/main/daemonControl.ts:528~535` → `:432 readLogTail` · `premarket.ts:182~185` 로 **이미 GUI 화면에 뜬다**)
- **U3 옳다** — §7.4 취소(값 재계산)와 §7.4b(불리언 조회)는 다른 축 · `strategies === null` → §5.2 절차 3 → §6.1 → `risk.mjs:319` 전면 차단이므로 **`?.` fail-open 의 바깥 층이 닫혀 있다**
- **U1 §5 잔재 0건** · 총계 검증 ✓ · G-N21f 실효 ✓ · **회귀 0건** · 신규 인용 전수 일치

**⚠️ 이번 회차의 무게중심은 T1 하나다 (`money:`).** 나머지 셋은 문서 상충이었다.

**T1 경로 (실측):** `uptrend_max_positions: 150` 손편집 → `loadSettings` 가 **고치지 않고 흘림** (10회차 U2) → **`build-plan:655` `Number(...) || 0` 이 세탁** (문자열 `"150"` 도 150 으로) → `computeCapitalPlan:499` 통과 → 스냅샷 150 → **`apply-plan:321` `Number.isInteger && >= 0` 에 상한이 없어 통과** → `risk.mjs:320` 동시보유 상한 **150 = 사실상 해제**. 세 지점을 함께 고쳤다.

**차단 4건 반영 확인 지점:**
- **T1 (`money:`)** — §8.4 `intIn('regimeMaxPositions', 0, 100)` 신설이 **6회차 Y3 "§8.4 신설 없음" 을 여는 것이 정당한가** (Y3 취지는 "② 가 이미 잠근 것을 다시 쓰지 마라" 였고 이것은 ② 가 잠그지 않은 축이다)? §6.3 의 `Number(...) || 0` 세탁 제거가 `computeCapitalPlan:499` (`Number.isFinite ? v : 0`) 와 정합한가 — **비수치가 0 으로 접히면 "진입 없음" 이라 안전 방향인가**? 상한 `100` 이 §3.1 CHECK·§10.4 GUI·§4.2 `intOrKeep` 과 같은 값인가? **G-N25·G-N25b 가 이 연쇄를 잠그는가** (특히 G-N25b: 세 지점 중 하나라도 고치면 실패해야 한다)?
- **T2** — G-N23 성공조건이 §4.2 U2 와 이제 같은 말을 하는가? (**테스트가 결함을 되살리는 구현을 요구하던 상태**였다)
- **T3** — §4.2 코드블록에서 8회차 옛 주석이 사라졌는가? 남은 주석이 한 방향만 말하는가?
- **T4 (`order:`)** — §6.5 두 곳 · §7.4 본문·코드블록에 §7.4b 교차참조가 박혔는가? **§7.4 만 읽고 구현해도 게이트가 빠지지 않는가** (코드블록에 게이트 줄을 넣었다)?

**권고 7건 + 개정 규율 확장:**
- §5.1 wrapper `regimeData` · 개정 이력 총계 **56** (11회차가 G-N25·G-N25b 를 더했다 · **다시 세어 달라**) · §6.5 `candidateStrategyParams` 잔재 삭제 · §7.5 "§7.4 게이트" → 실존 3층 · **§16 유지 확인 2건 답 기입**(§6.3 참고값→정원 · §4.2 승계 축) · §7.4b FK 한 줄.
- **⚠️ "개정 규율" 에 ②번을 신설했다** — *"절을 고치면 그 절을 가리키는 곳을 함께 grep 한다"* + **매번 볼 네 곳** (§14 배정표 · §15.1 테스트 표 · §12 불변식 · §16 유지 확인). **8·9·10회차가 세 회차 연속 이 패턴으로 차단을 받았다.** 이 조항이 실효를 갖는지 봐 달라 — 11회차 자신이 그 패턴을 또 밟았는지 포함해서.

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **T1 이 마지막 세탁 지점인가.** `settings` 값이 매매 파라미터가 되기까지 거치는 변환을 **전수로** 따라가 달라 — `loadSettings` → `build-plan:655` → `computeCapitalPlan` → 스냅샷 → `apply-plan` → `allocateCandidates` → `risk.mjs`. **`Number(...)`·`|| 0`·`?? 0`·`parseInt` 같은 조용한 변환이 다른 필드에도 있는가?**
- **11회차가 새로 만든 결함이 없는가.** §8.4 `intIn` · §6.3 세탁 제거 · G-N25/G-N25b · 개정 규율 ②번은 전부 이번 회차 신설분이다.
- **승인 가능한 상태인가 · 구현 착수 가부.** 10회차가 *"조건부 병행 가능 — §14 선행 3건(`strategyToParams` 이관 · 마이그레이션 `0016` · seed 시딩)은 차단 어디에도 안 걸린다"* 로 판정했다. **11회차 후에도 그 판정이 유지되는가, 아니면 전면 착수 가능한가?**

### 10회차 필수 확인 (이전 개정 · 그대로 보존)

**9회차 리뷰가 확인해 준 것:** **V1 완전히 닫힘** (`Math.min`·`+Infinity` 는 취소선 표에만 · 빈 배열 반전 서술이 코드 추적과 일치) · **전략별 필드 전수 확인에서 `allow_new_entry` 외 추가 결함 없음** (`0006` 컬럼 14개 전수) · **회귀 0건** · **9회차 신규 인용 전수 grep 일치** · 실효 부등식 n-일반화 산술 정합 · §10.3 경고가 §7.2 와 **같은 부등식·같은 조건** · `loadSettings` 호출 빈도 문제 없음 (기동 1회 + build-plan 1회).

**⚠️ 차단 3건 중 2건은 9회차가 만든 것이다 — 이번 회차는 그것을 되돌린 것이 본체다.**

**개정 착수 시 실측한 grep (2026-09-02 · 전부 매치 확인 후 인용):**
- `engine/daemon.mjs:1423` `strategies = loadStrategies()` (기동 1회 로드) · `:405` `allowNewEntry: strategy.allow_new_entry` → U3 근거
- `gui/renderer/src/components/StrategiesView.tsx:345~347` `{!s.allow_new_entry && (<span …>진입 잠금</span>)}` → Q9 의미론 근거
- `scripts/build-plan.mjs:608`·`:618~622` → U1 근거 (`regime` 문자열 / `regimeData` 객체)
- §15.1 표 데이터 행 **56** · 취소 **2** → 총계 **54** (Q3 · 세는 명령을 §15.3 에 적어 뒀다)

**차단 3건 반영 확인 지점:**
- **U1** — §5.1 시그니처 2곳 · §5.2 머리말 · 절차 1 · 절차 6 이 **전부 `regimeData`** 인가? `grep -n "regime\.regime"` 잔여가 §5 안에 없는가? (§11.1 등 **객체 경로가 맞는 곳**은 남아야 한다)
- **U2 (`money:`)** — `intOrKeep` 이 **부재/손상을 가르는가**? 손상값을 **고치지 않고 흘려보내는 것**이 옳은가 — 즉 *"잘못된 설정으로 매매하는 것보다 그날 안 하는 것이 낫다"* 가 이 축의 정답인가? **반대 위험은 없는가**: 손상값 하나가 그날 계획 전체를 거부시키는데, 그것이 "새틀라이트 1종목 실패가 코어 10종목을 떨어뜨린다" (③ §7.3.2 가 지적한 축) 와 같은 형태는 아닌가? **stderr 경고만으로 사용자 도달이 충분한가, 카톡 승격이 필요한가?**
- **U3 (`order:`)** — §7.4b 가 §7.4 취소와 정말 충돌하지 않는가 (파라미터 재조회 vs 정지 스위치 확인)? `?.` 로 로드 실패 시 **통과**시키는 것이 옳은가 (fail-open 처럼 보이지만, 막으면 `strategies.json` 손상 하나가 그날 진입을 통째로 없앤다 — §6.1 fallback 이 그 경우를 담당한다)? G-N24c 가 이 축을 잠그는가? **"끄고 재기동해야 반영" 이 현행과 같다는 서술이 맞는가** (§10.5 데몬 가동 중 편집 잠금 → STOP·편집·START 동선)?

**권고 10건 처리 확인 지점:**
- §14 부등식 n-일반화 (**§14 를 두 번 연속 놓쳤다** — 8회차 "둘뿐" · 9회차 `list[0]`) · G-N21f 3전략 축 (`list[0]`-only 구현을 실제로 실패시키는가) · **총계 54 가 표와 맞는가 — 직접 세어 달라** (네 번째 정정이다) · G-N24 의 A 정원 고정 (동어반복 해소) · `<k>` 정의 (접두합이 상한에 처음 도달하는 인덱스의 **다음** 순번) · `intOrKeep` stderr 필드명 · §16 유지 확인의 §6.4 답 기입 · §6.3 두 상한 축 분리 (Q8) · Q9 의미론 · Q10 하트비트.

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **U2 가 옳은 방향인가.** 8회차 → 9회차 → 10회차로 이 조항이 **두 번 뒤집혔다** (거부 → 기본값 복귀 → 거부). 세 번째가 맞는지 확인해 달라 — 특히 "손상값 하나가 그날 계획 전체를 거부" 의 폭발 반경.
- **10회차가 새로 만든 결함이 없는가.** `intOrKeep` · §7.4b · G-N24c · G-N21f · §6.3 표는 전부 이번 회차 신설분이다.
- **승인 가능한 상태인가.** 10회차다. 차단 추이 6→6→7→14→3→6→4→2→3. 남으면 목록을, 남지 않으면 **승인**을 명시해 달라.

### 9회차 필수 확인 (이전 개정 · 그대로 보존)

**8회차 리뷰가 확인해 준 것:** **부호·방향 전수 확인 "이상 없음"** (§6.2 `min` · §7.2 정원 감소 시점 · §8.3 `!==`/`KRW_TOL` 혼재 · §11.2 상향 · §11.3 "위 = 더 엄격" 전부 정확) · **W1~W4 전부 반영** · **회귀 0건** · **8회차 신규 인용 전수 grep 일치**. 남은 차단 2건은 W1 의 잔재 한 문단과, ④ 가 만드는 안전 회귀 하나였다.

**⚠️ 이번 회차의 무게중심은 V2 다 — ④ 가 안전장치를 깨는 쪽이었다.**

GUI 가 편집하는 전략별 `allow_new_entry` 정지 스위치가 **다전략을 켜는 순간 죽는다.** §6.1 의 `allowNewEntry: r.list.some(...)` 이 **OR 집계**라 A(true)·B(false) 조합에서 포트폴리오 값이 true 가 되고, tick 게이트 `risk.mjs:319` 는 그 값만 읽으며, `strategyEligible` 은 이 필드를 **명시적으로 제외**하고 있었다 → **B 로 배정된 후보가 그대로 진입한다.** 현행(단수)에서는 `daemon.mjs:405` 가 활성 전략 값을 그대로 넘겨 정지가 동작했다.

**결정: `strategyEligible` 에 넣는다.** 핵심 근거는 **같은 함수가 이미 `strategy.active === false` 를 거른다**는 것이다 — `active`(전략 off)와 `allow_new_entry`(신규 진입만 off)는 같은 종류의 전략별 스위치인데 하나만 배정에서 존중하고 있었다. 8회차까지의 제외 근거(*"배정 시점에 false 여도 사용자가 GUI 로 켤 수 있다"*)는 **국면 단위 `allowNewEntry`** 에 대한 5회차 논거였고 전략별 필드에는 해당하지 않는다.

**개정 착수 시 실측한 grep (2026-09-02 · 전부 매치 확인 후 인용):**
- `engine/daemon.mjs:405` `allowNewEntry: strategy.allow_new_entry` → V2 근거 (현행 단수에서는 정지가 동작한다)
- `gui/main/strategyFile.ts:196~197` 검증 · `:233` 저장 · `gui/renderer/src/components/StrategiesView.tsx:345` `{!s.allow_new_entry && (` 배지 렌더 → V2 근거 (**사용자가 끄고 "정지됐다" 고 믿는 화면이 이미 있다**)
- `engine/risk.mjs:232~233` `MIN_SANE_LOSS_PCT = -20` · `MAX_SANE_LOSS_PCT = -0.5` · `:235~237` `isSaneLossPct` · `:273` env 폴백 → V1 빈 배열 방어 근거
- `scripts/build-plan.mjs:523` `const skipped = []` · `:942` stderr · `:666`·`:681` (code 를 갖는 `warnings`) → W3 경고가 `warnings[]` 화이트리스트 대상이 아닌 근거
- §15.1 표 데이터 행 **52** · 취소 표기 **2** → 총계 **50** (P3)

**차단 2건 반영 확인 지점:**
- **V1** — §6.4 "경로 불변식" 문단이 `daemon.mjs:1463` 기준으로 재작성됐는가? `Math.min()`·`+Infinity` 서술이 사라졌는가? **빈 배열의 실패 방향이 뒤집힌 것**(`Math.max()` → `-Infinity` → 청산 영구 미발동)과 그 방어(`isSaneLossPct` 의 `Number.isFinite`)가 명시됐는가? `daemon.mjs:1439~1452`(주석 블록) 인용이 `:1478` 로 정정됐는가?
- **V2** — `strategyEligible` 이 `allow_new_entry` 를 거르는가? §6.1 OR 이 **국면 전체 정지 층**으로 재정의됐는가 (둘 다 남긴 것이 옳은가)? §12 불변식 3c · G-N24·G-N24b 가 이 축을 잠갔는가? **⚠️ 반대 방향 위험은 없는가** — `allow_new_entry=false` 전략이 배정에서 빠지면 그 후보가 **다음 전략으로 넘어간다**. 사용자가 "B 전략으로는 사지 마라" 를 의도했지 "아무것도 사지 마라" 를 의도한 것이 아니라는 해석이 맞는가?

**권고 10건 처리 확인 지점:**
- §9.1 배열 표시 조항 삭제 (같은 절이 자기를 부정하던 상태 해소) · **§10.3 GUI 경고 조항이 실제로 생겼는가** (8회차는 가리키기만 했다) · **총계 50 이 표와 맞는가** (다시 세어 달라) · `strictestOf` 음수 필드 전용 금지 · **실효 부등식 n전략 일반화** (`Σ(list[0..n-2])` — 3전략 사용자가 경고 없이 3번째를 잃던 문제) · `intOr` 범위 추가 (**clamp 하지 않고 기본값 복귀** 가 옳은가) · §5.2 파라미터명 `regimeData` 통일 · 인용 잔재 2건 · 표 빈 줄 제거.

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **V2 가 다른 곳에도 같은 형태로 있는가.** 전략 스키마의 필드 중 **전략별 스위치인데 국면 단위로 집계되어 죽는 것**이 더 있는가? (`active` · `allow_new_entry` 외에 `max_positions`·`position_size_pct`·`max_daily_loss_pct` 는 각각 어디서 소비되는가 — `max_daily_loss_pct` 는 §6.4 `strictestOf` 로 집계되는 것이 **의도된 설계**다)
- **9회차가 새로 만든 결함이 없는가.** V2 술어 추가 · `intOr` 범위 · §10.3 경고 · G-N24 는 전부 이번 회차 신설분이다.
- **승인 가능한 상태인가.** 9회차까지 왔다. 차단이 남으면 목록을, 남지 않으면 **승인**을 명시해 달라.

### 8회차 필수 확인 (이전 개정 · 그대로 보존)

**7회차 리뷰가 확인해 준 것:** 7회차 신규 인용은 **전수 grep 일치** · Z1 정원 소진 로직 자체는 건전 (`Number(x) || 0` 이 NaN/음수를 0 으로 접어 fail-closed) · Z4 shadow 는 TDZ 없이 성립 · Z5·Z6 정합 · **회귀 0건**. 이번 회차는 그 위에서 차단 4건을 닫았다.

**⚠️ 이번 회차의 무게중심은 W1 이다.** `strictestOf` 가 **2회차부터 7회차까지 `Math.min`** 이었다 — `max_daily_loss_pct` 는 음수라 `min` 은 가장 **느슨한** 쪽이다. 실측 `engine/risk.mjs:240`·`:247`·`:275~279` 가 이미 `max` 를 쓰고 그 이유까지 주석에 적어 뒀는데, 스펙만 6회차 동안 반대로 적혀 있었다. **그대로 구현했으면 엄격한 전략의 -3% 한도가 무시되고 계좌가 2%p 더 빠진 뒤에야 일일손실 청산이 떴다.**

> **재발 방지 관찰:** 리뷰어가 §16 "유지 확인" 에 *"`Math.min` 이 음수 값의 최솟값을 취하는데 (-5 vs -3 → -5), 이것이 '가장 엄격' 인가?"* 를 **2회차부터 적어 뒀고 아무도 답하지 않았다.** 유지 확인 항목을 빈칸으로 넘기면 `money:` 가 6회차를 관통한다. **이번 리뷰에서도 "유지 확인" 절의 미답 항목이 남아 있는지 함께 봐 달라.**
>
> **드러난 경로도 기록해 둔다:** 7회차가 신설한 G-N22 의 성공조건(`-3`)이 §6.4 코드블록(`min` → `-5`)과 상충해서 잡혔다. **테스트를 먼저 쓴 것이 오류를 잡았다** — 이 축을 다음 회차에도 유지한다.

**개정 착수 시 실측한 grep (2026-09-02 · 전부 매치 확인 후 인용):**
- `engine/risk.mjs:240` (*"더 엄격한(0에 가까운) 쪽"*) · `:247` (*"둘 다 음수이므로 `Math.max` 가 엄격한 쪽이다"*) · `:257` `resolveDailyLossLimit` 정의 · `:275~279` `regimePct > envPct ? ... : ...` → **W1 근거**
- `scripts/build-plan.mjs:608` `const regime = regimeData.regime` (**문자열**) · `:618~622` `resolveActiveStrategy(regimeData, ...)` (**객체**) → **W2 근거**
- `scripts/seed-strategies.mjs:30` `max_positions: 5` · §3.1 `uptrend_max_positions default 5` → **W3 근거** (`5 < 5` 거짓)
- `scripts/build-plan.mjs:478` (주석) · `:479` (`const regimeSatelliteCapKRW = satelliteBudgetKRW`) → Y4 라인 정정
- `engine/mirror/map.mjs:319~` settings push 가 **단수 키만** · `:386` `active_strategy_key` · `frontend/src/lib/operatingRules.ts:22~26` `MAPPING_COLUMN` 단수 키 → **§10.6 정정 근거**
- `engine/daemon.mjs:666` `strategy_key: activeStrategyKey` · `scripts/rollover-lines.mjs:40` import → 인용 오차 정정

**차단 4건 반영 확인 지점:**
- **W1 (`money:`)** — §6.4 코드블록이 `Math.max` 인가? 옛 주석(*"-5 < -3 이므로 min 이 가장 엄격"*)이 **완전히 사라졌는가**? §12 불변식 11b 가 이 계약을 잠갔는가? G-N22 가 `Math.min` 구현을 실제로 실패시키는가? **`strictestOf` 를 쓰는 다른 필드가 생기면 부호 규약이 달라진다** — `max_daily_loss_pct` 전용임이 명시됐는가?
- **W2** — `resolveActiveStrategies(regimeData, ...)` 와 `assignByPriority(..., regime, ...)` 가 스펙 전체에서 일관된가? `grep -n "regime\.regime"` 잔여가 규범 절에 없는가?
- **W3** — 실효 부등식이 §7.2 에 못박혔는가? **build-plan 경고가 계획을 막지 않는 것이 옳은가** (막으면 단일 전략 사용자의 그날 매매가 통째로 사라진다)? G-N21e 가 경고 발화·미발화 두 축을 다 잡는가? **기본 시딩을 바꾸지 않기로 한 판단이 옳은가** — 마이그레이션 승계가 배열을 원소 1개로 만들므로 출하 직후에는 부등식이 무의미하다는 근거가 성립하는가?
- **W4 (`money:`)** — §4.2 `intOr` 가 손편집 경로를 막는가? **정수가 아닐 때 반올림이 아니라 기본값으로 되돌리는 것이 옳은가** (사용자 의도를 추측하지 않는다)? 타입 계약 표의 네 지점 중 **DB 를 방어축에서 뺀 것**이 맞는가 (Postgres 는 반올림해 조용히 저장한다)?

**권고 13건 처리 확인 지점:**
- `maxDailyLossPct` 를 `currentRegimeParams` 에서 제거 → **§6.4·§12-11·§14 3중 상충이 해소됐는가?** `strictestOf` 호출 지점이 `daemon.mjs:1463` 하나로 모였는가?
- §14 "셋" 정정 · `rolloverParamsFor` 2인자 통일 · ⑤ 확장 지점 근거(conjunctive) · G-N21b 강등 · §6.3 부등식 표현 · G-N23 DB 방어축 · 인용 오차 4건 · §14 build-plan 행에 `:617~623` 추가.
- **§10.6 웹 표시 축** — ④ 가 `frontend/` 를 손대지 않기로 한 것이 맞는가? **"웹이 옛 단수 값을 현재 전략으로 보여준다" 를 백로그로 넘긴 판단**이 옳은가, 아니면 ④ 가 닫아야 하는가? (매매 경로가 아니라는 것이 근거다)

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **W1 같은 부호·방향 오류가 다른 곳에도 있는가.** 이 스펙에는 음수 파라미터(`stop_loss_pct`·`max_daily_loss_pct`)와 "엄격/느슨" 서술이 여러 곳에 있다. **§6.2 노출 상한(`min`)·§11.2 손절선 상향(`>`)·§11.3 국면 변경 규약**을 같은 눈으로 봐 달라.
- **8회차가 새로 만든 결함이 없는가.** W3 경고 로그·W4 `intOr`·§10.6 취소는 전부 이번 회차 신설분이다.
- **승인 가능한 상태인가.** 8회차까지 왔다. 차단이 남으면 그 목록을, 남지 않으면 **승인**을 명시해 달라.

### 7회차 필수 확인 (이전 개정 · 그대로 보존)

**6회차 리뷰가 옳게 짚은 것:** 6회차의 삭제·격하 판정은 **오독 0건**으로 확인됐다(§8.3 표 10행 전수 · `?? 0` 잔존 0건 · `|| 0` 계열도 0건). 그러나 그 아래에서 **배정 축이 vacuous** 하다는 것이 드러났다 — 6회차까지 `matchesStrategy` 는 `candidate` 를 한 번도 참조하지 않았고, 그 상태의 ④ 는 `build-plan.mjs:896` `strategyKey: activeStrategyKey` (현행 단수 동작) 과 동치였다.

**사용자 결정 (2026-09-02): 전략별 정원 소진.** 후보 의존 조건(⑤·백로그 W-2 소유)을 ④ 로 당겨오지 않고, §6.3 이 **이미 선언해 둔** `max_positions` 산식을 §7.2 배정 루프가 집행하게 했다. 후보를 판정하지 않고도 배열이 실효를 갖는 유일한 결정론적 축이다.

**개정 착수 시 실측한 grep (2026-09-02 · 전부 매치 확인 후 인용):**
- `engine/daemon.mjs:1463` `resolveActiveStrategy(regimeRaw, settings, strategies)` (단수) · `:1464~1466` `strategy.max_daily_loss_pct` · `:1478` `resolveDailyLossLimit` · fallback `:1467~1476` → Z2 근거
- `grep -rn "regimeExposurePct" engine/ scripts/` → **매치 0건** · `risk.mjs:319 allowNewEntry`·`:320 maxPositions` 둘뿐 → Z5 근거
- `scripts/rollover-lines.mjs:145~146` `params[k]` (모듈 스코프 읽기) · `:163 function rollover(pos)` **1인자** · `:221` `newStop = pos.avgPrice` · `:266` `escapeTp = pos.avgPrice * 1.02` → Z4 · 인용 정정 근거
- `engine/risk.mjs:156~158` `isValidStopPrice` = `newStop < refPrice` → §11.6 층 1 안전망 근거 (DB CHECK 아님)
- `supabase/migrations/0015_capital_structure.sql:27~28` `core_pct int not null default 0` → Z3 타입 선례
- `supabase/migrations/0006_strategies_and_settings.sql:45` `max_positions int not null check (max_positions >= 0)` → 정원 0 이 합법값인 근거 (G-N21c)
- `scripts/apply-plan.mjs:72` 비배열 거부 · `:74` DOWNTREND 게이트 · `:304` `pctsOk` 게이트 패턴 → 인용 정정 · `expOk` 근거

**차단 6건 반영 확인 지점:**
- **차단 1·2·3 (Z1) — 이번 회차의 본체.** `assignByPriority` 의 `left` Map 이 §6.3 안쪽 `min` 을 정말 집행하는가? 술어에서 `candidate` 인자가 사라졌는가 (`grep -n "matchesStrategy"` 잔여가 전부 이력·리뷰 원문인가)? **G-N21b (정원 없는 구현을 실패시키는 동어반복 방지 축) 가 실효한가?** 시나리오 A 가 이제 통과 가능한가? ⑤ 확장 지점이 "이 함수를 고치는 것이 아니라 술어를 하나 더 세우는 자리" 로 명시됐는가?
- **차단 4 (Z2)** — `daemon.mjs:1463` 교체가 §14 배정표에 있는가? fallback 경로(`:1467~1476`)를 건드리지 말라는 지시가 §12 불변식 11 과 정합하는가? G-N22 가 "느슨한 전략을 배열 첫 자리에 둔" 케이스를 잡는가?
- **차단 5 (Z3 · `money:`)** — DB `int` · GUI `Number.isInteger` · apply-plan `intIn` 세 곳이 이제 같은 계약을 말하는가? **놓친 네 번째 지점은 없는가** (미러 `map.mjs` · GUI 타입 정의 · 웹 표시 등)?
- **차단 6 (Z4)** — `:131` 유지 + 함수 안 지역 선언으로 가리는 방식이 `PARAM_RULES`(`:140~156`)와 층 2 fallback 을 둘 다 살리는가? 지역 shadow 가 `:239·246·252·258` 표현식을 정말 한 글자도 안 바꾸는가?

**권고 8건 처리 확인 지점:**
- **Z5 (판정 요청 답변 = `yagni:` 채택)** — `regimeExposurePct`·정상 경로 `regimeMaxPositions` 를 걷어낸 것이 §6.2 Y4 (build-plan/apply-plan 이 노출 상한을 소유) 와 정합하는가? **⑤ 가 이 필드의 tick 소비자를 만들 때 되살리기 어렵지 않은가?**
- **Z6 (4회차 B-12 잔여)** — fallback 의 `maxPositions: 0` 명시로 "이중 방어" 서술이 이제 참인가? G-N6b 가 **UPTREND 상태로 fallback 을 태워** `...base` 의 `maxPositions: 5` 를 잡는가?
- §8.3 `expOk` 게이트 · §8.1 "셋" 정정 · §11.6 층 3 근거 · 인용 정정 4건 (`:221`·`:266`·`:72`·`:74`) · `rollover()` 1인자.

**⚠️ 이번 회차에 특히 봐 달라는 것:**
- **정원 소진이 정말 배열을 실효화하는가.** 사용자가 배열 2번째 전략에 후보를 보내려면 **첫 전략의 정원을 채워야만** 한다 — 후보 수가 첫 전략 정원보다 적은 날에는 2번째 전략이 여전히 0건이다. 이것이 의도된 동작인가, 아니면 배분 규칙(라운드로빈 등)이 필요한가? **기획자 판단은 "의도된 동작"** 이다(우선순위 목록의 자연스러운 의미이고, 라운드로빈은 사용자가 정한 우선순위를 무시한다). 반대 의견이 있으면 지목해 달라.
- **7회차가 6회차의 개정 규율 위반 4건을 정정했다.** 이번 회차의 신규 인용은 전부 grep 매치를 거쳤지만, **놓친 것이 있으면 잡아 달라** — 3회차가 같은 방식으로 파생 결함 6건을 남겼다.
- **④ 의 산출물이 이제 충분한가.** (1) 마이그레이션 `0016` + seed 상수 (2) `resolveActiveStrategies` (3) **`strategyEligible` + 정원 소진 배정** (4) `computeCapitalPlan` 인자 2개 (5) apply-plan 3곳 (6) `daemon.mjs:1463` 일일손실 복수화 (7) rollover 원천 교체 (8) GUI 편집 화면. 6회차 리뷰가 "(3)이 vacuous 하다" 고 지적한 자리가 닫혔는가?

### 6회차 필수 확인 (이전 개정 · 그대로 보존)

**이번 개정의 성격이 이전 회차와 다르다.** 5회차까지는 "무엇을 신설할지" 를 정교하게 만드는 개정이었다. 6회차는 **"신설하지 않을 것" 을 골라내는 개정**이다 — ②·③ 구현이 이미 잠근 검증을 스펙이 다시 쓰라고 지시하고 있었고, 그대로 구현하면 실측 코드가 유실될 위험이 있었다 (5회차 C3). 그래서 이번에는 **삭제·격하된 조항이 신설 조항보다 많다.**

**개정 착수 시 실측한 grep (인용 = grep 매치 규율 · 2026-09-02):**
- `engine/daemon.mjs:395` `function strategyToParams(strategy)` · `grep -n "^export" engine/daemon.mjs` 매치 5건에 **없음** · 소비자 `:422` 1곳 → Y1 (C1) 근거
- `engine/state.mjs` — `loadStrategies:83` · `loadSettings:101` · `resolveActiveStrategy:135` · `capitalPcts:173` 전부 export → Y1 이관처 근거
- `scripts/build-plan.mjs:478` (주석) · `:479` (코드 `const regimeSatelliteCapKRW = satelliteBudgetKRW`) — *"④ 이전: 국면 노출 상한 컬럼이 없으므로 새틀라이트 몫 그대로가 상한이다"* → Y4 근거 (8회차 라인 정정)
- `scripts/build-plan.mjs:495~497` — *"④ 가 `settings.<regime>_max_positions` 로 원천을 바꾼다"* → Y4 근거
- `scripts/build-plan.mjs:518~549` `allocateCandidates` — 입력 순서 순회 · `need > left` 후보 제외 → §6.2 초과 처리가 이미 구현돼 있음
- `scripts/build-plan.mjs:196~207` `planCandidate({ ..., params, strategyKey, capitalBucket })` → Y8 근거 (본문 확장 불필요)
- `scripts/build-plan.mjs:639·649~658·488` — `baseEquityKRW` 이미 계획 파일에 저장됨 → Y6 근거
- `scripts/apply-plan.mjs:273~380` `validateCapitalPlan` — 필수 필드·`unsetFallback` 분기·산술 정합·② §647 전부 존재 → Y3 근거
- `scripts/apply-plan.mjs:445~451` — `?? 0` 을 **쓰지 말라는 주석** + 상한 필드 부재 시 `return` → 4회차 D6 이 이미 해소돼 있었음
- `scripts/apply-plan.mjs:338~340` — `regimeSatelliteCapKRW !== base` **등호** 검사 → Y5 근거 (유실 위험의 실체)
- `grep -n "params\." scripts/rollover-lines.mjs` → `:239 :246 :252 :258` 4건뿐 → P1 근거
- `scripts/rollover-lines.mjs:229~230` — `{ ...pos.trailingStop, active: true, peakPrice }` · params 미참조 → P2 근거
- `scripts/build-plan.mjs:230` — tp2 누락 시 실제 사유는 `params.takeProfit2Pct 없음/비수치` (리뷰어가 적은 `:243` "가격 계산 유한하지 않음" 이 아니다) → P3 근거 · 리뷰어 인용 정정

**차단 3건 반영 확인 지점:**
- **C1 (Y1)** — §14 배정표에 `engine/state.mjs` 이관·export 행이 **다른 작업의 선행 조건**으로 명시됐는가? `daemon.mjs:422` 소비자 전환이 함께 지시됐는가? **사본을 만들라고 읽힐 여지가 없는가** (CLAUDE.md `daemonPid.mjs` 3벌 사례)? §7.2 절차 5 · §11.1 두 인용 지점이 모두 `engine/state.mjs` 를 가리키는가?
- **C2 (Y2)** — "conviction 순서 정렬" 이 스펙 전체에서 사라졌는가? §6.2 절차 1 과 §7.2 X4 가 같은 문장을 말하는가? (`grep -n "conviction"` 으로 확인 — 남아 있어야 할 것은 "정렬 키가 아니다" 는 부정문뿐)
- **C3 (Y3·Y4·Y5·Y6)** — **이번 개정에서 가장 위험한 축이다.** ④ 가 `apply-plan.mjs` 에 신설하는 것이 정말 둘 (`unsetFallback` 분기 · §8.2 FK) 뿐인가? 반대로 **놓친 신설분은 없는가** — 특히 `regimeExposurePct` 스냅샷 필드가 `validateCapitalPlan` 의 어느 검사도 통과하지 못하고 조용히 무시되는 경로가 있는가? Y5 정정 없이 구현하면 미설정 사용자 계획이 거부되는 것이 맞는가 (G-N9g 가 그것을 잡는가)?

**자체 발견 4건 (Y5~Y8) 확인 지점:**
- **Y5** — `unsetFallback` 정합 산식 `min(base, floor(base × pct/100))` 이 정상 분기 산식과 **같은 식**인가? (같아야 분기 두 벌이 갈라지지 않는다)
- **Y6** — `baseEquityKRW` 를 ④ 가 심지 않기로 한 것이 §12 불변식 10 과 모순되지 않는가? (불변식은 **검증** 축이라 유지 · 이행 주체만 ② 로 명시)
- **Y7** — 취소된 `resolveParamsForCandidate` 참조가 스펙에서 완전히 사라졌는가? (남아야 할 것은 "취소" 표기뿐)
- **Y8** — `planCandidate` **본문**을 고치라는 지시가 남아 있지 않은가? 호출부만 고쳐도 embedded 값이 전략별로 갈리는 것이 맞는가?

**권고 5건 처리 확인 지점:**
- **P1** — §11.2 4분기 표의 "④ 개정" 열이 실측 `params.` 매치 4곳과 정확히 일치하는가? 본전 상향·탈출가를 전략 파라미터화하지 말라는 금지가 명확한가?
- **P2** — `rolloverParamsFor` 반환에서 `trailingStopPct` 가 사라졌는가? 진입 시점 `trailPct`(`build-plan.mjs:306`) 가 이미 전략값이라는 근거가 맞는가?
- **P3** — tp2 사전 필터가 **매매 안전 축이 아니라 진단 축**임이 명시됐는가? (없어도 잘못된 계획은 통과하지 않는다 — `shrink:` 로 지적할 자리인지 판단해 달라)
- **P4** — `entryPrice` 가 스펙에서 사라지고 `ref` 로 통일됐는가?
- **P5** — 층 2 fallback 이 옛 포지션 손절선을 조일 수 있다는 관측 축이 로그 문구로 잠겼는가?

**이번 회차에 특히 봐 달라는 것:**
- **"이미 있다" 판정이 틀린 항목이 하나라도 있는가.** 6회차는 실측 라인번호에 기대어 조항 여러 개를 삭제했다 — 하나라도 오독이면 **④ 구현에 구멍이 남는다.** §8.3 표의 10행을 직접 grep 으로 재확인해 달라.
- **`regimeExposurePct` 를 tick 파라미터에 넣는 것이 vacuous 하지 않은가 (6회차 자체 관찰 · 판정 요청).** §6.1 fallback shape 이 `regimeExposurePct: 0` 을 주입하는데, **tick 경로에서 이 필드를 읽는 코드는 없다** (`evaluateEntry` 게이트 6종 전부 미참조 · 노출 상한은 build-plan 이 소유). 4회차 B-12 가 `regimeMaxPositions` 에 대해 지적한 것과 같은 형태다. 5회차가 승인한 조항이라 6회차가 임의로 걷어내지 않았다 — **`yagni:` 로 볼지, ⑤ 의 소비자를 예약해 둔 자리로 볼지 판정해 달라.** (걷어낸다면 §6.1 fallback shape · §12 불변식 7 · G-N6b · 시나리오 F 네 곳이 함께 줄어든다.)
- **범위가 줄면서 ④ 가 "하는 일이 거의 없는" 스펙이 되지 않았는가.** ④ 의 실제 산출물은 이제 (1) 마이그레이션 `0016` + seed 상수 (2) `resolveActiveStrategies` (3) `matchesStrategy` 배정 + 호출부 2인자 교체 (4) `computeCapitalPlan` 인자 2개 (5) apply-plan 2곳 (6) rollover 원천 교체 (7) GUI 편집 화면 — 이것이 "다전략 구조" 를 성립시키기에 충분한가? **→ 6회차 리뷰 답변: (3) 이 vacuous 하다. 7회차 Z1 이 정원 소진으로 닫았다.**

### 5회차 필수 확인 (이전 개정 · 그대로 보존)

**개정 규율 준수 (2026-09-01 실측):**
- `engine/risk.mjs:318~348` `evaluateEntry` = 게이트 6종 전부 전략 무관 · X1 근거
- `scripts/build-plan.mjs:196~348` `planCandidate` = 이미 `strategyKey`·`capitalBucket` 인자 · 호가 `floorToTick(:237)`/`ceilToTick(:238~239)` · X2 근거
- `scripts/build-plan.mjs:769` `held = new Set(...)` · `:855~861` 중복보유 검사 · B-3 (배정 술어에서 포트폴리오 게이트 제외) 근거
- `scripts/build-plan.mjs:291` `conviction: 'MEDIUM'` 하드코딩 · X4 근거
- `scripts/rollover-lines.mjs:213~215` 코어 선행 가드 · ④ 는 새틀라이트만 소유 · §11 범위 확정
- `scripts/rollover-lines.mjs:131·239·252` `params = regime.params` · `newStop`·`newTp1` 국면값 원천 · X8 근거
- `scripts/seed-strategies.mjs:26~69` `STRATEGIES` 에 `core-monthly-factor` 없음 · X7 근거
- `scripts/seed-strategies.mjs:72~83` `SETTINGS` 에 `core_pct: 0`·`satellite_pct: 0` · R-4 근거
- `engine/daemon.mjs:428~432` 이미 try/catch · `paramsFor('DOWNTREND')` 실측 `{ maxPositions: 0, allowNewEntry: false, ... }` · B-11·B-12 는 스펙 표현 오류로 확정 (코드 정합)
- `scripts/apply-plan.mjs:80·588·643` 이미 옵셔널 가드 · B-13 은 스펙 표현 오류로 확정 (코드 정합)

**차단 14건 반영 확인 지점:**
- **X1** (§7.2 순환 해소) — `matchesStrategy` 순수 술어가 `evaluateEntry` 를 부르지 않는가? · `entry.splits[0]`·`minPrice`·`maxPrice`·`budgetKRW` 를 참조하지 않는가? · G-N17 이 이것을 grep 으로 잡는가?
- **X2** (§7.2 호가 방향) — `round()` 인용이 스펙에서 완전히 사라졌는가? `floorToTick(손절)`·`ceilToTick(익절)` 만 남았는가? · G-N17b 가 KOSDAQ 종목 케이스로 잡는가?
- **X3** (§7.2 tp2 필수) — 새틀라이트 전략의 `take_profit_2_pct = null` 은 `planCandidate` 에서 거부되는가? 코어는 `takeProfit` 배열 없이 편성돼 `sellPctOfPosition` 합계 검증 대상이 아닌 것이 확실한가?
- **X4** (§7.2 정렬) — "conviction 순서 정렬" 인용이 완전히 사라졌는가? "입력 순서 = 배정 순서" 로 §7.2·§6.2 두 곳이 통일됐는가?
- **X5** (§8.3 fail-closed) — `?? 0` fail-open 이 완전히 사라졌는가? `plan.capitalPlan.coreBudgetKRW`·`satelliteBudgetKRW` 두 필드가 필수 필드로 잠겼는가? G-N18 이 4회차 통과 케이스에서 실패하는가?
- **X6** (§3.3 CHECK) — `coalesce(array_length(x, 1), 0) >= 1` 이 3벌 전부에 적용됐는가? G-N15b 가 빈 배열 INSERT 를 잡는가?
- **X7** (seed-strategies 시딩) — §14 배정표에 `scripts/seed-strategies.mjs::STRATEGIES` 추가가 명시됐는가? 로컬 SSOT 와 마이그레이션 시딩값이 정확히 같은가?
- **X8** (§11 rollover) — `rolloverParamsFor` 층 1·층 2 규약이 명확한가? 코어 선행 가드가 그대로 유지되는가? `strategies` 로드 실패 시 exit 하지 않는 것이 옳은가 (§11.5 근거)?
- **X9** (§12 불변식 18·19·20) — 손절선 상향만 허용·하향 금지가 rollover 원천 변경과 무관하게 유지되는가? 국면 변경으로 좁아진 새 손절폭이 기존 값보다 위면 상향·아래면 유지 규약이 명확한가?
- **X10** (§6.5 시그니처 유지) — 4회차의 5인자 확장이 취소됐는가? `resolveParamsForCandidate` 도 취소됐는가? tick 판정 원천이 embedded 값임이 명시됐는가?

**권고 6건 처리 확인 지점:**
- **R-1** (§5.1 wrapper) — 정상 경로 warning 승계 되돌림 (`warning: null`) · 소비자 3곳 destructure 실측 확인 반영됐는가?
- **R-2** (§10.4 두 축 방어) — "DB 트리거 = 최종 축" 정정 → "웹 표시본 보호축" · 매매 경로에는 도달하지 않음 명시됐는가?
- **R-3** — §11 rollover 스펙 신설 (X8 과 통합)
- **R-4** (§4.1 예시 정정) — `core_pct: 40/60` → `0/0` 실측 반영 · 주석에 R-4 명시됐는가?
- **R-5** (§3.3 default) — 절차 3 에 `set default` 조항 추가됐는가? 배열 컬럼에 default 없는 이유가 명시됐는가?
- **R-6** (§9.1 라벨) — "지금 사용 중" → "우선순위 첫 번째" 정정됐는가? §15.3 총계 정정됐는가?

**⚠️ ②·③ 구현이 존재하는 시점에서의 첫 리뷰:**
- 리뷰어는 `grep` 으로 모든 인용을 확증할 수 있다 · 4회차 이전과 달리 존재하지 않는 코드를 인용하고 있는 조항이 없어야 한다
- ② 구현 (`engine/mirror/map.mjs`·`daemon.mjs` `capitalBucket` 필드 등) 실측 후 §7.5 `positions[].strategy_key` 개정이 실제로 필요한 지점인지 확인
- ③ 구현 (`rollover-lines.mjs:213~215` 코어 선행 가드) 실측 후 §11 이 새틀라이트만 다루는 것이 옳은지 확인

### 4회차 필수 확인 (이번 개정 초점 · 개정 규율 준수)

**이번 개정 착수 시 실측한 grep 결과 (인용 = grep 매치 규율):**
- `supabase/migrations/0006_strategies_and_settings.sql:48·50` — `take_profit_1_pct > 0` · `trailing_stop_pct > 0` CHECK 존재 → D1 근거
- `engine/notify/kakao.mjs:123` — `export async function sendText(text, { link } = {})` · `sendKakao` export 없음 → D3 근거
- `engine/daemon.mjs:175` — `const notifySafe = (msg) => sendText(msg).catch(() => ({ ok: false }))` → D3 근거
- `engine/risk.mjs:318·319` — `function evaluateEntry(...)` L318 · `if (!regimeParams?.allowNewEntry) return null` L319 → P1 근거
- `engine/state.mjs` — `loadPositions` export 없음 · `positionsPath` 만 존재 → 스펙 §8.3 실측 인용 유지
- `scripts/apply-plan.mjs:267~277` — `factor` 축소 지점 · `for c of plan.candidates c.budgetKRW = floor(c.budgetKRW × factor)` → D7 근거 유지
- `docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:647·684` — ② 부등식 원문 그대로 확인 → D6 근거

**차단 6건 반영 확인 지점:**
- **D1** (§1.5·§3.3 §7 시딩값) — `take_profit_1_pct = 0.01` · `trailing_stop_pct = 0.01` 로 CHECK 통과 · 코어 embedded 값 우선 · 실질 미소비 근거가 명확한가? `take_profit_2_pct = null` 이 0006 스키마 (`take_profit_2_pct numeric` · not null 없음) 정합인가 · 다시 확인.
- **D2** (§12 불변식 5 필드명) — 스펙 전체에서 `plan.baseEquityKRW` (탑레벨) 참조가 완전히 사라졌는가? (§6.2·§8.3·§14·§15.2 시나리오 C'·§12 불변식 5 · 6곳 정합) 4회차 재검증에서 최종 grep 확인.
- **D3** (§6.1 카톡 함수명) — `sendKakao` 인용이 스펙에서 완전히 사라졌는가? `notifyKakaoBlock` wrapper 가 `sendText` 를 `notifySafe` 패턴 (catch) 으로 감싸는 것이 명시됐는가? 매매 경로를 막지 않는가?
- **D4** (§7.2 종목 단위 순회 · embedded 계산) — 종목 단위 순회로 재작성한 절차가 build-plan 실제 흐름 (기존 정렬 · 후보 편성 지점) 과 정합하는가? 첫 통과 전략의 파라미터로 embedded 값을 계산하는 것이 SystemDesign §5.2.1 (진입 당시 전략 유지) 을 자연스럽게 실현하는가? G-N11e 시나리오가 이 계약을 잡는가?
- **D5** (§5.2 절차 6 코어 상수 필터) — `key === 'core-monthly-factor'` 절이 절차 6 **첫** 검사인 것이 이중 방어 축인지 확인. `validateMapping` (§10.4) 이 첫 방어이고 이 필터가 두 번째 방어. `strategies[key]` 존재 검사보다 먼저 와야 하는 이유: 코어 상수는 실제로 strategies 에 존재 (§1.5 시딩) 하므로 다른 검사가 먼저 오면 통과함.
- **D6** (§8.3 부등식 실구현) — ② §647 (`coreBudgetKRW + satelliteBudgetKRW ≤ baseEquityKRW ± 1`) · ② §684 (`Σ budgetKRW ≤ baseEquityKRW ± 1`) 두 부등식이 모두 apply-plan §8.3 에 신설됐는가? ② 재개정이 아니라 ② 잠근 계약의 ④ 실구현임이 명시됐는가? G-N9e · G-N9f 가 이 검증을 잡는가?

**권고 4건 처리 확인 지점:**
- **P1** (§6.1 라인번호) — `risk.mjs:319` 인용이 정확한가? `L286` 오기는 스펙에서 사라졌는가?
- **P2** (§6.2 5% 임계 카톡 승격) — 하루 1회 rate limit 마커 (`state/notif-base-equity-diverge-<date>.json`) 규약이 fallback 경보 (`state/notif-strategy-fallback-<date>.json`) 와 동일 패턴인가? build-plan 계산 오류가 관측 축 없이 은폐되는 경로가 남아 있지 않은가?
- **P3** (§5.1 wrapper warning 승계) — `resolveActiveStrategy` (단수 wrapper) 가 `list[0]` 이 있어도 `warnings[0]` 를 승계하는 것이 daemon L419·L1412·L1444 소비자와 정합하는가? 배제된 전략 사유가 하트비트·로그에 남는가?
- **P4** (§6.1 `_list` 삭제) — `_list` 참조가 스펙 전체에서 사라졌는가? G-N6b 검증에서 "부재" 확인이 명시됐는가? 하위호환 필드 삭제로 인한 회귀 위험 (미공개 소비자) 은 없는가?

### 3회차 필수 확인 (이전 개정 유지)

- **§1.5·§7.2·§7.3·§12 불변식 17 (3회차 D5·D6 · (a) 안 채택)** — `settings.<regime>_strategy_keys` 배열을 새틀라이트 전용 우선순위 목록으로 재정의 · 코어는 `'core-monthly-factor'` 상수 · ④ 는 통과만 · ④ 가 상수를 마이그레이션에서 시딩. ③ 아카이브 §229·§232·§293·§315·§1023 잠금 계약과 정합하는가? build-plan 이 코어 상수 검증에서 throw 하는 것이 fail-closed 방향으로 맞는가? (throw 대신 skip 하면 사용자 알림 없이 계획이 축소돼 원인 추적이 늦어짐)
- **§3.3 §7 (3회차 D5·D6 시딩 조항)** — `core-monthly-factor` 파라미터 값 (특히 stop_loss_pct=-8.0 · max_daily_loss_pct=-5.0) 이 ③ 아카이브 §4.5 예시와 정합하는가? `evaluateEntry` 가 코어 후보에 대해 호출되지 않는다는 전제가 build-plan 실제 흐름과 정합하는가? (참고: 코어는 `MARKET_OPEN` 진입 · 조건 판정 없이 시가 진입)
- **§6.1 fallback shape (3회차 D1 · 2회차 C4 방향 오답 정정)** — `regimeMaxPositions=0`·`regimeExposurePct=0`·`allowNewEntry=false` 가 fail-closed 정합인지 · 카톡 wrapper `notifyKakaoBlock` 이 fallback 경로에서만 호출되는지 · rate limit 마커 파일이 KST 자정 경계에서 안전한지 (`state/notif-strategy-fallback-<date>.json` 의 `<date>` 는 KST `kstDate()`).
- **§6.2·§8.3 (3회차 D2·D3 · 필드명·재계산 축)** — `plan.capitalPlan.baseEquityKRW` (② §354 잠금 필드) 를 ④ 가 build-plan 에서 심는 것이 ② 재개정 아닌 실구현 이행인가? apply-plan 재계산 축 삭제로 세 원천 확산은 해소됐지만, build-plan 이 실수로 잘못 계산한 값을 apply-plan 이 못 잡는 위험은? (관측 축: 데몬 `establishBaseEquity` 로그 경고 · exit 없음)
- **§6.2 마지막 절 (3회차 D7 · 검증 순서)** — factor 축소 이전 검증이 `apply-plan.mjs:277` 코드 흐름상 정말 이전에 삽입 가능한지 실측 · 축소 후 재검증 불필요 근거 (factor ≤ 1) 가 자명한가?

### 유지 확인 (2회차에서 승인된 조항)

- **§5.2 결정론적 규칙** — `list` 순서가 사용자 GUI 편집 순서와 정확히 정합하는가? 중복 제거 후에도 첫 등장 순서가 유지되는가?
- **§6.3 합산 규칙 (✅ 7회차 Z1 이 답했다)** — ~~전략별 `max_positions` 를 **참고값**으로 두는 결정이 사용자 의도와 맞나?~~ → **참고값이 아니라 실효 정원이다.** 7회차 Z1 이 `assignByPriority` 의 `left` Map 으로 집행하게 바꿨고, 그것이 없으면 배열 2번째 이후 전략이 매매에 도달하지 않는다 (6회차 리뷰 차단 1). 남은 확인: 국면 상한과 전략 정원의 **축 분리** (§6.3 표 · 10회차 Q8) 가 명확한가 · **실효 부등식** (`Σ(list[0..n-2]) < 국면 상한`) 경고가 두 축의 상호작용을 사용자에게 보이는가?
- **§6.4 `maxDailyLossPct` 가장 엄격 + 경로 불변식 (C6 · ✅ 8회차 W1 이 답했다)** — ~~`Math.min` 이 음수 값의 최솟값을 취하는데 (-5 vs -3 → -5), 이것이 "가장 엄격" 인가?~~ → **아니다. `Math.max` 가 맞다.** 이 질문이 **2회차부터 7회차까지 빈칸으로 남아 `money:` 결함이 6회를 관통했다** (8회차 W1 · 실측 `risk.mjs:247` 이 이미 답을 갖고 있었다). **유지 확인 항목을 빈칸으로 넘기지 않는다** — 이 줄이 그 교훈의 기록이다. 남은 확인: `list.length > 0` 보장 지점(`daemon.mjs:1445`)이 실제 호출 그래프와 정합하는가?
- **§7.5 `daemon.mjs:666` 개정 (C6 · 6회차 Y7 로 근거 교체)** — `c.strategyKey === undefined` 도달 불가 근거가 이제 **실존 게이트 3층** (§7.2 배정 · `planCandidate:211~213` · `apply-plan.mjs:421~423`) 이다. 셋 중 하나라도 뚫리는 시나리오가 있는가? (5회차까지는 취소된 §7.4 하나에 의존하고 있었다)
- **§8.2 fail-closed (C3 반영)** — `strategies` 로드 실패 시 exit 1 이 부팅 초 첫 실행에서 사용자 경험을 어떻게 깨는가? `state/strategies.json` 이 미러로 채워지는 시점이 build-plan 호출 이전인지 실측.
- **§10 GUI** — `StrategiesView` 확장이 웹 대칭 규약 (CLAUDE.md "GUI 는 웹의 상위집합") 을 위반하지 않는가? 편집 UI 는 GUI 전용이지만 조회는 웹에도 필요.
- **§10.4 `validateMapping` (C2·3회차 D5·D6 반영)** — 코어 상수 거부 조항 (`trimmed === 'core-monthly-factor'` → error) 이 GUI 저장 시점에 사용자에게 명확한 에러를 주는가? DB 트리거와 이중 방어 규약이 성능·유지보수 부담을 크게 만들지 않는가?
- **§11 옛 포지션 시나리오** — 시나리오 ② (사람 문자열) 가 ② 마이그레이션에서 정말 정규화되는지 실측 확인 필요.
- **§3.3 마이그레이션 순서** — `update` 후 `set not null` 이 안전한가? 트랜잭션 단위 확인.
- **§3.3 FK 트리거** — PostgreSQL 배열 원소 FK 를 트리거로 강제하는 방식이 성능·재실행 안전에 문제 없나?
- **§4.2 fail-safe 승계 (✅ 10회차 U2 · 11회차 T1 이 답했다)** — 배열 없을 때 옛 단일 값에서 승계하는 것은 **부팅 초 파일 이월에 필요하다** (배열 컬럼이 없는 파일 = 마이그레이션 미실행). *"이 승계가 미실행 상태를 조용히 감추지 않나"* → **감추지 않는다:** ⓐ 승계는 **부재**에만 적용되고 (`undefined`/`null`), ⓑ **손상값은 고치지 않고 흘려** `apply-plan` 이 그날 계획을 거부하며 (10회차 U2), ⓒ 흘리는 순간 **stderr 경고에 필드명이 찍힌다** — 그 stderr 는 `gui/main/daemonControl.ts:528~535` → `:432 readLogTail` 로 **GUI 화면에 뜬다** (10회차 리뷰 실측). **⚠️ 이 절은 8→9→10→11회차로 두 번 뒤집혔다** — "고쳐서 안전하게" 가 위험 축에서는 **완화**가 되기 때문이다 (기본값이 가장 느슨한 값). 남은 확인: 세 지점(`loadSettings`·`build-plan:655`·`apply-plan intIn`) 중 하나라도 값을 고치면 나머지 둘이 무의미해지는데, 그 연쇄가 §4.2 표에 명확한가?

### 과잉 설계로 지적할 자리

- ⚠️ **국면 노출 상한 (`<regime>_exposure_pct`) 3벌 컬럼** — "왜 코어/새틀라이트 축과 분리하나? `core_pct + satellite_pct` 로 이미 노출 상한이 있지 않나?" 에 답: **국면 단위 상한이 없으면 전략 수에 비례해 노출이 늘어난다** (원문 §B-3). 코어/새틀라이트는 자금 배분 축이고 국면 상한은 위험 축 · 두 개가 독립적으로 필요.
- ⚠️ **`resolveActiveStrategy` wrapper 유지** — "왜 옛 함수를 남기나?" 에 답: 하트비트 (§9) 와 `paramsFor` fallback 경로가 여전히 참조 · ⑤ 완료 후 정리.
- ⚠️ **`_legacy` 필드** — "왜 폐기 유예를 두나?" 에 답: ⑤ 완료까지 데몬 24시간 통과 관측 필요 · 즉시 삭제하면 롤백 경로 없음.

### shrink/yagni 로 잘못 지적하면 안 되는 자리

- §6.2·§6.3·§6.4 국면 단위 상한 3벌 — B-3 안전장치 · 없으면 다전략이 노출 증가로 이어진다
- ~~§7.4 `resolveParamsForCandidate` fail-closed~~ **취소됨 (5회차 X10 · 6회차 Y7)** — 대체 축은 `planCandidate:211~213` + `apply-plan.mjs:421~423`. **이 두 곳은 `shrink:`/`yagni:` 대상이 아니다**
- §8.3 `unsetFallback` 분기 정합 (6회차 Y5) — 한 줄짜리라 사소해 보이지만, 없으면 **미설정 사용자의 정상 계획이 전부 거부된다**
- §8.2 `strategyKey` FK 검증 — DB FK 는 이미 있지만 `apply-plan` 이 계획 파일을 파일 시스템에 쓰기 전에 잡아야 부팅 못 하는 상태 회피
- §3.3 FK 트리거 — 배열 원소 FK 를 트리거로 강제하지 않으면 잘못된 key 가 조용히 저장됨

### 개정 · 삭제한 조항 (2회차 · 리뷰 1회차 반영)

- **C1** — §3.2·§3.3·§3.4 마이그레이션 번호 `0012` → `0015` 정정. `schema_version` INSERT 조항 삭제 (frontend 헛배너 방지 · CLAUDE.md 확정).
- **C2** — §10.4 `validateMapping` 시그니처를 실측 (`gui/main/strategyFile.ts:244~278`) 대로 복원. 배열 원소마다 `strategies[k]` 존재 검증 유지 (초안이 지웠던 조항).
- **C3** — §8.2 `strategies` 로드 실패 fail-safe 를 fail-closed 로 변경 (`apply-plan` exit 1). 초안의 "경고만 · 검증 스킵" 문구 삭제.
- **C4** — §6.1 `currentRegimeParams` fallback 경로에 `regimeMaxPositions=Infinity` · `regimeExposurePct=100` 강제 주입 추가. `paramsFor()` 실측 shape 를 스펙에 명시.
- **C5** — §6.2 `baseEquityKRW` 원천을 ④ 가 `plan.baseEquityKRW` (탑레벨) 로 신설. `plan.cashKRW` 폴백 조항 완전 삭제. `apply-plan` 재계산 축 (§8.3) 추가.
- **C6** — §6.4 `strictestOf` 경로 불변식 · §7.5 `c.strategyKey === undefined` 도달 불가 근거 추가. 불변식 §12 에 조항 11·12 신설.
- **R1** — §1.5 인터페이스 조항 신설 · §7.3 코어 필터 절차 추가 · 배정표 · 불변식 §12-17 · G-N11b 시나리오 신설.
- **R2** — §9.1 하트비트 해석 축 명시 절 추가 ("첫 번째 활성 전략" 정의 · 무엇의 원천이 아닌지 명시).
- **R5** — §15.1 표에 검증 방식 열 (unit/scenario/sql) 추가 · 하위 항목 (G-N6b · G-N8b · G-N9b · G-N9c · G-N11b · G-N13b) 5건 신설.

### 유지한 조항 (지적 아님 · 정당화)

- **R3** — §3.4 `_legacy` 유예 조항 유지 (지적 아님).
- **R4** — `warnings[]` code 개수 상한 없음 유지 (YAGNI 방어).

---

## 17. 다음 단계

1. ~~5~9회차 리뷰·개정~~ **완료** (5회차 차단 3 §19 · 6회차 6 §20 · 7회차 4 §21 · 8회차 2 §22 · **9회차 3 §23**)
2. ~~`trading-planner` 10회차 개정~~ **완료 (2026-09-02 · 이 문서)**
3. **13회차 정정 완료 · 리뷰 없이 구현 착수 허가 (12회차 리뷰 판정 인용).** 12회차가 지목한 C1·C2 는 매매 로직 축이 아니라 문서 잔재 정정 (파일명·라인번호 대체) 이라 별도 리뷰 없이 진행 가능 판정. §16 "13회차 필수 확인" 이 이 판정의 확정 여부를 리뷰어에게 넘긴다.

   **⚠️ 구현은 병행 착수 가능하다 (10회차 리뷰 판정 · 12·13회차 유지).** **§14 선행 3건 (`strategyToParams` 이관 · 마이그레이션 `0017` · seed 시딩) 은 12회차 시점 전부 완료 상태**다 (병행 트랙). 남은 착수 대상은 `loadSettings` 확장 · `assignByPriority` 신설 · §7.4b 게이트 신설 · §8.4 `intIn` 신설 넷이고 리뷰 없이 구현 착수 허가 확정 후 손댄다.
4. 승인되면 `trading-engineer` 가 §14 배정대로 구현 — **순서 (13회차 시점 · 선행 3건 완료됨):**
   - ~~**(선행) `strategyToParams` → `engine/state.mjs` 이관·export**~~ **완료** (12회차 실측)
   - ~~DB 마이그레이션 `0017`~~ **완료** (12회차 실측) · `<regime>_exposure_pct` 는 **`int`** (7회차 Z3) · X6 CHECK · R-5 default 확인 필요 · ~~`seed-strategies.mjs::STRATEGIES` 에 `core-monthly-factor` 시딩 (X7)~~ **완료** (12회차 실측)
   - `engine/state.mjs` — `resolveActiveStrategies` 신설 (§5 · **인자명 `regimeData` 객체** · 10회차 U1) · **`loadSettings` 는 부재만 승계하고 손상값은 고치지 않는다** (10회차 U2 · `money:` · **clamp 금지 · 기본값 복귀도 금지** · stderr + apply-plan 거부)
   - `engine/daemon.mjs` — `currentRegimeParams` 개정 (§6.1 · fallback `maxPositions: 0` · `maxDailyLossPct` 반환 삭제) · **`:1445` 일일손실 원천 복수화 + `strictestOf` 는 `Math.max`** (8회차 W1 · `money:`) · **§7.4b 후보 루프 전략별 정지 게이트 신설** (10회차 U3 · `order:` · `strategies?.[c.strategyKey]?.allow_new_entry === false` → `continue`)
   - `scripts/build-plan.mjs` — `strategyEligible` (**`active`·`allow_new_entry` 둘 다 거른다** · 9회차 V2 · `order:`) + `assignByPriority` 정원 소진 (Z1) · **`regimeData`(객체)/`regime`(문자열) 구분** (8회차 W2) · **실효 부등식 경고 — n전략 일반화 · stderr (`warnings[]` 아님)** (8회차 W3 · 9회차 P5) · `:617~623` 단수 호출 교체 + `strategies` 지역 바인딩 · 호출부 `:886~897` 두 인자 · `computeCapitalPlan` 인자 2개·산식 1줄 (Y4)
   - `scripts/apply-plan.mjs` — §8.1 · §8.2 FK · §8.3 `unsetFallback` 분기 (`expOk` 게이트) **세 곳. 그 외는 신설 금지 (Y3)**
   - `scripts/rollover-lines.mjs` §11 — ⚠️ **`:131` 삭제 금지** (Z4) · 새틀라이트만 · `params.` 매치 4곳만
5. `dashboard-designer` — GUI `StrategiesView` 확장 (`exposure_pct` 0~100 정수 · **실효 부등식 경고 카드** · §10.3 항목 5 · 9회차 P2 로 조항이 실제로 신설됐다 · 저장은 막지 않는다). **`frontend/` 변경은 0줄이다** (§10.6 · 백로그 Z-1).
6. `test-gate.mjs` G-N1~G-N25c (하위 포함 · **실측 57개** · 12회차 재산정) 전부 통과 · 드라이런 시나리오 10종 (A~I + C-2) 전부 통과
7. 데몬 24시간 드라이런 → **rollover 회귀 시나리오 (§15.2 E·H·I) 실측 확인** → 통과 시 사용자 승인 → ⑤ 착수

**⑤ 착수 전제:** ④ 승인 · 데몬 24시간 통과 · GUI 편집 정상 실측 · 옛 포지션 시나리오 (§11B) 3종 모두 통과 · **rollover 층 1·층 2·손절 상향 규약 전부 정상**.

**④ 가 남기는 백로그 1건 (8회차):** 웹이 옛 단수 전략 키를 "현재 전략" 으로 표시한다 (미러가 배열을 push 하지 않는다 · §10.6). **표시 축이고 매매 경로가 아니다** — 다전략을 켠 사용자가 밖에서 볼 때만 오독한다. `docs/WORK-NEXT-backlog.md` 로 넘긴다.

**아카이브 시점 (CLAUDE.md 2026-08-31 실패 사례):** 이 스펙은 **승인 시점이 아니라 구현·리뷰 통과·커밋까지 끝난 뒤에** `docs/archive/` 로 옮긴다.

---

## 18. 4회차 리뷰 결과 — 반환 (2026-08-31 · `code-reviewer`)

**결론: 차단 14건 · 권고 6건 · 승인 불가.** `trading-engineer` 로 넘기지 않는다.

### 18.0 이번 회차가 바꾼 것 — 진행 순서

차단 건수 추이가 **1회차 6 → 2회차 7 → 3회차 6 → 4회차 14** 로 **수렴하지 않았다.** 원인이 이번 실측에서 확정됐다 — **② 자금 구조와 ③ 월간 트랙은 승인만 됐고 구현이 0줄이다.**

```
grep -rn "capitalPlan|capitalBucket|coreBudgetKRW|satelliteBudgetKRW|forcedRebalance" engine/ scripts/ gui/  → 0건
grep -rn "core-monthly-factor|isMonthlyTriggerDay|maybeMonthlyCoreRefresh"            engine/ scripts/ gui/  → 0건
grep -c  "strategy"                                                                   scripts/rollover-lines.mjs → 0
```

④ 는 존재하지 않는 토대 위에 얹혀 있었고, 매 회차 개정이 문서 정합성만 올린 채 실측 때마다 새 균열을 냈다. **사용자 결정 (2026-08-31): ② → ③ → ④ 순서로 간다.** ④ 5회차 개정은 ②·③ 구현이 코드로 존재하는 시점에 착수한다 — 그래야 인용이 grep 으로 확증 가능해진다 (4회차가 헤더에 잠근 개정 규율의 전제).

**함께 결정된 것: `rollover-lines.mjs` 확장은 ④ 범위에 포함한다** (§18.3 R-3). §5.2.1 "진입 당시 전략 유지" 의 실현 메커니즘을 ④ 가 선언한 이상, 익일 재배치까지 잠그지 않으면 그 선언이 성립하지 않는다.

### 18.1 4회차 반영 검증표

| 항목 | 반영 | 실측 근거 |
|---|---|---|
| **D1** 코어 상수 `0.01` 시딩 | ✅ | `0006:47~50` CHECK 4종 전부 통과. 단 "실질 미소비" 는 §6.5 가 5번째 인자 용도를 정의하지 않아 **보증되지 않음** |
| **D2** `plan.capitalPlan.baseEquityKRW` 통일 | ✅ | 잔여 탑레벨 `plan.baseEquityKRW` 는 개정이력·부정문 5곳뿐 · 규범 조항 0건 |
| **D3** `sendText` 정정 | ✅ | `kakao.mjs:123` 유일 export · `daemon.mjs:175` `notifySafe` 패턴 일치 |
| **D4** §7.2 종목 단위 배정 | ❌ | **실행 불가** — 차단 6건 (§18.2 B-1~B-6) |
| **D5** 코어 상수 필터 | ✅ | 절차 6 첫 검사로 삽입 확인 · 이중 방어 존재. 정당화 전제만 부정확 (§18.3 R-2) |
| **D6** ② §647·§684 실구현 | ❌ | ② 원문 인용은 정확하나 `?? 0` fail-open 으로 vacuous (§18.2 B-10) |
| **P1** `risk.mjs:319` | ✅ | `:318` 정의 · `:319` `!allowNewEntry` · `:320` maxPositions |
| **P2** 5% 괴리 카톡 하루 1회 | ✅ | 마커 규약이 fallback 경보와 동일 패턴 |
| **P3** wrapper warning 승계 | ⚠️ | 반영됐으나 전제 오류 — 소비자 3곳 모두 warning 미사용 (§18.3 R-1) |
| **P4** `_list` 삭제 | ✅ | 규범 조항 0건 · 코드 매치 0건 |

### 18.2 차단 14건

**D4 축 — §7.2 배정 절차가 현행 코드에서 실행 불가 (6건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-1 | `bug:` | §7.2 L790 | **`evaluateEntry` 로 전략 배정이 순환한다.** `risk.mjs:326~348` 이 `candidate.entry.splits[0]`·`entry.minPrice`·`entry.maxPrice`·`budgetKRW` 를 요구하는데, 이 값들은 §7.2 L791~796 이 "배정된 전략 파라미터로" 계산하는 대상이다. **배정 판정을 `evaluateEntry` 가 아닌 별도 술어로 정의하라.** |
| B-2 | `bug:` | §7.2 L790 | **`evaluateEntry` 에 전략별 진입 조건이 없다.** `risk.mjs:318~348` 검사 전부 = `allowNewEntry` · `maxPositions` · 중복보유 · price 유한 · min/max 창 · mode 트리거 · `qty>0` — **전략 무관.** 모든 후보가 우선순위 1번 전략으로 배정되고 **다전략이 no-op** 이 된다. 원인은 §6.5 가 5번째 인자 `candidateStrategyParams` 를 **어느 검사에 쓰는지 정의하지 않은 것** — 검사 목록을 명시하라. **→ 백로그 W-2 (2026-08-31 사용자 요청) 와 같은 구멍이다** — *"전략별로 필터를 걸고 싶다 · 지금 필터가 안 맞는 전략이 있다"*. 전략별 판정 술어가 없으면 W-2 도 ④ 도 성립하지 않는다. 술어 정의는 ⑤ 소유 · GUI 편집 화면은 ④ 소유 ([`WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) 후보 W · W-2). |
| B-3 | `bug:` | §7.2 L790 | **build-plan 시점에 tick 게이트를 부른다.** `risk.mjs:320` `portfolio.positionsCount >= regimeParams.maxPositions` 가 참이면 (아침에 이미 만석) 전 후보가 null → **계획이 통째로 빈다.** `risk.mjs:321` 중복보유 검사도 `build-plan.mjs:380` `held` Set 과 이중. **배정 술어에서 포트폴리오 게이트를 제외하라.** |
| B-4 | `money:` | §7.2 L792 | **호가단위 방향이 뒤집힌다.** 스펙은 손절·익절 모두 `round()`. 실구현은 `build-plan.mjs:207` `floorToTick`(손절) · `L208·209` `ceilToTick`(익절). `round` 로 쓰면 **손절이 한 틱 위·익절이 한 틱 아래** = 즉시 체결 방향. `floorToTick`/`ceilToTick` 으로 고정하라. |
| B-5 | `bug:` | §7.2 L794 | **`take_profit_2_pct` null 분기가 계획을 통째로 거부시킨다.** 스펙 `: null` → `apply-plan.mjs:165` (price 양수 요구) + `L171` (`sellPctOfPosition` 합계 100 요구, 현재 50). `0006:49` 가 tp2 nullable 이고 **④ 가 시딩하는 코어 상수 자체가 null** 이라 도달 가능. tp2 없는 전략의 `sellPctOfPosition` 재분배 규약을 정의하거나 **tp2 를 필수로 잠가라.** |
| B-6 | `bug:` | §7.2 L783 | **"기존 build-plan 정렬 그대로" 라는 전제가 없다.** `build-plan.mjs:379` 주석 *"입력 순서를 우선순위로 본다 — 재정렬하지 않는다"* · `conviction` 은 `planCandidate` 가 전 후보에 `'MEDIUM'` 하드코딩 (`L243`). 정렬을 지시하면 기존 불변식과 충돌하고 §6.2 L676 "conviction 순서로 정렬" 도 근거를 잃는다. **"입력 순서 = 배정 순서" 로 다시 쓰라.** |

**실측 전제 파손 — 3회차까지 아무도 확인하지 않은 것 (3건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-7 | `bug:` | §6.2 L642 | **`plan.capitalPlan` 객체가 코드에 없다** (② 미구현). `plan.capitalPlan.baseEquityKRW = baseEquityKRW` 는 **TypeError → build-plan 사망.** ② 구현이 선행되면 자동 해소 · 그렇지 않으면 ④ 가 객체를 생성한다고 명시하라 (`plan.capitalPlan = { ...(plan.capitalPlan ?? {}), baseEquityKRW }`). |
| B-8 | `guess:` | §3.3 L348 | **`core-monthly-factor` 를 Supabase 마이그레이션에만 시딩해 §1.5 가 막으려던 사고가 그대로 난다.** apply-plan §8.2 FK 가 읽는 것은 **로컬 `state/strategies.json`** 이고, 그 파일은 `scripts/seed-strategies.mjs:26~66` `STRATEGIES` 상수를 `daemon.mjs:1400` `ensureLocalSeed` 가 쓴 것이다. **미러는 push 전용** — `engine/mirror/map.mjs:263` `strategyRows` 는 로컬→DB 이고 `mirror/` 에 `.select(` **0건**. §8.2 L944 *"미러가 첫 tick 에 로컬로 복제한다"* 는 **실측과 반대다.** `seed-strategies.mjs::STRATEGIES` 에도 상수를 넣고 §14 배정표에 추가하라. |
| B-9 | `stoploss:` | §12 L1398 | **진입 당시 전략 유지가 rollover 에서 성립하지 않는다.** `scripts/rollover-lines.mjs` 에 `"strategy"` 문자열 **0건** · `L131` `const params = regime.params` · `L214` `newStop = closingPrice × (1 + params.stopLossPct/100)` · `L217` `newTp1 = avgPrice × (1 + params.takeProfit1Pct/100)`. **서로 다른 전략으로 진입한 포지션의 embedded 손절·익절이 익일 전부 국면값으로 덮인다** — ④ 가 §5.2.1 의 "실현 메커니즘" 이라 선언한 축이 **하루 만에 깨진다.** 시나리오 E 는 현행 코드에서 실패한다. **→ R-3: 사용자 결정으로 ④ 범위에 포함** (`positions[].strategy_key` 기준 재배치로 확장 · §14 배정표·§15 테스트 신설). |

**fail-closed / fail-open 방향 (5건)**

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| B-10 | `bug:` | §8.3 L1001 | **② §647 검증이 fail-open 이라 거짓 보증을 만든다.** `plan.capitalPlan?.coreBudgetKRW ?? 0` — ② 미구현이라 두 필드가 없고 `0+0 ≤ baseEquityKRW` 는 **항상 참.** G-N9e 는 필드를 수동 조작해야만 통과한다. ② 구현 후 필수 필드로 잠그거나, 부재를 push 대상으로 올려라. |
| B-11 | `bug:` | §6.1 L586 | **fallback 이 try/catch 없이 `paramsFor` 를 부른다.** `decide-regime.mjs:57` 은 미지 국면에 **throw.** 현행 `daemon.mjs:426~431` 은 try/catch 로 DOWNTREND 폴백한다 — **스펙대로 구현하면 오염된 `regime.json` 하나가 tick 전체를 죽인다 (손절 감시 정지).** 기존 try/catch 를 스펙에 되살려라. |
| B-12 | `bug:` | §6.1 L589 | **fallback 의 "이중 방어" 두 번째 축이 실재하지 않는다.** `risk.mjs:320` 이 읽는 필드는 **`maxPositions`** 이고, fallback 은 `...base` (paramsFor) 에서 UPTREND=5 를 그대로 물려받는다 — **`regimeMaxPositions: 0` 은 그 게이트를 막지 못한다.** 실제 방어는 `allowNewEntry: false` 하나뿐. fallback 에 **`maxPositions: 0` 도 명시**하고 L614 서술을 정정하라. |
| B-13 | `bug:` | §8.3 L977 | **검증 실패가 exit 1 이 아니라 크래시가 된다.** `apply-plan.mjs:68` 은 잘못된 regime 을 push 만 하고 계속 진행 · `L71` 은 candidates 비배열도 통과 (`L78` 이 `plan.candidates?.length ?? 0` 로 가드하는 이유). 스펙 `L977` `plan.regime.toLowerCase()` · `L980·L1013` `plan.candidates.reduce` · `L1030` `plan.candidates.length` 는 **무가드 → TypeError.** 기존 옵셔널 가드 패턴을 따르라. |
| B-14 | `bug:` | §3.1 L299 | **빈 배열 CHECK 가 동작하지 않는다.** `array_length('{}',1)` 은 **NULL** 이고 CHECK 는 NULL 을 FALSE 로 보지 않아 **통과시킨다** (3벌 전부). G-N15 가 "원소 1개 이상" 을 잠근다고 적었지만 실제로는 안 잠긴다. **`coalesce(array_length(x,1),0) >= 1`** 로 고쳐라. |

### 18.3 권고 6건

| # | 태그 | 지점 | 내용 |
|---|---|---|---|
| R-1 | `yagni:` | §5.1 L524 | **P3 의 전제가 실측과 다르다.** wrapper warning 승계의 소비자 3곳 전부 warning 을 읽지 않는다 — `daemon.mjs:419` 는 fallback 분기에서만 로그 · `L1412` 는 `const { key }` · `L1444` 는 `const { strategy, key }` 로 destructure. ⑤ 후 삭제 예정 wrapper 이므로 정상 경로 승계는 불필요. 되돌려도 무해. |
| R-2 | `guess:` | §10.4 L1205 | **"DB 트리거 = 최종 축" 이 매매 경로를 지키지 않는다.** 데몬은 Supabase 를 읽지 않고 로컬 파일만 읽는다 (미러 push 전용). 트리거가 지키는 것은 **웹 표시본뿐**이고, D5 정당화 근거 "수동 SQL 유입" 도 로컬 경로에는 해당 없다. **D5 필터 자체는 유지** (안전장치) · 근거 문장만 정정. |
| R-3 | — | §5.2.1 축 | **`rollover-lines.mjs` 전략별 재배치 확장을 ④ 범위에 편입** (2026-08-31 사용자 결정 · B-9 대응). `positions[].strategy_key` 로 전략 파라미터를 조회해 `newStop`·`newTp1` 을 계산한다. 손절선 **상향만 허용·하향 금지** (운영규칙 2) 는 그대로 유지 · 재배치 하루 1회 규약 (ARCHITECTURE §6.4) 도 불변. |
| R-4 | `guess:` | §4.1 L439 | **"② 승인 시점" `settings.json` 예시의 `core_pct`·`satellite_pct` 는 실재하지 않는다.** 실측 `seed-strategies.mjs:72~76` `SETTINGS` 는 3키뿐. 미구현 필드를 현행 상태로 제시하면 다음 세션이 또 밟는다. |
| R-5 | `bug?:` | §3.1 L238 / §3.3 | **default 불일치.** §3.1 은 `not null default 5`, §3.3 은 nullable 추가 후 `set not null` (default 없음). 한쪽으로 통일하라 — default 유무는 신규 INSERT 경로에서 갈린다. |
| R-6 | `guess:` | §9.1 L1063 | **하트비트 `activeStrategyKey` 가 "우선순위 1번" 인데 웹 라벨은 "지금 사용 중" 그대로다.** 다전략에서 오독을 부른다 — 표시 문구를 스펙에 고정하라. 부수: §15.3 "총 20개" 는 실제 28건 (주 14 + 하위 14) 과 불일치. |

### 18.4 정합 검증 결과 (리뷰어 실측)

- **③ 잠금 계약** — `:229` `:232` `:293` `:315` `:1023` 전부 원문 일치 ✅. 단 ③ **미구현**이라 ④ §7.2 코어 분기는 `capitalBucket` 부재로 **항상 빈 배열**이며 throw 게이트가 발동하지 않는다.
- **② 인터페이스 계약** — `:354` `:152` `:647` `:684` `:688` 확인 ✅. **다만 ② §7 체크리스트는 12조항이고 ④ 는 2개만 이행** — "② 계약 이행" 표현은 과장.
- **마이그레이션 `0015`** — 리뷰 시점(2026-08-31 오전)에는 `0014_market_pulse_intraday.sql` 까지 존재 · `0015` 비어 있음 ✅. **같은 날 오후 스펙 ② 구현이 `0015_capital_structure.sql` 로 점유했다 — ④ 는 `0016` 으로 밀렸다** (문서 전체 반영 완료). `schema_version` 은 ④ 가 올리지 않는다는 조항이 그대로라 값 변경은 없다.
- **`schema_version` 미상향 · `VITE_APP_MIN_SCHEMA_VERSION` 6 유지 · positions/watchlist 폴링 불변 · GUI 전용 편집 · GUI ⊇ 웹** — 전부 정합 ✅
- **§4.4 현금 현물만 · DOWNTREND 게이트** — `apply-plan.mjs:72` 유지 ✅ · ④ 가 완화하는 지점 없음

---

## 19. 5회차 리뷰 결과 — 반환 (2026-09-01 · `code-reviewer`)

**등급 총계:** 차단 3 · 권고 5 · 승인 불가 · 6회차 개정 대상.

**차단 수렴 추이:** 1회차 6 → 2회차 6 → 3회차 7 → 4회차 14 → **5회차 3**. 처음으로 감소 방향. 5회차의 3건은 전부 스펙 문서만 손보면 되는 소규모 개정이다 (구조 변경 없음).

### 19.1 인정된 개선점 (리뷰어 실측)

- **D4 순환 해소** — `matchesStrategy(candidate, strategy, regimeName)` 순수 술어 도입으로 깔끔히 풀렸다. `evaluateEntry` 4인자 시그니처가 그대로 유지된 것이 옳은 방향.
- **D6 fail-closed** — `?? 0` 제거 방향 정확. 다만 구현 위치가 이미 있음 (C3 참조).
- **§11 rollover 3층 fallback** — 코어 선행 가드 존중 정확. `strategies` 로드 실패 시 exit 하지 않고 fallback + 하루 1회 카톡 판단도 옳다 (exit 하면 손절선 재배치 자체가 멈춰 갭 대응 불가).
- **4회차 14건 차단 중 스펙 결함으로 남은 것은 아래 3건뿐** — 나머지는 5회차 개정으로 해소되거나 ②·③ 구현 존재로 자연 해소됨.

### 19.2 차단 3건 (6회차 개정 대상)

| # | 등급 | 위치 | 리뷰어 지적 · 요구 조치 |
|---|---|---|---|
| C1 | `bug:` | L866 · L1322 | **`strategyToParams` 재사용 지시 실행 불가.** `engine/daemon.mjs:395` 함수 정의 (grep 매치 정의 1 + 내부 사용 1) 지만 **미export**. `build-plan.mjs`·`rollover-lines.mjs` 에서 import 시 SyntaxError. §14 배정표에 `engine/state.mjs` (또는 헬퍼) 이관·export 조항 추가하고 `daemon.mjs` 소비자도 import 로 전환. |
| C2 | `bug:` | L722 vs L877 | **conviction 정렬 상충.** §6.2 L722 절차 1 "conviction 순서 정렬" 이 §7.2 X4 "conviction 은 정렬 키가 아님 (전 후보 `MEDIUM` 하드코딩)" 과 정면 상충. §6.2 절차 1 을 "입력 순서 그대로 (§7.2 X4 참조)" 로 정정. |
| C3 | `bug?:` | L1019~1099 | **§8.3 X5 "신설" 이 실측 강한 검증을 덮어씀.** `apply-plan.mjs:274~368` `validateCapitalPlan` + L342~355 산술 정합 재계산 + L362·L467 부등식이 이미 있다. 스펙대로 구현하면 `unsetFallback` 분기·산술 정합 검증이 **유실 위험**. "신설" 대신 "실측 함수의 어느 라인이 `?? 0` fail-open 대상인지 지목" 으로 재작성. |

### 19.3 권고 5건

| # | 등급 | 위치 | 지적 |
|---|---|---|---|
| P1 | `doc:` | L1317~1343 | `rolloverParamsFor` 예시가 `rollover()` 4분기 구조 (`pnlPct >= 6 · >= 0 · >= -2 · < -2`) 를 반영하지 않음. 본전 상향과 탈출가는 params 무관임을 §11.2 에 명시. |
| P2 | `doc:` | L1373 | "`params.trailingStopPct` 승계" 가 실측 `rollover-lines.mjs:229~232` (기존 `pos.trailingStop` 스프레드) 와 다름. "기존 코드 그대로" 면 params 참조 문구 제거. |
| P3 | `bug?:` | L829~849 | `matchesStrategy` 에 새틀라이트 `tp2>0` 사전 필터 없음. 후보가 배정된 뒤 `planCandidate` 부등호 검사에서 "가격 계산 유한하지 않음" 로그로 탈락 — **원인 추적 불가**. 사전 필터 추가로 로그 명확화. |
| P4 | `naming:` | L868~870 | `entryPrice` 명명이 실측 `planCandidate` ref (`build-plan.mjs:237~239`) 와 다름. ref 로 통일. |
| P5 | `doc:` | L1394~1396 | 층 2 fallback 이 loose 국면값을 심어 손절선 상향 규약과 상호작용할 때 옛 포지션이 갑자기 엄격해질 수 있음. §11.4 "층 2 정당화" 에 상향 규약 확인 문장 추가 (안전 방향은 지켜지지만 옛 포지션 사용자 관측에 놀랄 여지). |

### 19.4 6회차 개정 시 유의사항 (리뷰어 관찰)

- **C1 은 소유권 다툼 여지가 있다** — 구현 착수 시 즉시 발견되지만, 스펙이 이관 방식을 지시하지 않으면 구현자가 자체 판단해 위치를 정한다. 스펙에서 이관 위치 (`engine/state.mjs` 유력) 를 명시하라.
- **C3 은 스펙과 실측의 이중 검증 마찰** — ② 구현이 이미 fail-closed 검증을 넣었음을 5회차가 놓쳤다. 6회차는 "무엇을 신설" 이 아니라 "실측의 어느 지점이 아직 `?? 0` fail-open 인지" 를 지목해야 한다.
- **P3 은 로그 추적성 축** — 매매 안전에는 영향 없으나, 6회차에서 함께 처리하면 향후 진단 비용을 줄인다.

### 19.5 정합 검증 결과 (리뷰어 실측 · 5회차)

- **grep 확증 완료** — L588 `plan.candidates?.length` · L643 `(plan.candidates ?? [])` · L1091 스펙 예시 코드 실측 패턴 준수 ✅
- **`risk.mjs:318~348` `evaluateEntry` 게이트 6종** — 전략 무관 실측 확인 · X1·X10 순환 해소 방향 정확
- **`build-plan.mjs:769` `held` Set · `apply-plan.mjs:80·588·643` 옵셔널 가드** — 이미 존재 실측 확인 · 5회차 스펙의 "이미 있음" 표현 정확
- **`rollover-lines.mjs:213~215` 코어 선행 가드** — ③ 이 이미 심음 실측 확인 · ④ 는 새틀라이트만 다루면 됨 ✅
- **`seed-strategies.mjs::STRATEGIES` · `SETTINGS`** — `core-monthly-factor` 미시딩 · `core_pct:0`·`satellite_pct:0` 실측 확인 · X7·R-4 정정 정확
- **③ 잠금 계약 · ② 인터페이스 계약 · 마이그레이션 `0016` · GUI ⊇ 웹** — 전부 정합 ✅ · ④ 가 완화하는 지점 없음

---

## 20. 6회차 리뷰 결과 — 반환 (2026-09-02 · `code-reviewer`)

**등급 총계:** 차단 6 · 권고 8 · 승인 불가 · 7회차 개정 대상.

**차단 수렴 추이:** 1회차 6 → 2회차 6 → 3회차 7 → 4회차 14 → 5회차 3 → **6회차 6**. 리뷰어 판정: *"증가는 스펙 품질 하락이 아니라 관측 심도 변화다 — 5회차까지 가려져 있던 §7.2 배정 축의 vacuousness 가 실측 강도가 올라가면서 드러났다. 6회차의 삭제·격하 판정 자체는 **오독 0건**이다."*

### 20.1 "이미 있다" 판정 감사 (6회차 최우선 과제 · 리뷰어 전수 재확인)

- **§8.3 표 10행 전부 정확.** `apply-plan.mjs` 실측: `:274~278` · `:280~285` · `:312~317` · `:325~341` · `:342~356` · `:357~359` · `:362~367` · `:370~373` · `:459~460` · `:467~469` · `:287~294` · `:421~423` · `:445~451` 전부 일치. **검증 강도가 스펙 요구보다 약한 행은 없다.**
- **`?? 0` fail-open 잔존 0건 재확인.** 매치 3건(`:80 :152 :447`) 전부 fail-closed. 추가로 `|| 0` 계열 매치 **0건** · `?? []` 는 `:643 :646` 두 건이나 `:72` 비배열 거부가 선행.
- **Y4·Y5·Y6·Y8 근거 전수 확인 — 전부 정확.** `allocateCandidates:518~549` 가 §6.2 절차 1~3 을 그대로 구현(입력 순서 `:524` · `accepted.length >= maxN` `:526` · `need > left` 후보 제외 `:537~543` · 로그 원문 일치).
- **C1(Y1)·C2(Y2)·Y7·P4 반영 확인** — 전부 ✅. `grep` 잔존 매치가 전부 이력/부정문.

### 20.2 차단 6건

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| 1 | `bug:` | §7.2 배정 술어 | **`matchesStrategy(candidate, strategy, regimeName)` 본문이 `candidate` 를 한 번도 참조하지 않는다** (검사 4종 전부 전략 필드). 술어가 후보 무관이면 전 새틀라이트가 `list[0]` 하나에 배정되고 `<regime>_strategy_keys` 의 2번째 이후 원소가 죽는다 — 5회차 X1 이 지적한 vacuousness 를 축만 바꿔 재생산했다. **후보 의존 조건 또는 전략별 정원 소진 규칙을 §7.2 절차에 넣어라.** |
| 2 | `bug:` | §15.2 시나리오 A | 위 술어로는 **어떤 구현으로도 통과 불가.** 배열 순서가 `['default-uptrend','aggressive-momentum']` 이라 실제 결과는 6종 전부 `default-uptrend`. **시나리오가 스펙의 모순을 스스로 증명한다.** |
| 3 | `bug:` | §6.3 | 전략별 `max_positions` 산식에 **실현 지점이 없다.** §7.2 절차 4 는 전략별 카운트를 세지 않고 `break` 하며 §14 배정표에 이 산식을 집행할 행이 없다. 산식을 지우든 절차 4 에 정원 소진을 넣든 정하라 — **후자면 차단 1·2 가 함께 풀린다.** |
| 4 | `bug:` | §6.4 · §14 | **`strictestOf` 소비자 0건.** 실측 `daemon.mjs:1478` `resolveDailyLossLimit` 의 원천은 `:1463` **단수 wrapper** 의 `strategy.max_daily_loss_pct` 다 (`grep "regimeParams\."` 소비자는 `risk.mjs:319`·`:320` 둘뿐). 다전략에서 일일손실 한도가 `list[0]` 값이 되어 "가장 엄격" 규약이 성립하지 않는다. **§14 에 `daemon.mjs:1463` 교체 행을 추가하라.** |
| 5 | `money:` | §3.1 · §8.3 · §10.4 | **`<regime>_exposure_pct` 타입이 세 곳에서 갈린다** — DB `numeric` · GUI `Number.isFinite`(소수 허용) · apply-plan `intIn`(정수만). GUI 에서 `50.5` 저장 → DB CHECK 통과 → 스냅샷 `50.5` → **apply-plan 이 그날 계획 전체를 거부.** G-N9h 가 `50.5 → exit 1` 을 못박아 의도는 정수다. ② 선례(`0015:27~28 core_pct int`)대로 통일하라. |
| 6 | `bug:` | §11.6 | **"L131 `const params` 삭제" 와 "`PARAM_RULES` 그대로 유지" 가 상충.** 실측 `:145~146` 이 모듈 스코프 `params` 를 읽는다 — 삭제하면 **ReferenceError 로 rollover 가 통째로 안 돌아 그날 손절선 재배치가 유실된다.** "삭제" 가 아니라 "함수 안 지역 원천으로 대체 · 모듈 스코프는 층 2 fallback 원천으로 유지" 로 정정하라. |

### 20.3 권고 8건

| # | 태그 | 지점 | 내용 |
|---|---|---|---|
| 1 | `yagni:` | §6.1 · §12 불변식 7 · G-N6b · 시나리오 F | **`regimeExposurePct` 를 tick 파라미터에 넣지 마라 (판정 요청 답변).** 실측 `grep -rn "regimeExposurePct" engine/ scripts/` **0건**. 6회차 정당화 문장("주입 없이 반환하면 build-plan 이 `undefined/100 = NaN`")은 **사실이 아니다** — `currentRegimeParams` 는 `daemon.mjs:418` 내부 함수(미export)고 build-plan 은 이 객체를 보지 않는다. 4회차 B-12 와 같은 형태다. |
| 2 | `yagni:` | §6.1 | 정상 경로의 `regimeMaxPositions` 중복 필드도 소비자 0건 — `risk.mjs:320` 은 `maxPositions` 만 읽는다. (fallback 분기의 `allowNewEntry:false` 는 남긴다 — 안전장치다.) |
| 3 | `bug?:` | §8.3 | `expSatCap` 계산이 `intIn` 결과로 게이트되지 않는다. 필드 부재 시 `NaN` → `!== NaN` 항상 참 → 같은 원인으로 에러 2건. 실측 `:304` `pctsOk` 패턴대로 게이트하라. |
| 4 | `doc:` | §8.1 vs §8.3 | **"④ 가 §8 에서 손대는 코드는 둘뿐" 과 상충** — §8.1 이 셋째 신설분이다. 실측 `:421~423` 은 `:417~419` `continue` 뒤라 `capitalBucket` 이상 후보에서 도달하지 않으므로 §8.1 이 중복이 아니다. 근거를 적고 "둘뿐" → "셋" 으로 정정하라. |
| 5 | `doc:` | §11.6 | "층 1 은 strategies FK 로 이미 CHECK 통과" 는 근거가 틀렸다. rollover 가 읽는 것은 로컬 `state/strategies.json` 이고 미러는 push 전용이라 DB CHECK 가 이 파일을 구속하지 않는다. **실제 안전망은 층 3 (`risk.mjs:157` `newStop < refPrice`)** 이다. |
| 6 | `doc:` | §11.2 · §14 | 본전 상향 `:220` → 실측 **`:221`**(`:220` 은 주석) · 탈출가 `:270` → 실측 **`:266`**. **개정 규율(인용=grep 매치) 위반 2건.** |
| 7 | `doc:` | §11.6 | "`rollover()` 시그니처 … 기존 `pos, regime` 만 받던 것" → 실측 `:163 function rollover(pos)` **1인자**. |
| 8 | `doc:` | §8.3 표 · §8.5 | "비배열은 `:73` 이 거부" → 실측 **`:72`** · "`apply-plan.mjs:72` DOWNTREND 게이트" → 실측 **`:74`**. |

### 20.4 마지막 질문 답변 — ④ 가 "하는 일이 거의 없는" 스펙이 되었는가

리뷰어 원문: *"범위 축소 자체는 옳다. Y3·Y4·Y6 의 걷어내기는 전수 재확인 결과 전부 실측 정확하고, 5회차 스펙대로 구현했다면 `unsetFallback` 분기와 산술 정합이 실제로 유실됐을 것이다(C3 판정이 맞았다). 그러나 **남은 산출물 7개 중 (3)이 vacuous 하다** — `matchesStrategy` 가 후보 무관이라 '후보당 전략 배정' 이 `strategyKey = list[0]` 과 동치이고, 이는 실측 `build-plan.mjs:896` 의 현행 동작과 사실상 같다. 그 결과 ④ 의 실질 산출물은 스키마 복수화 + 국면 상한 2종 + rollover 전략 보존 + GUI 이고, 배열의 2번째 이후 원소가 어떤 경로로도 매매에 도달하지 않는다. §6.2 가 막으려는 '전략 수에 비례한 노출 증가' 도 발생할 수 없는 사건을 방어한다."*

**리뷰어 최소 보완안:** *"§6.3 의 전략별 `max_positions` 정원을 §7.2 절차 4 의 배정 루프에 실제로 집행하면(전략 j 가 정원을 채우면 다음 전략으로 넘김) 차단 1·2·3 이 한꺼번에 닫히고 배열이 실효를 갖는다. **후보 의존 조건 없이 다전략을 성립시키는 유일한 결정론적 축이다.**"*

→ **사용자 결정 (2026-09-02): 최소 보완안 채택.** 7회차 Z1 이 이행했다.

---

## 21. 7회차 리뷰 결과 — 반환 (2026-09-02 · `code-reviewer`)

**등급 총계:** 차단 4 · 권고 13 · 승인 불가 · 8회차 개정 대상.

**리뷰어 총평:** *"6회차가 지적한 '(3)이 vacuous 하다' 는 **절반만 닫혔다** — 술어의 vacuousness 는 정원 소진으로 정확히 닫혔으나, 출하 기본값에서 배열 2번째가 여전히 매매에 도달하지 않는다(차단 3). 차단 1(`money:`)과 차단 2는 7회차가 새로 만든 결함이고 둘 다 한 줄 수정이다."*

### 21.1 검증 통과 항목 (리뷰어 실측)

- **Z1 정원 소진 — 로직 자체는 건전.** `left` Map 의 `Number(x) || 0` 은 NaN/음수를 0 으로 접어 fail-closed 방향 (`money:` 아님) · `(left.get ?? 0) <= 0` 도 안전. 술어에서 `candidate` 인자 삭제 확인 · `matchesStrategy` 잔여 매치 12건은 **전부 이력·리뷰 원문·부정문** (규범 절 0건).
- **Z2** — `daemon.mjs:1463~1478` 인용 전수 정확 · 교체 실행 가능 · fallback 비침습 지시가 §12-11 과 정합.
- **Z3** — DB `int`·GUI `Number.isInteger`·apply-plan `intIn` 세 곳 정합. `mirror/map.mjs`·`useStrategies.ts`·`seed-strategies.mjs::SETTINGS` 는 이 필드를 다루지 않아 문제 없음.
- **Z4** — 실측 확인: `params` 참조는 `:131 :145 :146 :151`(모듈) + `:239 :246 :252 :258`(함수 안)뿐이고 `rollover(pos)` 본문에 선언 전 참조가 없다. **함수 안 `const params` shadow 는 TDZ 없이 성립**하며 네 표현식은 한 글자도 바뀌지 않는다. 층 1 안전망을 층 3(`risk.mjs:156~158`)으로 옮긴 근거도 맞다.
- **Z5·Z6** — 정합. `plan.capitalPlan.regimeExposurePct` 스냅샷은 §6.2·§8.3·§12-5b 에 살아 있다 (혼동 없음). G-N6b 의 UPTREND fallback 축도 명시됨.
- **회귀 0건** — §8.3 표 10행 · `?? 0` 3건 · `0015:27~28` · `0006:45` · `risk.mjs:156~158` · `daemon.mjs:1463~1478` · rollover 계열 전부 **7회차 신규 인용은 전수 grep 일치**. §7.5 3층 불변식도 Z1 이후 그대로 성립.

### 21.2 차단 4건

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| 1 | `money:` | §6.4 | **`strictestOf` 가 `Math.min` 이다 — 음수 손실한도에서 `min` 은 가장 "느슨한" 쪽이다.** 실측 `risk.mjs:246` 주석 (*"둘 다 음수이므로 `Math.max`가 엄격한 쪽이다"*) · `:277~279` `regimePct > envPct ? ... : ...` (= max). `[-5, -3]` → `Math.min = -5` 인데 **G-N22 성공조건은 `-3`** 이다 — 코드블록과 테스트가 정면 상충. 그대로 구현하면 **엄격한 전략의 -3% 한도가 무시되고 계좌가 2%p 더 빠진 뒤에야 일일손실 청산이 뜬다.** `Math.max` 로 정정 + 주석 삭제. |
| 2 | `bug:` | §7.2 | **`regime` 인자 타입이 실측과 어긋난다.** 실측 `build-plan.mjs:608` `const regime = regimeData.regime` — **문자열**이고 객체는 `regimeData` (`:618` 이 `resolveActiveStrategy` 에 `regimeData` 를 넘긴다). 스펙은 객체를 기대하고 `regime.regime` 을 다시 꺼낸다 → §5.2 절차 1 이 `undefined` 로 `{ list: [] }` → `strategyEligible` 전부 false → **매일 새틀라이트 후보 0건 (조용한 진입 정지).** |
| 3 | `bug:` | §7.2 경계 규약 | **기본 시딩값에서 배열 2번째 전략이 여전히 도달 불가** — Z1 이 vacuousness 를 술어에서 **파라미터 기본값으로 옮겼을 뿐**이다. 실측 `seed-strategies.mjs:30` `max_positions: 5` · §3.1 `default 5` → 전략1 정원(5) = 국면 상한(5) 이라 `allocateCandidates:524~527` 가 전부 잘라낸다. **실효 조건은 `strategies[list[0]].max_positions < <regime>_max_positions` 하나뿐** — 부등식을 명시하고 시딩/GUI 가 보이게 하라. |
| 4 | `money:` | §4.2 | **Z3 의 네 번째 지점이 열려 있다.** `loadSettings` 가 `typeof !== 'number'` 로만 본다 → 손편집한 `50.5` 통과 → 스냅샷 → `apply-plan:287~294 intIn` 이 **그날 계획 전체를 거부.** **GUI 가 아직 없는 구간에서 이 파일은 유일한 편집 경로다.** `<regime>_max_positions` 도 같다 (`apply-plan:321` 은 `Number.isInteger` · `build-plan:655` `Number(...) || 0` 은 3.5 통과). `Number.isInteger` 계약으로 올려 네 곳을 맞춰라. |

### 21.3 권고 13건 (요약)

`maxDailyLossPct` tick 소비자 0건 (`yagni:`) · §6.4·§12-11·§14 **3중 상충** · §14 가 "둘뿐" 이라 §8.1 누락 (구현자가 보는 표) · **§9.1·§10.6 웹이 배열을 조회한다는 서술이 실측과 다름** (미러 push 없음 · `operatingRules.ts:24` 단수 키) · `rolloverParamsFor` 시그니처 2벌 · ⑤ 확장 지점 "정원 검사 뒤" 근거 무의미 (conjunctive `continue`) · **G-N21b 는 실행 가능한 테스트가 아니다** (G-N21 단언이 이미 naive 구현을 잡는다 · `yagni:`) · §6.3 안쪽 `min` 산식 표현 오류 (그리디 분할이 계산하는 값이 아님) · **G-N23 "DB int 라 50.5 절삭/거부" 오류** (Postgres 는 반올림해 **조용히 저장** · DB 는 방어축이 아니다) · 인용 오차 4건 (`map.mjs:346`→`:386` · `daemon.mjs:655`→`:666` · `rollover-lines.mjs:41`→`:40` · `build-plan.mjs:479~480`→`:478`·`:479`) · §14 build-plan "호출부 두 인자만" 과소 서술 (`:617~623` 교체 필요).

### 21.4 기획자 요청 판정 — "첫 전략 정원이 안 차면 2번째는 0건"

리뷰어: *"의미론으로서는 옳다(우선순위 목록 · 라운드로빈은 사용자가 정한 순서를 무시한다). **그러나 판정만으로는 부족하다** — 차단 3이 보여주듯 실효 조건은 '후보가 적은 날' 이 아니라 `strategies[list[0]].max_positions < <regime>_max_positions` 라는 **설정 부등식**이고, 출하 기본값이 그 조건을 만족하지 않는다. 규약은 유지하되 부등식을 스펙에 못박고 GUI 가 보이게 하라."*

→ **8회차 W3 이 이행했다** (부등식 명시 + build-plan 경고 로그 + GUI 경고 · 기본값은 불변).

---

## 22. 8회차 리뷰 결과 — 반환 (2026-09-02 · `code-reviewer`)

**등급 총계:** 차단 2 · 권고 10 · 승인 불가 · 9회차 개정 대상.

**리뷰어 총평:** *"두 차단 모두 얇다 — L912 한 문단 재작성, `allow_new_entry` 규약 한 줄 확정. 후자는 **기획자 결정이 필요한 축**이므로 `trading-planner` 로 돌린다. 부호·방향 전수 확인은 **W1 잔재를 제외하면 이상 없음**이고, 이번 회차의 개정 품질은 7회차 대비 명확히 개선됐다(차단 4 → 2, 신규 인용 오차 2건)."*

### 22.1 부호·방향 전수 확인 — **이상 없음** (기획자 요청 · 이번 리뷰의 산출물)

| 지점 | 판정 |
|---|---|
| §6.2 `min(satelliteBudgetKRW, regimeExposureCapKRW)` | ✓ 양수 예산 → 작은 쪽이 엄격 |
| §8.3 `min(base, floor(base×pct/100))` (unsetFallback) | ✓ `satelliteBudgetKRW === base` 라 정상 분기와 **같은 식** |
| §7.2 `(left.get(x.key) ?? 0) <= 0` | ✓ 소진 판정 방향 정확 |
| §7.2 정원 감소 시점 | ✓ `c.strategyKey` 확정 **후** `left.set(...-1)` |
| §8.3 `!==` vs `Math.abs(...) > KRW_TOL` 혼재 | ✓ **의도적** — 실측 `apply-plan.mjs:325~340` 은 항등식이라 `!==`, `:342~356` 은 산술 정합이라 `KRW_TOL`(=1, `:221`) |
| §11.2 `newStop > pos.stopLoss.price` | ✓ 상향만 · 실측 `rollover-lines.mjs:245` 와 동일 |
| 손절/익절 반대 방향 | ✓ 실측 `risk.mjs:156 isValidStopPrice = newStop < refPrice` / `:165 isValidTakeProfitPrice = newTp > refPrice` — 스펙이 기준가를 `closingPrice`·`pos.avgPrice` 로 정확히 구분 |
| 호가단위 | ✓ 손절 `floorToTick` · 익절 `ceilToTick` |
| §11.3 *"위면 더 엄격"* | ✓ 매수 포지션 손절선 상향 = 더 빨리 청산 = 엄격 |
| `strictestOf` 다른 호출 지점 | ✓ 신설 0건 |

### 22.2 차단 2건

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| 1 | `bug:` | §6.4 경로 불변식 | **8회차가 삭제한 §6.1 정상 경로를 `strictestOf` 의 유일한 호출 지점으로 여전히 지목**하고 `Math.min()`·`+Infinity` 서술도 그대로다. 같은 절 위쪽 · §12-11 · §14 는 `daemon.mjs:1463` 이라 **§6.4 내부가 자기모순.** 이대로 구현하면 `strictestOf` 가 `currentRegimeParams` 로 되돌아가고 `:1463` 이 단수로 남아 **W1/Z2 가 그대로 재발한다.** ⚠️ 부수: `Math.max` 로 바뀌며 **빈 배열 실패 방향이 뒤집혔다** (`+Infinity` 즉시 청산 → `-Infinity` **청산 영구 미발동**). 실측 `risk.mjs:236` 의 `Number.isFinite` 가 접어 주지만 **스펙이 근거를 적지 않았다.** |
| 2 | `bug:` | §6.1 / §7.2 | **전략별 `allow_new_entry=false` 가 다전략에서 무력화된다.** `allowNewEntry: r.list.some(...)` 은 OR 집계고, `strategyEligible` 은 이 필드를 보지 않으며(명시적 제외), tick 게이트 실측 `risk.mjs:319` 는 포트폴리오 값만 읽는다 → **A(true)·B(false) 조합에서 B 로 배정된 후보가 그대로 진입한다.** 단수인 현행에서는 `strategyToParams`(`daemon.mjs:404`)가 그 전략 값을 그대로 넘겨 정지가 동작했다. **GUI 편집 가능 필드다** (실측 `gui/main/strategyFile.ts:196·233`). §7.2 는 이미 `max_positions = 0` 을 정지 수단으로 선언했으므로 **두 정지 수단 중 하나가 거짓말을 한다** — 배정 술어에 넣거나, "전략별 정지는 `max_positions=0` 뿐" 을 못박아라. |

### 22.3 권고 10건 (요약)

§9.1 이 *"웹은 배열을 조회해 표시(신설)"* 를 유지해 같은 절 8회차 문단과 상충 (§10.6 만 정정됨) · **§10.3 에 GUI 경고 조항이 없다** (§7.2·§14·§17 이 가리키기만 함 — W3 의 두 번째 다리가 착지 안 함) · **테스트 총계 "43" 오류** (실제 표 행 52 − 취소 2 = **50** · 7회차 "44" 도 틀렸다 · 종결 요건 검증 불가) · `strictestOf` 가 범용 시그니처인데 **음수 필드 전용 금지가 없다** (양수 필드에 쓰면 `Math.max` 가 가장 느슨한 쪽을 고른다) · **실효 부등식이 2번째 전략만 보장** (3전략이면 `Σ(list[0..n-2])` 라야 하는데 `list[0]` 만 봐서 **3전략 사용자는 경고 없이 3번째가 죽는다**) · 인용 잔재 2건 (`rollover-lines.mjs:41`→`:40` · `build-plan.mjs:479~480`) · **`intOr` 가 범위를 안 본다** (`150`·`-3` 통과 → apply-plan 이 그날 계획 거부 · W4 가 막으려던 실패 모드와 동일) · §5.2 `regime`(객체) vs §7.2 `regime`(문자열) **같은 이름 두 뜻** (W2 재발 여지) · 테스트 표 중간 빈 줄이 표를 둘로 쪼갬.

### 22.4 회귀 확인 — 0건

- **`maxDailyLossPct` 제거가 다른 소비자를 끊지 않는다** ✓ 실측 전수: `daemon.mjs:142`(선언) · `:780`(`isDailyLossBreached`) · `:1297`(`markDailyRisk`) · `:1479`(**유일한 대입**) · `mirror/map.mjs:265` — 전부 `:1479` 경로에 매달려 있고 `currentRegimeParams` 반환값과 무관.
- **W3 경고는 `warnings[]` 화이트리스트 대상이 아니다** ✓ `build-plan.mjs:523 skipped`·`:942 stderr` 는 code 없는 평문 축 · code 를 갖는 `warnings` 는 `:666`·`:681` 뿐 → §12 불변식 16 유지.
- §8.3 표 10행 · `?? 0` 3건 · Z1·Z4·Z5·Z6 · §7.5 3층 불변식 — 8회차가 건드리지 않았다 ✓
- **8회차 신규 인용 전수 grep 일치** ✓ (어긋난 것은 위 인용 잔재 2건뿐)

### 22.5 §10.6 판단 — 타당하되 문서 안에서 무효화됨

리뷰어: *"`frontend/` 0줄 + 백로그 이관은 **옳다**. 실측 `mirror/map.mjs:319~` 가 배열을 push 하지 않아 매매 경로에 닿지 않고, 'GUI ⊇ 웹' 해석도 CLAUDE.md 2026-08-25 결정과 어긋나지 않는다. 사용자가 웹을 보고 GUI 에서 조작하는 경로는 실재하나, **웹이 보여주는 값은 `<regime>_strategy_keys[1]` 과 항상 일치**(§3.3 트리거가 단수 컬럼을 배열 첫 원소로 동기화)하므로 '우선순위 첫 번째' 라벨과 정합한다 — 오독 위험은 '목록이 있다는 사실을 모른다' 수준이고 자금 손실 축이 아니다. **다만 §9.1 이 남아 이 판단을 문서 안에서 부정한다.*"*

→ **9회차 P1 이 §9.1 조항을 삭제했다.**

---

## 23. 9회차 리뷰 결과 — 반환 (2026-09-02 · `code-reviewer`)

**등급 총계:** 차단 3 · 권고 10 · 승인 불가 · 10회차 개정 대상.

**리뷰어 총평:** *"V1 은 완전히 닫혔고 V2 는 **배정 축만** 닫혔다. 9회차 신설분 중 두 개(`intOr` 범위 · V2 층 서술)가 새 결함을 만들었다. 세 차단 모두 얇다(인자명 2곳 · `intOr` 대체값 방향 결정 · 전략별 정지의 당일 소급 규약 1문단)."*

### 23.1 최우선 과제 답변 (리뷰어 실측)

- **V2 방향 판정 — 배정 축은 옳다.** `strategyEligible` 이 `active` 바로 뒤에서 거르는 것은 정합. **반대 방향 위험은 없다** — 술어가 후보 무관이라 B 를 빼도 총 배정 가능 수(Σ 정원)만 줄 뿐 진입 건수가 늘지 않는다 (fail-closed 방향). ⚠️ **단, 그 근거는 스펙이 적은 "의도 해석" 이 아니라 `정원 합 감소` 다.** §6.1 OR 을 남긴 것도 옳다 (전 전략 정지 = G-N24b 축).
- **같은 형태 전수 확인 — 추가 결함 없음.** `0006_strategies_and_settings.sql` 컬럼 14개 전수: `strategy_key`(FK) · `display_name`(표시) · `max_positions`(§7.2 정원 = 전략별 ✓) · `position_size_pct`(`build-plan.mjs:264` embedded ✓) · `stop_loss_pct`·`take_profit_1_pct`·`take_profit_2_pct`·`trailing_stop_pct`(embedded `:237~239`·`:306` + rollover `:239·246·252·258` ✓) · `max_daily_loss_pct`(`strictestOf` 집계 = **의도** ✓) · `allowed_regimes`·`active`(이중 ✓) · `created_at`·`updated_at`. **집계로 죽는 필드는 더 없다.**
- **V1 잔재 — 완전히 사라졌다.** §6.4 가 `daemon.mjs:1463` 기준으로 재작성됐고 `Math.min()`·`+Infinity` 는 취소선 표에만. `:1439~1452` → `:1478` 정정 ✓. **빈 배열 반전 서술도 코드 추적과 일치** — `-Infinity` → `isSaneLossPct`(`risk.mjs:235~237`) `Number.isFinite` 실패 → `regimeOk=false` → `:273` env 폴백 (env 도 무효면 `:271` DEFAULT) · 경고는 `:265~267`.

### 23.2 차단 3건

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| 1 | `bug:` | §5.1 · §5.2 절차 6 | **P9 인자명 통일이 §5.2 머리말·절차 1 에서 멈췄다.** 절차 6 이 아직 `regime.regime` · §5.1 시그니처 2곳도 `regime` 그대로. 그대로 구현하면 `regime` 미정의 **ReferenceError**, §5.1 대로 맞추면 절차 1 이 `undefined` → `{list:[]}` → **매일 새틀라이트 후보 0건**. **8회차 W2 와 같은 실패 모드가 같은 절에 남았다.** |
| 2 | `money:` | §4.2 `intOr` | **범위 밖 값의 대체가 위험 축에서 느슨한 쪽이다.** `uptrend_exposure_pct: 50.5`(손편집 오타) → 기본값 **100** = **국면 노출 상한 해제**. 8회차 판에서는 apply-plan `intIn` 이 그날 계획을 거부해 **시끄럽게** 실패했는데 9회차가 stderr 한 줄 + 상한 해제로 바꿨다. `max_positions` 도 같다 (2 를 의도하고 `2.5` → 기본값 5 = 더 느슨). **스펙 자신이 "GUI 없는 구간에서 이 파일이 유일한 편집 경로" 라고 적었다.** 기획자 결정 축 — fail-closed(계획 거부 유지) 또는 카톡 승격이어야 하는지 확정하라. |
| 3 | `order:` | §6.1 · §7.2 | **V2 가 당일 소급을 덮지 못한다.** `strategyEligible` 은 계획 편성(장전) 축이고, 계획이 이미 편성된 뒤 사용자가 B 를 끄면 **그날은 B 태그 후보가 그대로 진입한다** — tick 게이트가 읽는 값은 OR 이라 A(true) 면 true (`risk.mjs:319`). 현행 단수에서는 같은 조작 + 재기동으로 **즉시** 정지됐다 (`daemon.mjs:405`) → **④ 가 만드는 안전 회귀의 절반이 남았다.** `settings`·`strategies` 는 `daemon.mjs:1423~1424` 기동 1회 로드이므로 "익일 반영" 으로 못박든, tick 에서 `strategies[c.strategyKey].allow_new_entry` 를 보든 결정이 필요하다. **현재 §6.1·§16 의 "두 층이 이중" 서술은 혼합 구성(A on/B off)에서 참이 아니다.** |

### 23.3 권고 10건 (요약)

§14 배정표가 아직 8회차 부등식 (`list[0]`) — **구현자가 보는 표가 §14 다** · G-N21e 가 2전략만 단언해 `list[0]`-only 구현을 못 잡는다 (P5 가 테스트로 안 잠긴다) · **테스트 총계가 문서 안에서 갈린다** (§15.3·§17 은 52 · 개정이력·§16 은 50 · 리뷰어 실측 **54 − 2 = 52**) · G-N24 가 A 의 `max_positions` 를 안 박아 **동어반복** (A 정원 ≥ 6 이면 그 줄 없는 구현도 통과) · 경고 문구의 `<k>` 미정의 · `intOr` stderr 에 **필드명 없음** (6개 필드 공용 · 호출 빈도는 문제없다 — `daemon.mjs:1424` 기동 1회 · `build-plan.mjs:617` 1회) · **§16 "유지 확인" 의 §6.4 항목이 여전히 `Math.min` 전제** (*"이 빈칸이 6회차를 관통한 원인이었다"*) · `max_positions` **tick 게이트 축 변경** 의도 확인 (이월 보유일에 실효 동시보유 상한이 느슨해질 수 있다 · 출하 기본값 5=5 라 즉시 영향 없음) · **V2 의미론 한 줄** (④ 에서 "B 를 끈다" = "B 파라미터로 사지 않는다" 이지 "덜 산다" 가 아니다 · GUI 배지가 `진입 잠금` 이라 사용자는 건수 감소를 기대할 수 있다) · 하트비트 `activeStrategyKey` 가 **정지된 전략일 수 있음** (§5.2 는 이 필드를 안 거른다 · 표시 축).

### 23.4 회귀 확인 — 0건

부호·방향 전수 유지 ✓ · `maxDailyLossPct` 소비자 경로 (`daemon.mjs:1479` 유일 대입) ✓ · W3 경고가 `warnings[]` 아님 ✓ · §8.3 표 10행 재확인 ✓ · Z1·Z4·Z5(`grep regimeExposurePct engine/ scripts/` = **0건**)·Z6 ✓ · §7.5 3층 ✓ · 표 빈 줄 제거 ✓ · §9.1 배열 표시 조항 삭제 ✓ · **§10.3 항목 5 신설 ✓ (§7.2 경고와 같은 부등식·같은 조건 · 문구 갈라짐 없음)** · `strictestOf` 음수 전용 금지 ✓. **9회차 신규 인용 전수 grep 일치** ✓ · 실효 부등식 일반화도 산술 정합 (`allocateCandidates:524~527` 컷과 정합).

---

## 24. 10회차 리뷰 결과 — 반환 (2026-09-02 · `code-reviewer`)

**등급 총계:** 차단 4 · 권고 7 · 승인 불가 · **구현 조건부 병행 가능** · 11회차 개정 대상.

### 24.1 최우선 과제 답변 (리뷰어 실측 · 이번 회차의 핵심 산출물)

**U2 방향은 옳다. 다만 세 번째 판이 완성되지 않았다.**
- **폭발 반경 우려는 성립하지 않는다.** ③ §7.3.2 형태(새틀라이트 1종목 실패 → 코어 10종목 동반 탈락)는 **부분 실패의 전이**인데, `settings.<regime>_*` 는 그날 전 후보에 공통으로 걸리는 **전역 파라미터**다. 손상되면 애초에 옳은 계획이 존재하지 않는다 — `apply-plan` 이 잃는 것은 "잘못된 상한으로 만든 계획" 하나뿐.
- **사용자 도달 축은 이미 있다 — 카톡 승격 불필요.** 데몬 stderr 는 `gui/main/daemonControl.ts:528~535`(fd → 로그파일) → `:432 readLogTail` 로, 장전 스크립트 stderr 는 `gui/main/premarket.ts:182~185 stderrTail` 로 GUI 화면에 뜬다.
- **⚠️ 그러나 "apply-plan 이 거부한다" 가 `max_positions` 에서 거짓이다** → 차단 3.
- 부재/손상 구분 코드 추적: `"50"`(문자열) → `Number.isInteger("50")` false → 경고 후 그대로 반환 → **§6.3 `Number(v) || 0` 이 50 으로 세탁** → 스냅샷 정수 → `apply-plan:321` 통과. **NaN 도 아니고 거부도 아니다.**

**U3(§7.4b)은 옳다. `?.` fail-open 근거도 실측으로 성립한다.**
- §7.4 취소와 **충돌하지 않는다** — X10 이 취소한 것은 `resolveParamsForCandidate`(값 재계산 → embedded 와 이중 진실)이고 §7.4b 는 불리언 스위치 조회다.
- `strategies === null` 경로 실측 추적: §5.2 절차 3 → `{ list: [] }` → §6.1 `r.list.length === 0` → `maxPositions: 0`·`allowNewEntry: false` → `risk.mjs:319` **첫 게이트에서 전면 차단**. **§6.1 fallback 이 그 경우를 실제로 담당한다.** U2(fail-closed)와 U3(fail-open)의 방향 차이도 정합 — **U3 의 바깥 층이 닫혀 있어 시스템 관점에서는 fail-closed** 다.
- "끄고 재기동해야 반영" 맞다 — `strategies` 대입은 `daemon.mjs:1423` 하나뿐(`:1518` 은 미러 push).

**U1 은 §5 절차에서 닫혔다. 반복 패턴은 또 났다.**
- `grep -n "regime\.regime"` → 규범 절 잔여 **0건** (§11·G-N5 는 객체 경로라 남아야 할 자리 ✓).
- **그러나 10회차가 고친 절을 가리키는 §15.1·§6.5·§7.4 를 또 놓쳤다** (차단 1·2·4). §14·§12 는 이번엔 맞다 ✓.

### 24.2 차단 4건

| # | 태그 | 지점 | 결함 · 개정 지시 |
|---|---|---|---|
| 1 | `bug:` | §15.1 G-N23 | **성공조건이 U2 와 정반대다** — *"`loadSettings` 가 `50.5` 를 기본값 100 으로 되돌림"*. §4.2·§14 는 "고치지 않는다". **종결 요건(§15.3 · 전부 ✅)이 9회차 `money:` 결함을 되살리는 구현을 요구한다.** 성공조건을 *"`50.5` 를 그대로 반환 + stderr 1건 · `apply-plan intIn` 이 exit 1"* 로 교체. |
| 2 | `bug:` | §4.2 코드블록 | **8회차 W4 주석(*"정수가 아니면 국면 기본값으로 되돌린다"*)과 10회차 U2 주석(*"고치지 않는다"*)이 같은 블록 안에서 정면 상충.** 블록을 복사하는 구현자가 어느 쪽을 고를지 정해지지 않는다. 옛 문단 삭제 (부정문은 개정 이력에만). |
| 3 | `money:` | §8.4 · §4.2 · §6.3 | **U2 의 "손상값은 apply-plan 이 거부한다" 가 `max_positions` 에서 거짓이다.** 실측 `apply-plan.mjs:321` 은 `Number.isInteger && >= 0` 뿐 — **상한 검사가 없다.** `uptrend_max_positions: 150` → `intOrKeep` 이 경고만 하고 흘림 → **§6.3 `Number(150) || 0`** → 스냅샷 150 → 통과 → **`risk.mjs:320` 동시보유 상한 150(사실상 해제)**. 문자열 `"150"` 은 같은 줄이 **세탁까지** 한다. `intIn('regimeMaxPositions', 0, 100)` 을 더하거나 §4.2 의 fail-closed 근거를 `max_positions` 에서 철회하라. ⚠️ §4.2 의 *"`loadSettings` 가 이미 정수로 정규화하므로 추가 가드는 필요 없다"* 도 U2 로 거짓이 됐다 — 함께 정정. |
| 4 | `order:` | §6.5 · §7.4 | **§7.4b 를 부정하는 문장 3개가 그대로 남았다.** §6.5 *"후보 루프에서 `strategies[c.strategyKey]` 를 재조회하지 않는다"* · *"유일한 예외 — rollover"* · §7.4 *"④ 는 `daemon.mjs` 후보 루프를 개정하지 않는다"* + **게이트 없는 코드블록**. §7.4 는 §7.4b 바로 앞이고 **교차참조가 0건** — 이 셋만 읽으면 U3 정지 게이트가 통째로 빠지고 **9회차 차단 3 이 그대로 재발한다.** |

### 24.3 권고 7건 (요약)

§5.1 wrapper 시그니처가 아직 `regime` · **개정 이력 총계가 "52" 로 반쪽** (10회차가 2건을 더해 실제 54 · **총계 정정이 네 번째로 반쪽이 됐다**) · §6.5 말미 `candidateStrategyParams === null` 잔재 (X10 이 취소한 5번째 인자) · §7.5 *"§7.4 게이트가 뚫린 것"* (6회차 Y7 이 근거 목록만 바꾸고 이 문장을 놓쳤다) · **§16 유지 확인 §6.3 항목이 아직 "참고값" 전제** (7회차 Z1 이 실효값으로 바꿨다 · **§6.4 빈칸이 6회차를 관통한 것과 같은 형태**) · **§16 유지 확인 §4.2 항목 미답** (이번 회차가 두 번 뒤집은 바로 그 절) · §7.4b 게이트가 `c.strategyKey` 미존재 시 통과하는데 §8.2 FK 가 장전에 잡는다는 한 줄이 없다.

### 24.4 회귀 확인 — 0건

`Math.max`·빈 배열 표·§12-11b·§8.3 표 10행·Z1·Z4·Z5·Z6·§7.5 3층·§10.3 = §7.2 동일 부등식 전부 유지 ✓. **10회차 신규 인용 전수 grep 일치** ✓. 권고 반영도 전수 확인 — §14 n-일반화 ✓ · G-N21f 가 `list[0]`-only 를 실제로 실패시킨다 ✓ (`2 < 5` → 미발화) · **총계 54 직접 검증** ✓ · G-N24 A 정원 2 고정으로 동어반복 해소 ✓ · `<k>` 접두합 산술 정합 ✓ (`[2,3,2]`/5 → k=3).

### 24.5 구현 착수 가부 — **조건부 병행 가능** (리뷰어 판정)

리뷰어: *"차단 4건 중 3건(1·2·4)은 **문서 상충**이고 개정 분량이 각각 1~3줄이며, 그중 #1·#2 는 구현자가 G-N23 을 쓰는 순간 드러난다(8회차 W1 이 G-N22 로 드러난 것과 같은 경로). #4 는 드러나지 않지만 §14 배정표가 §7.4b 를 명시하고 있어 실질 위험은 낮다. **#3 만은 구현 중에 드러나지 않는다** — 아무도 '상한 없는 상한 검증' 에 테스트를 쓰지 않으므로 반드시 스펙에 반영해야 한다.*

*따라서: `trading-planner` 가 4건을 확정하는 동안, `trading-engineer` 는 **§14 선행 조건부터 착수해도 된다** — `strategyToParams` → `engine/state.mjs` 이관·export, 마이그레이션 `0016`, `seed-strategies.mjs` 코어 상수 시딩. 이 셋은 4건 어디에도 걸리지 않는다. `loadSettings`·`assignByPriority`·§7.4b 는 11회차 확정 후에 손댄다."*

---

## 면책 (CLAUDE.md 운영규칙 9)

본 스펙은 모의투자 시스템의 내부 설계 문서이다. 여기 기술된 전략 선택·배정 규약은 투자 자문이 아니며, 모의 파티션 (`TRADING_MODE=paper`) 에서의 검증만을 대상으로 한다. 실운영 (`TRADING_MODE=live`) 전환은 별도 사용자 승인 대상 (CLAUDE.md 운영규칙 5).
