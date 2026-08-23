import { getSupabase } from "./supabase";
import { AGENCY_CODES } from "./agencies";
import { MAX_LATEST_TOTAL, VIEW } from "./constants";
import { decodeEntities } from "./text";

/** 통합 뷰가 반환하는 레코드. summary/content 는 제품 범위 밖입니다. (PRD §13) */
export type PressRelease = {
  id: string;
  agency_code: string;
  agency_name: string;
  title: string;
  /** KST 기준 'YYYY-MM-DD' */
  published_on: string;
  source_url: string;
  department: string | null;
  data_source: string;
  pipeline: "current" | "legacy";
};

const COLUMNS = "id,agency_code,agency_name,title,published_on,source_url,department,data_source,pipeline";

/**
 * PostgREST ilike 패턴에서 와일드카드로 해석되는 문자를 무력화합니다.
 *
 * `*` 를 반드시 포함해야 합니다 — PostgREST 는 like/ilike 값의 모든 `*` 를 `%` 로 치환하므로,
 * escape 하지 않으면 query="*" 한 글자가 전체 조회로 바뀝니다.
 * (치환이 문자 단위라 `\*` 는 `\%`, 즉 리터럴 `%` 매칭이 됩니다. 리터럴 `*` 는 이 연산자로
 *  표현할 수 없으나, 전체 매칭이 아니라 무매칭으로 떨어지는 쪽이 안전합니다.)
 */
function escapeLike(s: string): string {
  return s.replace(/([\\%_*])/g, "\\$1");
}

/** 조회 경계에서 제목·부서의 HTML 엔티티를 정리합니다. */
function clean<T extends PressRelease>(rows: T[]): T[] {
  for (const r of rows) {
    r.title = decodeEntities(r.title);
    if (r.department) r.department = decodeEntities(r.department);
  }
  return rows;
}

function fail(context: string, error: { message: string }): never {
  // 원문 DB 오류를 클라이언트에 노출하지 않습니다. (PRD NFR-7)
  console.error(`[govtpress-mcp] ${context} 실패:`, error.message);
  throw new Error(`${context} 중 데이터베이스 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.`);
}

// ─────────────────────────────────────────────────────────────
// FR-1 검색
// ─────────────────────────────────────────────────────────────
export type SearchParams = {
  query?: string;
  agencies?: string[];
  from?: string;
  to?: string;
  department?: string;
  limit: number;
  offset: number;
};

export async function searchReleases(
  p: SearchParams
): Promise<{ rows: PressRelease[]; total: number; terms: string[] }> {
  let q = getSupabase().from(VIEW).select(COLUMNS, { count: "exact" });

  // 공백으로 나눈 모든 낱말이 제목에 포함되어야 합니다 (AND). 어순에 자유롭게 매칭됩니다.
  const terms = (p.query ?? "").trim().split(/\s+/).filter(Boolean);
  for (const t of terms) q = q.ilike("title", `%${escapeLike(t)}%`);

  if (p.agencies?.length) q = q.in("agency_code", p.agencies);
  if (p.from) q = q.gte("published_on", p.from);
  if (p.to) q = q.lte("published_on", p.to);
  if (p.department) q = q.ilike("department", `%${escapeLike(p.department)}%`);

  const { data, error, count } = await q
    .order("published_on", { ascending: false })
    .order("agency_code", { ascending: true })
    .range(p.offset, p.offset + p.limit - 1);

  if (error) fail("보도자료 검색", error);
  return { rows: clean((data ?? []) as PressRelease[]), total: count ?? 0, terms };
}

// ─────────────────────────────────────────────────────────────
// FR-2 최근 발행분
// ─────────────────────────────────────────────────────────────
/**
 * 기관별로 최신 N건씩 가져옵니다.
 *
 * 한 번에 긁어와 앱에서 자르는 방식은 쓰지 않습니다 — 정상 가동 중인 달은 1,400~1,600건이라
 * 단일 조회 상한에 걸려 오래된 쪽이 조용히 잘리고, 발행량이 적은 기관이 상한에 못 미치는
 * 결과를 받게 됩니다. 기관당 한 번씩(최대 12회) 병렬 조회해 상한을 SQL 에 맡깁니다.
 *
 * 전체 건수는 MAX_LATEST_TOTAL 로 제한하되, 예산은 기관별 라운드로빈으로 나눕니다 —
 * 날짜순으로 앞에서 잘라내면 발행이 뜸한 기관이 통째로 빠져 "기관별 최신 N건"이라는
 * 이 툴의 약속이 깨집니다. 잘라냈다는 사실은 truncated 로 호출부에 알립니다.
 */
export async function latestReleases(p: {
  agencies?: string[];
  from: string;
  to: string;
  limitPerAgency: number;
}): Promise<{ rows: PressRelease[]; total: number; truncated: boolean }> {
  const codes = p.agencies?.length ? p.agencies : AGENCY_CODES;

  const perAgency = await Promise.all(
    codes.map(async (code) => {
      const { data, error } = await getSupabase()
        .from(VIEW)
        .select(COLUMNS)
        .eq("agency_code", code)
        .gte("published_on", p.from)
        .lte("published_on", p.to)
        .order("published_on", { ascending: false })
        .order("title", { ascending: true })
        .limit(p.limitPerAgency);

      if (error) fail("최근 보도자료 조회", error);
      return (data ?? []) as PressRelease[];
    })
  );

  const total = perAgency.reduce((n, bucket) => n + bucket.length, 0);
  const budget = Math.min(total, MAX_LATEST_TOTAL);

  // rank 0 부터 각 기관의 n번째 최신 자료를 한 바퀴씩 돌며 담습니다.
  // 예산이 모자라면 자료가 많은 기관부터 뒤쪽이 잘리고, 모든 기관은 최소 1건을 확보합니다.
  const picked: PressRelease[] = [];
  for (let rank = 0; picked.length < budget; rank++) {
    for (const bucket of perAgency) {
      if (picked.length >= budget) break;
      if (rank < bucket.length) picked.push(bucket[rank]);
    }
  }

  const rows = picked.sort(
    (a, b) =>
      b.published_on.localeCompare(a.published_on) || a.agency_code.localeCompare(b.agency_code)
  );
  return { rows: clean(rows), total, truncated: total > rows.length };
}

