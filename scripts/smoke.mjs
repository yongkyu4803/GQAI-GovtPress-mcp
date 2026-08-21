/**
 * MCP 툴 스모크 테스트.
 * Streamable HTTP 로 initialize → tools/list → 각 툴 호출을 수행하고 결과를 요약합니다.
 * 사용: node scripts/smoke.mjs [endpoint]
 */
const ENDPOINT = process.argv[2] ?? "http://localhost:3000/mcp";

let id = 0;
let sessionId = null;

async function rpc(method, params) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });

  const sid = res.headers.get("mcp-session-id");
  if (sid) sessionId = sid;

  const raw = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 400)}`);

  // SSE 프레이밍이면 data: 라인만 추출
  const payload = raw.startsWith("event:") || raw.startsWith("data:")
    ? raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("")
    : raw;

  const json = JSON.parse(payload);
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

async function notify(method, params) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  await fetch(ENDPOINT, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method, params }) });
}

const text = (r) => r.content.map((c) => c.text).join("\n");
const approxTokens = (s) => Math.round(s.length / 2.2); // 한글 혼합 텍스트 대략치

const cases = [
  ["press_list_agencies", {}],
  ["press_search", { query: "가계부채", limit: 5 }],
  ["press_search", { query: "금융", agencies: ["금융위원회", "fss"], from: "2026-06-01", to: "2026-06-30", limit: 20 }],
  ["press_search", { query: "존재하지않는키워드xyz", limit: 5 }],
  ["press_search", { query: "인사", from: "2025-01-01", to: "2025-06-30", limit: 5 }],
  ["press_search", { agencies: ["없는기관"], limit: 3 }],
  ["press_latest", { days: 3, limit_per_agency: 2 }],
  ["press_get", { source_url: null }],
  ["press_daily_briefing", { date: "2026-08-19" }],
  ["press_daily_briefing", { date: "2026-08-15" }],
  ["press_stats", { group_by: "agency" }],
  ["press_stats", { from: "2026-03-01", to: "2026-05-31", group_by: "month" }],
  ["press_coverage", { from: "2026-07-20", to: "2026-08-20" }],
];

const run = async () => {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "0" },
  });
  await notify("notifications/initialized", {});

  console.log(`서버: ${init.serverInfo.name} v${init.serverInfo.version}`);
  console.log(`인스트럭션: ${init.instructions ? `${init.instructions.length}자 제공됨` : "없음"}\n`);

  const { tools } = await rpc("tools/list", {});
  console.log(`등록된 툴 ${tools.length}개: ${tools.map((t) => t.name).join(", ")}\n`);

  // press_get 은 검색 결과의 실제 URL 이 필요하므로 먼저 하나 확보
  const first = await rpc("tools/call", { name: "press_search", arguments: { limit: 1 } });
  const url = text(first).match(/https?:\/\/\S+/)?.[0];

  let failures = 0;
  for (const [name, args] of cases) {
    const a = name === "press_get" && args.source_url === null ? { source_url: url } : args;
    try {
      const r = await rpc("tools/call", { name, arguments: a });
      const t = text(r);
      // 툴은 DB 오류를 예외가 아니라 사용자 친화 문구로 돌려주므로 본문으로 판정합니다.
      if (/데이터베이스 오류가 발생했습니다/.test(t)) {
        failures++;
        console.log(`── ${name} DB오류: ${t.split("\n")[0]}\n`);
        continue;
      }
      console.log(`── ${name} ${JSON.stringify(a).slice(0, 90)}`);
      console.log(`   ${t.split("\n").length}줄 / ~${approxTokens(t)}토큰`);
      console.log(t.split("\n").slice(0, 4).map((l) => `   │ ${l}`).join("\n"));
      console.log("");
    } catch (e) {
      failures++;
      console.log(`── ${name} 실패: ${e.message}\n`);
    }
  }
  console.log(failures ? `실패 ${failures}건` : "전 케이스 통과");
  process.exit(failures ? 1 : 0);
};

run().catch((e) => { console.error("치명적 오류:", e.message); process.exit(1); });
