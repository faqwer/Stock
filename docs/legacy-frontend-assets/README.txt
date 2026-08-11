폐기된 frontend/ 자산 백업 — 단계 2 S2 (2026-08-11)
===================================================

이 디렉터리는 `frontend/src/` 전면 재작성(WORK-2026-08-11-mobile-web-viewer.md §6)
직전에 **이관 대상 값 2건**을 텍스트로 떠 둔 것이다. 코드 백업이 아니다.
코드는 git 히스토리에 남아 있다 (S2 직전 커밋: d728102).

파일
----

1. 3themes.css.txt
   구 `frontend/src/index.css` **전문**을 원문 그대로 복사한 것.
   (`:root` 라이트 · `[data-theme='dark']` · `[data-theme='excel']` 세 블록 +
   `color-scheme`·`font-feature-settings`·`html`/`body`·`::-webkit-scrollbar`·
   `:focus-visible` 등 팔레트 동작에 필요한 부수 규칙 전부 포함.)

   S3 이관 규칙 (§6.1.2):
   - CSS 변수 **값과 이름**을 짝으로 그대로 옮긴다.
   - `data-theme` 속성 전환 방식(`<html data-theme="...">`)을 유지한다.
   - `--chart-*`는 이관하지 않는다 (CandleChart 폐기로 소비자 없음).
   - `--rationale-*`·`--conflict-*`·`--fstop-*`는 designer 판단. 빼도 이 파일에 남는다.
   - 부수 규칙(body·스크롤바 등)은 새로 작성하되 시각 결과가 원본과 같아야 한다.

2. disclaimer-text.txt
   웹이 자체 보유할 면책 문구 한 줄. 원본은 `scripts/settle-day.mjs`의
   스냅샷 `disclaimer` 필드다. **그 리터럴은 지금도 살아 있다** — 다만 웹이
   스냅샷을 더는 읽지 않으므로 웹 전용 상수를 따로 둬야 한다.

   S3 이관 규칙 (§6.1.1):
   - `frontend/src/lib/constants.ts`의 `DISCLAIMER_TEXT` 상수로 **원문 그대로** 옮긴다.
   - designer가 문구를 임의로 바꾸지 않는다 (운영규칙 9).
   - 웹 전용이다. `settle-day.mjs`·SystemDesign·ARCHITECTURE·CLAUDE.md의 면책
     문구는 각자 자기 컨텍스트 문구를 유지하며 이 값과 무관하다.

삭제 조건
---------

**S3 완료 전에는 삭제 금지.**

S3에서 아래 두 가지가 모두 끝난 뒤에만 이 디렉터리를 통째로 지운다:

  (1) 새 `frontend/src/index.css`에 3테마 팔레트가 이관되고,
      3테마 전환 화면이 원본과 시각적으로 동일함을 확인 (스크린샷 대조)
  (2) `frontend/src/lib/constants.ts`의 `DISCLAIMER_TEXT`가 위 문구와 일치

삭제 절차:
  git rm -r docs/legacy-frontend-assets/

지운 뒤에도 값이 필요하면 이 커밋에서 되살릴 수 있다.
