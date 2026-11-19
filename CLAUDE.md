# CLAUDE.md

> **다음 작업 — 순서의 소유자는 [백로그](docs/WORK-NEXT-backlog.md) 🗓 하나다**(⛔ 여기 사본을 두지 마라). **아침 자동화는 운영 상태다** — GUI 가 떠 있으면 **08:00 1단계 · 08:55 데몬 자동 START · 09:03 2단계** 가 사람 손 없이 돈다(`AUTO_TRIGGER_ENABLED = true` · 근거·기록은 [2단계 스펙](docs/archive/WORK-2026-08-12-premarket-two-stage-trigger.md)). **GUI 가 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이 GUI 다). ⛔ **되돌리는 것도 별도 커밋이다** — 무인 실행을 줄이는 결정도 커밋으로 남아야 한다. **GUI 를 켜 두는 것이 무장이다 — 늦게 켠 날은 소급하지 않는다**(후보 `AI` 종결 2026-10-14 · 열린 범위는 아래 "인간 관문" 절). ⚠️ **종결 이력은 여기 적지 않는다** — 해시·게이트 건수·리뷰 회차는 [`docs/STATUS.md`](docs/STATUS.md)(직전 2건)·[`docs/archive/`](docs/archive/)·`git log` 가 소유한다. 이 헤더에는 **살아 있는 지시와 재발 방지 조항만** 남긴다(매 세션 로드되므로 얇게 유지한다).
>
> **재발 방지 조항** — 괄호 속 후보 ID 가 근거 스펙을 찾는 열쇠다(`docs/archive/` · `git log --grep`).
> - ⛔ **장전 1단계 재시도는 `premarket.mjs` 가 소유한다 (`BH`)** — 간격 61초 미만 금지 · 시도마다 알림 금지 · `sync-state` 재실행 금지 · 마감·kill 시각은 `STAGE_TIMES`·선택된 소요 상한(`premarketTimeoutMs` — 데몬 가동 시 ×`GUEST_SLOT_EVERY` · `BG-2`)·`TRIGGER_POLL_MS` 파생(1단계는 09:03 폴링 전에 끝나야 2단계 슬롯이 `busy` 로 소비되지 않는다).
> - ⛔ **자동 START 성공 통지를 spawn 직후로 되돌리지 마라 (`BC`)** — 60초 생존 확인 뒤에만 성공이다(부팅 거부는 exit 1 · `G-BC1`).
> - ⛔ **상태 동기화(`sync-state --sync`)는 장전 1단계의 첫 스텝이다 (`AU-4`)** — ⛔ 결과로 1단계를 멈추게 하지 마라 · ⛔ START 경로에 넣지 마라 · 커밋 예산 30초 < 부모 90초 관계의 원천은 `engine/sync/base.mjs`.
> - ⛔ **강제 리밸런싱 소비 판정을 날짜 비교로 되돌리지 마라 (`AU-5` · `0023`)** — 같은 세대 문서의 소비만 인정한다(AU 스펙 R5-4 ②).
> - ⚠️ **`SUPABASE_SERVICE_ROLE_KEY` 는 "표시 키" 가 아니라 "매매 입력 키" 다 (`AU-3`)** — 원격 포지션 문서가 로컬로 들어온다. 방어는 AU 스펙 R3-6 — ⛔ 원격발 문서 가드를 완화하지 마라 · ⛔ `lastPrice` 대체를 비교로 되돌리지 마라(15:20 관측값 < 종가인 날마다 거짓 충돌).
> - ⛔ **미러의 실거래 positions 삭제를 "로컬에 없으면 지운다" 로 되돌리지 마라 (`BT`).** 포지션을 모르는 PC(파일 없음)의 데몬이 `staleTickerFilter([], false)` = `dry_run=eq.false` 전삭제로 **다른 PC 보유의 유일한 손절선 원천(원격 행)을 지웠다**(2026-10-01 → 다음 날 무감시). 실거래 삭제는 `ownedTickerDeleteFilter`(이번 세션에 로컬에 가졌던 티커만 · 빈 입력 = DELETE 미전송)뿐이다 · ⛔ `not.in`·파티션 전용 필터 금지 · 드라이런만 기존 `staleTickerFilter`. ⚠️ **두 PC 는 같은 날 갱신한다** — 옛 빌드 데몬은 여전히 지운다.
> - ⛔ **데몬의 `trades.jsonl` 판독을 `readJSONL` 로 되돌리지 마라 · `readJSONL` 계약을 관대하게 바꾸지 마라 (`BN`).** 깨진 줄 1개가 그날 **데몬 기동 실패 = 손절 감시 0** 이었다 — 데몬은 `readJSONLTolerant` 만 쓰고, `readJSONL` 을 관대화하면 `settle-day` 정산 금액이 **표시 없이** 줄어든다. ⛔ 깨진 줄을 복구·삭제하지 마라(유일한 쓰기는 꼬리 개행 1바이트). ⛔ 기준 자산 미확정(`BM`)·오늘일 수 있는 손상의 대응은 **신규 진입 동결뿐**이다 — 손절·익절·EOD 를 막거나 기동을 거부하지 마라.
> - ⛔ **다른 PC 데몬 가드(`engine/hostGuard.mjs`)의 판독 실패·가드 예외를 거부로 바꾸지 마라 (`BB`).** 기동을 막는 사유는 `OTHER_HOST_LIVE`·`LOST_RACE` **둘뿐**이다 — 막으면 Supabase 장애 하나가 그날 손절 감시를 0 으로 만든다. ⛔ **가드를 `initMirror`·KIS 판독 뒤로 옮기지 마라**(`initMirror` 의 `running:true` 드레인이 다른 PC 의 살아 있는 행을 덮는다). ⛔ **claim 본문에서 `mode`·`dry_run` 을 빼지 마라**(이전 세션 `dry_run=true` 가 남으면 부팅 실패 시 v7·v8 이 **둘 다 침묵**한다). ⛔ `heartbeatRow` 의 `host_id` 3갈래(문자열·`null`·생략)를 합치지 마라. ⛔ **마이그레이션 번호를 예약 때문에 건너뛰지 마라**(커밋 시점 최대+1 · 작은 번호가 나중에 오면 앞선 설치에 영원히 적용되지 않는다 · `G-BB1 ⓘ`). ⚠️ **보호는 개발 리포·설치본이 둘 다 이 빌드일 때만 성립한다** — 같은 날 배포한다.
> - ⛔ **명령 큐 SELECT 의 기동 기준 필터(`requested_at=gte.<기준>`)를 지우지 마라 · 기동 전 명령을 실행하지 마라 (`AZ`).** 기동 전 STOP 이 08:55 자동 START 데몬을 첫 폴링에서 껐다(2026-10-08 옛 빌드 실물 재현). 기준은 `hostGuard` 응답의 서버 `Date` 다 — ⛔ 로컬 시계·시간 창(N분) 금지(tick 이 길면 정당한 STOP 이 만료된다). 기준 전 행은 `expired` 기록(⛔ 삭제·`claimed_at` 기록 금지) · ⛔ **기준을 못 얻으면 현행대로 실행**(잘못 버리면 사용자의 정지 의사가 무시된다) · 만료 기록 실패가 같은 폴의 SELECT·STOP 실행을 막지 않는다. ⚠️ **가드가 `READ_FAILED` 인 날의 기준은 유도값이다 (`CB` R10 · Q1 ⓐ)** — 미러 활성 응답의 서버 `Date` − 부팅 이후 **단조 경과**(`performance.now` 차 · `commands.mjs::deriveBootServerMs`). 서버 시각 + 단조 경과라 로컬 벽시계·시간 창이 아니다 · ⛔ 초 올림 금지(오차는 언제나 이른 쪽 — 기동 직후 STOP 을 버리지 않는다).
> - ⛔ **미러 스키마 확인의 일시 실패를 세션 영구 비활성으로 되돌리지 마라 (`CB`).** 2026-10-12 PostgREST 장애 1회가 그날 웹·하트비트·원격 STOP 을 0 으로 만들었다. 분류 소유자는 `MirrorError.isTransient` 하나 · 활성화 시퀀스는 `activate()` 1곳(부팅·재시도 공유) · ⛔ 재시도가 `positionTickersSeen` 을 리셋하지 마라 · ⛔ 늦은 활성의 재발행에서 메모 리셋(`lastRegimeKey`·`lastPlanKey`·`lastDailyRiskKey`)을 빼지 마라 · ⛔ 재시도 중 `markHeartbeat` 수용을 지우지 마라(활성 직후 `last_seen_at` 이 드레인 시각이 된다).
> - ⛔ **텔레그램 발송 경로에 토큰 갱신·만료 처리를 만들지 마라 (`AK`).** 봇 토큰은 **만료가
>   없다** — 그것이 이 전환의 목적 전부다. 카카오 시절 `access_token` 6시간 + **갱신 주체가
>   데몬**이라는 조합이 **"데몬이 죽으면 6시간 뒤 감시자도 벙어리"** 를 만들었다(정작 필요한
>   순간에). `G-TG8` 이 잠근다. ⛔ **요청 URL 을 로그·예외·원격 로그에 싣지 마라** — 카카오는
>   토큰이 헤더였지만 **텔레그램은 URL 경로에 있다**(`G-TG5`). ⛔ **`parse_mode` 를 켜지 마라**
>   (본문의 `*`·`_`·`-` 가 400 을 만든다 · `G-TG4`). ⛔ **4096자 초과를 조용히 자르지 마라** —
>   **앞을 남기고** `…(N자 잘림)` 을 본문에 적는다(첫 줄이 무엇/왜를 말한다 · ⛔ 분할 전송 금지).
>   ⛔ **감시자 자격 push 를 부분 성공으로 만들지 마라** — URL·KEY 만 올라가면 `check_daemon_alive`
>   가 stale 을 **claim 하고** 발송에 실패해 **그 사이클 경보가 영영 유실된다**(`0007:207-212` 의
>   claim 되돌리기가 답이다 · `G-TG7`). ⛔ 그 거부 사유 문자열에 **"미설정"** 을 넣지 마라
>   (`engine/mirror/index.mjs::initMirror` 의 `configureWatchdog` 결과 분기 이 원격 경고를 삼킨다 — 켰다고 믿는 사람이 침묵을 만난다).
>   ⛔ **`r.code` 하나로 성공/실패/미설정 세 상태를 가르지 마라** — 미설정은 **stdout 마커**가
>   알린다(`G-TG10`). 미설정 CLI 는 `exit 0` 이 **옳다**(`AJ` 승계 — 미설정은 실패가 아니고,
>   ⛔ `isConfigured()` 를 기동 게이트로 승격시키지 마라. 알림 설정 하나가 그날 손절 감시를
>   0으로 만드는 것이 더 나쁘다).
> - ⛔ **아침 순서 *1단계 08:00 → 자동 START 08:55 → 2단계 09:03(guest) → 지연 상한 09:20* 을 뒤집지 마라 (`AG` · `BG-3`).** ⛔ **자동 START 를 09:00 이후로 미루지 마라**(정규장 무감시) · ⛔ **`BG-2`(데몬 가동 중 브리핑 · KIS 임대) 없이 이 순서를 쓰지 마라**(2단계가 매 거래일 차단 = 신규 진입 영구 0) · ⛔ 달력 오판일(`AW`) 자동 START 는 `armAutoStartToday` 무장(지연 경로)뿐이다 — **OPEN 이면 WAKE·TOO_LATE·AUTO_OFF 모두 무장**(브리핑만 WAKE 한정 · 무장을 갈래에 묶으면 그날 손절 감시 0) · `startDaemon` 직접 호출·슬롯 결합(`autoStartMin`) 금지(`G-BG16`). ⛔ **임대 없이 데몬 가동 중 KIS 를 부르는 경로를 만들지 마라 (`BG-2`)** — rate limit 은 `engine/kis/limiter.mjs` 의 임대(guest 칸)가, 장중 계획 교체는 *생성 전용*(`DAEMON_PLAN_EXISTS`)이 소유한다. ⛔ **`premarketRunning()` 을 자동 START 의 지연 사유에서 빼지 마라** — 브리핑 도중 발화한 자동 START 가 `'failed'` 로 **슬롯을 소비해 그날 데몬이 안 뜬다**(`T3` 가 닫았다 · 지연 사유 ⊇ `startDaemon` 409 — `BW`: 데몬과 함께 시작된 브리핑 도중의 **수동** START 는 409·편성 락 면제 · 면제 근거는 국면이 아니라 spawn 시점의 소요 상한(`sharesDaemon`) · 기동 시 국면 고정은 `BG-2` 규칙 31 이 해소 · ⛔ `tickAutoStart` 에 면제 술어를 넣지 마라). ⛔ **아침 시각 리터럴을 새로 만들지 마라** — 원천은 `STAGE_TIMES`·`AUTO_START_TIMES` 이고 화면·텔레그램은 받아서 쓴다(옛 `08:50` 사본이 이 유형의 실제 사례다).
> - ⛔ **`quoteIsLive` 에 `volume` 축을 더하지 마라 — 보조로도 (`AG`).** `acml_vol` 은 **날짜가 값을 뒤집는다**(09-15 08:35 은 27·209·40, 09-18 은 전 종목 0) — `&&` 는 사유를 흐리고 `||` 는 09-15 유형의 날에 전 종목을 **거짓 라이브**로 통과시킨다. 판별자는 **`q.open > 0` 단독**이다(죽은 시각 24관측 전부 0 · 라이브 12관측 전부 >0 · 예외 0건). ⛔ `new_mkop_cls_code` 를 찾지 마라(응답에 없다). ⛔ **`computeCoreReservedByHoldings` 에 이 가드를 넣지 마라** — 그 경로는 **값을 매길 뿐 선을 긋지 않고**, 넣으면 차단이 `positions.json` 의 우연한 신선도에 좌우되는 **비결정적 차단**이 된다.
> - ⛔ **`evaluatePremarketGate` 의 판정 순서를 바꾸지 마라 — `BUSY → TODAY_PLAN → UNKNOWN_POSITIONS → DEADLINE → 허용` (`AH` · `BG-2`).** **순서가 규칙의 일부다** — `TODAY_PLAN` 은 그날 내내 참이라 2번이다. ⛔ **데몬 가동을 브리핑 거부 사유로 되살리지 마라 (`BG-2`)** — 옛 `DAEMON_HOLDINGS`·`DAEMON` 이 사용자를 정지(=**무감시 공백**)로 안내했다. 데몬 가동 중 브리핑은 KIS 임대(guest)로 함께 돌고 계획은 *없음 → 생성* 만이다 · ⛔ 게이트·자동 경로 문구에 정지 지시 0건. ⛔ **술어를 *"오늘 **진입** 존재"* 로 되돌리지 마라**(2026-09-15 사용자 판정 · `plan-<오늘>.json` 의 존재 = 브리핑 5단계 완주다 — `premarket.mjs::runStage2` 의 3·4단계 주석이 4단계를 *"유일한 경로"*, 3단계를 *"후보 0건에도 빈 계획을 만든다"* 로 못박았다 · 대리 지표가 아니다). ⛔ **렌더러에 시각·달력 판정을 복원하지 마라 · `watchGapRisk` 에서 `isTradingDay` 를 빼지 마라** — `calendar.mjs::marketPhase` 는 `isTradingDay` 를 **맨 앞**에 둬서 REGULAR 는 3축 술어다(뺀 사본이 **토요일 10:00 에 거짓 경고**를 냈다 · **거짓 경고가 진짜 경고를 죽인다**). ⛔ **미지를 보유 0건으로 접지 마라**(판독 실패 = `UNKNOWN_POSITIONS` 차단). ⛔ **장중 브리핑에 새 실행 경로를 만들지 마라** — 경로는 **원래부터 열려 있었고**(시각 게이트 0건) `AH` 가 만든 것은 **차단·경고·순서**뿐이다.
> - ⛔ **장후 자동 패스의 미실행 알림에서 날짜 래치를 지우지 마라 · 자동 경로에 `--force` 를 넣지 마라 (`Y-5`).** 미실행 분기는 **마커 쓰기가 실패해도 알린다**(조용한 누락이 이 스펙의 최대 위험) — 그래서 중복을 막는 것은 마커가 아니라 **래치**이고, 없으면 20초 폴링이 **22:00~24:00 에 약 360건**을 쏜다(**손절 경보와 같은 채널**이라 대가는 다음 진짜 경보의 유실이다 · `G-Y5j` 가 잠근다). ⛔ **`writeMarker` 성공을 발송의 전제로 만들지 마라** — 반대 방향의 같은 결함이다. ⛔ **창(15:50~22:00)을 정각 트리거로 되돌리지 마라**(늦게 켠 GUI 를 살리는 것이 이 창의 존재 이유 · 닫으면 익일 손절선이 어제 값으로 남는다). ⛔ **모드 판정에 `?? false` 기본값 금지**(하트비트 부재 = 실행 안 함 · 메우면 **테스트가 실보유 종목의 손절선을 바꾼다**). ⛔ **엔진 스크립트 3종을 자동화 때문에 고치지 마라** — 멱등·모드·락 판정은 전부 그쪽이 이미 소유한다.
> - ⛔ **`rollover-lines` 의 무감시 청산 예약 패스를 `rollover()` 안쪽·앞쪽으로 옮기지 마라 (`F`).** 그 4분기가 **먼저** 손절선을 부여할 수 있어서, 앞에 두면 **살릴 수 있었던 포지션을 익일 시가에 전량 시장가로 판다** — `G-F7` 이 수익 픽스처로 잠근다(보강 전에는 459건이 **초록인 채** 이 회귀를 통과시켰다). ⛔ **코어를 대상에 넣지 마라** — 팔면 ③ §7.3 게이트로 **그 달 재매수가 불가능**하고 코어 예산이 고립된다(무감시 코어는 F 의 확장 대상이 아니라 **`core-monthly` 진입 경로의 회귀 신호**다). ⛔ **사유 소멸 재검사를 `UNARMED_STOPLOSS` 밖으로 번지게 하지 마라**(`STALE_POSITION`·`MAX_HOLDING_DAYS` 로 새면 **LW 익일 시가 청산이 죽는다**) · ⛔ **`eodExit` 필드를 지우지 마라**(손절선을 다시 비우면 예약이 그대로 발동해야 시간 상한이 산다) · ⛔ **손절선을 지어내지 마라**(F 는 시간을 제한하는 스펙이지 손절선을 만드는 스펙이 아니다).
> - ⛔ **월간 보유는 지수형이다 — 판정 원천은 `engine/coreIndex.mjs` + `build-plan` 7-C 재조정 블록 1벌 (`DN` · [DN-3 스펙](docs/WORK-2026-11-05-dn3-index-core-spec.md) C-1·C-2).** 선발 = KRX 시총 상위 N(`settings.core_max_positions` · 기본 30) · 시총가중 · 코어 대비 종목당 20%(`cappedWeights`) · 재조정일(1~5번째 거래일 중 스냅샷 미소비 첫날 · **국면 무관** · `EF` · 스냅샷 1회 소비) 2단계에서 **전 종목 목표 수량**(당일 시가 기준) · 데몬은 **매도 먼저 → 체결 확인(`coreSellsOutstanding`) → 매수** · 재조정 매수 멱등 = *지금 보유 == 계획 당시 보유* (`evaluateEntry`) · 추가 매수 미접수 = `REVERTED`(포지션 삭제 금지). ⛔ **장후 탈락 예약(`CORE_REBALANCE_OUT` 신규 예약)을 되살리지 마라**(옛 후보 CA — 재조정 매도와 같은 종목 이중 매도 · 하락장 날 시가 매도) · ⛔ 비중·목표 수량 산식 사본 금지(apply-plan 이 같은 함수로 다시 내 비트 대조한다) · ⛔ 재조정 매도를 손절·익절보다 앞에 두지 마라 · ⛔ RELEASED 된 재조정 매도를 그날 다시 내지 마라 · ⛔ **하락장 날 재조정 아닌 코어 매수를 열지 마라**(면제는 `rebalance` 있는 코어 후보뿐 · `evaluateEntry` `coreRebalanceAllowed` · `apply-plan` `isCoreRebalanceBuy` · `EF` R3) · ⛔ KRX 키·이름 필터를 매매 경로에서 `sector-map.mjs`·`screen-candidates.mjs` 로 import 하지 마라(원천 `engine/krx.mjs`·`engine/universe.mjs` · G-DK8·순환). ⚠️ **`KRX_API_KEY` 는 이제 매매 입력 키다** — 미설정 = 그 달 월간 보유 편성 실패(텔레그램 1건) · ⛔ 기동 게이트로 승격하지 마라(`REQUIRED_KEYS` 밖).
> - ⛔ **월간 보유는 손절선·국면 축소가 없다 — 청산은 월간 재조정·일일 손실 한도(계좌 단계) 둘뿐이다 (`DN` · [DN-3 스펙](docs/WORK-2026-11-05-dn3-index-core-spec.md) C-3 · 2026-11-05 사용자 판정 Q4 ⓒ·Q5 ⓑ).** 손절 예외 판정 원천은 `engine/risk.mjs::stopLossExempt`(= `positionBucket === 'core'`) 1벌 — 데몬 손절 판정·무감시 경보·재배치 F 예약·`unarmed` 경보가 그것만 본다 · 표시 거울은 두 트리 `stopProximity.ts::isStopLossMissing`. ⛔ **예외를 단기 매매 몫·몫 미상(`null`)·사용자 정의 전략으로 넓히지 마라**(넓히는 것은 사용자 승인 사항 · `G-DN17`·`G-DN19` 역주입) · ⛔ 코어 손절폭 상수(`CORE_STOP_LOSS_PCT`)를 되살리지 마라 · `apply-plan` 은 코어 후보에 `stopLoss: null` 만 받는다(객체·누락 거부 · 단기 매매 필수 검사 불변) · 재배치의 코어 분기는 `STOP_BELOW_CLOSE` **앞**이고 옛 −8% 선을 지운다 · ⛔ **국면 축소(`CORE_REGIME_SHRINK` 신규 예약·`SHRINK_*`·지속 판정)를 되살리지 마라**(`G-DN18` 이 *"축소 매도가 발생하지 않는다"* 로 잠근다 · 배포 전 옛 빌드 예약 잔여는 발동 · 라벨 유지).
> - ⛔ **일일 손실 한도는 2단이다 — 단기 몫 단계(현행 한도 · 하락장 −2 바닥)는 단기·L1 만 청산하고, 계좌 단계(env · 기본 −5)만 월간 보유를 판다 (`EF` R4 · [스펙](docs/WORK-2026-11-17-ef-core-regime-free-rebalance-spec.md)).** 판정 원천 `risk.mjs::splitDailyLossVerdict` 1벌 · 단기 몫 술어 `isShortBucket`(= `positionBucket !== 'core'` · 몫 미상 = 단기) · ⛔ 단기 몫 지표에 코어 손익·이월분을 섞지 마라 · ⛔ 단기 단계 청산 대상에 코어를 넣지 마라 · ⛔ 몫 미상을 코어로 접지 마라 · 어느 단계든 트립하면 그날 신규 매수 0(코어 재조정 매수 포함). ⚠️ **`core_pct` 10 초과에서는 EF 가 검증되지 않았다(ED 미재현)** — 올리기 전에 EF 를 재판단한다.
> - ⛔ **주도주 L1(`DN-8` · `leader-52w-weekly`)은 손절 예외가 아니다 — 손절선이 있고 움직이지 않는다** ([스펙](docs/WORK-2026-11-09-dn8-leader-paper-spec.md)). 판정 원천 `engine/leaderL1.mjs` 1벌 · 술어 `isLeaderL1Position`(⛔ `stopLossExempt` 와 합치지 마라) · 재배치 L1 분기는 **`STOP_BELOW_CLOSE` 뒤 · 보유일 룰 앞**(라인 재배치·STALE·보유 상한 전부 건너뛴다 · 상위 5 밖 = `L1_ROTATION_OUT` 익일 시가 · ⛔ `CORE_REBALANCE_OUT` 재사용 금지) · build-plan 의 L1 입력은 **별도 흐름**(EI 신호 입력도 같다 · `fillSatelliteFlows` · ⛔ 1단계 목록과 합치지 마라 — fail-open 이 L1·EI 종목을 가져간다) · 빈 익절 예외는 `apply-plan` 의 L1 판정 파일 또는 EI 신호 파일(`cache/ei-signal/`) 대조 통과분만(⛔ 다른 키·몫 미상으로 넓히지 마라) · 신호일 = 주 마지막 거래일의 **직전 거래일** 종가(Q10 ⓐ · KRX 익일 게시) · 장후 순서 `settle → leader-l1 → rollover`(⛔ 재배치 뒤로 옮기지 마라) · KRX 원천 부분 판정 금지.
> - ⛔ 국면 최대 종목 수에 월간 보유(capitalBucket core)를 다시 세지 마라 · 빈 슬롯 원천을 regime.json 상수로 되돌리지 마라(원천은 settings.<regime>_max_positions · 손상은 0 이지 상수가 아니다) (BY) — 판정 위치는 build-plan 빈 슬롯·allocateCandidates·apply-plan 후보 수·risk.mjs evaluateEntry·카드 문구 다섯 곳이고 한 곳만 되돌리면 계획은 담는데 데몬이 거부한다 · 몫의 정의는 engine/state.mjs::positionBucket 하나.
> - ⛔ 전략 정원(`max_positions`)의 보유 계수·정원 판독을 `engine/state.mjs::strategyHeldCount`·`strategyCapacity` 밖에 사본으로 만들지 마라 · 월간 보유 후보에 전략 정원 검사를 걸지 마라(자리표시 0 → 월간 보유 진입 전멸) · 정원 초과 보유를 팔지 마라 · 1단계 정원 반영을 제외로 바꾸거나 `strategyEligible` 에 보유를 넣지 마라(뒤로 미루기만 · 1·2단계 공용 적격성 축) · 1단계 보유 판독 실패를 보유 0 으로 접지 마라(재정렬 생략) (`CL`).
> - ⛔ **1단계 예산 정렬(`CV`)을 제외로 바꾸지 마라 · 기준자산 판독 실패를 0·어제 값으로 메우지 마라 · 그 조회 실패로 1단계 exit code 를 바꾸지 마라(`BH`) · 예산 산식 사본을 만들지 마라**(원천은 `build-plan.mjs::oneShareBudget`·`baseEquityOf` 1벌) — 1단계 가격은 전일 종가라 2단계 기준가(LW = 당일 시가 · `CU`)와 다르고 최종 판정은 `planCandidate` 다. `PLAN_SKIP_REASON.BUDGET_BELOW_ONE_SHARE` 는 맨 끝(`G-CS` R6).
> - ⛔ **DOWNTREND 예외를 "허용 목록 ∩ 하락장 매핑" 밖으로 넓히지 마라 (`CN` · `CN-4`)** — 허용 목록은 `engine/state.mjs::DOWNTREND_ELIGIBLE_KEYS` 1벌(현재 2개 · GUI 사본 `strategyFile.ts` · DB 는 `0031`·`0038` 리터럴)이고 넓히는 것은 사용자 승인 커밋이다(G-CN18 이 함께 바꿀 지점을 나열한다) · 판정 지점은 `resolveActiveStrategies` DOWNTREND 분기(매핑 순회) · `screen-candidates` 조기 반환(술어는 별도 흐름 키 `downtrend-second-pullback` 를 뺀 목록이 빔 · EI 만인 날은 `reason` 없음) · `build-plan` · `apply-plan` 4축(키 축 = 허용 목록 · ⛔ 매핑 판독을 넣지 마라) · `evaluateEntry` `entryStrategyKeys`(= P1 목록) · `strategyFile.ts`·`0031` CHECK 여섯 · ⛔ **매핑 `[]` 에 경고를 붙이지 마라**(정상 opt-out · 다른 국면의 `[]` 와 다르다) · ⛔ **허용 키의 `active` 를 켜는 경로를 매핑 저장 밖에 만들지 마라** — `active` 는 매핑의 거울이고 켜는 곳은 GUI 매핑 저장 1곳(끄기 = `active:false` 먼저 · 켜기 = 매핑 먼저 · 뒤집으면 옛 빌드가 그 사이 켜진다) · 그 밖에 `active` 를 쓰는 곳은 꺼짐 방향뿐이다 — 전략 편집 저장의 끄기 반영(false→true 는 400 · ⛔ 끄기 요청을 조용히 버리지 마라)과 `sync-state` pull 의 원격 행 복제(AND 판정이라 안전) · 엔진은 둘의 AND · ⛔ 이행에서 `active` 를 뒤집지 마라(옛 빌드가 켜짐으로 읽는다) · ⛔ `0032` 컬럼에 default·CHECK·FK 트리거를 주지 마라 · ⛔ 동기화의 원격 `null`·v32 미만 제외 규칙을 지우지 마라(지우면 배포 직후 settings 묶음이 첫 대면 충돌로 막힌다) · 상한·노출은 settings 가 아니라 상수 `DOWNTREND_MAX_POSITIONS`·`DOWNTREND_EXPOSURE_PCT` 다(⛔ `settings.downtrend_max_positions`·`_exposure_pct` 를 만들지 마라 · 설정 키는 매핑 배열 `downtrend_strategy_keys` 하나뿐) · ⛔ `REGIME_PREFIX` 에 DOWNTREND 를 넣지 마라(`loadSettings` 승계 루프가 전 국면을 null 로 만든다) · ⛔ −2 바닥 비교를 `isSaneLossPct` 밖으로 옮기지 마라(범위 밖 값이 env −5 로 풀린다) · ⛔ DOWNTREND 일일 한도 −2 바닥을 빼지 마라 · ⛔ 이 전략의 `maxHoldingDays: 1`(익일 시가 청산)을 빼거나 새 시장가 매도 경로로 바꾸지 마라 · ⛔ 당일 강제 청산을 붙이지 마라(2026-10-20 사용자 판정 · **유일한 예외 = 후보 `EI` 하락장 신고가 뒤 재눌림 전략의 15:00 시장가 매도**(20일선 이탈·시간 상한 · 2026-11-18 사용자 승인 · [스펙](docs/WORK-2026-11-18-ei-downtrend-second-pullback-paper-spec.md) §12.5 · 판정 `risk.mjs::evaluateEiAfternoonExit` + `maybeHoldingPass` 1갈래 · 넘김 = `rollover-lines` EI 분기) — ⛔ 다른 전략으로 넓히지 마라 · ⛔ 데몬이 EI `eodExit` 을 쓰게 하지 마라(같은 날 재매도) · ⛔ 신호를 장후 F−1 판정으로 옮기지 마라(KRX 익일 게시 — 미검증 변형)) · ⛔ `strategyRows` 의 원격 v31 미만 행 생략을 지우지 마라(strategies upsert 는 4xx 를 삼키지 않아 23514 하나가 드레인 전체를 멈춘다 · 2026-10-20 실측) · ⛔ `map.mjs::downtrendKeyPushable` 를 키별 버전(rs v31 · EI v38) 밖으로 넓히지 마라.
> - ⛔ **하락장 전략의 진입 마감(11:00)·손실 청산 재진입 차단(오늘·직전 거래일)을 풀거나 다른 전략으로 넓히지 마라 (`DE`)** — 둘 다 사용자 승인 사항 · 판정은 `strategyRules.mjs::strategyEntryBlock` 1곳(⛔ `risk.mjs` 금지 · `G-D32`) · ⛔ `isLossExit` 의 `realizedPnl: null` = 손실 판정을 되돌리지 마라(JS 에서 `null >= 0` 은 참) · 이력 미지 = 그 전략 진입 0.
> - ⛔ **장전 LLM 뉴스 점검(`M`)은 빼기만 한다 · M1-S(섀도)에 적용 경로를 넣지 마라** — enrich 파일은 2단계 완료 알림 1줄에만 닿는다(`premarket.mjs::readShadowEnrich` 1곳 · `build-plan`·`apply-plan`·`engine/` 판독 0 · `G-LX20`) · ⛔ 설정 플래그·환경변수로 적용을 켜는 길을 만들지 마라(M1-A 는 리뷰를 거친 커밋 · Q17) · ⛔ 옵트인은 PC 한 대 · 1단계 꼬리(`retryStage1` 밖 · `retryUntilMs` 안쪽 · `ENRICH_TAIL_MAX_MS`)에서만 부르고 실패·차단은 룰 그대로. ⛔ **API 종량 과금 호출 0 이 최상위 불변식이다** — 호출은 `claude auth status` 가 `claude.ai`+`firstParty`+`pro|max` 를 **양성**으로 보일 때만이고 미지·부재·판독 실패는 전부 `BILLING_GUARD`(⛔ 부정 판정으로 되돌리지 마라 · ⛔ 필드가 없다고 완화하지 마라 · ⛔ `--bare` 금지). ⛔ `llmChildEnv` 의 `ANTHROPIC_*`·`CLAUDE_CODE_USE_*`·`CLAUDE_CODE_OAUTH_*`·`AWS_*`·`GOOGLE_*` 접두사를 목록 리터럴로 좁히지 마라 · ⛔ init `apiKeySource !== 'none'` kill 을 지우지 마라 · ⛔ `--setting-sources local`+임시 cwd 를 빼지 마라. ⛔ `parseExclusion` 을 제공자별로 복사하지 마라 · ⛔ 응답을 계획에 spread 하지 마라(`Y-6`) · ⛔ `shell: true` 금지 · ⛔ 허용 도구를 `{WebSearch, WebFetch}` 밖으로 넓히지 마라(Read·Bash 가 들어오면 기사 속 지시문이 `.env` 를 읽는다). ⛔ 검색 수를 `searchCount` 로 판정·표시하지 마라 — 서버 집계라 CLI 검색은 늘 0 이다(원천은 `toolUseCounts.WebSearch` · `DF` · M C5) · `toolUseCounts.other` 1 은 `--json-schema` 의 `StructuredOutput`(C6).
> - ⛔ **DART 공시 배제(`K`)의 실패를 차단으로 바꾸지 마라 · 요청 URL 을 어디에도 싣지 마라.** 인증키 `crtfc_key` 가 **쿼리스트링**이다(`AK` 와 같은 결 · `G-K4`) — 예외는 `e.name` 만 본다. 키 미설정·키 문제·`020`·`800`·타임아웃·부분 판독(`TRUNCATED`)은 전부 **배제 생략 + `📑` 경고**이고 2단계 exit code·계획 생성 불변(⛔ 기동·1단계 게이트로 승격 금지 · ⛔ 부분 결과로 배제 금지). 판정은 2단계 `tryPlan`·코어 루프 **맨 앞**(정원 미소비 · `CQ`) 1곳 `disclosureFlag` · ⛔ 1단계·`apply-plan`·`engine/` 에 넣지 마라 · ⛔ 페이지 병렬 조회 금지(분당 1,000회 → IP 1시간 차단).
> - **전략 엔진 5단계 트랙 ①~⑤ 가 전부 종결됐다.** ④ 잔여 `Z-6` 은 **대상 소멸로 닫혔다**(2026-10-20 · 장전 브리핑 LLM 트랙 배제).
> - ⛔ **1단계에서 KIS `volume-rank` 를 부르지 마라 · 없는·낡은 거래량 풀 스냅샷을 장 전 KIS 호출로 메우지 마라 (`DM`).** 그 순위는 **당일 누적 거래량** 순이라 장 전에는 전 종목 0 동률이다(풀 재현 28% · 순위 중앙 219 · 2026-11-03 실측). 거래량 풀 원천은 장후 `settle-day` 의 `writeVolumePoolSnapshot` 1곳 · ⛔ 그 검증(전 행 거래량 양수 · 응답 순 비증가 · 두 시장 all-or-nothing)을 빼지 마라 · 소비는 `readVolumePool` 의 `sessionDate === 직전 거래일` 만 · 실패는 exit code 를 바꾸지 않고 캐시 풀만(`fallbackRefDate` 배선을 지우면 그날 후보 0).
> - ⛔ **`screen-candidates` 에 유동성 절대 임계를 되살리지 마라 (`E-7`).** 그 판정은 *"필터를 만든다"* 가 아니라 *"거짓 표기를 지운다"* 였다. `acml_tr_pbmn` 의 **단위는 원(KRW) 으로 실측됐지만**(2026-09-14 장후 · 표본 9건 전부 `1e0`), **08:30 시점이 전일 누적인지 당일 0인지는 그대로 미측정**이다 — 0이어도 `log10(0+1)=0` 이라 **오늘의 코드는 아무 증상을 안 낸다**(그래서 *"지금 잘 돈다"* 가 유효성의 증거가 아니다). 유동성의 소유자는 **pool 구성**(**전 거래일** 거래량 상위 30/시장 — 장후 스냅샷 · `DM` **∪ KOSPI100 편입** · 후보 `W` §2)이고 절대 임계 축은 **후보 `W`** 다. `G-E7b` 가 잠근다. ⛔ **이 실측을 `market-indicators.mjs`(지수 API)에 옮기지 마라 — 다른 API 다**(후보 `AF`).
> - ⛔ **미수 판정(`classifyCashBlock`)에서 음수 검사를 `< needed` 뒤로 옮기지 마라 (`E-6`).** 음수는 **항상** `needed` 미만이라 그 분기에 **영원히 도달하지 않는다** — 그것이 옛 결함의 정체였다. 동결 대상은 **신규 매수뿐**이고 손절·익절·트레일링·일일손실·EOD 청산은 계속 돈다 · ⛔ **`ord_psbl_cash` 양수 회복으로 자동 해제하지 마라**(그 회복이 **반대매매 결과**일 수 있다).
> - ⛔ **매도 수량 가드를 "전량 거부" 로 바꾸지 마라 · `executeSignal` 의 `heldQty` 기본값을 `0` 으로 두지 마라 (`E-6`).** 전량 거부는 **팔 수 있었던 수량까지 못 파는 것** = 손절을 끄는 선택이고(매수의 *"수량은 절대 조정하지 않는다"* 와 **축이 반대**다), 기본값 `0` 은 **호출부 누락 1건이 매도 전멸**이다. ⛔ 상한에 `availableQty`(`ord_psbl_qty`) 금지(**우리 자신의 pending 이 다음 매도를 깎는다** — `qty`=`hldg_qty` 를 쓴다) · ⛔ 원장 초기화 실패를 **빈 `Map`** 으로 두지 마라(= "전 종목 보유 0" · 그날 매도 전멸 · **`null` 이 미지**다) · ⛔ 하향 시 `pending.qty` 를 원래 수량으로 남기지 마라(`applyPendingFill` 오판정 → **그 종목 손절이 180초 정지**).
> - ⛔ **전략 탭의 `정원`·`국면 동시보유 상한` 을 `최대`·`국면 상한` 으로 되돌리지 마라 (후보 `AE`).** 정본 소유자는 `OperatingRulesCard` **2벌**이고 `G-Z11 ⓓ` 가 5축으로 잠근다. ⛔ ⓓ 범위에 `gui/main/strategyFile.ts` 를 넣지 마라(`최대 종목 수` 가 살아 있어 ⓓ-1 이 즉시 빨개진다) · ⛔ 맨 `최대` 2글자 0-카운트 금지(흔한 낱말 → 헛빨강).
> - ⛔ **`REASON` 에 이익 청산용 값을 새로 만들지 마라 (후보 `AB`).** `reason` 은 **발동 메커니즘** 축이고 손익 축은 `realizedPnl` 이 소유한다 — 섞으면 `trades.jsonl` 의 과거 행과 신규 행이 다른 규약으로 갈리고 **소급이 불가능하다**. 라벨의 소유자는 `engine/notify/templates.mjs::REASON_KO` 하나다. ⛔ **손익으로 라벨을 가르는 임계를 넣지 마라** — 그 값은 체결가가 아니라 `currentPrice` 추정치이고 **매매 판정 축에는 비용 모델이 없다 — 표시 전용 추정은 `tradeCosts.ts`·`settings.commission_pct`(`CK`) · 판정·라벨에 쓰지 마라**(왕복 비용 아래의 `+0.1%` 를 "이익" 이라 적으면 거짓이 하나 더 생긴다). ⛔ `orders.reason` 에 CHECK 제약 금지(0018 유지).
> - ⛔ **표시층이 옛 단수 전략 키(`settings.<regime>_strategy_key`)를 다시 읽게 하지 마라 (`Z-1`).** 그 값의 소유자는 규칙 12 와 미러 가드 둘뿐이고 **둘 다 출하 기본값**이라, 읽으면 화면이 **사용자가 고르지 않은 전략의 손절·비중을 사실처럼 편다**(`G-Z9` 가 `frontend/src`·`gui/renderer/src`·`gui/main` 전역을 잰다). 단수 컬럼은 이제 DB `not null` FK 자리표시자일 뿐이고 ⛔ **DROP 도 하지 마라**(구 빌드 데몬이 push 하면 400 · `settings` 는 drain 맨 앞이다). ⛔ **미러의 배열 가드를 행 전체 스킵으로 되돌리지 마라** — 컬럼이 `not null` 이라 옛 배열을 못 지우므로 얻는 게 0이고 `core_pct` 까지 언다(**컬럼 단위 생략**이 정답 · 단 그게 성립하는 것은 push 가 **PATCH** 이기 때문이다 — 바로 아래 조항). ⛔ **맵 미제공 시 무검사 통과 금지**(단수 키 계약을 배열로 전용하면 0017 FK 트리거로 **드레인이 세션 내내 멈춘다**) · 원소 판정 기준은 **"`strategyRows` 가 DB 로 올리는가"** 하나다. ⛔ **배지 문구를 "지금 이 국면으로 매매 중" 으로 바꾸지 마라**(출하 기본이 한 전략을 두 국면에 담아 한쪽에서 거짓이 된다).
> - ⛔ **`settings` push 를 upsert 로 되돌리지 마라 (`Z-8` 실물 확인 · 2026-09-14).** 소유자는 `engine/mirror/index.mjs::pushSettings` 하나이고 **`PATCH /rest/v1/settings?id=eq.1`** 로 나간다. `POST ...?on_conflict=id` 는 `INSERT ... ON CONFLICT` 라 Postgres 가 **BEFORE INSERT 트리거를 충돌 판정보다 먼저** 제안 INSERT 튜플에 돌리는데, 0017 이 배열 3컬럼에 **default 를 주지 않아** 생략된 컬럼이 `NULL` 이 되고 FK 트리거가 **22004** 로 던진다 → `settings` 는 drain 맨 앞이라 그 아래 `positions`·`watchlist`·`regime`·`daily_risk`·`trades` 가 **세션 내내 0건**이고 하트비트는 맨 먼저 나가 **웹·감시자는 계속 초록**이다. 도달 조건은 예외가 아니라 **⑤ `S6` 첫 부팅 후의 정상 상태**다. ⚠️ 그래서 `Z-1` 의 *"안 보내면 안 던진다 · 생략의 대가는 0"* 은 **조건부**다 — 참인 근거가 **전송 방식**에 있다. ⛔ **배열에 default 를 주는 마이그레이션 금지**(0017 절차 3 이 명시적으로 거부 · 0018 유지) · ⛔ **예외를 전부 삼키지 마라** — 삼키는 것은 **HTTP 4xx 뿐**이고(영구 · `daemon_logs` 에 1건 남긴다 — `[mirror]` 로그는 원격에 안 간다), 네트워크·타임아웃·5xx 는 **다시 던져** `failStreak`·슬롯 미소거 재시도에 맡긴다. ⛔ **게이트를 `settingsRow` 반환값으로만 재지 마라 — 441건이 초록인 채로 이 결함이 살아 있었다**(DB 가 그 payload 를 받는지는 안 쟀다 · `test-supabase-mirror` 의 스텁이 이제 0017 트리거를 흉내낸다).
> - ⛔ **게이트 역주입은 `exit code` 로만 판정한다 (`Z-1` 이 값을 치렀다).** 테스트 이름·출력 문자열 grep 은 **이름에 그 문구가 들어 있어 거짓 양성**을 낸다. 함수 경계 구분자는 **진짜 줄바꿈**이다(이스케이프하면 `indexOf` 가 -1 이라 검사 대상이 파일 전체가 되고 단언이 **초록인 채로 죽는다**). `Z-1` 에서 이 유형의 죽은 단언이 **3건** 나왔다 — 상세는 아카이브 스펙 §8.4.
> - ⛔ **종목당 비중 상한 20% 를 완화하거나 clamp 로 바꾸지 마라 (후보 `AC`).** 소유자는 **2벌뿐**(`gui/main/strategyFile.ts::MAX_POSITION_SIZE_PCT` · `scripts/apply-plan.mjs`)이고 둘 다 **거부만 한다** — 접는 순간 사용자가 넣지 않은 값으로 매매가 나간다(④ 가 두 번 뒤집은 축). ⛔ **DB CHECK 를 만들지 마라** — `ADD CONSTRAINT` 가 기존 행을 검사하는데 `strategies` 는 데몬이 밀어 넣은 미러 사본이라, 손편집 값이 밀린 설치는 **스키마 버전이 영구히 멈춘다**(0018 유지 · DB 는 매매 판정의 원천이 아니다). ⛔ **`KRW_TOL` 금지**(합계가 아니라 단일 값을 같은 산식의 상한과 잰다) · ⛔ **`caps.every(Number.isFinite)` 가드 앞으로 옮기지 마라**(`baseEquityKRW` 가 NaN 이면 조용히 통과한다).
> - ⛔ **`G-D5 ⓒ` 의 무시 판정을 `skipDirs` 리터럴로 되돌리지 마라 (후보 `AD`).** 무시 규칙의 소유자는 **`.gitignore` 하나**이고 게이트는 `git check-ignore` 로 그것을 읽는다 — 리터럴을 더하면 원천이 둘로 갈라져 **다음 산출물 디렉터리가 생기는 날 같은 결함이 되돌아온다**(`skipDirs` 는 순회 가지치기일 뿐 판정이 아니다). ⛔ **`git ls-files` 로 갈아타지 마라** — **미추적 사본**을 놓친다(사본은 그 상태로 태어난다). ⛔ **`--no-index` 금지** — 추적 중인 원본까지 무시로 판정될 수 있다.
> - ⛔ **`ensureLocalSeed` 시딩의 3분기 구분선을 다시 열지 마라 (`Z-3` · `G-Z4`).** **부재(`undefined`)는 물질화 · 빈 배열(`[]`)은 절대 채우지 않는다 · 읽기 실패는 파일 무접촉.** `[]` 는 사용자가 명시적으로 비운 **기록된 상태**이고(GUI 는 만들 수 없다), 부재는 ④ shape 에 도달하지 않은 **이행 상태**다. 부재까지 fail-closed 로 만들면 스키마를 얹은 날 아침 전 사용자의 매매가 멈춘다(`Z-2` 유형). ⛔ **단수 키를 배열 첫 원소에서 파생하지 마라** — 소유자는 규칙 12 와 미러 가드 둘뿐이다(잔여 표시 축은 `Z-1`).
> - ⛔ **seed CLI 의 pid 가드를 `ensureLocalSeed` 안으로 옮기지 마라 (`Z-3` W5 · `G-Z5` ⓔ).** 그 함수는 이미 락을 쥔 `build-plan`·`core-monthly` 가 부른다 — 안쪽에 넣으면 **자기 락에 자기가 막혀 08:30 계획이 통째로 죽는다.** 가드는 **CLI 블록에서만 · 읽기 전용 판정 · 락 획득 없음**이고 판독의 소유자는 `engine/daemonPid.mjs` 하나다.
>
> ⚠️ **국면 전략 배열이 비면 그 국면 신규 진입이 멈춘다 (⑤ `S6` 규칙 10 · 2026-09-04 사용자 판정).** 텔레그램 1건 + GUI 전략 탭에서 고르면 복귀한다 — 결함이 아니다. 옛 `default-*` 3종은 파일·DB 에서 지워졌다. ⛔ **빈 배열을 기본값으로 채우지 마라** — 사용자가 고르지 않은 전략으로 매매가 시작된다.
> - ⛔ **`ensureLocalSeed` 의 키 제거를 술어로 일반화하지 마라** (⑤ 규칙 10·11 · **리뷰가 이 유형으로 두 번 차단했다**). 배열 참조의 유효성 원천은 **로컬 전략 맵**이고(⛔ `STRATEGIES` 상수 아님 — `resolveActiveStrategies`·`validateMapping`·GUI picker 가 전부 파일 맵을 본다), 전략 맵에서 지우는 대상은 **리터럴 3키**다(⛔ *"시딩 상수에 없으면 제거"* 로 넓히면 **사용자 정의 전략이 매 부팅 사라진다** · `strategyFile.ts` 가 임의 키를 허용한다). 소유자는 `seed-strategies.mjs::S6_REMOVED_STRATEGY_KEYS` 하나 · `G-D41b`·`G-D45h`·`G-D65` 가 잠근다. ⛔ **`map.mjs::strategyRows` 에 키 필터를 넣지 마라** — 부활 차단의 소유자는 규칙 11 하나다(예외: `0031` CHECK 동치 필터 — DOWNTREND 행 생략 · `CN` · 부활 차단과 다른 축이니 지우지 마라).
> - ⛔ **`core-monthly-factor` 는 삭제 대상이 아니다** (③ 소유 · 없으면 `apply-plan` §8.2 FK 로 코어 편성 전부 exit 1 = `Z-2`). ⛔ **`orb-opening-range` 는 만들지 마라 — 키 문자열조차**(§4.3 사용자 판정 · `G-D46` 이 리포 전역 grep).
> - ⛔ **`G-D13` 의 fail-open 을 뒤집지 마라** — *"규칙 없는 전략 키 → `matchesCandidate` **true**"*. 규칙의 부재는 *"조건 없음"* 이지 *"부적격"* 이 아니다. 뒤집으면 `core-monthly-factor`(팩터로 뽑힌 종목이라 ⑤ 조건을 만족할 이유가 없다)와 사용자 정의 전략이 **후보 0건**이 된다. ⚠️ *"키가 없으면 매매 금지"*(fail-closed · `planCandidate`·`apply-plan` §8.2 FK·`resolveActiveStrategies`)와 **다른 축**이고 그쪽은 살아 있다.
>
> ⚠️ **⑤ 가 남긴 코드 계약 — 건드리기 전에 [아카이브 스펙](docs/archive/WORK-2026-09-04-strategy-engine-05-daily-strategies.md)의 해당 절을 먼저 읽어라.**
> - **호가 정렬 (§8.2 · `G-D23b`).** KIS 로 나가는 가격은 **전부 호가단위**여야 한다. 지표값(`bbUpper`·`low10`·`sma20`·`bbMiddle`·LW 목표가)은 그렇지 않다 — 정렬 없이 `stopLoss.price`·`takeProfit[].price` 에 실으면 **지정가 매도가 아예 나가지 않는다.** 진입 기준가는 `ceilToTick` **올림**(⛔ 내리면 돌파가 확인되지 않은 자리에 지정가가 선다).
> - **청산선 파생 (§6.3 · `G-D58`).** 층이 실패하면 **파생만 버리고 `%` 값으로 간다** — ⛔ `ok:false` 로 되돌리면 `rsi2-pullback` 이 죽어 **CORRECTION 매매가 조용히 0**. L4 의 정본은 **§6.3.1.1 의 5축 완전집합**이다(⛔ *"`planCandidate` 검사"* 로 좁히지 마라 — 리뷰 3바퀴 연속 차단을 만든 문구다). **어느 축이든 위반하면 `apply-plan` 이 계획 *전체*를 exit 1** 로 거부한다. ⛔ 누락 축을 사후에 붙이지 말고 **목록을 먼저 고친다**(`G-D58` ⓖ 가 드리프트를 잰다).
> - **rollover 축은 계획 축과 다르다 (§6.3.2).** **L1·L2 만** · ⛔ L3·L4 금지(L3 로 기각하면 **어제의 더 느슨한 손절선이 남는다** = 운영규칙 2 역행) · ⛔ `slice(0,-1)` 금지. 캔들 신선도는 **마지막 D봉 `date`** — ⛔ `asOfDate` 는 **없는 필드**(쓰면 파생 영구 0건인데 픽스처는 초록이다) · ⛔ `updatedAt` 금지(D 만 실패한 부분 수집도 그 필드를 갱신한다).
> - **지표 계층 (§5 · `engine/indicators.mjs`).** ① **`PERIOD_PLAN.D.want` 는 251** — 250 이면 `ret250` 이 항상 `null` 이라 **추세추종 6전략이 배정 영구 0건**이었다(리뷰 6바퀴가 못 잡았다). ⛔ 되돌리지 마라. ② **자르는 주체는 언제나 소비자다** — 함수는 마지막 봉을 자르지 않는다(저녁에 도는 `rollover-lines` 는 이미 마지막이 t-1 이다). `computeIndicators` 가 **`high20` 만** 자르고 **`sma5Prev`·`sma20Prev` 는 `closes`** 를 자른다 · ⛔ `low10`·`sma5/20/60/200` 은 자르지 않는다 · ⛔ 배열을 다시 뒤집지 마라. ③ **EMA seed = 첫 n 값의 SMA**(0 seed 사본은 AD 스케일에서 `chaikinOsc` 부호를 뒤집는다) · ⛔ `ema()` 사본 금지. ④ ⛔ **`|| 0` · `Number(v) || 0` 세탁 금지** — `H===L` 봉과 결측 `volume` 은 명시 분기로만. ⑤ ⛔ **`screen-candidates` 가 KST 실행일 봉을 받지 않게 한 요청 범위(`fetchSeries` 의 `today: 전일`)를 지우지 마라 · 받은 뒤 필터로 바꾸지 마라 (`BD`).** 08:30 의 마지막 D봉은 **오늘 날짜의 자리표시 봉**(H=L=C · 동시호가 거래량)이고 장중이면 부분 봉이라, 받으면 `prev*`·`sma*`·볼린저·MACD·Chaikin 이 그 봉을 t-1 로 먹고 **UPTREND 추세추종이 08:30 경로에서 구조적 0건**이 된다(2026-09-28 관측 2일차 · 게이트 초록인 채 이틀). 필터로 자르면 250봉이 되어 `ret250` 이 죽는다(같은 결과 · 게이트 초록).
> - **진입 창은 실측으로 닫혔다 (§8.4).** ⛔ **§8.2.1 판정 ⓐ·§8.3 규칙 4·`maxPrice = ref×1.01` 을 다시 열지 마라** — 규칙 4 의 유지 근거는 실측이 아니라 **`maxPrice` 자신**(익절폭 보호)이다. ⛔ **`exitMode` 를 명시하지 않은 수치를 인용하지 마라** · ⛔ **§8.4 의 음수 기대손익을 LW 절대 성과로 인용하지 마라**(표본 4한계). 재현은 `scripts/analysis/entry-fill-study.mjs`(⛔ `test-gate` 에 등록하지 마라 — `state/candles/` 는 환경 데이터다). LW 계열 `ref` 원천은 2단계 당일 시가 기준이다(`CU` · 2026-10-21 사용자 승인) — ⛔ 전일 종가 추정식으로 되돌리지 마라 · 시가를 모르면 제외(폴백 금지).
> - **게이트 규약.** 소스 grep 과 값 단언을 **함께** 둔다(값 단언은 순수 함수만 보고 호출부 배선을 못 잡는다). ⛔ **성질을 재라 — 대리 지표를 재지 마라**: `git diff HEAD` 는 커밋 직후 영구 초록이고, CLI 가드 grep 은 최상위 부작용을 놓친다(둘 다 ⑤ 리뷰가 잡았다). **역주입으로 게이트가 실제로 잡는지 확인한다** — 초록인 채로 결함이 산 전례가 있다(`G-D62`).
> - ⚠️ **⑤ 가 남긴 재추론 금지 — 사용자 판정 3건을 되돌리지 마라 (2026-09-04).** ① **ORB 는 적용 제외**다(성공률 우려 · 카탈로그 §2.3 에 이유와 함께 남겼다 · 1회차 설계는 `git log` 가 갖는다 — **다시 설계하지 마라**). ② **LW 원전 청산은 "장 마감" 이 아니라 익일 시가**이고 우리 `eodExit: NEXT_OPEN` 이 **이미 그 메커니즘이다** — **새 시장가 매도 경로를 만들지 마라**(유일한 예외 = 후보 `EI` 전략의 15:00 시장가 매도 경로 1곳(`risk.mjs::evaluateEiAfternoonExit` · `REASON.AFTERNOON_EXIT`) · 2026-11-18 사용자 승인 · ⛔ 그 경로를 다른 전략이 쓰게 하지 마라). ③ **AD 계열은 마크 차이킨의 A/D Line 이다**(래리 윌리엄스 WAD 아님 · 거래량을 쓴다 · `periods.D[].volume` 이 이미 있어 KIS 호출 증가 0) · 판정은 **Chaikin Oscillator(EMA3−EMA10)** 이고 관측 창을 **다시 발명하지 마라.**
> - ⚠️ **`apply-plan.mjs` 에 시딩을 넣지 마라 (`Z-2`).** `ensureLocalSeed` 는 `build-plan.mjs`·`core-monthly.mjs` 의 **pid 락 안쪽**에 있다(`core-monthly` 는 발동 판정보다 **앞**). `apply-plan` 에 넣으면 `test-gate` 의 **`G-N8b`**(strategies 로드 실패 = fail-closed)가 깨진다 — 마지막 게이트가 자기 검증 대상을 스스로 만들어 내기 때문이다. **`G-Z2` 가 잠가 뒀다.**
> - ⚠️ **선발이 KIS 를 +120회/일 태운다 (`S2` 완료 · 2026-09-04 제0원칙 승인).** 장전 선발이 **75초 → 225초**가 됐고, **자동 START 의 실제 마감은 09:20**(`AUTO_START_DEFER_DEADLINE_MIN` · `AG` T3 이 09:00 에서 옮겼다)이다 — **넘기면 그날 손절 감시가 0** 이다(소급 실행 없음). `screen-candidates.mjs` 는 이제 `acquireBuildPlanLock` 을 잡고 도므로 데몬과 겹치지 않는다(GUI 자동 START 경로가 `AUTO_START_DEFER_REASON` 으로 09:20 까지 20초 간격 재시도). **⛔ 이 락 배선을 지우지 마라** — 지우면 `EGW00201` 로 그 tick 손절 판정이 조용히 유실된다. 데몬 거부의 면제는 **KIS 임대 guest(장전 브리핑 자식)뿐**이다(`allowDaemon: limiterRole() === 'guest'` · `BG-2` · `core-monthly` 는 면제 없음).
> - ⛔ **장후 유니버스 패스는 KOSPI100 D봉을 251봉으로 유지한다 (`W` §3)** — 최초 1회 +~198건 · 이후 +0. ⛔ 100봉으로 되돌리지 마라(1단계 캐시 풀의 추세추종 6전략이 전부 fail-closed 된다 · 게이트는 초록).
>
> **재설계 요지 (2026-08-10 사용자 결정):** 1인용 self-hosted 도구를 여러 명이 각자 복제해 쓴다. 각자 PC 데몬 + 자기 Supabase + 자기 KIS 계좌, **데이터 완전 격리.** 데몬이 상태를 Supabase로 push하고 Vercel 웹 껍데기로 조회한다. ⚠️ **"단방향" 은 2026-09-25 사용자 판정으로 뒤집혔다(`AU`)** — 장전 1단계 첫 스텝·장후 자동 패스 끝에서 `scripts/sync-state.mjs` 가 원격 상태를 읽어 와 로컬과 **양방향**으로 맞춘다(미러 자체는 여전히 push 전용). **KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 회원·권한·키 위탁 없음.
>
> **인간 관문 — 열린 범위 (2026-10-14 `AI` 종결로 확정).** **데몬 자동 START 는 열렸다**(GUI 가 떠 있으면 **08:55** · `checkStartBlocked` 게이트 통과 필수 · 성공/실패 텔레그램). 08:55~09:00 은 `PRE_AUCTION` 이라 부팅만 끝나고(`daemon.mjs::maybeHoldingPass` 는 `REGULAR`·`POST_AUCTION` 에서만 돈다) 정규장 첫 분부터 손절 감시가 선다(`BG-3`). ⛔ **09:00 이후로 미루지 마라**(정규장 무감시). **브리핑 자동 트리거도 열렸다**(`AUTO_TRIGGER_ENABLED=true` · `T6` · 2026-09-22 · `0a54ca6`) — ⛔ **끄는 것도 별도 커밋이다.** **장후 정산도 자동이다**(`Y-5` · 15:50~22:00). **달력 오판이 실측으로 확인된 날도 같은 문으로 연다**(`AW` · `armAutoStartToday`). **늦게 켠 날은 소급하지 않는다**(브리핑은 정각 발화만 · 자동 START 상한 09:20 · 넘기면 수동 버튼 — 결함이 아니라 운영 방식이다). **웹 START 는 그대로 불가**(RLS 로 DB 강제) · `live` 도 자동 대상이나 **모드 전환 자체는 수동**.
> **`live`(실거래) 전환은 아직 승인 없음.** 승인 시 별도 스펙 필요 — UNTRACKED 실측 + 백로그 "`live` 전환 스펙의 소액 실측 목록"을 묶는다(`F` 는 2026-09-14 종결 · H-2 는 대상 소멸로 빠졌다 — 데몬 간격은 이미 `KIS_RATE_LIMIT_PER_SEC` 파생).
>
> **장전 브리핑 LLM 트랙은 배제다 (2026-10-20 사용자 판정 · 2026-08-13 보류에서 확정) — 정례 재개 없음.** 배제된 것은 **에이전트 4종의 정례 호출·LLM 계획 경로**이고, 4종은 **비상용 수동 호출 전용**으로 남는다(각 프롬프트 머리에 *"정례 경로 아님 · 현행 코드와 어긋나면 코드가 이긴다"* 경고 · 산출물은 `apply-plan` 게이트를 지난다). 재개 선결이던 `Y-6` 은 마지막 게이트 방어로 닫았고(`apply-plan` 이 `forcedRebalance` 를 스냅샷과 대조 · `G-Y6`) `Z-6`·`AF` 는 대상 소멸(AF 는 필드명만 `tradeValueRaw`). ⛔ `M`(뉴스 점검 · 빼기 전용)은 이 트랙이 아니다. ⚠️ **룰 파이프라인(`premarket.mjs`)은 보류 대상이 아니다** — 매 거래일 자동으로 돌고 `state/regime.json` 도 매일 갱신된다("국면 파일이 2026-08-25 에 멈췄다" 는 `AG` 이전의 옛 서술이다). 상세: [룰화](docs/archive/WORK-2026-08-06-rule-based-premarket.md) · [2단계 트리거](docs/archive/WORK-2026-08-12-premarket-two-stage-trigger.md)

