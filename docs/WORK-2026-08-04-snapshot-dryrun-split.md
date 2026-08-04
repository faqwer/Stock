# 스냅샷의 드라이런 분리 (선결 과제 S-3)

**상태:** 스펙 확정 · **작성:** 2026-08-04 · **크기:** S · **담당:** trading-engineer → code-reviewer

**이 작업은 `TRADING_MODE=live` 전환의 게이트다** (`CLAUDE.md` 운영규칙 4 → 백로그 "실운영 전 선결 과제"). S-1 리뷰가 범위 밖 항목으로 남긴 2번이다.

---

## 배경 — 결함

`scripts/settle-day.mjs:30-31`의 스냅샷 경로가 **모드와 무관한 단일 상수**다.

```js
const SNAPSHOT_DIR = join(ROOT, 'frontend', 'public', 'state')
const SNAPSHOT_FILE = join(SNAPSHOT_DIR, 'snapshot.json')
```

집계 내용은 이미 모드별로 갈려 있다(L92 `!!t.dryRun === DRY_RUN`, L59 `positionsPath(DRY_RUN)`). **갈린 결과를 같은 파일에 쓴다는 것만 남았다.**

### 재현 경로

1. 실거래(또는 모의) 정산 — `node --env-file=.env scripts/settle-day.mjs`
   → `frontend/public/state/snapshot.json`에 당일 포지션·실현손익·체결내역이 저장된다. 커밋·배포되면 대시보드가 이 값을 보여준다.
2. 같은 날 저녁 드라이런 검증 — `node --env-file=.env scripts/settle-day.mjs --dry-run`
   → **같은 파일을 덮어쓴다.** 드라이런 집계는 거래가 없으면 빈 값이므로 1번의 데이터가 그대로 사라진다.
3. 원본은 어디에도 남지 않는다. `writeJSON`류의 tmp→rename은 원자적이지만 백업이 아니다.

### 영향

- **되돌릴 수 없다.** `trades.jsonl`은 append-only라 재정산으로 복구 가능하지만, 그러려면 사고가 났다는 사실을 먼저 알아채야 한다. `dryRun: true` 배지(L232 → `App.tsx:34`)는 **덮어쓴 뒤에** 뜬다 — 표시는 사고 통지이지 방지가 아니다.
- 워크플로우 C가 이 사고를 유도한다. `CLAUDE.md`는 "드라이런으로 엔진을 돌린 날은 1~3 전부를 드라이런 대상으로 한다"고 지시하는데, 그 지시를 **정확히 따르면** 실거래 스냅샷이 지워진다.
- 커밋된 파일이라 오염이 배포로 전파된다. `git checkout`으로 되돌릴 수는 있으나, 이는 사고를 알아챈 뒤의 수습이다.

### 지금 상태 — 마이그레이션 불필요

현재 `frontend/public/state/snapshot.json`은 `date: 2026-07-28`, 포지션 0건, `dryRun` 필드 이전의 빈 스냅샷이다. **지금 옮기거나 지켜야 할 실데이터가 없다.** S-1과 달리 상태 마이그레이션 항목이 없다.

---

## 사실 확인 (구현 전)

| 항목 | 확인 결과 |
|------|-----------|
| 스냅샷 쓰기 지점 | `scripts/settle-day.mjs` **한 곳뿐** (`grep snapshot.json` — 다른 쓰기 없음) |
| 원자성 | L277-280이 이미 mkdir → tmp → rename. 이 작업으로 깨뜨리지 않는다 |
| 프론트 읽기 | `useSnapshot.ts:24` — `${BASE_URL}state/snapshot.json` 하드코딩, 30초 폴링 |
| 서빙 방식 | `frontend/vercel.json`은 정적 배포 + `api/quote.ts` 하나. **스냅샷을 서빙하는 서버 로직이 없다** — 경로 협상이 불가능하다 |
| git 규칙 | `.gitignore:27`이 `state/`를 무시하고 `:33`이 `frontend/public/state/`만 예외 처리 |
| 스냅샷 스키마 SSOT | `frontend/src/types/snapshot.ts` (`ARCHITECTURE.md`에는 스냅샷 스키마 절이 없다 — fill-log 작업에서 확인됨) |

---

## 설계 결정

### 1. 드라이런 스냅샷은 `state/snapshot.dryrun.json`에 쓴다 (선택지 3)

```js
const SNAPSHOT_FILE = DRY_RUN
  ? statePath('snapshot.dryrun.json')
  : join(ROOT, 'frontend', 'public', 'state', 'snapshot.json')
```

