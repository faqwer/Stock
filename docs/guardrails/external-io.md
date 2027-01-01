# 재발 방지 조항 — 외부 발신 — 텔레그램(AK) · 장전 LLM 뉴스 점검(M) · DART 공시 배제(K)

> 루트 `CLAUDE.md` 에서 옮긴 원문이다(2026-12-06 · 문구 무변경). 괄호 속 후보 ID 가 근거 스펙을 찾는 열쇠다(`docs/archive/` · `git log --grep`).
> 이 파일은 영역별 `CLAUDE.md`(`engine/`·`scripts/`·`gui/`·`frontend/`·`supabase/`)가 `@` 로 불러온다 — **조항을 고치면 여기 1곳만 고친다**(사본 금지).

- ⛔ **텔레그램 발송 경로에 토큰 갱신·만료 처리를 만들지 마라 (`AK`).** 봇 토큰은 **만료가
  없다** — 그것이 이 전환의 목적 전부다. 카카오 시절 `access_token` 6시간 + **갱신 주체가
  데몬**이라는 조합이 **"데몬이 죽으면 6시간 뒤 감시자도 벙어리"** 를 만들었다(정작 필요한
  순간에). `G-TG8` 이 잠근다. ⛔ **요청 URL 을 로그·예외·원격 로그에 싣지 마라** — 카카오는
  토큰이 헤더였지만 **텔레그램은 URL 경로에 있다**(`G-TG5`). ⛔ **`parse_mode` 를 켜지 마라**
  (본문의 `*`·`_`·`-` 가 400 을 만든다 · `G-TG4`). ⛔ **4096자 초과를 조용히 자르지 마라** —
  **앞을 남기고** `…(N자 잘림)` 을 본문에 적는다(첫 줄이 무엇/왜를 말한다 · ⛔ 분할 전송 금지).
  ⛔ **감시자 자격 push 를 부분 성공으로 만들지 마라** — URL·KEY 만 올라가면 `check_daemon_alive`
  가 stale 을 **claim 하고** 발송에 실패해 **그 사이클 경보가 영영 유실된다**(`0007:207-212` 의
  claim 되돌리기가 답이다 · `G-TG7`). ⛔ 그 거부 사유 문자열에 **"미설정"** 을 넣지 마라
  (`engine/mirror/index.mjs::initMirror` 의 `configureWatchdog` 결과 분기 이 원격 경고를 삼킨다 — 켰다고 믿는 사람이 침묵을 만난다).
  ⛔ **`r.code` 하나로 성공/실패/미설정 세 상태를 가르지 마라** — 미설정은 **stdout 마커**가
  알린다(`G-TG10`). 미설정 CLI 는 `exit 0` 이 **옳다**(`AJ` 승계 — 미설정은 실패가 아니고,
  ⛔ `isConfigured()` 를 기동 게이트로 승격시키지 마라. 알림 설정 하나가 그날 손절 감시를
  0으로 만드는 것이 더 나쁘다).
- ⛔ **장전 LLM 뉴스 점검(`M`)은 빼기만 한다 · M1-S(섀도)에 적용 경로를 넣지 마라** — enrich 파일은 2단계 완료 알림 1줄에만 닿는다(`premarket.mjs::readShadowEnrich` 1곳 · `build-plan`·`apply-plan`·`engine/` 판독 0 · `G-LX20`) · ⛔ 설정 플래그·환경변수로 적용을 켜는 길을 만들지 마라(M1-A 는 리뷰를 거친 커밋 · Q17) · ⛔ 옵트인은 PC 한 대 · 1단계 꼬리(`retryStage1` 밖 · `retryUntilMs` 안쪽 · `ENRICH_TAIL_MAX_MS`)에서만 부르고 실패·차단은 룰 그대로. ⛔ **API 종량 과금 호출 0 이 최상위 불변식이다** — 호출은 `claude auth status` 가 `claude.ai`+`firstParty`+`pro|max` 를 **양성**으로 보일 때만이고 미지·부재·판독 실패는 전부 `BILLING_GUARD`(⛔ 부정 판정으로 되돌리지 마라 · ⛔ 필드가 없다고 완화하지 마라 · ⛔ `--bare` 금지). ⛔ `llmChildEnv` 의 `ANTHROPIC_*`·`CLAUDE_CODE_USE_*`·`CLAUDE_CODE_OAUTH_*`·`AWS_*`·`GOOGLE_*` 접두사를 목록 리터럴로 좁히지 마라 · ⛔ init `apiKeySource !== 'none'` kill 을 지우지 마라 · ⛔ `--setting-sources local`+임시 cwd 를 빼지 마라. ⛔ `parseExclusion` 을 제공자별로 복사하지 마라 · ⛔ 응답을 계획에 spread 하지 마라(`Y-6`) · ⛔ `shell: true` 금지 · ⛔ 허용 도구를 `{WebSearch, WebFetch}` 밖으로 넓히지 마라(Read·Bash 가 들어오면 기사 속 지시문이 `.env` 를 읽는다). ⛔ 검색 수를 `searchCount` 로 판정·표시하지 마라 — 서버 집계라 CLI 검색은 늘 0 이다(원천은 `toolUseCounts.WebSearch` · `DF` · M C5) · `toolUseCounts.other` 1 은 `--json-schema` 의 `StructuredOutput`(C6).
- ⛔ **AI 고르기 기록(`HA` · `scripts/analysis/ai-pick.mjs`)을 계획·주문·알림 경로에 잇지 마라** — 판독은 그 파일의 `report` 하나뿐이고(`G-HA8`) 적용은 새 스펙과 리뷰를 거친 커밋으로만 연다 · ⛔ 60일·250일 밖에서 성적을 찍지 마라 · ⛔ KRX 가격을 AI 에게 보내지 마라(코드·이름·시장만 · `G-HA6`).
- ⛔ **DART 공시 배제(`K`)의 실패를 차단으로 바꾸지 마라 · 요청 URL 을 어디에도 싣지 마라.** 인증키 `crtfc_key` 가 **쿼리스트링**이다(`AK` 와 같은 결 · `G-K4`) — 예외는 `e.name` 만 본다. 키 미설정·키 문제·`020`·`800`·타임아웃·부분 판독(`TRUNCATED`)은 전부 **배제 생략 + `📑` 경고**이고 2단계 exit code·계획 생성 불변(⛔ 기동·1단계 게이트로 승격 금지 · ⛔ 부분 결과로 배제 금지). 판정은 2단계 `tryPlan` **맨 앞**(정원 미소비 · `CQ`) 1곳 `disclosureFlag` · ⛔ 1단계·`apply-plan`·`engine/` 에 넣지 마라 · ⛔ 페이지 병렬 조회 금지(분당 1,000회 → IP 1시간 차단).

## 루트 `CLAUDE.md` 에서 2027-01-01 에 옮긴 조항 (문구 무변경 · 링크 경로만 수정)

- **새 아웃바운드 `fetch` 에는 반드시 타임아웃을 단다** — `engine/httpTimeout.mjs` 의 `httpTimeoutMs()`. 메인 루프가 직렬이라 응답 없는 호출 하나가 **손절 감시·하트비트·원격 STOP 을 한꺼번에 멈춘다**(예외가 아니라 대기라 로그도 안 남는다). 주문(POST)만 예외 — 멱등성과 얽혀 별도 판단이 필요하다