## 확정된 설계 결정 — 재추론 금지

- START는 로컬 GUI만 · STOP은 웹도 허용(RLS로 DB 강제) · **전략 선택·편집도 GUI 전용**(2026-08-18 재확인)
- **GUI 는 웹 화면의 상위집합이다 (2026-08-25 사용자 결정)** — 웹은 **밖에서 읽는 자리**, GUI 는 **데몬 조작 + 웹에 있는 화면 전부**. 웹에 새 화면을 만들면 GUI 에도 같은 화면이 있어야 한다. T-2 의 "GUI 변경 없음" 비범위 결정을 뒤집는다. 이행 완료(2026-08-25): [`docs/archive/WORK-2026-08-25-gui-web-parity.md`](docs/archive/WORK-2026-08-25-gui-web-parity.md)
- **두 화면 다 고정 헤더 + 탭이다 (2026-08-25 · 후보 V)** — **새 화면은 카드가 아니라 탭으로 더한다**(`TabShell`의 `tabs` 배열). 스펙: [`docs/archive/WORK-2026-08-25-responsive-tabs.md`](docs/archive/WORK-2026-08-25-responsive-tabs.md)
- 데이터 루트는 설치 폴더 **밖**(NSIS가 `$INSTDIR`을 지운다) · 코드 루트는 설치본에서 `resources/`이고 **쓰기 대상이 아니다**
- `TRADING_MODE` 기본 `paper`, `KIS_BASE_URL`은 여기서 파생(§7.1.3)
- 전략 전환 시 **진입 당시 전략 유지**(§5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(§7.3)
- **`positions`·`watchlist`는 웹에서 60초 폴링으로만 읽는다 — `postgres_changes` 구독 금지.** Realtime의 DELETE가 RLS를 우회하는데 데몬은 이 두 테이블의 행을 실제로 지운다 → 청산·탈락 시점이 anon으로 샌다. Realtime publication 은 3종(`daemon_heartbeat`·`orders`·`fills` · `0002`)이고 **웹이 실제로 구독하는 것은 `daemon_heartbeat` 하나**다(`useHeartbeat.ts`). **`replica identity full`을 걸면 유출이 되살아난다**(`supabase-selftest.mjs`가 매 실행 감지)
- `VITE_APP_MIN_SCHEMA_VERSION`은 **`6`** — 미달이면 배너 + STOP 버튼 잠금. **v7 이후(현재 v36)는 올리지 않았다**(올리면 배포 안 한 사용자에게 헛배너가 뜨고 STOP 이 잠긴다. 전부 표시용이라 없으면 화면 일부만 빈다)
- **매직링크는 앱 루트로 돌아온다 — `/callback` 라우트를 만들지 마라.** 토큰이 경로가 아니라 fragment에 실린다. 등록할 Redirect URL도 `<웹앱주소>/`(끝 슬래시 포함)
- **`shouldCreateUser: false` + 사용자 Supabase의 Sign Ups 비활성화는 안전장치다 — 빼지 마라.** 기본값이면 QR을 본 제3자가 자기 이메일로 가입해 포지션·주문·손절선을 전부 연다. **프로젝트 설정 차단이 본체**이고 클라이언트 플래그는 우리 화면만 막는다
- **클라우드 감시자는 알림만 보낸다 — 두 축.** v7=하트비트 5분 단절 · v8=평일 09:25~15:30 미기동(하한은 `0026` — 자동 START 지연 상한 파생 · 상한은 `0024` · `BV` — ⛔ 상한을 빼지 마라: 15:40 정상 종료가 매 거래일 거짓 경보가 된다). **v7 이 먼저 평가되고 v7 이 안 잡은 경로만 v8 이 본다**(같은 `stale_alerted_at` 공유 · 사이클당 1건). `pg_net` 비동기라 **발송 실패 재시도 없음**. `WATCHDOG_INVOKE_KEY` 가 비면 전부 no-op. 임시공휴일에는 v8 가 텔레그램 1회 오경보(수용 · 자금 손실 없음)
- **`daemon_heartbeat.last_seen_at` 은 tick 의 생존을 말한다 (2026-08-25).** 데몬이 tick 을 **정상 완료**할 때 심는 시각이다 — 예전처럼 미러 드레인 시각을 쓰면 tick 이 hang 이어도 독립 타이머가 계속 갱신해 **웹과 감시자가 "살아 있음" 으로 본다.** 예외로 끝난 바퀴는 심지 않는다(fail-closed)
- **계획의 `entry.minPrice`·`maxPrice` 는 둘 다 필수다 (2026-08-26).** 진입 가격의 창이고 `apply-plan` 이 누락을 거부한다 — 하한 아래는 갭하락(진입 즉시 손절), 상한 위는 갭상승(익절폭이 깎인 자리에서 시작). **`BREAKOUT` 의 기준가는 `triggerPrice` 다** — 손절·익절·상한·R:R 중 하나라도 현재가 기준으로 남으면 R:R 이 거짓이 되거나 계획이 통째로 거부된다. 규칙은 코드·`trade-strategist` 프롬프트·`ARCHITECTURE.md` **세 곳이 함께** 갖는다
- **재배치와 데몬은 동시에 뜨지 않는다 — 양방향 pid 락 (2026-08-26).** 각자 **자기 락을 먼저 쓰고 상대를 확인한다**(write-then-check). **stale 은 자동 무시**(pid 생존 + 재배치 락은 나이 10분 상한) — 이 축에서 fail-closed 는 오답이다. 막는 대상이 수초짜리 작업인데 대가가 하루치 손절 감시다. **pid 락 판독의 소유자는 `engine/daemonPid.mjs` 하나다 — 사본을 만들지 마라**(전에 세 벌이었다)
- **재배치(`rollover-lines`)는 하루 1회다.** 멱등이 아니라 실행할 때마다 `holdingDays`가 +1이고 그것이 익일 청산을 앞당긴다(ARCHITECTURE §6.4)
- **캔들 수집은 데몬이 살아 있으면 스스로 건너뛴다** — KIS rate limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 `EGW00201` 로 밀린다. 워크플로우 C 대로 데몬 종료 뒤 정산하면 걸리지 않는다
- **tick 은 유계다 — 무한 hang 이 아니라 `합계 예산`이 문제였다 (2026-08-26).** 아웃바운드 fetch 에는 타임아웃이 있다(⚠️ *"13곳 전부"* 라던 옛 집계는 틀렸다 — `BH` 가 1단계 경로에서 누락 5곳을 더 메웠다). 대신 `maybeHoldingPass` 가 관심 루프 안에서 후보마다 발동하는 **곱 효과**로 전면 지연 시 tick 이 ~370초까지 갔다(감시 임계 180·300초 초과 → 오경보). **관심 루프에만 예산을 건다**(`TICK_BUDGET_MS` 기본 120초 · 30~600초 clamp) — **보유 감시·체결 조회·일일손실 청산은 예산 대상이 아니다**(자르면 손절을 잃는다). 잘린 지점은 라운드로빈 커서가 기억하고, `lastWatchTick` 은 **완주했을 때만** 찍는다. **`process.exit` 형 워치독을 만들지 마라** — 데몬이 죽으면 감시가 0 이고 재기동 경로가 없다. 근거: [`docs/archive/WORK-2026-08-26-tick-budget.md`](docs/archive/WORK-2026-08-26-tick-budget.md)
- **`gui/main` 은 KIS 에 직접 닿지 않는다 — `test-gate` 가 지킨다 (2026-08-26 · 후보 P 종결).** limiter 가 모듈 in-memory 라 데몬과 **공유가 불가능**하고, 별도 limiter 는 예산(0.8건/초)을 넘겨 `EGW00201` → `daemon.mjs` 의 `if (!q) continue` 로 **그 tick 의 손절 판정을 조용히 유실시킨다.** GUI 상세의 현재가는 데몬 → 미러 → Supabase 경로다(**`snapshot.json` 기준값이라고 다시 적지 마라** · 2026-08-25 S4). ⚠️ **보유 종목 현재가는 약 60초 주기다 (후보 `BR` · `50a69c3`)** — `maybeHoldingPass` 가 가격만 바뀐 경우를 `PRICE_SAVE_SEC`(60초)에 1회 이하로 기존 `savePositions`(파일+미러)에 남긴다 · 15:35~15:40 종가 패스 1회(관측값) · 장후 재배치 종가 = `engine/summary.mjs::closeOf`(오늘 D봉 · 수집 15:35~16:00 · 밖이면 관측값+경고 · BR-2). 관심 종목은 `markWatchPrice` 로 올라간다. 근거: [`docs/archive/WORK-2026-08-26-p-gui-quote-ipc.md`](docs/archive/WORK-2026-08-26-p-gui-quote-ipc.md) · [`BR` 스펙](docs/archive/WORK-2026-10-08-BR-holding-price-mirror.md)

## 밟기 쉬운 함정 — 전부 실제로 밟았던 것들

- **매 세션 `npm --prefix gui run build:renderer`·`build:main`이 통과해야 한다.** GUI는 매매 코드가 아니지만 **데몬을 기동하는 유일한 경로**다. `renderer/dist/`는 gitignore라 구버전이 남는다 — `electron .`이 뜬다고 빌드가 된 게 아니다
- **Linux(클라우드 세션)에서 `test-gate` 의 O-3 "타임아웃 뒤에는 손자도 남지 않는다" 1건은 항상 ❌ 다 — 환경 차이이지 회귀가 아니다 (2026-10-21).** `gui/main/childProc.ts::run` 은 `spawn` 의 `timeout`(자식에게만 SIGTERM)에 기대고, 손자 동반 종료는 **Windows 실측 관측**이었다(운영 PC 는 Windows) — Linux 는 손자가 고아로 살아남는다. 그래서 기준선은 *"실패 = 그 1건뿐"* 이고 **다른 ❌ 가 하나라도 있으면 진짜 실패다.** ⛔ 이 케이스를 skip·플랫폼 분기로 지우지 마라(Windows 에서 Node·Electron 업그레이드 회귀를 잡는 불변식 잠금이다)
- **GUI 재실행 전 기존 Electron을 죽여라.** 단일 인스턴스라 새 프로세스가 조용히 죽고 옛 창이 앞으로 나온다
- **설치본과 리포가 같은 KIS 계좌를 쓴다 — 계좌 잠금 때문에 데몬은 둘 중 하나만 뜬다.** 개발 중 기동이 거부되면 이걸 먼저 의심하라
- **`apply-plan.mjs` 를 검증 목적으로 돌릴 때는 `STOCK_ROOT` 를 임시 디렉터리로 돌린다** — 정상 케이스가 **실제 `state/plan-<오늘>.json` 을 저장한다**(2026-08-26에 밟았다). `--no-price-check --no-cash-check` 는 KIS 만 건너뛸 뿐 저장은 막지 않는다. **스펙 ③ 이후 부작용이 하나 더 있다** — 코어 후보가 담긴 계획이 통과하면 `cache/factors/latest.json` 의 `consumedOnDate` 도 함께 찍혀(§7.3.2) **그 달 코어가 소비 처리된다**
- **`scripts/analysis/t0.ps1` 에 `-Tickers` 를 맨 토큰으로 넘기지 마라** — PowerShell 이 선행 0 을 지운다(반드시 따옴표). 2026-09-16 에 이 결함이 2차 실측의 쌍 비교를 통째로 무효화했다. `T0` 는 종결됐지만 스크립트는 남아 있다.
- **빈 데이터 루트는 진짜로 비운다.** 테스트가 `mkdir -p state`를 곁들이면 "첫 실행에만 나는" 결함을 덮는다
- **`extraResources`에서 `supabase/`를 빼지 마라.** 빠져도 미러는 조용히 돌아서(`loadMigrations`가 `[]`) 다음 스키마 변경 때까지 아무도 모른다
- **새 아웃바운드 `fetch` 에는 반드시 타임아웃을 단다** — `engine/httpTimeout.mjs` 의 `httpTimeoutMs()`. 메인 루프가 직렬이라 응답 없는 호출 하나가 **손절 감시·하트비트·원격 STOP 을 한꺼번에 멈춘다**(예외가 아니라 대기라 로그도 안 남는다). 주문(POST)만 예외 — 멱등성과 얽혀 별도 판단이 필요하다
- **`test-gate.mjs` 의 async 테스트는 `await check(...)` 로 부른다** — 안 붙이면 **실행 전에 ✅ 로 찍히고** 본문이 나중에 돌아 해제된 mock·지워진 임시 디렉토리를 만난다(실제 카톡 spawn 까지 관측됐다)
- **`gui/renderer`에는 `--space-*` 토큰이 없다** — 웹 습관으로 쓰면 padding·gap이 0으로 접힌다. GUI CSS는 rem 직접 값이 컨벤션
- **웹 화면의 가장자리에 고정 요소를 두면 `env(safe-area-inset-*)`를 함께 넣는다.** `frontend/index.html`이 `viewport-fit=cover`라 콘텐츠가 아이폰 홈 인디케이터·노치 **아래까지 간다.** 후보 V 이전에는 고정 요소가 없어 무해했던 부채이고, 하단 탭 레일이 처음으로 밟았다. 폴백값을 반드시 준다(`env(..., 0px)`) — 미지원 브라우저에서 `calc()`가 통째로 무효가 된다
- **모바일 브라우저 문법은 폴백을 앞에 깐다** — `dvh`는 iOS Safari 15.4+이고, **모르는 브라우저는 선언을 통째로 무시한다**(`height: 100vh; height: 100dvh;` 순서로 쓴다). `justify-content: safe center`처럼 Safari 지원이 늦은 키워드는 아예 피한다 — 가운데 정렬은 양 끝 자식의 `margin-inline: auto`가 전 브라우저에서 같게 동작한다
- **안전 표시(`StatusBar`·`SafetyBanners`)는 `TabShell`의 고정 헤더가 소유한다 — 새 탭에는 달지 않는다.** 셸 **밖에** 화면을 만들 때만 직접 단다. `live` 배지와 단절 경고는 어느 화면에서도 사라지면 안 된다
- **용어 사전은 리포 루트 `shared/glossary.json` 한 벌뿐이다 — 트리 안으로 복사하지 마라.** `aka`는 모든 항목에 필수다(선택 필드면 TS 추론이 갈라져 소비자가 컴파일되지 않는다)
- **Vercel 환경변수를 빈 값으로 등록하면 배너가 침묵한다**(`Number('')`이 0). 배포 주소를 바꾸면 **사본 세 곳을 함께 고친다**: `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL` · `.env`의 `WEB_APP_URL` · Edge Function 시크릿 `WEB_APP_URL`
- **`SUPABASE_SERVICE_ROLE_KEY`는 활성 상태다** — 미러가 켜져 있어 데몬을 돌리면 웹에 반영된다. 이 키가 비면 미러가 조용히 꺼지고 웹은 옛 값에서 멈춘다
- **웹에서 자식이 드래그를 쓰면 `data-no-drag-scroll` 을 단다.** `useDragScroll` 은 네이티브 리스너라 React 의 `stopPropagation()` 으로 못 막는다 — 합성 이벤트는 root 에 위임돼 조상의 네이티브 리스너가 **먼저** 실행된다
- **화면 확인용 더미를 Supabase 에 넣었으면 드라이런 테스트 전에 지운다.** 현재 드라이런 파티션은 **비어 있다**(2026-08-26 정리 완료 · 44건). 정리 SQL 과 티커로 지우면 안 되는 이유는 [`docs/STATUS.md`](docs/STATUS.md)
- **설정값을 "안전하게 고치면" 위험 축에서는 완화가 된다.** 손상된 설정(`exposure_pct: 50.5`·`max_positions: "150"`)을 기본값으로 되돌리면 **기본값이 대개 가장 느슨한 값**이라 상한이 풀린다(`exposure_pct` 기본 100 = 무제한). **부재는 승계하되 손상은 고치지 말고 마지막 게이트가 거부하게 둔다** — 잘못된 설정으로 매매하는 것보다 그날 안 하는 게 낫다(운영규칙 1과 같은 결). 단, 그러려면 **중간의 조용한 변환을 전부 없애야 한다** — `Number(v) || 0` 하나가 문자열 `"150"` 을 세탁하면 뒤의 검증이 통째로 무의미해진다. 스펙 ④ 에서 이 조항이 세 회차에 걸쳐 두 번 뒤집혔다
- **본문을 고치면 그 조항을 검증하는 테스트를 함께 본다.** 스펙 ④ 의 `G-N23` 성공조건이 본문과 **정반대**로 남아, 종결 요건("테스트 전부 ✅")을 채우려면 방금 고친 `money:` 결함을 그대로 구현해야 하는 상태가 됐다. **테스트가 결함을 되살리는 구현을 요구할 수 있다**
- **로컬 SSOT(`state/settings.json`·`state/strategies.json`)의 *키 집합*을 바꾸는 스펙은 `ensureLocalSeed` 백필을 같은 배정표에 함께 요구한다 (2026-09-04 · ④ 최종 리뷰 차단 2건).** 마이그레이션만으로는 **데몬에 도달하지 않는다** — 시딩은 파일이 있으면 누락 키만 채우고(④ 이전에는 통째로 건너뛰었다), **미러는 push 전용**이라 DB 에 심은 승계가 돌아오지 않는다. ④ 가 이걸 빠뜨려 두 곳이 동시에 터질 뻔했다: **GUI 전략 탭 렌더 크래시**(배열 부재 → `for...of undefined` · 렌더러에 ErrorBoundary 0건 → **START 경로 상실**) · **③ 월간 코어가 `apply-plan` §8.2 FK 로 전부 exit 1.** 규약은 아카이브 스펙 ④ §4B
- **`.gitignore`의 `frontend/public/state/` 예외를 되살리지 마라** · **`docs/legacy-frontend-assets/` 백업을 다시 만들지 마라**(3테마 원문은 두 `index.css`가 소유한다)

---

## 프로젝트

국내(KOSPI/KOSDAQ) 주식 **자동매매(모의) 시스템**. 시장 국면을 판정하고 종목을 선발해 KIS 모의투자 계좌로 실주문을 내며, 손절·익절선을 관리하고 매매마다 텔레그램으로 전략 근거를 알린다.

**상세 설계는 두 문서로 갈린다** — 배포·데이터·화면은 [`docs/SystemDesign.md`](docs/SystemDesign.md), 엔진 내부(상태 스키마·KIS·리스크·텔레그램)는 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). **겹치면 SystemDesign이 이긴다**(재설계 이후 문서). 이 파일은 오케스트레이션 규칙만 담는다 — 매 세션 로드되므로 얇게 유지한다. 스펙이 필요하면 **해당 §절만** 읽는다(전체를 읽지 않는다).

