# 시작 인트로 — Cyber & Fintech (납품물)

홀로그램 지구본이 회전하며 나타나고, 데이터 입자(0·1)가 모여 우상향 차트 라인의 꼭짓점을 만든 뒤 선이 그려지고, 방패 윤곽과 도착점 파동으로 끝난다. 2.0초 · 1회 · 배경 투명.

| 파일 | 내용 |
|---|---|
| `intro-cyber.svg` | 일러스트 + 내장 `@keyframes` (29.7KB · 그룹 49개 · 단독으로 열면 재생) |
| `MOTION.md` | 동작 표 — 그룹별 기준점 · 시각(ms) · 이동 · 크기 · 회전 · 투명도 · 이징(cubic-bezier) · 테마 변수 |
| `keyframes.json` | 같은 표의 기계 판독본 |
| `intro-light.mp4` · `intro-dark.mp4` · `intro-excel.mp4` | 참고 영상 1280×720 · 60fps · 실제 속도(2.0초) |
| `storyboard.png` | 360px 세로 폰 폭 7컷(0·300·600·900·1200·1600·1850ms) × 3테마 |
| `preview.html` | 테마별 미리보기(`?theme=light|dark|excel` · 정적 서버로 연다) |
| `generate.mjs` | 생성기 — SVG·표·JSON 을 데이터 1벌에서 다시 만든다(`node generate.mjs .`) |

## 필수 조건 대응

1. **2.0초 이하 · 1회** — 모든 애니메이션 `2000ms linear both` · `infinite` 없음. 1800→2000ms 에 전체 페이드아웃.
2. **배경 투명** — 배경 도형 없음. 색은 `--intro-*` 변수(폴백 = 다크)로 받는다 → **SVG 를 인라인으로 넣어야** 앱 테마 변수가 닿는다(`<img>` 는 상속하지 않는다).
3. **비율 무관** — 정사각 viewBox + `width: min(78vmin, 460px)` 중앙 정렬. 입자 시작점도 viewBox 안이라 잘리지 않는다(360×740 실측 · `storyboard.png`).
4. **엑셀 평면** — 그라데이션·그림자·필터 0개. `--intro-glow: none`(네온 번짐 레이어 숨김) + `--intro-cap: butt` · `--intro-join: miter` 로 같은 장면이 평면으로 선다.
5. **상승·하락 색 회피** — 빨강 0. 파랑은 지구본(구조물)에만 · 방향을 가진 차트 라인은 에메랄드.
6. **이동·크기·회전·투명도만** — 블러·필터·모핑·`stroke-dashoffset` 없음. 지구본 자전은 경선 4개의 가로 크기(scaleX = |cos 위상|)로, 선 그리기는 직선 선분을 시작점 기준으로 확대해서 만든다.
7. **글자·로고·폰트 0** — "0·1" 은 도형(고리·막대)이다.

## 권리

이 폴더의 모든 파일은 이 세션에서 새로 그린 것이고 외부 이미지·폰트·라이브러리·스톡 소스를 하나도 쓰지 않았다(Chromium 은 영상 녹화에만 썼다). Anthropic 이용약관상 Claude 출력물에 대한 권리는 사용자에게 귀속되며, 상업적 사용과 수정을 제한하는 조건은 없다. 다만 **저작권 양도 계약서나 독점 이용 허락서를 발행하는 법적 주체 역할은 Claude 가 할 수 없다**. 또 AI 생성물은 관할에 따라 저작권 보호 자체가 제한될 수 있으니, 계약 문서가 꼭 필요하면 법률 검토를 받아야 한다.

## 앱 반영 (2026-10-27 — 로켓 인트로 대체)

웹·GUI 의 `Intro.tsx` 장면 JSX 와 `Intro.module.css` 두 벌은 **이 폴더의 생성기가 만든다** — 손으로 고치지 말고 `generate.mjs` 를 고친 뒤:

```
node design/intro-cyber/generate.mjs design/intro-cyber --app .
```

- 건너뛰기·입력 소비·세션 1회·앱 마운트 비지연 로직(`runIntro`)은 그대로다 — 바뀐 것은 장면뿐.
- 앱에서는 SVG 의 `#intro` 페이드 대신 오버레이 `.root` 의 `introFade`(1850→2000ms)가 같은 일을 한다.
- 색 토큰 `--intro-globe·hud·line·bit·glow·cap·join` 은 두 `index.css` 3테마 블록에 있다(이 폴더 `preview.html` 값과 같다).
- 게이트: `test-gate` 의 `G-AT3`.
- ✅ **실물 2026-10-27** — mini_pc GUI(`2f707e7` 빌드)를 새로 띄울 때 새 인트로 재생 확인(사용자 육안).
