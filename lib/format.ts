import type { PressRelease } from "./queries";
import { SCOPE_NOTICE } from "./constants";
import { dowKo } from "./time";

/**
 * 목록 항목 1건.
 * id 는 목록에서 생략합니다 — source_url 이 동일하게 안정적인 식별자이면서 바로 쓸 수 있어,
 * 20건 기준 약 300토큰을 중복 지출할 이유가 없습니다. press_get 은 두 값을 모두 받습니다.
 */
export function formatRelease(r: PressRelease, index?: number): string {
  const head = index === undefined ? "" : `[${index}] `;
  const dept = r.department ? ` · ${r.department}` : "";
  return `${head}${r.published_on} · ${r.agency_name}${dept}\n    ${r.title}\n    ${r.source_url}`;
}

export function formatList(rows: PressRelease[], startIndex = 1): string {
  return rows.map((r, i) => formatRelease(r, startIndex + i)).join("\n");
}

/** 기관별로 묶어 출력합니다 (일별 브리핑용). */
export function formatGrouped(rows: PressRelease[]): string {
  const groups = new Map<string, PressRelease[]>();
  for (const r of rows) {
    const bucket = groups.get(r.agency_name);
    if (bucket) bucket.push(r);
    else groups.set(r.agency_name, [r]);
  }
  return [...groups.entries()]
    .map(([agency, items]) => {
      const lines = items.map((r) => `  - ${r.title}\n    ${r.source_url}`).join("\n");
      return `## ${agency} (${items.length}건)\n${lines}`;
    })
    .join("\n\n");
}

export function formatDateWithDow(date: string): string {
  return `${date}(${dowKo(date)})`;
}

/** 본문 텍스트 + 경고/고지를 조립합니다. 고지는 항상 마지막에 옵니다. */
export function compose(body: string, notices: string[] = [], includeScope = true): string {
  const all = [...notices];
  if (includeScope) all.push(SCOPE_NOTICE);
  const tail = all.length ? `\n\n---\n${all.join("\n")}` : "";
  return `${body}${tail}`;
}

/** MCP 툴 응답 형태로 감쌉니다. */
export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}
