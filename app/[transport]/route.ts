import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { AGENCIES, AGENCY_CODES, agencyLabel, getAgency, normalizeAgencies } from "@/lib/agencies";
import {
  BACKFILL_BOUNDARY_WARNING,
  BACKFILL_END,
  DATA_START,
  DEPARTMENT_CUTOFF,
  DEPARTMENT_NOTICE,
  MAX_LATEST_TOTAL,
  PARTIAL_RANGE_NOTICE,
  REGIME_CHANGE,
  REGIME_WARNING,
  SEARCH_NOTICE,
  STALE_THRESHOLD_DAYS,
} from "@/lib/constants";
import { compose, formatDateWithDow, formatGrouped, formatList, textResult } from "@/lib/format";
import { INSTRUCTIONS } from "@/lib/instructions";
import { withUsage } from "@/lib/usage";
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

/**
 * 기관 입력을 코드로 정규화합니다.
 *
 * 준 이름이 하나도 해석되지 않으면 `allUnknown` 으로 알립니다 — 이때 빈 코드 배열을 그대로
 * 필터에 넘기면 조건이 사라져 전체 조회로 *넓어지므로*, 호출부는 조회 전에 중단해야 합니다.
 */
function resolveAgencies(input?: string[]): {
  codes: string[];
  notices: string[];
  allUnknown: boolean;
} {
  const { resolved, unknown } = normalizeAgencies(input);
  const notices = unknown.length
    ? [`[주의] 알 수 없는 기관: ${unknown.join(", ")} — 무시했습니다. 사용 가능한 코드는 press_list_agencies 참조.`]
    : [];
  return { codes: resolved, notices, allUnknown: Boolean(input?.length) && resolved.length === 0 };
}

/** 기관을 하나도 해석하지 못했을 때의 응답. 전체 조회로 넓히지 않고 여기서 끝냅니다. */
function unknownAgencyResult(input: string[]) {
  const list = AGENCIES.map((a) => `  ${a.code.padEnd(6)} ${agencyLabel(a)}`).join("\n");
  return textResult(
    compose(
      `기관을 인식하지 못했습니다: ${input.join(", ")}\n` +
        `조건을 무시하고 전체를 조회하면 물어본 것과 다른 결과가 나오므로 여기서 중단합니다.\n\n` +
        `사용 가능한 기관:\n${list}`,
      [],
      false
    )
  );
}

/**
 * data_source 를 사람이 읽을 말로 바꿉니다.
 *
 * 예전에는 "현행/구 파이프라인" 을 표시했는데, 백필분은 2025년 자료인데도 현행 테이블에
 * 들어가 "현행 파이프라인" 으로 찍혔습니다. 언제 수집됐는지가 아니라 어디서 받았는지가
 * 사용자에게 쓸모 있는 정보입니다.
 */
function sourceLabel(dataSource: string): string {
  switch (dataSource) {
    case "html": return "기관 게시판";
    case "rss": return "기관 RSS 피드";
    case "api": return "기관 openAPI";
    case "korea.kr": return "정책브리핑(korea.kr)";
    default: return dataSource;
  }
}

