/** 제품 전역 상수. 수치는 PRD §5 및 PLAN §1-6 의 실측치와 일치해야 합니다. */

/** 통합 뷰 이름 (PLAN §3) */
export const VIEW = "press_releases_unified";

/**
 * 데이터 시작일 (KST).
 *
 * 원래 수집은 2025-11-11 에 시작했지만, 2026-08-26 백필로 2025-01-01 까지 소급했습니다.
 * (BACKFILL.md "Phase 2 실행 기록") 이 상수를 옛 값으로 되돌리면 백필분 조회가 막힙니다.
 */
export const DATA_START = "2025-01-01";

/** 12개 기관이 모두 갖춰지는 시점. 백필 후에는 사실상 첫 주부터입니다. */
export const ALL_AGENCIES_FROM = "2025-01-03";

/**
 * 게시판 대조로 결손을 메운 구간의 끝 (2026-08-26 작업).
 *
 * 이 날까지는 12개 기관 게시판을 전수 대조해 빠진 자료를 채웠습니다. 이후는 일 단위
 * 수집분만 있고, 그 수집에는 누락이 섞입니다 — 메우기 전 실측으로 월 3~5% 였습니다.
 */
export const BACKFILL_END = "2026-08-25";

/**
 * 신 파이프라인 가동일. 이 날을 기점으로 하루 평균 수집량이 25건 → 55건으로 뜁니다.
 * 정부 발표량 변화가 아니라 수집 범위 확대입니다. (PRD P4)
 */
export const REGIME_CHANGE = "2026-04-21";

/**
 * 담당부서(department)를 담고 있던 구 파이프라인이 멈춘 날.
 * 이 날 이후 자료에는 부서 정보가 없습니다. (PLAN §1-5)
 */
export const DEPARTMENT_CUTOFF = "2026-07-02";

/**
 * press_latest 가 한 번에 실어 보낼 최대 건수.
 *
 * 기관당 상한(최대 50)만으로는 12기관 × 50 = 600건까지 나와 press_search 의 limit 100 을
 * 우회합니다. 실측으로 501건이 약 35,000토큰이었습니다 — 클라이언트 컨텍스트를 통째로
 * 잡아먹으므로 전체 건수에도 상한을 둡니다. (PLAN §7 "응답 토큰 폭증")
 */
export const MAX_LATEST_TOTAL = 200;

/** 수집 정체를 경고로 승격하는 임계일수 (PRD AC-2.2) */
export const STALE_THRESHOLD_DAYS = 3;

/** 목록성 응답 하단에 항상 붙는 고지 (PRD AC-1.6 / §5-3) */
export const SCOPE_NOTICE =
  `수집 범위: ${DATA_START}~ (${BACKFILL_END} 까지 기관 게시판 대조 완료). ` +
  `제목 색인만 제공하며 본문·요약은 포함하지 않습니다 — 내용은 source_url 원문을 확인하세요.`;

/** 검색 응답 전용 고지 (내용 기반 검색으로 오인 방지) */
export const SEARCH_NOTICE =
  `검색 대상은 제목뿐입니다. 제목에 없는 단어로는 찾을 수 없으므로, ` +
  `결과가 없으면 더 일반적인 키워드로 다시 시도하세요.`;

/** 수집 체계 변경 경고 (PRD AC-6.1) */
export const REGIME_WARNING =
  `[주의] ${REGIME_CHANGE}에 수집 체계가 변경되었습니다. 2026-04 와 2026-06 은 평일 하루 ` +
  `60~69건으로 다른 달(27~41건)보다 크게 높은데, 정부 발표량이 아니라 신·구 파이프라인 중복 ` +
  `수집과 korea.kr 유입에 따른 것입니다. 이 구간을 걸친 시계열 비교는 유효하지 않습니다.`;

/** 기관 비교 부적절 경고 (PRD AC-6.3) */
export const PRE_FULL_COVERAGE_WARNING =
  `[주의] ${ALL_AGENCIES_FROM} 이전 구간이 포함되어 있습니다. 당시에는 12개 기관 중 일부만 ` +
  `수집 중이었으므로 기관 간 발행량 비교는 부적절합니다.`;

/** 백필 구간과 일 단위 수집 구간을 함께 조회할 때의 고지 */
export const BACKFILL_BOUNDARY_WARNING =
  `[주의] ${BACKFILL_END} 까지는 기관 게시판과 전수 대조해 결손을 메운 구간이고, 이후는 ` +
  `일 단위 수집분입니다. 일 단위 수집에는 누락이 섞이므로(메우기 전 실측 월 3~5%) ` +
  `이 경계를 걸친 발행 건수 비교에는 수집 방식 차이가 함께 들어갑니다.`;

/** department 필터 사용 시 고지 (PRD AC-1.4) */
export const DEPARTMENT_NOTICE =
  `[주의] 담당부서(department)는 구 파이프라인 전용 필드라 ${DEPARTMENT_CUTOFF} 이전 보도자료에만 ` +
  `존재합니다. 이후 자료는 부서 정보가 없어 이 필터에서 제외됩니다.`;