---

## 제0원칙 — 비용은 사용자 승인 사항 (최우선)

**현재 서비스에 비용이 들어가는 변경을 임의로 하지 않는다.** 꼭 필요하다고 판단되면 **먼저 사용자에게 알리고 승인을 받는다.** 다른 모든 원칙보다 우선한다.

승인 없이 하지 않는 것:

- **유료 인프라 추가** — Vercel Blob·KV·Edge Config, Redis, DB, 외부 큐·모니터링 등. 무료 티어라도 초과 과금이 가능하면 승인 대상이다.
- **유료 플랜 전환** — Vercel Hobby → Pro, API 요금제 상향 등.
- **과금·한도에 걸리는 호출량 증가** — 폴링 주기 단축, 배치 확대, 크론 신설. KIS 호출 한도(§9.3)와 LLM 예산(제1원칙)도 여기 포함된다.
- **유료 의존성 도입** — 상용 라이선스 패키지·SaaS 연동.

설계 단계에서 비용이 드는 선택지가 유일한 답으로 보이면, **구현하지 말고 비용·대안을 정리해 사용자에게 묻는다.** 무료로 가능한 방식이 있으면 그쪽을 기본으로 제안한다.

---

## 제1원칙 — 토큰 예산

**LLM은 판단에만 쓴다. 반복·계산·감시는 Node 코드가 한다.**

