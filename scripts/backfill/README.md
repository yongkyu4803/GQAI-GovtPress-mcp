# 백필 도구

2025년 보도자료 백필에 쓴 스크립트입니다. 운영 수집기(`~/.claude/skills/govt-press-releases`)와
별개이며, **과거 구간을 다시 받아 채울 때** 씁니다. 계획과 결과는 [../../BACKFILL.md](../../BACKFILL.md).

| 파일 | 하는 일 |
|---|---|
| `bf2.py` | 기관 게시판에서 지정 기간을 수집한다. 페이지 번호에 대한 날짜 단조성을 이용해 대상 구간을 이진 탐색으로 찾으므로 달마다 손볼 값이 없다. |
| `push.py` | 수집분을 `govt_press_releases` 에 적재한다. id 를 `md5(source_url)` 기반 결정적 값으로 만들어 재실행이 중복을 만들지 않는다. |
| `dedup_sim.py` | 적재 전에 통합 뷰의 ±1일 dedup 규칙을 그대로 적용해 병합 영향을 미리 계산한다. |
| `verify.py` | 적재된 행의 `source_url` 을 실제로 열어 제목이 일치하는지 표본 검증한다. |

```bash
python3 bf2.py 2025-03-01 2025-03-31              # 12기관 수집 → bf_2025-03.json
python3 bf2.py 2025-03-01 2025-03-31 fss-board    # 금감원은 게시판이 API 보다 완전하다
python3 bf2.py 2025-03-01 2025-03-25 kkr-molit    # 국토부 2025-08-25 이전은 korea.kr 로만
python3 dedup_sim.py                              # 병합 영향 예측
python3 push.py bf_2025-03.json --dry             # 적재 대상 확인
python3 push.py bf_2025-03.json --skip-existing   # 이미 있는 자료 제외 (게시판 고유번호 기준)
```

`--skip-existing` 은 URL 에서 게시판 고유번호(`nttSn`, `list_no`, `nttSeqNo` …)를 뽑아 대조합니다.
운영 수집기는 같은 글을 조회 파라미터가 더 붙은 URL 로 저장하고 있어(공정위·복지부는 문자열
일치가 0건) 제목·날짜로 맞추면 있는 자료를 결손으로 오인합니다. 고유번호를 못 뽑는 행
(korea.kr 링크 등)만 제목+날짜(±1일)로 보조 판정합니다.

`push.py` 는 같은 디렉터리의 `.svc` 파일에서 Supabase service_role 키를 읽습니다.
**이 파일은 저장소에 두지 마세요** (`.gitignore` 에 등록돼 있습니다).

## 소스별 주의

- **금감원 openAPI** — 하루 30회 제한. 초과하면 오류가 아니라 빈 목록을 돌려주므로
  `FssQuota` 예외로 드러나게 해 뒀습니다. 백필에는 게시판(`fss-board`)을 쓰세요.
- **국토부** — 307 자기참조 리다이렉트. 쿠키 선확보 + Referer 필요. 게시판 보존 한계는
  2025-08-26 이며 그 이전은 korea.kr(`kkr-molit`)로만 받을 수 있습니다.
- **소비자원** — SSL 인증서 체인이 불완전해 검증을 완화합니다.
- **과기부** — 목록을 인라인 JS 로 그리므로 전용 파서를 씁니다.
