# 정부 보도자료 MCP 서버 — 구축 계획

작성일: 2026-08-21 / 개정: 2026-08-21 (통합 방침 + 요약 제외 반영) / 상태: 계획 (코드 미착수)

> **개정 요약**: 초안에서는 신 테이블(`govt_press_releases`)만 쓰기로 했으나, 조사 결과 레거시
> 테이블을 합치면 이력이 **5.5개월 늘고 실질적 날짜 공백이 없어져** 통합으로 방침을 변경했습니다.
> 통합은 일회성 백필이 아니라 **라이브 VIEW**로 갑니다 (§2-2 근거).
>
> **요약 제외 (PRD v1.1 반영)**: 저장된 `summary` 필드를 제품에서 노출하지 않습니다.
> 제품은 **제목 수준의 색인**이며 내용은 원문 URL로 안내합니다. 영향 범위는 §1-7, §3-1, §4, §7.
> 근거와 트레이드오프는 [PRD.md §13](./PRD.md) 참조.

---

## 1. 데이터 소스 조사 결과

Supabase 프로젝트: `20250320-exnews-supabase` (`rxwztfdnragffxbmlscf`, ap-northeast-2)
API URL: `https://rxwztfdnragffxbmlscf.supabase.co`

보도자료 데이터는 **두 세대의 파이프라인**에 나뉘어 있습니다. 둘 다 씁니다.

### 1-1. 신 파이프라인 — `public.govt_press_releases`

| 컬럼 | 타입 | 비고 |
|---|---|---|
| `id` | text (PK) | `{agency}-{yyyymmddHHMMSS}-{hash12}` 예: `fss-20260819150000-cc21ca8989e3` |
| `agency_code` | text | 12종 |
| `agency_name` | text | 한글 기관명 (비정규화 저장) |
| `title` | text NOT NULL | |
| `content` | text | **전 행 NULL — 본문 없음** |
| `summary` | text | 2,017 / 4,656건 (43%) — **제품 미노출** (PRD §13) |
| `published_at` | timestamptz NOT NULL | **KST 자정을 UTC 15:00으로 저장** |
| `source_url` | text NOT NULL | |
| `collected_at`, `created_at`, `updated_at` | timestamptz | |
| `data_source` | text | `api` / `rss` / `html` |

- 4,656행, 2026-04-19 ~ 2026-08-19, 생성기 `codex-govt-press-releases-gpt56`
- **상태: 정상.** 8/5~8/19 전 구간 12/12 기관 수집 성공, 회당 108~139건
- 인덱스: `published_at DESC`, `(agency_code, published_at DESC)`, `collected_at DESC`, `data_source`, `gin(to_tsvector('simple', title))`

### 1-2. 구 파이프라인 — `public.press_releases`

| 컬럼 | 타입 | 비고 |
|---|---|---|
| `id` | bigint (PK) | |
| `collection_id` | varchar | `collections.collection_id` 참조 |
| `agency_code` | varchar | **신 테이블과 코드 체계 완전 일치** |
| `title`, `link` | varchar | `link` = 원문 URL |
| `release_date` | date | **이미 KST 날짜** (변환 불필요) |
| `department` | varchar | **담당부서 — 신 테이블엔 없는 필드** |
| `summary` | text | 3,444 / 6,171건 — **제품 미노출** (PRD §13) |
| `metadata` | jsonb | |
| `char_count`, `has_summary`, `link_hash` | | |
| `search_vector` | tsvector | |

- 6,171행, 2025-11-11 ~ 2026-07-02
- **상태: 고장.** 2026-07-02 01:31 UTC 마지막 성공 이후 오늘까지 **5,457회 연속 실패**
- 원인: RSS 엔드포인트 붕괴 (§1-5)
- 부속: `collections`(1,967, 실행 메타데이터만 — 항목 스냅샷 없음), `gov_release_logs`(6,201, 실행 로그)

### 1-3. 스냅샷 테이블 (신 파이프라인)

| 테이블 | 행수 | 역할 |
|---|---|---|
| `govt_press_release_collections` | 830 | 수집 실행 1건 = 스냅샷. `target_date`, `query`/`statistics`/`snapshot`(jsonb) |
| `govt_press_release_collection_items` | 158,273 | 스냅샷 ↔ 보도자료 매핑 |
| `govt_press_release_collection_agencies` | 9,890 | 스냅샷별 기관 성공/실패·건수·에러 |

