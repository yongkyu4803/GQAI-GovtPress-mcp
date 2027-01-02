/**
 * 기관 마스터.
 * govt_agencies 테이블이 비어 있어(0행) 코드 상수로 관리합니다.
 * startedOn 은 통합 뷰 실측 최초 발행일 (PRD §5-1).
 * 2026-08-26 백필로 기존 12개 기관이 2025-01 첫 주까지 소급됐습니다.
 * 교육부(moe)는 2026-12-28 에 추가했고, 같은 날 게시판 전체를 2025-01 까지 소급했습니다.
 * 2026-12-30 에 7개 기관을 추가하고 2025-01(이후 출범한 기관은 출범일)까지 소급했습니다.
 */
export type Agency = {
  code: string;
  nameKo: string;
  /** 해당 기관 자료가 수집되기 시작한 날 (KST). 이전 기간을 조회하면 결과가 없습니다. */
  startedOn: string;
  /** 정부조직 개편으로 이름이 바뀐 기관. 자료의 agency_name 은 발표일 당시 이름입니다(DB press_agency_name). */
  renamed?: { from: string; on: string };
};

export const AGENCIES: readonly Agency[] = [
  { code: "kca", nameKo: "한국소비자원", startedOn: "2025-01-02" },
  { code: "ftc", nameKo: "공정거래위원회", startedOn: "2025-01-02" },
  { code: "fsc", nameKo: "금융위원회", startedOn: "2025-01-02" },
  { code: "fss", nameKo: "금융감독원", startedOn: "2025-01-02" },
  { code: "molit", nameKo: "국토교통부", startedOn: "2025-01-01" },
  { code: "msit", nameKo: "과학기술정보통신부", startedOn: "2025-01-01" },
  { code: "mois", nameKo: "행정안전부", startedOn: "2025-01-01" },
  {
    code: "motie", nameKo: "산업통상부", startedOn: "2025-01-01",
    renamed: { from: "산업통상자원부", on: "2025-10-01" },
  },
  { code: "mohw", nameKo: "보건복지부", startedOn: "2025-01-01" },
  { code: "mcst", nameKo: "문화체육관광부", startedOn: "2025-01-02" },
  { code: "mss", nameKo: "중소벤처기업부", startedOn: "2025-01-03" },
  {
    code: "moef", nameKo: "재정경제부", startedOn: "2025-01-01",
    renamed: { from: "기획재정부", on: "2026-01-02" },
  },
  { code: "moe", nameKo: "교육부", startedOn: "2025-01-01" },
  { code: "mpb", nameKo: "기획예산처", startedOn: "2026-01-02" },
  { code: "mcee", nameKo: "기후에너지환경부", startedOn: "2025-10-01" },
  { code: "moel", nameKo: "고용노동부", startedOn: "2025-01-01" },
  { code: "mafra", nameKo: "농림축산식품부", startedOn: "2025-01-01" },
  { code: "opm", nameKo: "국무조정실", startedOn: "2025-01-01" },
  { code: "kmcc", nameKo: "방송미디어통신위원회", startedOn: "2025-10-01" },
  { code: "pipc", nameKo: "개인정보보호위원회", startedOn: "2025-01-01" },
] as const;

export const AGENCY_CODES = AGENCIES.map((a) => a.code);

const BY_CODE = new Map(AGENCIES.map((a) => [a.code, a]));
export const getAgency = (code: string): Agency | undefined => BY_CODE.get(code);

/** 집계·목록용 이름. 여러 시기를 합친 숫자에 붙으므로 옛 이름을 함께 적습니다. */
export const agencyLabel = (a: Agency): string =>
  a.renamed ? `${a.nameKo}(${a.renamed.on} 이전 ${a.renamed.from})` : a.nameKo;

/** 한글명(옛 이름 포함) 또는 코드로 기관 코드를 해석합니다. 못 찾으면 undefined. */
export function resolveAgency(input: string): string | undefined {
  const q = input.trim();
  if (BY_CODE.has(q.toLowerCase())) return q.toLowerCase();
  const name = q.replace(/\s/g, "");
  const hit = AGENCIES.find((a) => a.nameKo === name || a.renamed?.from === name);
  return hit?.code;
}

/**
 * 입력 기관 목록을 코드로 정규화합니다.
 * @returns resolved: 유효 코드, unknown: 해석 실패한 입력값
 */
export function normalizeAgencies(input?: string[]): { resolved: string[]; unknown: string[] } {
  if (!input?.length) return { resolved: [], unknown: [] };
  const resolved: string[] = [];
  const unknown: string[] = [];
  for (const raw of input) {
    const code = resolveAgency(raw);
    if (code) {
      if (!resolved.includes(code)) resolved.push(code);
    } else {
      unknown.push(raw);
    }
  }
  return { resolved, unknown };
}
