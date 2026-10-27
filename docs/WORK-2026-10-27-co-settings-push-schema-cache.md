# 후보 CO — 새 컬럼 마이그레이션 직후 settings push 가 스키마 캐시 미갱신(`PGRST204`)으로 유실된다

상태: ✅ 구현·리뷰 통과(차단 0 · 2026-10-27) · ⏳ §6 실물(다음 settings 새 컬럼 배포일) · 등록 2026-10-20(CN-4 배포 실측) · 착수 2026-10-27(사용자 *"CO"*) · 크기 S · 표시 축(매매 판정 0줄 · KIS +0 · LLM +0 · 마이그레이션 없음)

## 1. 관측

- 2026-10-20 mini_pc 21:30 기동: 미러가 `0032`(settings 새 컬럼 `downtrend_strategy_keys`)를 적용하고 **0.7초 뒤** 부팅 settings PATCH 가
  `400 PGRST204`(*"Could not find the '…' column of 'settings' in the schema cache"*) → `pushSettings` 의 4xx 삼키기(`Z-8`)에 걸려
  그 세션 원격 settings 가 옛 값에 머물렀다(부팅당 1회 push · 다음 기동에 자가 복구).
- 스키마가 일주일 새 v30→v34 로 올라갔다 — 새 컬럼 배포일마다 같은 일이 난다. 현재 회피 = 배포일 장후 데몬 1회 재기동(사람 손).

## 2. 원인 (코드 확인 2026-10-27)

| # | 사실 | 근거 |
|---|------|------|
| 1 | 마이그레이션 적용 뒤 캐시 대기는 **`daemon_heartbeat` 테이블 select** 로만 잰다 — 이미 있는 테이블이라 첫 시도에 통과하고, 새 **컬럼**의 캐시 반영은 재지 않는다 | `engine/mirror/schema.mjs::ensureSchema` `waitForSchemaCache(cfg, 'daemon_heartbeat')` |
| 2 | `notify pgrst` 는 비동기다 — 같은 원인으로 새 **테이블**이 404(`PGRST205`)로 튕기는 문제를 `candles`·`market-pulse` 가 **캐시 미스에만 `SCHEMA_CACHE_RETRY`(8회 × 750ms) 재시도**로 이미 풀었다 | `engine/mirror/candles.mjs::upsertCandles` · `market-pulse.mjs` |
| 3 | `pushSettings` 는 HTTP 4xx 를 전부 영구로 보고 삼킨다(`Z-8` · settings 는 drain 맨 앞) · 5xx·네트워크는 다시 던진다 | `engine/mirror/index.mjs::pushSettings` |
| 4 | `MirrorError.isMissingSchema` 는 404 + `PGRST205/202` 만 본다 — 컬럼 캐시 미스(400 + `PGRST204`)는 분류가 없다 | `engine/mirror/rest.mjs` |

## 3. 규칙

- **R1 분류 1개.** `MirrorError` 에 getter `isColumnCacheMiss` = `status === 400 && /PGRST204/.test(body)` 를 더한다(분류의 소유자는 `MirrorError` — `CB` 와 같은 결).
- **R2 상한 있는 재시도.** `pushSettings` 의 PATCH 만, 실패가 `isColumnCacheMiss` 일 때 `SCHEMA_CACHE_RETRY`(8회 × 750ms · 최대 ~6초) 재시도한다.
  상한을 다 쓰면 **현행 그대로** 4xx 삼키기 + `daemon_logs` 경고 1건(`Z-8`). 다른 4xx·5xx·네트워크는 재시도 없이 현행 분기.
  - ⛔ `PGRST204` 를 일시 오류(`isTransient`)로 바꾸지 마라 — 컬럼이 진짜 없으면 슬롯 미소거로 무한 재시도가 되고 settings 는 drain 맨 앞이라
    positions·regime·daily_risk 가 세션 내내 멈춘다. 상한이 그 대가를 ~6초 1회로 묶는다.
  - ⛔ 재시도 상수를 새로 만들지 마라 — `SCHEMA_CACHE_RETRY` 1벌(`schema.mjs` 주석: 두 벌이면 재현 안 되는 버그가 된다).
- **R3 범위.** 드레인(`drainOnce`)과 `sync-state` 가 같은 `pushSettings` 를 쓰므로 둘 다 받는다. `sync-state` 는 첫 쓰기 **뒤**의 여유
  (부모 90초 − 커밋 예산 30초 = 60초) 안에서 이 대기를 쓴다 — 최악 48초 + ~6초 = 54초(PGRST204 즉시 응답 전제 · `engine/sync/base.mjs` 부등식에 반영).
  드레인은 tick 과 독립된 루프라 손절 감시에 닿지 않는다. 폴백 INSERT(`upsert`)·다른 테이블은 비범위(관측 없음 · 다른 테이블은 이미 스키마 버전 가드로 키를 뺀다).
- 기각한 대안: 마이그레이션 적용 직후 **새 컬럼별로** 캐시를 기다리기 — 마이그레이션 SQL 에서 컬럼 목록을 알아낼 방법이 없다(SQL 파싱 = 추측). 재시도는 실제 거부만 본다.

## 4. 불변식

- `pushSettings` 의 PATCH 전송·반환값 의미(true = 원격 갱신)·영구 4xx 삼키기·5xx 재던지기 불변(`Z-8`).
- 컬럼이 진짜 없는 DB 에서도 결과는 현행과 같다(false + 경고 1건) — 늦어질 뿐(≤ ~6초).

## 5. 게이트 (`test-supabase-mirror.mjs` · 스텁)

| ID | 무엇 |
|----|------|
| `G-CO1` | 스텁이 settings PATCH 를 2회 `PGRST204` 로 거부한 뒤 받는다 → `pushSettings` true · PATCH 3회 · 삼키기 경로(mlog `settings push 실패(영구`) 0 |
| `G-CO2` | 계속 `PGRST204` → false · PATCH 정확히 `tries + 1` 회(상한) · 삼키기 경로 정확히 1 (같은 분기의 daemon_logs 전송은 기존 ⓕ 가 양성으로 잰다) |
| `G-CO3` | 다른 400(`22P02`) → 재시도 0(PATCH 1회) · false |
| `G-CO4` | 분류 값 — `isColumnCacheMiss` 400+PGRST204 참 · 400 다른 코드·404 PGRST205·500 거짓 · `isTransient(400)` 거짓 유지 |

## 6. 실물

- 다음 **settings 새 컬럼 마이그레이션 배포일**의 첫 기동: 데몬 로그에 `미러 스키마 적용: …` 뒤 `settings push 실패` 가 없고, 웹 운용 원칙이 새 값을 보인다.
