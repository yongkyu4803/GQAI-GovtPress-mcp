import { supabase } from "./supabase";
import { VIEW } from "./constants";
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

/** PostgREST ilike 패턴에서 와일드카드로 해석되는 문자를 무력화합니다. */
function escapeLike(s: string): string {
  return s.replace(/([\\%_])/g, "\\$1");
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
  let q = supabase.from(VIEW).select(COLUMNS, { count: "exact" });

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
export async function latestReleases(p: {
  agencies?: string[];
  from: string;
  to: string;
  limitPerAgency: number;
}): Promise<PressRelease[]> {
  let q = supabase.from(VIEW).select(COLUMNS).gte("published_on", p.from).lte("published_on", p.to);
  if (p.agencies?.length) q = q.in("agency_code", p.agencies);

  const { data, error } = await q
    .order("published_on", { ascending: false })
    .order("agency_code", { ascending: true })
    .limit(1000);

  if (error) fail("최근 보도자료 조회", error);

  // 기관별 상한을 적용합니다 (SQL 창함수 대신 앱에서 처리 — 대상 구간이 작습니다).
  const seen = new Map<string, number>();
  const out: PressRelease[] = [];
  for (const r of clean((data ?? []) as PressRelease[])) {
    const n = seen.get(r.agency_code) ?? 0;
    if (n >= p.limitPerAgency) continue;
    seen.set(r.agency_code, n + 1);
    out.push(r);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// FR-3 단건
// ─────────────────────────────────────────────────────────────
export async function getRelease(by: { id?: string; sourceUrl?: string }): Promise<PressRelease | null> {
  let q = supabase.from(VIEW).select(COLUMNS);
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
  let q = supabase.from(VIEW).select(COLUMNS).eq("published_on", date);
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
  const { data, error } = await supabase.rpc("press_agency_summary");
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
  const { data, error } = await supabase.rpc("press_stats", {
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
  const { data, error } = await supabase.rpc("press_missing_days", { p_from: from, p_to: to });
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
  const { data, error } = await supabase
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

/** 신 파이프라인의 마지막 수집 실행 (PRD AC-2.1) */
export async function lastCollection(): Promise<{ target_date: string | null; saved_at: string; total_items: number } | null> {
  const { data, error } = await supabase
    .from("govt_press_release_collections")
    .select("target_date,saved_at,total_items")
    .order("saved_at", { ascending: false })
    .limit(1);

  if (error) fail("최신 수집 실행 조회", error);
  return ((data ?? [])[0] as { target_date: string | null; saved_at: string; total_items: number }) ?? null;
}

/** 구 파이프라인의 마지막 성공 시각. 2026-07-02 이후 정지 상태입니다. (PLAN §1-5) */
export async function legacyLastSuccess(): Promise<string | null> {
  const { data, error } = await supabase
    .from("gov_release_logs")
    .select("timestamp")
    .eq("success", true)
    .order("timestamp", { ascending: false })
    .limit(1);

  if (error) fail("구 파이프라인 상태 조회", error);
  return ((data ?? [])[0] as { timestamp: string })?.timestamp ?? null;
}