- 장중(09:00~15:30) 감시 루프는 **LLM 0토큰**. 하루 약 2,000틱을 결정론적 엔진이 처리한다.
- 정상 운영일 LLM 호출 상한 **2회** (장전 **0~1회** — 룰 파이프라인 + `M1-S` 섀도 뉴스 점검(옵트인 1대 · 계획 무반영 · Pro 구독 `claude-cli`) · 장후 0~2). 상세: §2.2
- 새 기능을 만들 때 먼저 자문한다: **"이걸 결정론적 룰로 표현할 수 있나?"** 대부분 가능하다.
- 장중 LLM 호출은 원칙적으로 금지. 예외는 에스컬레이션(§2.3)뿐이며, **엔진이 스스로 에이전트를 부르지 않는다** — 사용자에게 텔레그램으로 알리고 사용자가 판단해 호출한다.

### 개발 세션 예산 (워크플로우 D)

위 예산은 장전·장중만 통제한다. **실제 토큰의 대부분은 개발 세션이 쓴다** — 실측 1건이 406턴·캐시읽기 8,071만 토큰(그 세션 비용의 69%)이었다. 컨텍스트가 커진 상태로 턴을 이어가면 비용은 초선형으로 늘어난다.

- **작업 단위 = 세션 단위.** 스펙 하나를 구현·리뷰·커밋했으면 세션을 끝낸다.
- **파일을 확인 목적으로 다시 읽지 않는다.** Edit·Write는 실패 시 에러를 낸다.
- **같은 파일을 5회 넘게 Edit하고 있으면 멈춘다.** 접근이 틀렸다는 신호다 — 설계를 다시 보고 Write 한 번으로 끝낸다.
- **넓은 탐색은 `Explore` 서브에이전트에 맡기고 결론만 받는다.**

