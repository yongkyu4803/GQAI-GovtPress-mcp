import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { AGENCIES, AGENCY_CODES, getAgency, normalizeAgencies } from "@/lib/agencies";
import {
  ALL_AGENCIES_FROM,
  DATA_START,
  DEPARTMENT_NOTICE,
  PRE_FULL_COVERAGE_WARNING,
  REGIME_CHANGE,
  REGIME_WARNING,
  SEARCH_NOTICE,
  STALE_THRESHOLD_DAYS,
} from "@/lib/constants";
import { compose, formatDateWithDow, formatGrouped, formatList, textResult } from "@/lib/format";
import { INSTRUCTIONS } from "@/lib/instructions";
import {
  agencyFailures,
  agencySummary,
  getRelease,
  lastCollection,
  latestReleases,
  legacyLastSuccess,
  missingDays,
  releasesOn,
  searchReleases,
  statsBy,
} from "@/lib/queries";
import { addDays, diffDays, isDateString, isSaturday, spans, todayKst } from "@/lib/time";

export const maxDuration = 60;

const dateField = (what: string) =>
  z
    .string()
    .refine(isDateString, "YYYY-MM-DD 형식의 날짜여야 합니다")
    .describe(`${what} (KST, YYYY-MM-DD)`);

const agenciesField = z
  .array(z.string())
  .optional()
  .describe(`기관 코드 또는 한글명 목록. 생략하면 전체. 코드: ${AGENCY_CODES.join(", ")}`);

/** 기관 입력을 코드로 정규화하고, 해석 실패분은 경고로 돌려줍니다. */
function resolveAgencies(input?: string[]): { codes: string[]; notices: string[] } {
  const { resolved, unknown } = normalizeAgencies(input);
  const notices = unknown.length
    ? [`[주의] 알 수 없는 기관: ${unknown.join(", ")} — 무시했습니다. 사용 가능한 코드는 press_list_agencies 참조.`]
    : [];
  return { codes: resolved, notices };
}

/** 조회 구간이 해석 함정을 건드리면 경고를 답니다. */
function rangeNotices(from: string, to: string): string[] {
  const out: string[] = [];
  if (spans(from, to, REGIME_CHANGE)) out.push(REGIME_WARNING);
  if (from < ALL_AGENCIES_FROM) out.push(PRE_FULL_COVERAGE_WARNING);
  return out;
}

/** 결과가 0건인 이유를 구분해 안내합니다. (PRD AC-1.5) */
function explainEmpty(p: { from?: string; to?: string; codes: string[]; terms: string[] }): string {
  const reasons: string[] = [];

  if (p.to && p.to < DATA_START) {
    reasons.push(`조회 종료일(${p.to})이 수집 시작일(${DATA_START})보다 이릅니다 — 해당 기간 데이터가 존재하지 않습니다.`);
  }
  for (const code of p.codes) {
    const a = getAgency(code);
    if (a && p.to && p.to < a.startedOn) {
      reasons.push(`${a.nameKo}는 ${a.startedOn}부터 수집되었습니다 — 조회 구간이 그 이전입니다.`);
    }
  }
  // 구간 자체가 수집 범위 밖이면 키워드는 원인이 아니므로 덧붙이지 않습니다.
  const rangeOutOfScope = Boolean(p.to && p.to < DATA_START);
  if (p.terms.length && !rangeOutOfScope) {
    reasons.push(`제목에 ${p.terms.map((t) => `"${t}"`).join(" + ")}를 모두 포함하는 자료가 없습니다. 낱말 수를 줄이거나 더 일반적인 표현을 시도하세요.`);
  }
  if (!reasons.length) reasons.push("조건에 맞는 보도자료가 없습니다.");

  return `결과 0건.\n${reasons.map((r) => `  - ${r}`).join("\n")}`;
}

