# 자주 쓰는 명령

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안). **명령을 실행하기 직전에 이 문서를 연다.**
> 회귀 테스트는 **선행 빌드가 있는 것들이 있다** — 빼먹으면 옛 산출물을 검사하고 통과한다.

```bash
# 시세 단건
node --env-file=.env scripts/get-price.mjs 005930 KOSPI

# 장전 지표 / 스크리닝
node --env-file=.env scripts/market-indicators.mjs
node --env-file=.env scripts/screen-candidates.mjs --regime UPTREND

# 엔진 (드라이런 — 주문 전송 없음. positions·daily-risk는 *.dryrun.json으로 갈린다.
#        trades.jsonl은 공유하되 레코드의 dryRun 표식으로 구분한다)
node --env-file=.env engine/daemon.mjs --dry-run

# L0 live 전환 S-R6 — 장후 live 기동 점검(주문 불가 시간대 · GUI 를 켜지 않은 채 · 사용자가 직접 실행)
#   CLOSED(15:30~)·휴장일·08:30 전의 --once 는 토큰 → 주문가능현금(TTTC8908R) → 잔고(TTTC8434R) 까지만 돌고 주문 경로에 닿지 않는다
#   (2026-12-22 스텁 실측 · 보유·pending 0 인 정리된 state/ 전제 · 스펙 §2.2 S-R6). 확인: 모드·주소 정합 통과 · 잔고 대조 정상 0건 ·
#   💰 실계좌 현황 (LIVE) 텔레그램(예수금 ≈ 입금액) · 웹 하트비트 mode=live. 모드·주소가 어긋나면 KIS·미러 전에 exit 1.
STOCK_ROOT=<데이터 루트> node --env-file=<데이터 루트>/.env engine/daemon.mjs --once

# 드라이런 장후 처리 (--dry-run 없으면 실거래 상태를 건드린다)
# ⚠️ 정산·재배치·종목마스터 갱신은 **GUI 가 거래일 15:50~22:00 창에 자동 실행한다**(후보 Y-5).
#    아래는 **수동·복구용**이다 — GUI 가 꺼져 있었거나 자동 패스가 실패한 날에 쓴다.
#    자동 패스는 `--force` 를 쓰지 않는다. 같은 날 다시 돌리려면 GUI 재배치 버튼이 소유자다.
node --env-file=.env scripts/settle-day.mjs --dry-run
node --env-file=.env scripts/leader-l1.mjs            # DN-8 주도주 L1 — 정산 다음 · 재배치 **앞**(재배치가 판정 파일을 읽는다) · 드라이런 축 없음 · KIS 0
node --env-file=.env scripts/rollover-lines.mjs --dry-run
node --env-file=.env scripts/rollover-lines.mjs --dry-run --preview  # 계산만, 저장 안 함
# kis-master(종목마스터) 는 드라이런 축이 없다 — 마스터는 시장 사실이라 파티션이 갈리지 않는다
# 백테스트 원천(KRX 일봉 누락분 + KIS 1분봉 · 분석 전용) — GUI 가 장후 패스 뒤 하루 1회 자동 실행. 수동·복구용:
node --env-file=.env scripts/collect-backtest-data.mjs              # 데몬·장후 패스 중 KIS 0 · 거래일 07:30~15:40 거부 · 이어 받기 · --date YYYY-MM-DD · --max-calls N

# 캔들 수집 (일/주/월봉 — 보유+포착. 정산이 자동으로 부르므로 평소엔 직접 안 친다)
node --env-file=.env scripts/fetch-candles.mjs                    # KIS 5회/종목 · 약 2분
node --env-file=.env scripts/fetch-candles.mjs --ticker 005930 --no-push  # 1종목만, 로컬에만
# 유니버스 캔들(KOSPI100 D봉 251개 유지 · 팩터 모멘텀 + W-3 캐시 풀 원천)은 settle-day 안에서만 돈다 —
#   251 미만·공백 종목만 3회 수집, 나머지는 1회(후보 W §3 자기치유 · 최초 1회 약 +4분) —
# 별도 CLI 를 만들지 않았다(원천은 cache/master/kospi_code.parsed.json · 없으면 건너뛴다).

# 섹터 지도(후보 DK · GUI·웹 섹터 탭 원천 · state/sector-map.json) — 전 거래일 지도 하루 1장 · KRX Open API · KIS 0건.
#   GUI 아침 트리거가 돌린다(1단계 시각부터 · 미게시면 10분 뒤 재시도). 수동 복구:
node --env-file=.env scripts/sector-map.mjs   # KRX 2건(키 KRX_API_KEY · 필수 — 주도주 L1 · 섹터 지도) · 대상일 지도가 이미 있으면 0건(ALREADY) · 인자 없음

# 주도주 L1 (DN-8 · 장후 · settle-day → leader-l1 → rollover-lines → kis-master · GUI 장후 패스가 자동으로 부른다)
#   KRX 스냅샷 갭 채우기(두 시장 · 316 거래일 · cache/krx-daily/) → 판정일(주 마지막 거래일)이면 cache/leader-l1/judgment-<체결일>.json
#   → 중단 기준 감시(알림만). 결과 줄은 stdout `LEADER_L1_LINE …` · 키 미설정 = 줄 1개 + exit 0(기동 게이트 아님) · KIS 0건.
#   ⚠️ 첫 실행(배포 직후)은 백필 ≈632호출(KRX 무료 · 하루 한도 10,000 안 · 최대 25분) — 장후 패스가 하거나 아래를 수동 1회.
#   중단돼도 받은 스냅샷은 남고 다음 실행이 잇는다. 사용자가 GUI 매핑 3국면에 L1 을 넣어야 다음 판정일부터 편입한다.
#   ⚠️ 판정일(주 마지막 거래일)에 재배치를 **수동**으로 돌릴 때는 반드시 이 명령 **뒤**에 돌린다 — 앞에 돌리면 그 주 판정 파일(`judgment-<다음 거래일>.json`)이 아직 없어 상위 5 밖 교체 예약이 빠진다(재배치는 하루 1회 — 재실행은 `--force` 뿐이고 `holdingDays` 가 한 번 더 +1 된다).
node --env-file=.env scripts/leader-l1.mjs

# 종목마스터 갱신 (후보 EU ① · 장후 패스 단계 3 · rollover-lines **다음** · 옛 core-monthly 자리)
#   발동 조건을 스스로 판정한다 — 다음 거래일이 그 달 1~5번째 거래일이고 cache/master 의 zip 이 그 달 것이 아닐 때만 받는다.
#   아니면 즉시 no-op(exit 0). KIS 앱키·REST 0 · KRX 0 · 락 없음. 실패 = 직전 파일 유지 + 텔레그램 1건 + exit 1(다음 장후 재시도).
#   소비처: 주도주 L1 · 섹터 지도 · 유니버스 캔들(KOSPI100 목록).
node --env-file=.env scripts/kis-master.mjs
# ⚠️ 월간 보유(core-monthly)는 삭제됐다(EU ①②③ · 2026-12-09~10) — apply-plan 이 core 후보를 거부한다. ⛔ 되살리지 마라.

# 남은 월간 보유 건수 확인 (옛 행 점검용 — 잔여 코어는 단기 매매와 같은 규칙 · 손절선 없으면 장후 F 예약이 회수)
#   STOCK_ROOT 를 그 데이터 루트로 두고 실행한다(설치본은 설치 폴더 밖 데이터 루트). 원격 positions 는 Supabase SQL:
#   select dry_run, count(*) from positions where capital_bucket = 'core' group by dry_run;
node -e "const fs=require('fs'),p=require('path'),r=process.env.STOCK_ROOT||'.';for(const f of ['positions.json','positions.dryrun.json']){let n='없음';try{n=(JSON.parse(fs.readFileSync(p.join(r,'state',f),'utf8')).positions||[]).filter(x=>x&&x.capitalBucket==='core'&&x.qty>0).length}catch{}console.log(f,n)}"

# 분석 — 후보 DM-0 장 전 거래량 순위 응답 정렬 기준(test-gate 미등록 · KIS 2회 · 데몬 가동 중 거부 · 거래일 07:45~07:55 · 산출 cache/vr-order/)
node --env-file=.env scripts/analysis/vr-order-probe.mjs            # 응답 30행 덤프 + 칸별 정렬 판정 (+ KRX 대조 — 미게시면 생략)
node --env-file=.env scripts/analysis/vr-order-probe.mjs --krx      # 08:21 KRX 게시 뒤 마지막 덤프를 KRX 전일 거래량 순위와 대조(KIS 0)
# 분석 — 후보 GZ 0단계: 모의 계좌 1주 실측(test-gate 미등록 · 모의 키 전용 — 실전 주소·live 면 KIS 0건으로 끝난다 · STOCK_ROOT·BACKTEST_DATA_DIR 필수 · 데몬·재배치·계획 편성이 도는 PC 에서는 거부)
#   사람이 창을 열어 켠다(같은 날 미리 켜 두면 시각까지 기다린다 · 끝날 때까지 창을 닫지 않는다) · 주문 기록 state/night/probe-<산 날>.json · 원문 cache/auction-probe/ · 12-30 과 개장이 늦는 날에는 사지 않는다
node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs pm      # 거래일 15:15 까지 시작 — 시세 45건 재기 · 005930 1주 지정가 매수(15:21:30) · 체결 확인(15:32) · KIS 약 55건
node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs am      # 다음 거래일 08:45 까지 시작 — 체결이 확인된 그 1주만 시장가 매도(08:50 · 거부되면 08:55 · 09:00:05) · 합격표 · KIS 3~5건
node --env-file=C:\code\StockData\.env scripts/analysis/auction-probe.mjs check   # 합격표만 다시(KIS 0 · KRX 일봉만 받는다)
# 분석 — 후보 HA: AI 종목 고르기·피하기 기록(주문·KIS·텔레그램 0 · 실거래 계획 무반영 · 메인 PC 만 · Pro 구독 CLI 필요(2.1.259 이상 · claude.exe 가 PATH 에) · 기록 state/ai-pick/)
node scripts/analysis/ai-pick.mjs pick --trial    # 시험 실행 — 아무 때나 · 세지 않는다 · AI 1회 · 모자란 일봉만 KRX 에서 받는다(하루 2건)
node scripts/analysis/ai-pick.mjs pick            # 거래일 08:00~08:57 · 그날 OK 가 있으면 다시 묻지 않는다 · AI 는 하루 두 번까지
node scripts/analysis/ai-pick.mjs report          # 진행 상황(호출 0) — 60일째 계속/중단 · 성적은 250일째에만
#   평일 08:20·08:35 예약(PowerShell · 1회만 등록 · 결과와 ⚠️ 경고는 데이터 루트 logs/ai-pick.log · 끄기: Unregister-ScheduledTask -TaskName 'Stock AI Pick'):
#   Register-ScheduledTask -TaskName 'Stock AI Pick' -Action (New-ScheduledTaskAction -Execute cmd.exe -Argument '/c node C:\code\Stock\scripts\analysis\ai-pick.mjs pick >> %STOCK_ROOT%\logs\ai-pick.log 2>&1') -Trigger ('08:20','08:35' | ForEach-Object { New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At $_ }) -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 12))
# ⚠️ KRX 백테스트 원천의 정본 보관처는 mini_pc 리포 루트 backtest-data/(gitignore) — 분석 도구는 BACKTEST_DATA_DIR > backtest-data/ > cache/l-backtest/ 순으로 찾는다(scripts/analysis/bt-paths.mjs · 실행 첫 줄 [backtest-data] 로 확인) · 클라우드에서 받았으면 mini_pc 로 옮긴다(⛔ git·공유 금지 · docs/WORK-2026-11-04-dn-strategy-redesign-plan.md §13)
# 분석 — 통합 계좌 백테스트(후보 DS·DU · KIS·LLM 0 · state/ 읽기 전용 · test-gate 는 G-DU* 만) — **평소에는 GUI "백테스트" 탭으로 돌린다**(전략 조합·기간·자금 선택 · 결과는 Supabase backtest_runs 누적 · 원천 폴더 지정 · KRX 에서 받기). 명령줄은 진단·복구용:
node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --single --from 2024-01-02 --to 2026-11-02 --equity 100000000   # 현재 state/ 설정 1회(보수·낙관) · --settings-patch <json> 가상 조합 · --seed 출하 기본
node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs                    # 진단 변형 V-A~V-D × 보수/낙관 × 1천만/1억 + 누적표(약 21회)
node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --parity P1,P1b,P2,P3   # 대조 검증(P3 은 업종 마스터 필요)
node scripts/analysis/ds-account-run.mjs --coverage --from 2024-01-02 --to 2026-11-02      # 원천 결측만 본다(호출 0)
# 분석 — 후보 L 선행 실측(KRX 과거 거래량 풀 복원 가능성 · test-gate 미등록 · KIS 0 · state/ 쓰기 0 · 산출 cache/l-pool-probe/ 만 · ⛔ 커밋 금지)
node --env-file=.env scripts/analysis/l-pool-probe.mjs              # 이력 깊이 · 생존 편향 · 수정주가 대조 · 1단계 풀 재현율 (KRX ≈150회 · 재실행은 응답 캐시)
node scripts/analysis/l-pool-probe.mjs --summary                    # 호출 0 · 마지막 결과
# 분석 — 후보 W-1 KOSPI100 캐시 풀 재현 (test-gate 미등록 · cache/analysis/w-pool/ 에만 쓴다)
#   수집은 KIS ~400건 · ~8분 · 1회성(§11 Q1 승인). 시작 거부: 07:30~09:20 · 평일 08:55 이후(장후 패스 완료 마커 + 10분 뒤만 허용) · 데몬 가동.
#   수집 도중에도 매 종목 재확인 — 07:45 도달·데몬 기동 등이면 중단(받은 캐시는 남는다)
node --env-file=.env scripts/analysis/w-pool-study.mjs              # 수집 + 표
node scripts/analysis/w-pool-study.mjs --no-fetch                   # 재실행(KIS 0건)
# ⚠️ 이 PC 에 오늘 장후 마커가 없으면(다른 PC 가 장후 패스를 돌린 날 · 평일 공휴일) 평일 15:40 이후는 종일 거부 — 00:00~07:29 또는 주말에 돌린다

# 신호 채점 (포착 20봉 성과 · 대상은 포착일 + 달력 35일 뒤 — 정산이 자동으로 부른다. KIS 신호당 1회)
node --env-file=.env scripts/track-signals.mjs            # 대상이 없으면 KIS 0회로 끝난다
node --env-file=.env scripts/track-signals.mjs --dry-run  # 드라이런 파티션

# 연동 점검
node --env-file=.env scripts/telegram-test.mjs
node --env-file=.env scripts/supabase-selftest.mjs   # 미러 실연결 (부트스트랩·마이그레이션·Realtime·RLS·명령큐·전략·감시자)
node --env-file=.env scripts/supabase-selftest.mjs --read-only   # ↑ 마이그레이션·쓰기 없이 현재 버전만
node --env-file=.env scripts/sync-state.mjs --check  # 로컬 state ↔ Supabase 판독 전용 대조(쓰기 0 · exit 0 같음/2 어긋남/1 실패)
node --env-file=.env scripts/sync-state.mjs --sync   # settings·strategies·positions·regime 양방향 동기화(AU-2·AU-3 · 포지션은 KIS 잔고 1회 중재 · 첫 대면이면 exit 2 + 차이 보고 · 데몬 정지 상태에서)
                                                     #   첫 대면 채택은 사용자가 고른 방향만: --sync --adopt local|remote · 인자 없음 = 사용 오류(exit 1)
node --env-file=.env scripts/dart-disclosures.mjs --probe [--days N]  # 후보 K OpenDART 실측(S-1~S-5) — 유형별 쪽수·소요 · 보고서명 고유값 · 패턴 일치 건수(URL·키 비출력 · 키 없음 exit 0 마커)
node --env-file=.env scripts/analysis/market-cap-probe.mjs  # 후보 DI 시가총액 순위 API 실측(ⓐ~ⓔ · GET 최대 11회 · 데몬 정지 상태 · 산출물 cache/market-cap/) · --summary = KIS 0건 재출력
node --env-file=.env scripts/analysis/multprice-probe.mjs  # 후보 DI 2차 — 관심종목(멀티종목) 시세 API 실측(섹터 지도 KOSPI100 을 30개씩 · GET 4회 안팎 · 데몬 정지 상태 · 산출물 cache/multprice/) · --summary = KIS 0건
node --env-file=.env scripts/seed-board-dummy.mjs    # 통합 보드 화면 확인용 더미(드라이런만) — 정리 SQL은 STATUS.md

# 로그는 <STOCK_ROOT>/logs/ — daemon-<KST날짜>.log · GUI 배치 premarket|settle-day|kis-master|rollover-<KST날짜>.log(마스킹 · 같은 날 재실행은 뒤에 붙는다 · 후보 AQ) · 날짜 붙은 로그는 GUI 기동 시 30일 넘은 것을 지운다 · telegram.log 는 누적

# 릴리스 보완 — **로컬 SSOT 키 집합을 바꾼 배포 직후** 1회 (스펙 Z-2 잔여 위험 2)
#   state/strategies.json · state/settings.json 의 키가 늘어난 배포를 '장후 정산 이후 ·
#   다음 아침 브리핑 이전' 에 하면 그 하루는 창이 열린다 — 브리핑의 apply-plan §8.2 FK 가
#   계획이 참조하는 전략 키를 못 찾아 그날 계획이 통째로 exit 1 이다(당시 실례 = core-monthly-factor · EU 로 삭제).
#   브리핑 2단계(09:03 build-plan)·데몬 부팅이 각각 자가 치유하지만,
#   배포 직후 이걸 1회 돌리면 그 하루도 없앤다. 채울 것이 없으면 쓰지 않는 no-op 이다.
node scripts/seed-strategies.mjs
#   ⛔ 데몬·계획 편성(build-plan)이 도는 중이면 **exit 1 로 거부한다**(Z-3 W5).
#   CLI 의 read-modify-write 사이에 GUI·데몬이 쓰면 그 편집이 조용히 사라진다(lost update).
#   막히면 GUI 에서 STOP 한 뒤 다시 돌린다 — 죽은 pid 파일은 자동 무시된다.

# 회귀 테스트 (전부 오프라인 — 계정·네트워크 불필요 · 건수는 2026-09-30 실측)
node scripts/test-gate.mjs                # 1248건(2026-12-30 · GY · Linux 는 O-3 1건 ❌ 이 기준선 · ⚠️ 자정을 걸쳐 돌리면 장전 계획 게이트가 거짓 실패한다). 선행: npm --prefix gui run build:main
                                          #   Node 하한 22.13+/23.2+ (G-AT1 ⓓ 가 node:module.stripTypeScriptTypes 를 쓴다)
                                          #   (dueTrigger 케이스가 gui/dist/main/schedule.js를 읽는다)
                                          #   ⚠️ Linux(클라우드 컨테이너)에서는 O-3 "손자도 남지 않는다" 1건이 항상 ❌ — 환경 차이(아래 CLAUDE.md 함정) · 그 1건만이면 기준선이다
node scripts/test-supabase-mirror.mjs     # 653건(2026-11-02 · G-DI10) (약 17초 — selftest 자식 프로세스 3회 포함)
                                          #   [v12] signals 매핑 + [T-3 S2] 채점 순수 함수를 포함한다
node scripts/test-operating-rules.mjs     # 28건. 선행 없음 — 운영규칙 파라미터 전개(⑤ 8전략 포함)
node scripts/test-env-config.mjs          # 113건(2026-11-03 · G-DL1·2·4 추가). 선행: npm --prefix gui run build:main
                                          #   (QR payload 케이스가 gui/dist/main/qrOnboarding.js를 읽는다)
node scripts/test-glossary.mjs            # 14건. 선행 없음 — shared/glossary.json을 직접 읽는다
node scripts/test-account-lock.mjs        # 36건. 선행 없음 — 잠금 디렉터리를 주입해 tmpdir을 안 건드린다
node scripts/test-track-record.mjs        # 75건. 선행: npm --prefix frontend install
                                          #   (esbuild로 .ts를 메모리에서 import — 빌드 산출물이 안 남는다)
node scripts/test-pnl-calendar.mjs        # 43건(후보 CI·CK · 웹·GUI 두 사본 값 단언 + 조회 필터). 선행: npm --prefix frontend install ·
                                          #   npm --prefix gui run build:main (gui/dist/main/pnlCalendar.js 의 필터를 fetch 스텁으로 잰다)
                                          #   `--only CI4` 로 ID 별 실행 — test-gate 의 G-CI* 가 이 형태로 부른다
node scripts/test-sector-heatmap.mjs      # 7건(후보 DH · G-DH10~14 · GUI 섹터 탭 값·소스 단언). 선행: npm --prefix frontend install (esbuild)
                                          #   `--only DH11` 로 ID 별 실행(test-gate 가 이 형태로 부른다)
node scripts/test-sector-heatmap-parity.mjs  # 6건(후보 DI · G-DI14·DI8·DI18 — 웹·GUI 두 사본 동치 + 시점 라벨). 선행: npm --prefix frontend install
                                          #   `--only DI14` 로 ID 별 실행(test-gate 가 이 형태로 부른다)
node scripts/test-candle-geometry.mjs     # 78건(39케이스 × 2사본). 선행: npm --prefix frontend install
                                          #   (frontend/gui 두 트리의 candleGeometry 사본을 같은 케이스로 잠근다)
node scripts/test-candles-ipc.mjs         # 42건. 선행: npm --prefix gui run build:main
                                          #   (gui/dist/main/candles.js 에서 readCandles 를 꺼내 path traversal 검증)
node scripts/test-signal-radar.mjs        # 28건. 선행: npm --prefix frontend install
                                          #   (신호 레이더 집계 — 모르는 값을 0으로 접지 않는지)
node scripts/test-command-queue.mjs       # 48건(⚠️ 2026-10-21 현재 4건 실패 — 데몬 진입 조건문 모양이 바뀌어 소스 grep 단언이 낡았다 · CV 이전 HEAD 에서도 동일 · 동작은 유지). 선행 없음 — 명령 큐 claim-then-execute 원자성 · STOP/START
node scripts/test-eodexit-settle.mjs      # 12건. 선행 없음 — eodExit 판정 + settle-day 실현손익 재작성
node scripts/test-cashfield.mjs           # 8건. 선행 없음 — 주문가능현금의 "조용한 0" 회귀(fetch 스텁)
node scripts/test-sell-message.mjs        # 5건. 선행 없음 — 매도 알림 문구
```

---

## 면책

본 문서는 개발·운영 명령 모음이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