각 스냅샷 = "최근 7일 × 기관당 최대 20건" (110~130건). 일별 브리핑 재현 및 **수집 신뢰도 진단**에 사용.

### 1-4. 쓰지 않을 테이블

`govt_agencies`(0행 — 비어있음, 기관 메타는 코드 상수로), `agencies`, `agency_collection_results`,
`collection_errors`, `government_news_article`, `government_notice`, `government_pinned_post` — 전부 0행.

### 1-5. 구 파이프라인이 멈춘 이유 (기록)

깨끗한 은퇴가 아니라 **조용한 고장**입니다. 스케줄러는 지금도 30분마다 돌고 있습니다.

- 12개 중 3개(fsc/fss/moef 계열)만 살아남아 27건 수집 → 가드레일에 걸려 전체 실패 처리
  - `"Required agency has zero items: ftc, kca, msit, molit, motie, mois, mohw, mss, mcst"`
  - `"Total items 27 is below minimum 100"`
- **all-or-nothing 설계**라 실패 시 한 줄도 저장 안 함 → 7/2에 칼같이 끊긴 모양

| 기관 | 증상 |
|---|---|
| ftc, molit, motie, mohw, msit, mois, mss, mcst | `korea.kr/rss/dept_*.xml` → **전부 HTTP 404** (통합 폴백 경로 사망) |
| ftc | 자체 피드 `ftc.go.kr/www/rss/ftcnews.xml` → 404 |
| mois, mss | 자체 피드가 RSS 대신 **HTML 반환** (경로 개편 추정) |
| kca | `fetch failed` (네트워크/TLS) |
| mcst | 피드는 정상, "7일 범위 내 항목 없음" |

> 스케줄러 복구는 **이 프로젝트 범위 밖**(사용자가 별도 진행). 다만 복구되면 두 테이블이
> **동시에 살아있게 되므로**, 통합을 일회성 백필이 아닌 라이브 뷰로 설계합니다.

### 1-6. 통합 결과

**중복 제거 키: `(agency_code, 정규화 제목)` + 날짜 ±1일 허용**

| | 신 테이블만 | **통합** |
|---|---|---|
| 기간 | 2026-04-19 ~ 08-19 | **2025-11-11 ~ 2026-08-20** |
| 건수 | 4,656 | **8,295** (+3,639, 1.8배) |
| 커버 일수 | 118 / 123일 | **269 / 283일** |
| 기관 | 12 | 12 |

빠진 14일 = **토요일 13일 + 2026-02-16(설 연휴)**. 실질 공백 없음.

**기관별 시작일 — 12개 전부 갖춰지는 건 2025-12-19부터**

| 시작 | 기관 |
|---|---|
| 2025-11-11 ~ 13 | kca, ftc, fsc, fss |
| 2025-12-09 ~ 12 | molit, msit, mois, motie, mohw |
| 2025-12-15 ~ 19 | mcst, mss, moef |

**기관별 통합 누적**: msit 1,110 / mois 1,026 / mohw 1,015 / motie 807 / molit 762 / mcst 738 /
fsc 729 / fss 702 / mss 568 / moef 556 / ftc 411 / kca 140

**dedup 키를 이렇게 정한 근거** (겹치는 기간 4/21~7/2 실측)

| 방식 | 결과 |
|---|---|
| URL 완전일치 | 1,207건만 매칭 — http/https·쿼리 파라미터 차이로 놓침 |
| 기관+제목, 날짜 무시 | 과다 병합 — 7·14·35일 간격 쌍이 존재 (주간 반복 발표물을 잘못 합침) |
| **기관+제목, 날짜 ±1일** ✅ | same-day 1,286 + ±1일 213쌍을 정확히 병합, 주간물은 보존 |

날짜가 ±1일 어긋나는 213쌍은 두 수집기의 발행일 판정 차이입니다. 엄격한 날짜 키를 쓰면
이 269건이 중복으로 남습니다.

### 1-7. ⚠️ 반드시 알고 가야 할 함정

1. **`published_at` 타임존** — 4,636/4,656건이 UTC `15:00:00` = **KST 날짜의 자정**. 시각이 아니라 날짜입니다.
   UTC로 그냥 자르면 **하루 밀립니다**. 반면 구 테이블 `release_date`는 **이미 KST date** → 변환하면 안 됩니다.
   두 테이블의 날짜 처리 규칙이 다르다는 점이 통합의 최대 함정.
