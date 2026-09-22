# 다이어그램

생성물이다 — **손으로 고치지 마라.** 원천은 `*.arch.json`(JSON-IR)이고 HTML 은 거기서 렌더된다.

| 파일 | 무엇 |
|---|---|
| `architecture.arch.json` | 원천. 노드·연결·경계·카드를 여기서 고친다 |
| `architecture.html` | 렌더 결과. 브라우저로 열면 라이트/다크 전환 · 가이드 뷰 3종 · 노드별 소스 경로가 보인다 |

## 다시 만들기

렌더러는 [Archify](https://github.com/tt-a1i/archify) 이고 **리포 의존성이 아니다** — 사용자 스킬
디렉터리(`~/.claude/skills/archify`)에 설치돼 있다. 없으면 `npx skills add tt-a1i/archify -g`.

```bash
cd ~/.claude/skills/archify
node bin/archify.mjs validate architecture <리포>/docs/diagrams/architecture.arch.json \
  --quality showcase --repo-root <리포> --json
node bin/archify.mjs deliver  architecture <리포>/docs/diagrams/architecture.arch.json \
  <리포>/docs/diagrams/architecture.html --quality showcase --repo-root <리포> --json
```

`deliver` 가 최종 수용 명령이다. **exit 0 이 아니면 성공이 아니다** — 9개 검사가 전부 통과하고
composition 오류·경고가 0이어야 한다. 실패하면 진단이 가리키는 노드·연결만 고치고 다시 돌린다.

## 알아둘 것

- **`meta.repository.revision` 은 렌더 시점의 커밋이다.** 노드의 `sources` 경로가 그 리비전에
  실재하는지 `--repo-root` 로 대조 검증된다 — 파일을 옮기면 다음 렌더가 거부한다.
- **뷰어 UI 는 영어다.** `meta.locale` 이 `en`·`zh-CN` 만 지원해서 한국어는 폴백된다.
  다이어그램 본문은 전부 한국어다.
- **`장전 브리핑 → KIS` 선은 일부러 뺐다.** 데몬의 상향 연결과 교차해 검증기가 막았고,
  같은 사실(선발이 KIS 예산 +120회/일을 쓰고 그래서 pid 락이 있다)을 런타임 카드가 갖는다.