---

## 에이전트 (9개)

**정의는 `.claude/agents/*.md` frontmatter 가 소유한다** — 이름·설명·도구는 세션 시작 시 에이전트 목록으로 주입되지만 **모델은 주입되지 않는다**(`model:` 은 frontmatter 가 소유하고, 정례 LLM 예산 대상(`trade-strategist`·`git-release-manager`)은 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §2.2 표에도 있다). 여기에는 목록에 없는 판단만 남긴다.

**개발 방식: ponytail(게으른 시니어).** 개발자는 코드를 쓰기 전에 결정 사다리를 오른다 — 필요한가 → 이미 있나 → 표준 라이브러리인가 → 플랫폼 기능인가 → 기존 의존성인가 → 한 줄인가 → 그래도 필요하면 최소 코드. 요청되지 않은 추상화·보일러플레이트를 만들지 않고, 동작하는 가장 짧은 diff를 택한다.

**단, 안전장치는 간결성의 대상이 아니다.** 멱등성 가드·rate limiter·원자적 쓰기·입력 검증·보안은 짧아서 가치 있는 게 아니라 있어서 가치 있다. 리뷰어도 이들을 `yagni:`/`shrink:`로 지적하지 않는다.

**알림·정산·라인 재배치는 에이전트가 아니다.** 전부 스크립트가 하는 일이며 토큰이 들지 않는다.