실거래 스냅샷은 **배포 산출물**이고 드라이런 스냅샷은 **로컬 테스트 산출물**이다. 경로가 갈리는 것이 아니라 성격이 갈린다. `state/`는 이미 이 성격의 파일이 사는 곳이고 `.gitignore:27`이 덮고 있어 **추가 조치 없이 커밋·배포 대상에서 빠진다.**

프론트 변경이 0이다. 경로가 하드코딩이라는 제약이 문제가 아니라, 그 하드코딩된 경로에 **실거래 스냅샷만 존재하게 만드는 것**이 답이다.

### 탈락시킨 선택지

| 선택지 | 탈락 이유 |
|--------|-----------|
| **1. `frontend/public/state/snapshot.dryrun.json`으로 분리** | 파일 위치만 다를 뿐 **드라이런 테스트 산출물이 커밋되고 공개 URL로 배포된다.** 스냅샷에는 `todayRealizedPnlKRW` 절대액이 들어 있다. 게다가 프론트는 여전히 `snapshot.json`만 읽으므로 **아무도 볼 수 없는 파일을 배포에 싣는 것**이다 — 선택지 3 대비 얻는 것이 없고 잃는 것만 있다 |
| **2. 위 + 프론트 모드 토글/`?dryrun=1`** | 요청되지 않은 기능이다. 대시보드의 목적은 실거래 상태 표시이고, 드라이런 검증은 CLI 출력과 JSON 파일 직독으로 끝난다. 뷰어에 모드 축을 하나 더 만들면 이후 모든 컴포넌트가 그 축을 의식해야 한다. **YAGNI로 반려** (기획자 권한, `CLAUDE.md` 워크플로우 D-1) |
| **Blob·KV·크론으로 서버 측 분기** | 제0원칙 비용 승인 대상. 이 결함은 파일 경로 한 줄로 끝난다 |

### 2. `state.mjs`에 `snapshotPath(dryRun)` 헬퍼를 만들지 않는다

`positionsPath(dryRun)`와 같은 계약으로 확장하는 안을 먼저 검토했고, **코드베이스 자신의 선례에 따라 기각한다.**

S-1 설계 결정 2가 명시한 기준이다 — *"`daily-risk`도 같은 형태지만 소비처가 `daemon` 하나뿐이라 옮기지 않는다(요청되지 않은 리팩터링). positions는 소비처가 셋이라 헬퍼가 값을 한다."* **스냅샷의 쓰기 소비처는 `settle-day.mjs` 하나다.** 헬퍼는 여러 소비처가 각자 규칙을 구현하다 한 곳을 빠뜨리는 사고를 막는 장치인데, 소비처가 하나면 막을 사고가 없다.

`positionsPath`의 boolean 필수 계약이 값을 하는 이유도 여기선 성립하지 않는다. 그 가드는 **인자 누락**을 잡는데, 여기서 `DRY_RUN`은 같은 파일 L54에서 argv로부터 확정되는 모듈 상수라 누락될 자리가 없다.

**단서:** 후보 C(장중 스냅샷 자동 갱신)가 착수되어 데몬이 두 번째 쓰기 소비처가 되면, **그때** `snapshotPath(dryRun)`를 `positionsPath`와 동일 계약(기본값 없음, boolean 아니면 `TypeError`)으로 만든다. 지금 만들면 후보 C의 미결 설계에 대한 추측이 된다.

### 3. 저장은 `state.writeJSON`으로 갈아탄다

경로가 모드별로 갈리면 `SNAPSHOT_DIR` 상수가 성립하지 않아 L277의 `mkdirSync`도 손대야 한다. `state.mjs:48`의 `writeJSON`이 이미 `mkdirSync(dirname) → tmp → rename`을 하고 §4.5의 정본이다. 같은 동작을 다시 쓰는 대신 부른다 — 결과적으로 지우는 줄이 더 많다.

포맷(`JSON.stringify(data, null, 2)`)이 현재와 동일해 커밋된 스냅샷에 diff 잡음이 생기지 않는다. `mode: 0o600` 차이는 git이 실행 비트만 추적하므로 배포에 영향이 없다.

### 4. 드라이런 실행이 "대시보드에 반영되지 않음"을 출력한다

선택지 3의 유일한 인지 비용이다 — 드라이런 정산 후 대시보드를 열면 어제의 실거래 값이 그대로 있어 "정산이 안 됐나?"로 오독할 수 있다. L282의 경로 출력에 한 줄을 덧붙여 **그것이 정상임을 실행 시점에 알린다.** 조용한 정상은 조용한 오류와 구분되지 않는다.