2. **내용 없음** — 양쪽 다 본문 미보유이고, 저장된 요약은 **제품 범위에서 제외**했습니다.
   따라서 제공 가능한 것은 제목 + 기관 + 발행일 + 원문 URL 뿐입니다.
   → **검색이 제목만 대상**이 되므로 재현율이 낮아집니다. 응답에 이 제한을 반드시 고지해야 합니다.
   (참고: 원본 요약 보유율은 신 43% / 구 56%이고 `moef`·`kca`는 0% — 기관 편차가 커서 제외했습니다)
3. **주말 발행은 희소** — 토요일 하루 평균 1.8건, 일요일 8.4건 (평일 31~44건). 0건이라도 수집 누락이 아닙니다.
4. **2026-04에 인위적 발행량 점프** — 정부가 늘린 게 아니라 수집기가 바뀐 것.

   | 구간 | 하루 평균 |
   |---|---|
   | 2025-12 ~ 2026-03 (구 단독) | 24~30건 |
   | 2026-04 이후 (신 가세) | **50~58건** |

   `press_stats`가 이걸 모르면 "4월부터 정부 발표량 2배 급증"이라는 완전한 오독을 내놓습니다.
5. **한글 검색** — `to_tsvector('simple')`은 공백 토큰화라 "금융"으로 "금융위원회는"을 못 찾음.
   `pg_trgm` 미설치. 통합 후에도 8,295행이라 `ILIKE`로 충분.
6. **`department`는 구 테이블에만** 존재 → 통합 뷰에서 nullable. 2026-07 이전 건에 한해 부서 필터 가능.
7. **기관 한글명은 구 테이블에 없음** → 코드 상수로 조인.

---

## 2. 아키텍처

```
MCP 클라이언트 (Claude Code / Desktop / ChatGPT)
        │  Streamable HTTP
        ▼
Vercel Function (Fluid Compute, Node.js 24, icn1)
  Next.js App Router — app/[transport]/route.ts
  └ mcp-handler (구 @vercel/mcp-adapter) + zod
        │  supabase-js, anon key, read-only
        ▼
Supabase Postgres
  └ VIEW  press_releases_unified   ← MCP는 이것만 읽음
       ├ govt_press_releases  (신, 정상 가동)
       └ press_releases       (구, 고장 — 복구 시 자동 반영)
```

### 2-1. 스택

- Next.js (App Router) + TypeScript
- `mcp-handler`, `@modelcontextprotocol/sdk`, `zod`, `@supabase/supabase-js`
- 설정은 `vercel.ts` (`@vercel/config`), `regions: ['icn1']` (Supabase와 동일 리전)

### 2-2. 통합을 VIEW로 하는 이유

| 방식 | 판단 |
|---|---|
| 일회성 ETL 백필 | ❌ 스케줄러 복구 시 낡음. 구 테이블이 다시 살아나면 이중 관리 |
| **VIEW (라이브 UNION + dedup)** | ✅ 어느 쪽이 돌든 자동 반영. 8,295행 규모라 성능 무관 |
| MATERIALIZED VIEW | 5만 행 넘으면 그때 전환 (연 15,000행 증가 → 약 3년 후) |

### 2-3. 그 외 결정

- `mcp-handler` **stateless HTTP 모드** → **Redis 불필요** (SSE 모드는 Upstash 필수인데 조회 전용에 세션 상태가 없음)
- Edge 런타임 안 씀. Fluid Compute(기본 Node.js)가 동일 리전·동일 가격에 호환성 우위
- **anon 키 사용.** 4개 테이블 모두 `anon`/`authenticated` 에 `SELECT USING (true)` 정책 존재
  → RLS가 read-only를 보장하므로 **service_role 키를 Vercel에 둘 이유 없음**

---

## 3. VIEW 설계 — `press_releases_unified`

### 3-1. 출력 컬럼

| 컬럼 | 산출 |
|---|---|
| `id` | 신: `id` 그대로 / 구: `'legacy-' \|\| id` |
| `agency_code` | 공통 |
| `agency_name` | 신: 컬럼 / 구: 코드 상수 조인 |
| `title` | 공통 |
| `published_on` | **date, KST 기준.** 신: `(published_at at time zone 'Asia/Seoul')::date` / 구: `release_date` 그대로 |
| `source_url` | 신: `source_url` / 구: `link` |
| `department` | 신: NULL / 구: `department` |
| `data_source` | 신: `api\|rss\|html` / 구: `'legacy'` |
| `pipeline` | `'current'` / `'legacy'` — 통계 툴의 체계 변경 감지용 |