---

## 워크플로우

**명령줄은 [`docs/COMMANDS.md`](docs/COMMANDS.md)에 있다 — 실행 직전에 연다**(회귀 테스트에는 선행 빌드가 붙은 것들이 있다).

### A. 장전 브리핑 (룰 — LLM 0토큰)

정례 경로는 `scripts/premarket.mjs` 하나다. GUI 버튼 또는 자동 트리거가 이것만 spawn한다.

1. **08:00 (1단계)** `sync-state --sync`(`AU-4` · 결과가 1단계를 멈추지 않는다) → `market-indicators` → `decide-regime` → `screen-candidates` → **재무 캐시 워밍**
   → `state/regime.json` · `state/premarket-stage1-<날짜>.json` (~08:06 · 텔레그램 1건)
   KIS 일시 장애면 **마감까지 61초 간격 재시도**(`BH` · 자동 경로만 · 시도 중 알림 0)
   거래량 풀은 **전 거래일 장후 스냅샷**(`cache/volume-pool/latest.json` · `settle-day` 가 쓴다 · `DM`) — 없거나 낡으면 그날 KOSPI100 캐시 풀만(텔레그램 1줄 · 손절 무영향)
2. **08:55 데몬 자동 START.** 1단계가 아직 돌고 있으면 **차단이 아니라 지연**이다(20초 재시도 ·
   상한 09:20). 08:55~09:00 은 `PRE_AUCTION` 이라 부팅만 끝난다.