### 5. `DRY RUN` 배지는 유지한다

이 분리로 배포된 스냅샷이 `dryRun: true`일 경로는 코드상 사라지지만, **사람이 파일을 복사해 넣는 경로**는 남는다. 배지는 그 경우의 마지막 방어선이고 이미 구현돼 있다 — 걷어내는 것이 더 큰 diff다. 다만 `types/snapshot.ts:93-97`의 주석이 "매매 집계와 포지션이 격리된다(S-1)"까지만 말하고 있으므로 **스냅샷 파일 자체도 갈렸다는 사실을 한 문장 추가**한다(문서가 거짓말하지 않게).

### 토큰·비용 영향

- LLM 호출 증감: **+0회/일.** 전부 결정론적 파일 경로 처리다.
- 인프라·과금: **없음.** 배포 파일 수 불변, 외부 서비스 추가 없음. 제0원칙 해당사항 없음.

### 범위 밖

- **후보 C(장중 스냅샷 자동 갱신)** — 이 작업은 "어느 파일에 쓰는가"만 고친다. "언제 쓰는가"는 건드리지 않는다.
- 드라이런 스냅샷을 대시보드에서 보는 기능 (선택지 2 — 반려).
- 백로그 후보 E의 동시 쓰기·PID 항목.

---

## 구현 체크리스트 (trading-engineer)

1. **`scripts/settle-day.mjs` — 경로 분기**
   - L29-31의 `ROOT`/`SNAPSHOT_DIR`/`SNAPSHOT_FILE` 블록을 제거하고, `SNAPSHOT_FILE` 선언을 **L54의 `DRY_RUN` 확정 이후로 옮긴다.** 순서를 지키지 않으면 TDZ로 `ReferenceError`가 난다(모듈 로드 즉시 실패라 조용한 사고는 아니지만 반드시 확인).
   - 실거래 경로 문자열은 **정확히** `frontend/public/state/snapshot.json`. 오타는 조용한 실패다 — 새 파일이 생기고 Vercel은 옛 파일을 계속 서빙한다.
   - 드라이런 경로는 `statePath('snapshot.dryrun.json')` (`statePath`는 L27에서 이미 import 중).
   - 분기 위에 근거 주석 1~2줄: 왜 두 경로가 다른 디렉토리인가(배포 산출물 vs 로컬 테스트 산출물).
2. **`scripts/settle-day.mjs` — 저장부**
   - L277-280을 `writeJSON(SNAPSHOT_FILE, snapshot)`로 교체하고 `state.mjs` import에 `writeJSON` 추가.
   - 불용이 된 import 제거: L22 `node:fs` 전체, L23~24 중 남는 심볼 확인 후 정리(`dirname`·`join`·`resolve`·`fileURLToPath`가 다른 곳에서 안 쓰이면 통째로 제거).
3. **`scripts/settle-day.mjs` — 출력**
   - L282 이후 드라이런일 때만 한 줄: 이 스냅샷은 대시보드(`frontend/public/state/snapshot.json`)에 반영되지 않는다는 사실.
   - 헤더 주석(L9)의 *"frontend/public/state/snapshot.json 으로 저장"* 을 모드별 경로로 정정.
4. **`frontend/src/types/snapshot.ts`** — `dryRun?: boolean` 주석에 "스냅샷 파일 자체도 모드별로 분리된다(S-3). 배포되는 스냅샷은 실거래 기준이며, `dryRun: true`가 보인다면 수동 복사 등 비정상 경로다" 취지의 한 문장 추가. **주석만 — UI·타입 변경 없음.**
5. **`docs/ARCHITECTURE.md`**
   - §3 디렉토리 트리(L117-130): `state/`에 `snapshot.dryrun.json` 항목 추가(`positions.dryrun.json` 표기 방식과 동일), `public/state/` 줄에 "실거래 기준만" 명시.
   - §11(L560): 드라이런 스냅샷은 `state/`에 남아 커밋·배포되지 않는다는 사실 추가.
6. **코드 밖 소비처 확인 (S-1이 놓쳤던 유형)**
   - `.claude/agents/**`·`docs/**`에서 `snapshot.json` 하드코딩을 grep한다. `dashboard-designer.md:12`가 `frontend/public/state/`를 언급하지만 읽기 안내라 수정이 불필요할 수 있다 — **판단해서 결정하고 결과를 보고한다.**