> `summary`는 **의도적으로 뷰에서 제외**합니다. 데이터 레이어에서 차단해 두면 앱이 실수로
> 노출할 수 없습니다. 재도입 시에는 뷰에 컬럼 한 줄을 추가하면 됩니다 (PRD §13 재검토 조건).

### 3-2. dedup 로직 (gaps-and-islands)

```
title_key = regexp_replace(lower(title), '[^0-9a-z가-힣]', '', 'g')

1) 두 테이블을 UNION ALL, 각 행에 pri (신=1, 구=2) 부여
2) (agency_code, title_key) 로 파티션, published_on 오름차순 정렬
3) 직전 행과 날짜 간격 > 1일이면 새 island 시작
4) island 당 1행만 선택 — pri 오름차순 (신 파이프라인 우선)
5) 단, department 는 같은 island의 구 파이프라인 행에서 보강(coalesce)
```

- 4)에서 신 파이프라인을 우선하는 이유: `agency_name`·`data_source`를 갖고 있고 현재 가동 중
- 5)로 신 행을 대표로 쓰면서도 구 행에만 있는 `department`를 잃지 않음

### 3-3. ⚠️ COLLATE "C" — 제거 금지

`title_key` 는 반드시 `COLLATE "C"` 로 선언해야 합니다.

데이터베이스 collation 이 `en_US.UTF-8` 이라 한글 문자열 비교(strcoll)가 극도로 느립니다.
dedup 윈도우 함수가 `(agency_code, title_key)` 로 파티션·정렬하는데, 이 지정이 없으면
10,827행 정렬에 8초 이상이 걸려 **PostgREST 의 3초 statement timeout 에 걸립니다.**

| | 조회 시간 |
|---|---|
| collation 미지정 | **10,281 ms** (timeout) |
| `COLLATE "C"` | **199 ms** |

`title_key` 는 영숫자·한글만 남긴 정규화 키로 동등 비교와 그룹핑에만 쓰이므로 언어적 정렬
순서가 불필요합니다. 바이트 비교로 바꿔도 결과는 동일합니다 (통합 8,295건 / 중복 잔존 0건 동일 확인).

### 3-4. 집계 RPC

PostgREST 로는 `GROUP BY` 와 `generate_series` 를 표현할 수 없어 함수 3개를 함께 둡니다.
모두 `SECURITY INVOKER`(기본)라 호출자(anon)의 RLS 가 그대로 적용됩니다.

| 함수 | 용도 |
|---|---|
| `press_stats(from, to, group_by, agencies)` | 발행량 집계. pipeline 별로 나눠 반환해 체계 변경 식별 |
| `press_missing_days(from, to)` | 미수집일 산출 |
| `press_agency_summary()` | 기관별 누적/시작일/최신일 — 기관당 개별 쿼리 12회를 1회로 |

### 3-3. 인덱스

VIEW는 인덱스가 안 잡히므로 **하위 테이블 인덱스에 의존**합니다. 기존 인덱스로 충분하나,
구 테이블에 `release_date` 인덱스가 없으면 추가 검토 (§5 결정 A와 함께 판단).

---

## 4. MCP 툴 설계

이름은 `press_*` 프리픽스로 통일 (기존 `bills_*` 관례와 일치).

| 툴 | 입력 | 설명 |
|---|---|---|
| `press_search` | `query`, `agencies[]`, `from`/`to`(KST date), `department`, `limit`(기본 20, 최대 100), `offset` | **제목** 부분일치. 최신순. 제목 한정임을 응답에 고지. **주력** |
| `press_latest` | `agencies[]`, `days`(기본 1), `limit_per_agency` | 최근 N일 신규. 응답에 **최신 수집일 + 정체 경고** 필수 |
| `press_get` | `id` 또는 `source_url` | 단건 메타데이터 + 원문 URL 해석. 내용 미제공을 명시 |
| `press_daily_briefing` | `date`(KST, 기본 어제), `agencies[]` | 특정 날짜 발행분을 기관별로 묶음 |
| `press_list_agencies` | — | 12개 기관 코드/한글명/누적 건수/**수집 시작일**/최신 발행일 |
| `press_stats` | `from`/`to`, `group_by`(agency\|day\|week\|month) | 기간별·기관별 발행량. **§4-2 경고 필수** |
| `press_coverage` | `from`/`to` | 수집 누락일·기관별 실패 이력 (`collection_agencies`, `gov_release_logs`) |