3. **09:03 (2단계)** `build-plan` → `apply-plan` → `state/plan-<날짜>.json` + 텔레그램 — 데몬 가동 중
   KIS 임대(guest)로 함께 돌고(`BG-2` · 오늘 계획이 있으면 거부) 데몬이 다음 tick 에 계획을 싣는다.
   가격선은 **정규장 체결가로만** 잡는다 — `quoteIsLive(q) = q.open > 0` 을 통과하지 못한 시세로는
   후보를 담지 않는다(08:35·08:50 `stck_prpr` 은 **전일 종가**다 · 4거래일 실측).

✅ **1·2·3 이 전부 자동이다 (`T6` · 2026-09-22 · `0a54ca6`).** `AUTO_TRIGGER_ENABLED = true` 라
GUI 가 떠 있으면 사람 손 없이 돈다 — **GUI 가 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이
GUI 다). 수동 버튼은 복구 경로로 그대로 남아 있다. ⛔ **되돌리는 것도 별도 커밋이다.**

수동 전체 실행: `node --env-file=.env scripts/premarket.mjs` (**09:00 이후에 쓴다** — 그 전에는
`quoteIsLive` 가 전 종목을 거부해 정상적으로 실패한다. 이것은 고장이 아니라 설계다)

**에이전트 4개(`market-regime-analyst`·`stock-screener`·`fundamental-analyst`·`trade-strategist`)는
정례 호출이 없다.** 룰이 판정을 거부했거나 테마·맥락 판단이 필요할 때 사용자가 수동 호출하는
에스컬레이션 경로로만 남는다. 그 산출물도 `apply-plan`의 검증 게이트를 그대로 지난다.