/** 조회 구간이 해석 함정을 건드리면 경고를 답니다. */
function rangeNotices(from: string, to: string): string[] {
  const out: string[] = [];
  if (spans(from, to, REGIME_CHANGE)) out.push(REGIME_WARNING);
  // 소급 수집 구간과 일 단위 수집 구간을 함께 보면 수집 방식 차이가 건수에 섞입니다.
  if (spans(from, to, BACKFILL_END)) out.push(BACKFILL_BOUNDARY_WARNING);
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
          department: z.string().optional().describe(`담당부서명 부분일치. ${DEPARTMENT_CUTOFF} 이전 자료에만 존재`),
          limit: z.number().int().min(1).max(100).default(20).describe("반환 건수 (최대 100)"),
          offset: z.number().int().min(0).default(0).describe("건너뛸 건수 (페이지네이션)"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ query, agencies, from, to, department, limit, offset }) => {
        const { codes, notices, allUnknown } = resolveAgencies(agencies);
        if (allUnknown) return unknownAgencyResult(agencies!);

        const { rows, total, terms } = await searchReleases({
          query, agencies: codes, from, to, department, limit, offset,
        });

        // rangeNotices 는 붙이지 않습니다 — 두 경고 모두 *발행량 비교*에 대한 것이라
        // press_stats(FR-6 AC-6.1/6.3)의 몫이고, 목록 조회에는 해당 사항이 없습니다.
        // from 을 생략하면 DATA_START 로 대체돼 사실상 모든 검색에 무조건 발동하기도 했습니다.
        if (from && from < DATA_START) notices.push(PARTIAL_RANGE_NOTICE(from));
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
          "'오늘/최근 정부 발표' 같은 질문에 사용하세요. 응답에 최신 수집일과 정체 경고가 포함됩니다. " +
          `전체 반환은 ${MAX_LATEST_TOTAL}건까지이며, 넘치면 기관별로 고르게 줄이고 그 사실을 고지합니다 — ` +
          "더 많이 필요하면 기간·기관을 좁히거나 press_search 로 페이지네이션하세요. " +
          "수집은 하루 뒤에 들어오므로 오늘분은 대개 아직 없습니다.",
        inputSchema: z.object({
          agencies: agenciesField,
          days: z.number().int().min(1).max(30).default(2).describe(
            "오늘부터 거슬러 볼 일수. 기본 2 — 수집이 하루 뒤에 들어오므로 1로 두면 " +
            "아직 수집되지 않은 오늘만 보게 되어 정상 운영 중에도 0건이 나옵니다."
          ),
          limit_per_agency: z.number().int().min(1).max(50).default(20).describe("기관당 최대 건수"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ agencies, days, limit_per_agency }) => {
        const today = todayKst();
        const from = addDays(today, -(days - 1));
        const { codes, notices, allUnknown } = resolveAgencies(agencies);
        if (allUnknown) return unknownAgencyResult(agencies!);

        const [{ rows, total, truncated }, collection] = await Promise.all([
          latestReleases({ agencies: codes, from, to: today, limitPerAgency: limit_per_agency }),
          lastCollection(),
        ]);

        if (truncated) {
          notices.push(
            `[주의] 조건에 맞는 자료는 ${total}건이지만 응답 크기 상한(${MAX_LATEST_TOTAL}건)에 맞춰 ` +
            `기관별로 고르게 ${rows.length}건만 실었습니다. 기관별 최신순이라 각 기관의 최근 자료는 ` +
            `모두 포함되지만 오래된 쪽이 빠졌습니다 — 전부 필요하면 days 를 줄이거나 agencies 로 ` +
            `기관을 좁히고, 특정 주제라면 press_search 를 쓰세요.`
          );
        }

        // 신선도 고지 — 상류가 조용히 멈춘 전례가 있어 항상 노출합니다.
        // 이 테이블에는 성패 플래그가 없으므로 '성공'이라 부르지 않고 저장 건수를 함께 붙입니다.
        const staleDays = collection?.target_date ? diffDays(today, collection.target_date) : null;
        if (collection?.target_date && staleDays !== null) {
          notices.push(
            `최신 수집일: ${collection.target_date} (${staleDays}일 전, ${collection.total_items}건 저장)`
          );
          if (staleDays >= STALE_THRESHOLD_DAYS) {
            notices.push(
              `[경고] 수집이 ${staleDays}일째 정체되어 있습니다. 상류 수집 파이프라인이 멈췄을 수 있으며, ` +
              `여기 보이는 자료가 최신이 아닐 수 있습니다. 상세는 press_coverage 로 확인하세요.`
            );
          }
        } else {
          notices.push("[경고] 수집 실행 이력을 확인할 수 없습니다.");
        }

        if (!rows.length) {
          // 0건의 사유는 "발행이 없었다"와 "수집이 안 됐다"가 전혀 다릅니다.
          // 정체 중이라면 그쪽이 원인이므로 본문 첫 줄에 세웁니다 — 아래 고지에만 두면
          // 본문을 먼저 읽는 쪽이 "정부 발표가 없었다"로 잘못 요약합니다.
          const workdays = [];
          for (let d = from; d <= today; d = addDays(d, 1)) if (!isSaturday(d)) workdays.push(d);
          const lastOn = collection?.target_date ?? null;

          let body: string;
          if (staleDays !== null && staleDays >= STALE_THRESHOLD_DAYS) {
            body =
              `결과 0건 — 이 구간에 발행이 없었다는 뜻이 아니라, 수집되지 않았습니다.\n` +
              `  - 수집이 ${staleDays}일째 정체되어 있습니다 (최신 수집일 ${lastOn}). ` +
              `${from} ~ ${today} 구간은 아직 수집 대상에 들어오지 않았습니다.\n` +
              `  - 이 시점의 실제 정부 발표 여부는 이 서버로 판단할 수 없습니다. 각 기관 홈페이지를 확인하세요.`;
          } else if (lastOn && from > lastOn) {
            // 정체는 아니지만 요청 구간 전체가 마지막 수집일보다 뒤인 경우.
            // 수집이 하루 뒤에 들어오므로 오늘만 조회하면 정상 운영 중에도 매일 여기로 옵니다.
            body =
              `결과 0건 — 이 구간은 아직 수집되지 않았습니다. 발행이 없었다는 뜻이 아닙니다.\n` +
              `  - 수집은 하루 뒤에 들어옵니다. 최신 수집일은 ${lastOn} 이고, 요청 구간(${from} ~ ${today})은 그 이후입니다.\n` +
              `  - days=${diffDays(today, lastOn) + 1} 이상으로 다시 조회하면 수집된 자료를 볼 수 있습니다.`;
          } else if (workdays.length === 0) {
            body = `${from} ~ ${today} 구간은 토요일뿐입니다 — 토요일은 발행이 거의 없는 날(하루 평균 1.8건)이라 0건이 정상입니다.`;
          } else {
            const base = explainEmpty({ from, to: today, codes, terms: [] });
            // 구간 일부가 아직 수집 전이면, 그 기간의 발행 여부는 단정할 수 없습니다.
            body = lastOn && today > lastOn
              ? `${base}\n  - 참고: ${addDays(lastOn, 1)} ~ ${today} 는 아직 수집 전이라, 이 기간의 발행 여부는 알 수 없습니다.`
              : base;
          }
          return textResult(compose(body, notices));
        }

        const count = truncated ? `${rows.length}건 (전체 ${total}건 중)` : `${rows.length}건`;
        return textResult(compose(`${from} ~ ${today} 발행분 ${count}\n${formatList(rows)}`, notices));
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
        const bothGiven = Boolean(id && source_url);
        const r = await getRelease({ id, sourceUrl: source_url });
        if (!r) {
          return textResult(
            compose(
              `해당 보도자료를 찾을 수 없습니다 (${id ?? source_url}).\n  - id/URL 오타이거나, 수집 범위(${DATA_START}~) 밖일 수 있습니다.`,
              // 못 찾은 쪽이야말로 고지가 필요합니다 — id 가 틀렸을 뿐 url 은 멀쩡할 수 있습니다.
              bothGiven
                ? [`[주의] id 와 source_url 을 함께 주셔서 id 로만 조회했고 source_url 은 쓰지 않았습니다. source_url 만 남기고 다시 호출해 보세요.`]
                : []
            )
          );
        }

        const lines = [
          `제목: ${r.title}`,
          `기관: ${r.agency_name} (${r.agency_code})`,
          `발행일: ${formatDateWithDow(r.published_on)}`,
          r.department ? `담당부서: ${r.department}` : null,
          `원문: ${r.source_url}`,
          `id: ${r.id}`,
          `출처: ${sourceLabel(r.data_source)}`,
        ].filter(Boolean).join("\n");

        return textResult(
          compose(
            `${lines}\n\n이 서버는 제목 색인만 제공합니다. 본문·요약이 없으므로, 내용을 알려면 위 원문 URL을 확인하세요.`,
            bothGiven
              ? [`[주의] id 와 source_url 을 함께 주셔서 id 로 조회했습니다 — 위 '원문' 값이 주신 URL 과 다르면 둘이 가리키는 자료가 서로 다릅니다.`]
              : [],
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
        const { codes, notices, allUnknown } = resolveAgencies(agencies);
        if (allUnknown) return unknownAgencyResult(agencies!);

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
            ? `${formatDateWithDow(target)}에는 발행된 보도자료가 없습니다. 토요일은 발행이 거의 없는 날(하루 평균 1.5건)이라 0건이 정상이며, 수집 누락으로 보기 어렵습니다.`
            : codes.length || target < DATA_START
              ? explainEmpty({ from: target, to: target, codes, terms: [] })
              // 평일 0건은 공휴일일 수도, 수집이 빠진 것일 수도 있습니다. 둘을 구분해 주지
              // 못하면 모델이 "그날 정부가 아무것도 발표하지 않았다" 로 단정합니다.
              : `${formatDateWithDow(target)}에 수록된 보도자료가 없습니다.\n` +
                `  - 공휴일이거나 일요일이면 정상입니다 (일요일 하루 평균 7.5건, 공휴일은 그보다 적습니다).\n` +
                `  - 평일인데 0건이면 수집이 빠졌을 수 있습니다 — press_coverage 로 그날 수집 이력을 확인하세요.`;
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
        description: `수집 대상 ${AGENCIES.length}개 기관의 코드·한글명·누적 건수·수집 시작일·최신 발행일을 반환합니다.`,
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async () => {
        const summary = await agencySummary();
        const byCode = new Map(summary.map((s) => [s.agency_code, s]));

        const lines = AGENCIES.map((a) => {
          const s = byCode.get(a.code);
          if (!s) return `  ${a.code.padEnd(6)} ${agencyLabel(a)} — 데이터 없음`;
          return `  ${a.code.padEnd(6)} ${agencyLabel(a)} · ${s.total}건 · ${s.first_on} ~ ${s.last_on} · ${s.days_covered}일`;
        }).join("\n");

        const total = summary.reduce((n, s) => n + Number(s.total), 0);

        return textResult(
          compose(
            `수집 대상 ${AGENCIES.length}개 기관 (총 ${total}건)\n형식: 코드 / 기관명 / 누적 건수 / 수집기간 / 커버 일수\n\n${lines}`,
            [
              `[주의] ${BACKFILL_END} 까지는 기관 게시판과 전수 대조해 결손을 메웠습니다. 이후 ` +
              `일 단위 수집분에는 누락이 섞이므로(메우기 전 실측 월 0~5%) 누적 건수는 하한으로 보세요.`,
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
        const { codes, notices, allUnknown } = resolveAgencies(agencies);
        if (allUnknown) return unknownAgencyResult(agencies!);
        const rows = await statsBy({ from, to, groupBy: group_by, agencies: codes });

        notices.push(...rangeNotices(from ?? DATA_START, to ?? todayKst()));
        if (from && from < DATA_START) notices.push(PARTIAL_RANGE_NOTICE(from));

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

        const label = (k: string) => {
          if (group_by !== "agency") return k;
          const a = getAgency(k);
          return `${a ? agencyLabel(a) : k} (${k})`;
        };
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
          from: dateField("확인 시작일").optional().describe("생략 시 종료일로부터 30일 전"),
          to: dateField("확인 종료일").optional().describe("생략 시 어제 (오늘분은 아직 수집 전일 수 있음)"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ from, to }) => {
        const today = todayKst();
        // 기본 종료일은 어제입니다 — 오늘분은 그날 수집이 돌기 전이 대부분이라,
        // today 를 넣으면 정상 운영 중에도 매일 오늘이 "확인 필요"로 잡혀 경고가 무뎌집니다.
        const end = to ?? addDays(today, -1);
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
            ? `\n## 최신 수집\n  ${collection.target_date} (${diffDays(today, collection.target_date)}일 전) · ${collection.total_items}건 저장`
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
          parts.push(`\n## 기관별 수집 실패\n  없음 — 구간 내 수집 실패 기록이 없습니다.`);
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

const recordedHandler = withUsage(
  "press",
  [
    "press_search",
    "press_latest",
    "press_get",
    "press_daily_briefing",
    "press_list_agencies",
    "press_stats",
    "press_coverage",
  ],
  handler
);

export { recordedHandler as GET, recordedHandler as POST, recordedHandler as DELETE };