> `press_coverage`는 초안에서 선택이었으나 **필수로 승격**했습니다. 구 파이프라인이 7주간 조용히
> 고장난 전례가 있으므로, 이런 종류의 침묵을 MCP가 스스로 드러내야 합니다.

선택(여유 시): `press_collection_get` — 특정 스냅샷 원본 목록, 리포트 재현용

### 4-1. 응답 설계 원칙

- 레코드는 고정 필드만 반환합니다: `agency_name, title, published_on, source_url` (+ 조건부 `department`).
  목록에서는 `id` 를 생략하고 `press_get` 에서만 노출합니다 — `source_url` 로 대체 가능해 20건당 약 300토큰이 절약됩니다.
  절단 로직이 불필요하며 **20건 기준 3,600자 ≈ 1,600~2,200토큰** (실측).
- 날짜는 **KST `YYYY-MM-DD` 문자열**로 반환. UTC 타임스탬프 원본 노출 금지 (모델이 하루 밀려 해석).
- 매 응답 하단 고지: `"수집 범위: 2025-11-11~ (12개 기관 완비는 2025-12-19~) / 제목 색인만 제공, 내용은 source_url 참조"`
- 검색 응답에는 **검색 대상이 제목뿐임**을 함께 고지 (내용 기반 검색으로 오인 방지)
- 결과 0건일 때 사유 구분: 기간 밖 / 해당 기관 수집 시작 전 / 키워드 불일치
- 서버 `instructions`에 §1-7 함정 전체를 명시 → 클라이언트 모델의 오해 차단

### 4-2. `press_stats` 특별 취급

2026-04-21(신 파이프라인 가동일)을 걸치는 구간을 조회하면 응답에 반드시 포함:

```
⚠️ 2026-04-21에 수집 체계가 변경되었습니다. 이 날짜 전후의 발행량 증가(하루 25건 → 55건)는
   정부 발표량 변화가 아니라 수집 범위 확대에 따른 것입니다. 시계열 비교 시 주의하세요.
```

`pipeline` 컬럼별 건수를 함께 반환해 판단 근거를 제공합니다.

---

## 5. 단계별 실행 계획

### Phase 0 — 결정 확정 (§6)
B는 **통합으로 확정**. A·C만 확인 필요.

### Phase 1 — DB: 통합 VIEW 구축
1. `press_releases_unified` VIEW 마이그레이션 작성 (§3)
2. 검증 쿼리로 기대치 대조: **8,295건 / 2025-11-11~2026-08-20 / 269일 / 12기관**
3. 겹치는 기간(4/21~7/2) 샘플 30건 육안 확인 — 잘못된 병합·누락 점검
4. 주간 반복 발표물(7·14·35일 간격 제목)이 보존됐는지 확인
5. RLS: 하위 테이블 정책을 상속하므로 별도 정책 불필요. anon SELECT 동작만 확인

### Phase 2 — 레포 & 스캐폴딩
1. 사용자가 GitHub 레포 제공 → clone (또는 로컬 init 후 remote 연결)
2. Next.js App Router + TypeScript 스캐폴딩 (`--yes`, Tailwind 불필요)
3. `mcp-handler @modelcontextprotocol/sdk zod @supabase/supabase-js` 설치
4. `vercel.ts` — `regions: ['icn1']`, `maxDuration` 60s
5. `.env.local` / `.env.example` — `SUPABASE_URL`, `SUPABASE_ANON_KEY`, (선택) `MCP_AUTH_TOKEN`

### Phase 3 — 데이터 액세스 레이어
1. `lib/supabase.ts` — anon 클라이언트 (모듈 스코프 재사용, Fluid Compute가 인스턴스 재사용)
2. `lib/agencies.ts` — 12개 기관 코드↔한글명↔**수집 시작일** 상수
3. `lib/time.ts` — KST 날짜 유틸. **뷰가 이미 KST date를 내주므로 앱 레이어는 단순해짐**
4. `lib/queries.ts` — 툴 7개에 대응하는 쿼리 + 응답 정규화
5. `types.ts` — `generate_typescript_types`로 스키마 타입 생성

