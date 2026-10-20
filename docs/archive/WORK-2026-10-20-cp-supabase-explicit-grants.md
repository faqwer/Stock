# 후보 CP — Supabase 테이블 권한 명시(GRANT) · 2026-10-30 자동 부여 종료 대비

> 상태: 완료 · 2026-10-20 · 사용자 지시("진행해줘") · 리뷰 차단 1건(G-CN11 최대 번호 단언) 수정 · 권고 2건 반영

## 1. 배경 (실측 아님 — Supabase 공지 메일 2026-10-20)

2026-10-30 부터 Supabase 는 **기존 프로젝트에서도** `public` 에 새로 만든 테이블에 Data API 권한
(`anon`·`authenticated`·`service_role` GRANT)을 자동 부여하지 않는다. 기존 테이블의 권한은 유지된다.
`supabase db reset`·새 프로젝트·프리뷰 브랜치처럼 **스키마를 다시 만드는 경로도 대상**이다.

리포 실측: 테이블을 만드는 파일은 `0000_bootstrap.sql` + 마이그레이션 8개(테이블 19개) · **테이블 GRANT 0건**
(있는 GRANT 는 전부 함수 `execute`). 즉 전부 자동 부여에 기대고 있다.

## 2. 영향

| 경로 | 결과 |
|---|---|
| 운영 중인 설치(이미 v32) | 무영향 — 권한 유지 |
| 10-30 이후 **새 Supabase 프로젝트**에 첫 설치 | 부트스트랩의 `schema_version` 판독이 `permission denied` → `ensureSchema` 실패 → **미러 비활성**(웹·하트비트·원격 STOP·감시자 0). 매매·손절은 무영향(미러는 매매의 전제가 아니다) |
| 앞으로 새 테이블을 만드는 마이그레이션 | 그 테이블만 API 에서 `permission denied` (기존 설치 포함) |
| 새 설치에서 0001~0032 중 하나가 실패 | `ensureSchema` 는 부분 적용을 ok 로 보고 미러를 켜지만 0033 이 안 닿아 전 테이블 42501 (예전엔 자동 부여로 동작). 매매 무관 · 이번 비범위 |

## 3. 결정

- **R1. 권한은 현행과 같게(동치) 명시한다.** 기존 설치가 실제로 가진 권한 = Supabase 기본 권한(세 역할 전부).
  API 가 쓰는 DML 4종(`select, insert, update, delete`)을 `anon, authenticated, service_role` 에 준다.
  접근 판정의 원천은 그대로 **RLS** 다(전 테이블 RLS on · anon 정책 0건 · `0001` 머리말). ⛔ 이 스펙에서
  anon 권한을 좁히지 않는다 — 좁히면 새 설치와 기존 설치의 동작이 갈라지고(RLS 거부 = 빈 결과 ↔ GRANT 거부 = 42501 오류)
  그것은 별도 판단이다. `truncate·references·trigger` 는 API 가 쓰지 않아 주지 않는다.
- **R2. 시퀀스.** `bigserial` 4개(`daemon_logs`·`orders`·`fills`·`daemon_commands`)의 INSERT 에 시퀀스 권한이 필요하다
  → 시퀀스 4개를 **명시**해 같은 세 역할에 `usage, select`. ⛔ `all sequences in schema public` — 실행자가 권한을 못 가진 시퀀스(확장 등)가 하나라도 있으면 0033 전체가 롤백돼 스키마 버전이 영구히 멈춘다(리뷰 권고).
- **R3. 새 마이그레이션 `0033_explicit_table_grants.sql`.** 기존 파일은 고치지 않는다(적용 끝난 설치에 영원히 안 닿는다).
  테이블별 GRANT 를 **명시 목록**으로 쓴다(⛔ `all tables in schema public` — 사용자가 따로 만든 테이블까지 연다).
  기존 설치에서는 no-op(이미 가진 권한) · 새 설치에서는 0001~0032 뒤에 순서대로 적용돼 권한이 채워진다.
  새 설치는 0001~0032 적용 중 API 로 테이블을 만지지 않는다(전부 `exec_sql` = 소유자 권한) → 0033 전 공백 무해.
- **R4. 부트스트랩.** `schema_version` 은 마이그레이션 루프 **전에** 읽힌다 → `0000_bootstrap.sql` 에 그 GRANT 를 직접 넣는다.
- **R5. 앞으로의 규약.** 새 테이블은 **같은 마이그레이션 파일에** R1 GRANT 를 둔다 · 새 serial/identity 도 시퀀스 GRANT.
- ⛔ `alter default privileges` 로 자동 부여를 되살리지 않는다 — Supabase 가 닫는 기본을 우리가 다시 열면
  다음 테이블이 판단 없이 열린다.
- 웹 최소 스키마 버전은 올리지 않는다(6 유지).

## 4. 게이트 (`G-CP1`)

ⓐ 마이그레이션·부트스트랩이 만드는 모든 `public` 테이블에, **같은 버전 이상** 파일의 R1 GRANT 문이 있다
ⓑ serial/identity 를 쓰는 파일마다 같은 버전 이상 파일에 시퀀스 GRANT 가 있다
ⓒ `alter default privileges`·`on all tables/sequences in schema` 0건 (주석 제외) · 테이블 정규식은 대소문자·`public.` 생략·따옴표 식별자를 받는다
역주입: 0033 에서 한 테이블 줄을 지우면 exit code 1.

## 5. 비범위

anon 권한 축소(별도 판단) · 함수 권한(기존 `revoke`/`grant execute` 그대로 — 이번 변경 대상이 테이블뿐).