### B. 장중 집행 (08:55 기동 · 09:00~15:40, LLM 0토큰)

데몬이 보유 10초·관심 60초 주기로 폴링하며 손절·익절을 판정하고 KIS 모의주문을 내고 텔레그램을 보낸다. **Claude는 개입하지 않는다.**

### C. 장후 정산 (15:40)

**1~3 과 끝의 상태 동기화(`sync-state --sync` · `AU-4`)는 GUI 가 거래일 15:50~22:00 창에 자동 실행한다**(후보 Y-5 · 데몬이 스스로 끝난 뒤 · 하루 1회 · 텔레그램 요약 1건 · 수동 버튼도 있다). 데몬이 살아 있으면 기다리고, 22:00 까지 돌지 못하면 텔레그램으로 알린다 — **자동화는 데몬을 STOP 시키지 않는다.** **4번(LLM)은 자동화 대상이 아니다**(판정 8). 아래 명령은 수동·복구용이다.

1. `settle-day.mjs` — 정산 + 프론트 스냅샷 + **캔들 수집**(보유·포착 약 2분) + **유니버스 캔들**(KOSPI100 D봉 · 약 2분 · 팩터 모멘텀 원천). 급하면 `--no-candles`가 둘 다 건너뛴다
2. `rollover-lines.mjs` — 익일 손절·익절선 룰 재배치 (§6.4)
3. `core-monthly.mjs` — **월간 코어 편성**(스펙 ③ §7.2.A). 매 거래일 걸어도 되고 **발동 조건은 스스로 판정한다** — 다음 거래일이 그 달 1~5번째이고 스냅샷이 그 달 것이 아닐 때만 돈다(KRX 시총 1건 + 선발 30종목 재무 캐시 워밍 · 미스만 KIS · 수 분 · `KRX_API_KEY` 필수). 아니면 즉시 no-op. 실패는 텔레그램 1건 + 다음 장후 자동 재시도
4. **국면 변경 또는 룰 처리 불가 포지션이 있을 때만** `trade-strategist` 호출
5. 사용자가 요청하면 `git-release-manager`로 커밋·배포

**드라이런으로 엔진을 돌린 날은 1~4 전부를 드라이런 대상으로 한다. 이 규칙은 자동 경로에도 그대로 적용된다** — 자동 패스는 오늘 하트비트에서 짝을 읽고, 기동 이력이 없으면 **아무것도 실행하지 않는다**(모드를 추측하지 않는다). 1·2는 `--dry-run`을 붙이고, 4의 에이전트에게는 `state/positions.dryrun.json`을 고치라고 명시한다. 빠뜨리면 테스트가 실보유 종목의 손절선을 바꾼다(§4.3). **3은 드라이런 축이 없다** — 팩터 스냅샷은 시장 사실이라 파티션이 갈리지 않는다.

### D. 개발·변경 요청

1. `trading-planner` — 스펙 확정 (사다리 1번 YAGNI 판단은 기획자 권한)
2. `trading-engineer`(엔진) 또는 `dashboard-designer`(UI) — 구현 + 드라이런 검증
3. `code-reviewer` — 리뷰. **차단 항목이 있으면 2번으로 돌아간다**
4. 사용자 요청 시 `git-release-manager` — 커밋·배포
5. **작업이 끝나면 스펙을 [`docs/archive/`](docs/archive/)로 옮긴다.** "끝" 은 **승인이 아니라 구현·리뷰 통과·커밋까지**이고, 스펙이 실물 확인을 요구하면 그것까지다 — ⛔ 승인 시점에 옮기지 마라(2026-08-31 실패 사례: ②·③ 이 승인 직후 옮겨져 **구현 0줄 위에 다음 스펙 두 개가 얹혔다**).

**스펙 없이 구현에 들어가지 않는다.** 리스크 로직 변경은 특히 기획자를 먼저 거친다.

**백로그·리뷰가 적어 둔 전제는 착수할 때 실측으로 확인한다 (2026-08-26에 두 번 걸렸다).**
O-3 은 *"Windows에서 손자 프로세스가 살아남는다"* 를 전제로 등록됐는데 **세 조건 모두에서
재현되지 않아** 코드 없이 닫혔다. 같은 날 리뷰어의 *"maxPrice는 build-plan이 100% 채운다"* 는
룰 경로에서만 참이었고 — **LLM 경로를 놓쳐** 하마터면 브리핑 재개일에 계획이 통째로 거부될
뻔했다. **전제가 틀리면 스펙 전체가 틀린다.** 확인이 실측 몇 분이면 그것부터 한다.

**종결된 스펙을 `docs/`에 두지 않는다.** 상태 헤더만 `완료`로 고치고 남겨두면 다음 세션이 진행 중인 작업으로 읽는다 — 실제로 그렇게 17건이 쌓여 2026-08-11에 한꺼번에 치웠다. 옮길 때 함께 하는 것:

- 살아 있는 문서가 그 스펙을 참조하면 링크에 `archive/` 경로를 붙인다
- [`docs/STATUS.md`](docs/STATUS.md)의 "최근 작업 이력"에 커밋 해시와 함께 남기고 **직전 2건만 남긴다.** 그 앞은 `git log`와 archive가 소유한다
- `docs/`에는 **살아 있는 스펙만** 둔다 — 진행 중이거나, 재판단 대기이거나, 백로그인 것

**리뷰 없이 커밋하지 않는다.** `engine/`의 주문·리스크 코드는 예외 없이 3번을 거친다. 리뷰어의 차단 항목(`idem:` `ratelimit:` `atomic:` `money:` `order:` `stoploss:` `guess:` `secret:` `race:` `live:` `bug:`)은 권고가 아니라 커밋 게이트다.

### 단일 영역 요청

사용자가 특정 작업만 명시하면 파이프라인 없이 해당 에이전트만 단독 실행한다.
예: "삼성전자 재무만 봐줘" → `fundamental-analyst` 단독 / "대시보드 정리해줘" → `dashboard-designer` 단독

---

## 운영 규칙

1. **가격 추측 금지.** 모든 가격은 `scripts/get-price.mjs` 또는 KIS API에서 온 값만 쓴다. 조회 실패 시 추측으로 메우지 말고 해당 종목을 제외하거나 사용자에게 알린다. (과거 LLM 추측가가 실제와 10~25% 어긋난 사례 있음 — 손절선이 현재가 위에 놓이면 진입 즉시 청산된다.)
2. **손절 우선.** 손절 판정이 항상 익절보다 먼저 검사된다(§6.1). 손절선은 **상향만 허용, 하향 금지**(§6.4). **예외: 월간 보유(`capitalBucket: 'core'`)는 손절선을 두지 않는다** — 청산은 월간 재조정·일일 손실 한도 둘뿐이다(2026-11-05 사용자 승인 · [DN-3 스펙](docs/WORK-2026-11-05-dn3-index-core-spec.md) Q4 ⓒ). 단기 매매 몫에는 한 줄도 적용되지 않는다.
3. **`DOWNTREND`에서 신규 진입 금지 — 예외는 하락장 허용 목록(`DOWNTREND_ELIGIBLE_KEYS` · 현재 `downtrend-rs-breakout`·`downtrend-second-pullback` 2개(EI · 2026-11-18 사용자 승인))에 있고 GUI 하락장 매핑에 넣은 전략뿐이다 (`CN` · `CN-4` · 2026-10-20 사용자 승인).** 그 전략들만 · 합계로 · 단기 매매 몫만 · 동시 보유 ≤ 2(`DOWNTREND_MAX_POSITIONS`) · 노출 ≤ 20%(`DOWNTREND_EXPOSURE_PCT`) · 일일 손실 한도 −2% 보다 느슨해질 수 없다. 다른 전략·사용자 정의 전략은 DOWNTREND 진입 금지 그대로이고(**월간 보유는 재조정일의 재조정 매매만 국면 무관이다** — `EF` · 2026-11-17 사용자 승인), 어떤 에이전트도 이 규칙을 우회하거나 예외를 넓히지 않는다(넓히는 변경은 사용자 승인 사항). 허용 목록에 키를 더하는 것도 넓히는 변경이다.
4. **현금 현물만 거래한다.** **미수·신용융자·선물·옵션·ELW·CFD·공매도(대주)·레버리지/인버스 상품은 전면 금지**다. 매수 금액은 **주문가능현금(`ord_psbl_cash`)을 절대 넘지 않고**, 매도 수량은 보유 수량을 넘지 않는다. 상세와 4층 방어는 [`docs/SystemDesign.md`](docs/SystemDesign.md) §4.4. **이 제한을 완화하는 변경은 사용자 승인 사항이다.**
5. **`TRADING_MODE=live`는 기본 비활성.** 실전 전환은 사용자의 명시적 지시가 있을 때만. **전환 전 [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md)의 "실운영 전 선결 과제"가 비어 있어야 한다** — 남아 있으면 사용자에게 그 목록을 먼저 알린다.
6. **배포는 사용자 요청 시에만.** 분석·구현이 끝났다고 자동 커밋·배포하지 않는다.
7. **로컬 `npm run build` 금지.** Vercel이 빌드한다. 타입 확인은 `npx tsc --noEmit`.
8. **시크릿 보호.** `.env`·`state/`·`cache/`는 커밋하지 않는다. 앱키를 프론트 번들에 넣지 않는다.
9. **투자 자문 아님.** 모든 산출물에 면책 문구를 포함한다. 모의투자 성과는 실거래를 보장하지 않는다.
10. **한국어.** 모든 산출물·주석·커뮤니케이션은 한국어로 작성한다.

---

## 문서 지도

| 문서 | 담당 범위 · 언제 여는가 |
|------|------------------------|
| `CLAUDE.md` (이 파일) | 오케스트레이션 규칙. **매 세션 로드되므로 얇게 유지한다** |
| [`docs/OVERVIEW.md`](docs/OVERVIEW.md) | **한 장 지도** — 하루 런타임 플로우 · 구성요소 · 전략 엔진 5단계 트랙 현황. **전체 그림이 헷갈릴 때 여기부터 연다**(판단 근거는 없다) |
| [`docs/COMMANDS.md`](docs/COMMANDS.md) | 자주 쓰는 명령 전부. **명령을 실행하기 직전에 연다** — 회귀 테스트에는 선행 빌드가 붙은 것들이 있다 |
| [`docs/STATUS.md`](docs/STATUS.md) | 현재 상태·트리별 역할·최근 작업 이력. **무엇이 이미 돌아가는지 확인할 때, 드라이런 테스트 전(더미 정리 SQL), 직전 세션이 뭘 했는지 알아야 할 때** |
| [`docs/SystemDesign.md`](docs/SystemDesign.md) | **재설계 이후 SSOT** — 배포·데이터 모델·신뢰 경계·화면·이행 경로 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 엔진 내부 — 상태 스키마·KIS API·리스크 로직·텔레그램·안전장치 |
| [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md) | **다음 작업 후보·보류 항목·재판단 대상이 전부 여기 있다.** 무엇을 할지 정할 때 연다 |
| `docs/WORK-*.md` | 살아 있는 스펙 — 진행 중이거나 재판단 대기인 것만 |
| [`docs/archive/`](docs/archive/) | 종결 스펙. **재설계 이전 전제가 섞여 있다 — README를 먼저 읽는다**(단계 1·2·2.5 스펙은 예외로 현행과 어긋나지 않는다). 문서 안 "상태:" 헤더가 `진행`으로 남아 있어도 전부 끝난 것이다 |

**두 설계 문서가 겹치면 `SystemDesign.md`가 이긴다.** 2026-08-10 재설계 이후 문서이기 때문이다. `ARCHITECTURE.md`의 배포·디렉토리 서술에는 재설계 이전 상태가 남아 있을 수 있다.