`CLAUDE.md`는 이미 `settle-day.mjs --dry-run`을 안내하고 있어 변경 없음.

---

## 검증

### 양방향 격리 (이 작업의 핵심 불변식)

실거래 스냅샷에 오염 시 즉시 드러나는 표식을 넣고(예: `date`를 `REAL-DO-NOT-TOUCH`로 치환) md5로 대조한다. S-1과 같은 절차다.

| 실행 | `frontend/public/state/snapshot.json` | `state/snapshot.dryrun.json` |
|------|---------------------------------------|------------------------------|
| `settle-day --dry-run` | 무변경 | 생성·갱신 |
| `settle-day --dry-run --date <과거일>` | 무변경 | 갱신 |
| `settle-day` (실거래) | 갱신 | 무변경 |

추가 확인:
- 드라이런 실행 후 `frontend/public/` 아래에 **새 파일이 하나도 생기지 않는다** — `.tmp` 잔재 포함(`git status`가 깨끗해야 한다).
- `git check-ignore -v state/snapshot.dryrun.json` 이 `.gitignore:27`을 가리킨다.
- `npx tsc --noEmit` 클린, `node scripts/test-gate.mjs` 회귀 전건 통과.
- **정리:** 검증 부작용(표식 스냅샷)을 원본으로 복원하고 `git status`로 확인한다.

---

## 배정

| 작업 | 담당 |
|------|------|
| 체크리스트 1~6 구현 + 격리 검증 | `trading-engineer` |
| 리뷰 | `code-reviewer` |
| 커밋·배포 | `git-release-manager` (사용자 요청 시) |

`dashboard-designer`는 부르지 않는다 — 프론트 변경이 주석 한 문장이라 세션 하나를 여는 비용이 더 크다(제1원칙 개발 세션 예산). UI·타입이 바뀌면 그때 배정한다.

---

## 리뷰 관점에서 특히 볼 지점 (code-reviewer)

1. **실거래 경로 문자열의 정확성.** 오타 하나가 조용한 실패다 — 스크립트는 성공을 출력하고 대시보드는 옛 데이터를 계속 서빙한다. 실제로 파일이 갱신됐는지 mtime으로 확인했는지 본다.
2. **선언 순서.** `SNAPSHOT_FILE`이 `DRY_RUN`보다 앞서면 `ReferenceError`. 반대로 `--date` 파싱 검증(L45-48)을 넘어뜨리지 않았는지도 본다.
3. **원자성 유지.** `writeJSON` 교체가 tmp→rename을 보존하는지(§4.5). 직접 `writeFileSync`로 되돌아간 흔적이 있으면 차단.
4. **드라이런이 배포 디렉토리를 전혀 건드리지 않는지.** `.tmp` 경유 파일까지 포함해서다 — `writeJSON`은 `${path}.tmp`를 쓰므로 경로가 갈리면 tmp도 갈린다. 검증에서 `git status`로 확인했는지 본다.
5. **코드 밖 소비처.** S-1의 차단 1건이 정확히 이 유형이었다(에이전트 지침의 하드코딩). grep 결과와 판단 근거가 보고에 있는지.
6. **과잉 설계 역방향 점검.** `snapshotPath` 헬퍼나 프론트 모드 토글이 슬쩍 들어왔다면 스펙 이탈이다(설계 결정 2 참조).
7. **문구 정직성.** 헤더 주석·`types/snapshot.ts` 주석·`ARCHITECTURE.md`가 새 동작과 일치하는지. 남은 거짓 서술은 다음 사고의 씨앗이다.

---

## 완료 정의

- [ ] `settle-day.mjs` 경로 분기 + `writeJSON` 적용 + 출력·주석 정정
- [ ] `types/snapshot.ts` 주석 갱신
- [ ] `ARCHITECTURE.md` §3·§11 갱신
- [ ] 코드 밖 소비처 grep·판단 보고
- [ ] 양방향 격리 검증 3경로 + `git status` 청결 + 회귀 통과
- [ ] `code-reviewer` 리뷰, 차단 항목 해소
- [ ] 백로그 S-3 항목을 완료 이력으로 이동
- [ ] 커밋 (사용자 요청 시)

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-04 | 스펙 확정 | 드라이런 스냅샷을 `state/`로 분리(선택지 3). 프론트 변경 0, 헬퍼 신설 안 함(소비처 1개 — S-1 선례의 daily-risk 기준). 선택지 1·2는 배포 오염·YAGNI로 탈락 |