### Phase 4 — MCP 툴 구현
1. `app/[transport]/route.ts` — `createMcpHandler`, stateless HTTP
2. 툴 7개를 zod 스키마와 함께 등록. description에 사용 시점·주의사항 명시
3. 서버 `instructions` 작성 (타임존 / 본문없음 / 2026-04 체계변경 / 기관별 시작일)
4. `press_stats` 경고 로직, `press_latest` 정체 감지 로직
5. 에러 처리: Supabase 에러 원문 노출 금지, 사용자 친화 메시지 + 서버 로그
6. 로컬 검증: `npx @modelcontextprotocol/inspector` 로 7개 툴 전수 호출

### Phase 5 — Vercel 배포
1. `vercel link` → 프로젝트 연결
2. `vercel env add` 로 Production/Preview 환경변수 주입
3. `vercel --prod`, 엔드포인트 `https://<project>.vercel.app/mcp`
4. Fluid Compute·리전 `icn1` 확인
5. Inspector로 원격 엔드포인트 재검증

### Phase 6 — 등록 & 문서화
1. `claude mcp add --transport http govtpress https://<project>.vercel.app/mcp`
2. README — 툴 목록, **데이터 범위·기관별 시작일·2026-04 체계 변경**, 예시 쿼리
3. (선택) 스모크 테스트 또는 cron ping

---

## 6. 확인이 필요한 결정사항

**A. Supabase에 인덱스/확장을 추가할지?**
VIEW 생성은 통합 결정으로 확정되었고, 그 외 추가 여부만 남았습니다.
- (기본) **VIEW만 추가** — 검색은 앱 레벨 `ILIKE`. 8,295행에서 성능 문제 없음 ← 추천
- 대안: `pg_trgm` + GIN 인덱스, 구 테이블 `release_date` 인덱스 추가

**B. 레거시 통합** — ✅ **통합으로 확정** (2026-08-21). 라이브 VIEW 방식.

**C. MCP 엔드포인트 인증?**
- (기본) **공개** — 공개된 정부 보도자료, RLS가 읽기 전용 보장, 등록이 가장 간편
- 대안 1: `Authorization: Bearer <token>` 공유 시크릿
- 대안 2: Vercel OAuth (과함)

---

## 7. 리스크

| 리스크 | 영향 | 대응 |
|---|---|---|
| **두 테이블의 날짜 규칙 상이** | 통합 시 하루 밀림 | VIEW에서만 변환, 앱은 `published_on`(KST date)만 취급. 경계일 테스트 |
| **dedup 과다/과소 병합** | 중복 노출 또는 기사 소실 | ±1일 규칙 + 주간 반복물 보존 검증 (Phase 1-3,4) |
| **2026-04 체계 변경 오독** | "정부 발표 2배 급증" 환각 | `press_stats` 경고 + `pipeline` 컬럼 노출 |
| 내용 부재를 모델이 모름 | "내용 요약해줘"에 환각 | 서버 instructions + 응답 고지 + `press_get`이 URL 안내로 종료 |
| **검색 재현율 하락** | 제목에 없는 단어로 못 찾음 | 제목 한정임을 고지해 검색어 조정 유도. OQ-1(pg_trgm)로 오타 내성 보강 검토 |
| **상류 수집 조용한 중단** | 낡은 데이터를 조용히 제공 | 전례 있음(§1-5). `press_coverage` 필수화 + `press_latest` 정체 경고 |
| 구 스케줄러 복구 시 이중 유입 | 중복 급증 | VIEW가 라이브 dedup하므로 자동 흡수. 복구 후 건수 재검증 |
| 응답 토큰 폭증 | 컨텍스트 낭비 | limit 상한 100, 레코드 6필드 고정 |
| **한글 collation 성능** | 뷰 조회가 3초 timeout 초과 | `title_key` 에 `COLLATE "C"` 고정 (§3-3). 제거 시 즉시 재발 |
| 원본 제목의 HTML 엔티티 | `금융위&middot;산업통상부` 같은 노이즈 | DAL 경계에서 디코딩 (`lib/text.ts`) |
| 콜드 스타트 | 첫 호출 지연 | Fluid Compute + 모듈 스코프 클라이언트 재사용 |

---

## 8. 예상 규모

- SQL: VIEW 1개 (약 40줄)
- 코드: 약 700~900줄 (툴 7개 + DAL + 설정)
- 소요: Phase 1 1시간 / Phase 2~4 반나절 / Phase 5~6 1시간
- 비용: Vercel Hobby/Pro 무료 범위 내