const handler = createMcpHandler(
  (server) => {
    // ── FR-1 ────────────────────────────────────────────────
    server.registerTool(
      "press_search",
      {
        title: "보도자료 검색",
        description:
          "정부 보도자료를 제목 키워드·기관·기간으로 검색합니다. 최신순. " +
          "검색은 제목만 대상이며 본문·요약은 제공하지 않습니다. " +
          "공백으로 구분된 낱말은 모두 포함(AND)하는 제목을 찾습니다.",
        inputSchema: z.object({
          query: z.string().optional().describe("제목에서 찾을 키워드. 공백으로 여러 낱말 지정 시 모두 포함하는 제목만 매칭"),
          agencies: agenciesField,
          from: dateField("조회 시작일").optional(),
          to: dateField("조회 종료일").optional(),
          department: z.string().optional().describe("담당부서명 부분일치. 2026-07-02 이전 자료에만 존재"),
          limit: z.number().int().min(1).max(100).default(20).describe("반환 건수 (최대 100)"),
          offset: z.number().int().min(0).default(0).describe("건너뛸 건수 (페이지네이션)"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ query, agencies, from, to, department, limit, offset }) => {
        const { codes, notices } = resolveAgencies(agencies);
        const { rows, total, terms } = await searchReleases({
          query, agencies: codes, from, to, department, limit, offset,
        });

        notices.push(...rangeNotices(from ?? DATA_START, to ?? todayKst()));
        if (department) notices.push(DEPARTMENT_NOTICE);
        notices.push(SEARCH_NOTICE);

        if (!rows.length) {
          return textResult(compose(explainEmpty({ from, to, codes, terms }), notices));
        }

        const shown = `${offset + 1}–${offset + rows.length}`;
        const more = total > offset + rows.length
          ? `\n(총 ${total}건 중 ${shown} 표시 — 다음 쪽은 offset=${offset + rows.length})`
          : `\n(총 ${total}건)`;

        return textResult(compose(`${formatList(rows, offset + 1)}${more}`, notices));
      }
    );

    // ── FR-2 ────────────────────────────────────────────────
    server.registerTool(
      "press_latest",
      {
        title: "최근 보도자료",
        description:
          "최근 N일간 발행된 보도자료를 기관별 상한을 두고 반환합니다. " +
          "'오늘/최근 정부 발표' 같은 질문에 사용하세요. 응답에 최신 수집일과 정체 경고가 포함됩니다.",
        inputSchema: z.object({
          agencies: agenciesField,
          days: z.number().int().min(1).max(30).default(1).describe("오늘부터 거슬러 볼 일수"),
          limit_per_agency: z.number().int().min(1).max(50).default(20).describe("기관당 최대 건수"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ agencies, days, limit_per_agency }) => {
        const today = todayKst();
        const from = addDays(today, -(days - 1));
        const { codes, notices } = resolveAgencies(agencies);

        const [rows, collection] = await Promise.all([
          latestReleases({ agencies: codes, from, to: today, limitPerAgency: limit_per_agency }),
          lastCollection(),
        ]);

        // 신선도 고지 — 상류가 조용히 멈춘 전례가 있어 항상 노출합니다.
        if (collection?.target_date) {
          const stale = diffDays(today, collection.target_date);
          notices.push(`최신 수집 성공일: ${collection.target_date} (${stale}일 전, ${collection.total_items}건 수집)`);
          if (stale >= STALE_THRESHOLD_DAYS) {
            notices.push(
              `[경고] 수집이 ${stale}일째 정체되어 있습니다. 상류 수집 파이프라인이 멈췄을 수 있으며, ` +
              `여기 보이는 자료가 최신이 아닐 수 있습니다. 상세는 press_coverage 로 확인하세요.`
            );
          }
        } else {
          notices.push("[경고] 수집 실행 이력을 확인할 수 없습니다.");
        }

        if (!rows.length) {
          const allSat = new Set<string>();
          for (let d = from; d <= today; d = addDays(d, 1)) if (!isSaturday(d)) allSat.add(d);
          const body = allSat.size === 0
            ? `${from} ~ ${today} 구간은 토요일뿐입니다 — 토요일은 발행이 거의 없는 날(하루 평균 1.8건)이라 0건이 정상입니다.`
            : explainEmpty({ from, to: today, codes, terms: [] });
          return textResult(compose(body, notices));
        }

        return textResult(compose(`${from} ~ ${today} 발행분 ${rows.length}건\n${formatList(rows)}`, notices));
      }
    );

    // ── FR-3 ────────────────────────────────────────────────
    server.registerTool(
      "press_get",
      {
        title: "보도자료 단건 조회",
        description:
          "id 또는 원문 URL로 보도자료 1건의 메타데이터를 조회합니다. " +
          "본문·요약은 제공하지 않으므로 내용 확인은 원문 URL로 안내해야 합니다.",
        inputSchema: z.object({
          id: z.string().optional().describe("보도자료 id"),
          source_url: z.string().optional().describe("원문 URL (검색 결과에 표시된 링크)"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ id, source_url }) => {
        if (!id && !source_url) {
          return textResult("id 또는 source_url 중 하나는 반드시 지정해야 합니다.");
        }
        const r = await getRelease({ id, sourceUrl: source_url });
        if (!r) {
          return textResult(
            compose(`해당 보도자료를 찾을 수 없습니다 (${id ?? source_url}).\n  - id/URL 오타이거나, 수집 범위(${DATA_START}~) 밖일 수 있습니다.`, [])
          );
        }

        const lines = [
          `제목: ${r.title}`,
          `기관: ${r.agency_name} (${r.agency_code})`,
          `발행일: ${formatDateWithDow(r.published_on)}`,
          r.department ? `담당부서: ${r.department}` : null,
          `원문: ${r.source_url}`,
          `id: ${r.id}`,
          `수집: ${r.pipeline === "current" ? "현행" : "구"} 파이프라인 / ${r.data_source}`,
        ].filter(Boolean).join("\n");

        return textResult(
          compose(
            `${lines}\n\n이 서버는 제목 색인만 제공합니다. 본문·요약이 없으므로, 내용을 알려면 위 원문 URL을 확인하세요.`,
            [],
            false
          )
        );
      }
    );

    // ── FR-4 ────────────────────────────────────────────────
    server.registerTool(
      "press_daily_briefing",
      {
        title: "일별 브리핑",
        description: "특정 날짜에 발행된 보도자료를 기관별로 묶어 반환합니다. 일일 브리핑 작성에 사용하세요.",
        inputSchema: z.object({
          date: dateField("브리핑 대상일").optional().describe("대상일 (KST, YYYY-MM-DD). 생략 시 어제"),
          agencies: agenciesField,
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ date, agencies }) => {
        const target = date ?? addDays(todayKst(), -1);
        const { codes, notices } = resolveAgencies(agencies);

        const [rows, failures] = await Promise.all([
          releasesOn(target, codes),
          agencyFailures(target, target),
        ]);

        if (failures.length) {
          const names = [...new Set(failures.map((f) => f.agency_name))];
          notices.push(`[주의] ${target} 수집에서 실패한 기관이 있습니다: ${names.join(", ")} — 해당 기관 자료가 빠졌을 수 있습니다.`);
        }

        if (!rows.length) {
          const body = isSaturday(target)
            ? `${formatDateWithDow(target)}에는 발행된 보도자료가 없습니다. 토요일은 발행이 거의 없는 날(하루 평균 1.8건)이라 0건이 정상이며, 수집 누락으로 보기 어렵습니다.`
            : explainEmpty({ from: target, to: target, codes, terms: [] });
          return textResult(compose(body, notices));
        }

        return textResult(
          compose(`# ${formatDateWithDow(target)} 보도자료 ${rows.length}건\n\n${formatGrouped(rows)}`, notices)
        );
      }
    );

    // ── FR-5 ────────────────────────────────────────────────
    server.registerTool(
      "press_list_agencies",
      {
        title: "기관 목록",
        description: "수집 대상 12개 기관의 코드·한글명·누적 건수·수집 시작일·최신 발행일을 반환합니다.",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async () => {
        const summary = await agencySummary();
        const byCode = new Map(summary.map((s) => [s.agency_code, s]));

        const lines = AGENCIES.map((a) => {
          const s = byCode.get(a.code);
          if (!s) return `  ${a.code.padEnd(6)} ${a.nameKo} — 데이터 없음`;
          return `  ${a.code.padEnd(6)} ${a.nameKo} · ${s.total}건 · ${s.first_on} ~ ${s.last_on} · ${s.days_covered}일`;
        }).join("\n");

        const total = summary.reduce((n, s) => n + Number(s.total), 0);

        return textResult(
          compose(
            `수집 대상 12개 기관 (총 ${total}건)\n형식: 코드 / 기관명 / 누적 건수 / 수집기간 / 커버 일수\n\n${lines}`,
            [
              `[주의] 기관마다 수집 시작일이 다릅니다. 12개 기관이 모두 갖춰지는 것은 ${ALL_AGENCIES_FROM}부터이며, ` +
              `그 이전 구간으로 기관 간 발행량을 비교하면 안 됩니다.`,
            ]
          )
        );
      }
    );

    // ── FR-6 ────────────────────────────────────────────────
    server.registerTool(
      "press_stats",
      {
        title: "발행량 통계",
        description:
          "기간·기관·시간단위별 보도자료 발행 건수를 집계합니다. " +
          `${REGIME_CHANGE} 수집 체계 변경을 걸치는 구간은 시계열 비교가 유효하지 않으며, 응답에 경고가 붙습니다.`,
        inputSchema: z.object({
          from: dateField("집계 시작일").optional(),
          to: dateField("집계 종료일").optional(),
          group_by: z.enum(["agency", "day", "week", "month"]).default("agency").describe("집계 단위"),
          agencies: agenciesField,
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ from, to, group_by, agencies }) => {
        const { codes, notices } = resolveAgencies(agencies);
        const rows = await statsBy({ from, to, groupBy: group_by, agencies: codes });

        notices.push(...rangeNotices(from ?? DATA_START, to ?? todayKst()));

        if (!rows.length) {
          return textResult(compose(explainEmpty({ from, to, codes, terms: [] }), notices));
        }

        // 파이프라인별 행을 버킷 단위로 합치되, 내역을 함께 보여 판단 근거를 남깁니다. (AC-6.2)
        const buckets = new Map<string, { current: number; legacy: number }>();
        for (const r of rows) {
          const b = buckets.get(r.bucket) ?? { current: 0, legacy: 0 };
          b[r.pipeline] += Number(r.n);
          buckets.set(r.bucket, b);
        }

        const label = (k: string) => (group_by === "agency" ? `${getAgency(k)?.nameKo ?? k} (${k})` : k);
        const entries = [...buckets.entries()];
        if (group_by === "agency") entries.sort((a, b) => (b[1].current + b[1].legacy) - (a[1].current + a[1].legacy));
        else entries.sort((a, b) => a[0].localeCompare(b[0]));

        const total = entries.reduce((n, [, v]) => n + v.current + v.legacy, 0);
        const lines = entries
          .map(([k, v]) => `  ${label(k)}: ${v.current + v.legacy}건 (현행 ${v.current} / 구 ${v.legacy})`)
          .join("\n");

        return textResult(
          compose(
            `집계 단위: ${group_by} · 구간: ${from ?? DATA_START} ~ ${to ?? todayKst()} · 총 ${total}건\n` +
            `괄호 안은 수집 파이프라인별 내역입니다.\n\n${lines}`,
            notices
          )
        );
      }
    );

    // ── FR-7 ────────────────────────────────────────────────
    server.registerTool(
      "press_coverage",
      {
        title: "수집 건전성",
        description:
          "지정 구간의 미수집일과 기관별 수집 실패 이력을 반환합니다. " +
          "데이터가 최신인지, 조용히 멈춘 구간이 없는지 확인할 때 사용하세요.",
        inputSchema: z.object({
          from: dateField("확인 시작일").optional().describe("생략 시 30일 전"),
          to: dateField("확인 종료일").optional().describe("생략 시 오늘"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ from, to }) => {
        const today = todayKst();
        const end = to ?? today;
        const start = from ?? addDays(end, -29);

        const [missing, failures, collection, legacySuccess] = await Promise.all([
          missingDays(start, end),
          agencyFailures(start, end),
          lastCollection(),
          legacyLastSuccess(),
        ]);

        const saturdays = missing.filter(isSaturday);
        const unexpected = missing.filter((d) => !isSaturday(d));

        const parts: string[] = [`# 수집 건전성 ${start} ~ ${end}`];

        parts.push(
          collection?.target_date
            ? `\n## 최신 수집\n  ${collection.target_date} (${diffDays(today, collection.target_date)}일 전) · ${collection.total_items}건`
            : `\n## 최신 수집\n  확인 불가`
        );

        parts.push(
          `\n## 미수집일 (${missing.length}일)\n` +
          (missing.length === 0
            ? "  없음 — 구간 내 모든 날에 자료가 있습니다."
            : [
                saturdays.length ? `  · 토요일 ${saturdays.length}일: 발행이 거의 없는 날이라 정상 범위입니다.` : null,
                unexpected.length
                  ? `  · 확인 필요 ${unexpected.length}일: ${unexpected.map(formatDateWithDow).join(", ")}`
                  : "  · 토요일 외 미수집일은 없습니다.",
              ].filter(Boolean).join("\n"))
        );

        if (failures.length) {
          const byAgency = new Map<string, number>();
          for (const f of failures) byAgency.set(f.agency_name, (byAgency.get(f.agency_name) ?? 0) + 1);
          const detail = [...byAgency.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `  · ${n}: ${c}회`).join("\n");
          const sample = failures[0]?.error_message;
          parts.push(`\n## 기관별 수집 실패 (${failures.length}건)\n${detail}` + (sample ? `\n  최근 오류: ${sample.slice(0, 200)}` : ""));
        } else {
          parts.push(`\n## 기관별 수집 실패\n  없음 — 구간 내 12개 기관 모두 정상 수집되었습니다.`);
        }

        const notices: string[] = [];
        if (legacySuccess) {
          const lastDay = legacySuccess.slice(0, 10);
          if (diffDays(today, lastDay) > 7) {
            notices.push(
              `[참고] 구 수집 파이프라인은 ${lastDay} 이후 정상 동작하지 않습니다. ` +
              `해당 시점 이전 이력 데이터는 그대로 조회되며, 이후 자료는 현행 파이프라인이 담당합니다.`
            );
          }
        }

        return textResult(compose(parts.join("\n"), notices));
      }
    );
  },
  {
    serverInfo: { name: "govtpress-mcp", version: "0.1.0" },
    instructions: INSTRUCTIONS,
    // 조회 전용 서버라 구독 스트림이 필요 없습니다 — 열지 않아 Redis 의존도 없앱니다.
    maxSubscriptions: 0,
  }
);

export { handler as GET, handler as POST, handler as DELETE };