// ─────────────────────────────────────────────────────────────
// FR-3 단건
// ─────────────────────────────────────────────────────────────
export async function getRelease(by: { id?: string; sourceUrl?: string }): Promise<PressRelease | null> {
  let q = getSupabase().from(VIEW).select(COLUMNS);
  if (by.id) q = q.eq("id", by.id);
  else if (by.sourceUrl) q = q.eq("source_url", by.sourceUrl);
  else return null;

  const { data, error } = await q.limit(1);
  if (error) fail("보도자료 단건 조회", error);
  return clean((data ?? []) as PressRelease[])[0] ?? null;
}

// ─────────────────────────────────────────────────────────────
// FR-4 일별 브리핑
// ─────────────────────────────────────────────────────────────
export async function releasesOn(date: string, agencies?: string[]): Promise<PressRelease[]> {
  let q = getSupabase().from(VIEW).select(COLUMNS).eq("published_on", date);
  if (agencies?.length) q = q.in("agency_code", agencies);

  const { data, error } = await q.order("agency_code").order("title").limit(1000);
  if (error) fail("일별 브리핑 조회", error);
  return clean((data ?? []) as PressRelease[]);
}

// ─────────────────────────────────────────────────────────────
// FR-5 기관 목록
// ─────────────────────────────────────────────────────────────
export type AgencySummary = {
  agency_code: string;
  agency_name: string;
  total: number;
  first_on: string;
  last_on: string;
  days_covered: number;
};

export async function agencySummary(): Promise<AgencySummary[]> {
  const { data, error } = await getSupabase().rpc("press_agency_summary");
  if (error) fail("기관 요약 조회", error);
  return (data ?? []) as AgencySummary[];
}

// ─────────────────────────────────────────────────────────────
// FR-6 통계
// ─────────────────────────────────────────────────────────────
export type StatRow = { bucket: string; pipeline: "current" | "legacy"; n: number };

export async function statsBy(p: {
  from?: string;
  to?: string;
  groupBy: "agency" | "day" | "week" | "month";
  agencies?: string[];
}): Promise<StatRow[]> {
  const { data, error } = await getSupabase().rpc("press_stats", {
    p_from: p.from ?? null,
    p_to: p.to ?? null,
    p_group_by: p.groupBy,
    p_agencies: p.agencies?.length ? p.agencies : null,
  });
  if (error) fail("발행량 통계 조회", error);
  return (data ?? []) as StatRow[];
}

// ─────────────────────────────────────────────────────────────
// FR-7 커버리지 / 수집 건전성
// ─────────────────────────────────────────────────────────────
export async function missingDays(from: string, to: string): Promise<string[]> {
  const { data, error } = await getSupabase().rpc("press_missing_days", { p_from: from, p_to: to });
  if (error) fail("미수집일 조회", error);
  return ((data ?? []) as { missing_on: string }[]).map((r) => r.missing_on);
}

export type AgencyFailure = {
  collection_id: string;
  agency_code: string;
  agency_name: string;
  error_message: string | null;
  created_at: string;
};

export async function agencyFailures(from: string, to: string): Promise<AgencyFailure[]> {
  const { data, error } = await getSupabase()
    .from("govt_press_release_collection_agencies")
    .select("collection_id,agency_code,agency_name,error_message,created_at")
    .eq("success", false)
    .gte("created_at", `${from}T00:00:00Z`)
    .lte("created_at", `${to}T23:59:59Z`)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) fail("기관별 수집 실패 이력 조회", error);
  return (data ?? []) as AgencyFailure[];
}

/**
 * 신 파이프라인의 마지막 수집 실행 (PRD AC-2.1).
 *
 * 이 테이블에는 success 플래그가 없습니다 — 행의 존재는 "실행이 기록됐다"까지만 말해주므로,
 * 호출부는 이 값을 '성공'이라 단언하지 말고 저장 건수(total_items)와 함께 제시해야 합니다.
 * 기관 단위 성패는 agencyFailures() 로 확인합니다.
 */
export async function lastCollection(): Promise<{ target_date: string | null; saved_at: string; total_items: number } | null> {
  const { data, error } = await getSupabase()
    .from("govt_press_release_collections")
    .select("target_date,saved_at,total_items")
    .order("saved_at", { ascending: false })
    .limit(1);

  if (error) fail("최신 수집 실행 조회", error);
  return ((data ?? [])[0] as { target_date: string | null; saved_at: string; total_items: number }) ?? null;
}

/** 구 파이프라인의 마지막 성공 시각. DEPARTMENT_CUTOFF 이후 정지 상태입니다. (PLAN §1-5) */
export async function legacyLastSuccess(): Promise<string | null> {
  const { data, error } = await getSupabase()
    .from("gov_release_logs")
    .select("timestamp")
    .eq("success", true)
    .order("timestamp", { ascending: false })
    .limit(1);

  if (error) fail("구 파이프라인 상태 조회", error);
  return ((data ?? [])[0] as { timestamp: string })?.timestamp ?? null;
}
