import { after } from "next/server";

/**
 * 도구별 호출 집계. 공개 서버의 이상 사용량 증가를 확인하기 위한 것이다.
 *
 * 저장: 시각(시간 단위), 도구 이름, 프로그램 종류, 국가, 성공 여부, 응답 시간.
 * 저장하지 않음: 검색어와 도구 인자, IP, 이용자 식별 정보.
 *
 * 응답을 보낸 뒤에 기록하고, 기록에 실패해도 도구 응답에는 영향을 주지 않는다.
 * MCP_USAGE_TOKEN 이 없으면(로컬 개발 등) 아무것도 기록하지 않는다.
 */

type Handler = (req: Request) => Response | Promise<Response>;
type Kind = "tool" | "connect" | "blocked";
interface UsageEvent {
  kind: Kind;
  name: string;
  client: string;
  country: string;
  failed: boolean;
  ms: number;
}

/** 이름을 지어내 표를 부풀리지 못하도록 아는 메서드만 그대로 적는다. */
const METHODS = new Set([
  "initialize",
  "ping",
  "server/discover",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "prompts/list",
  "prompts/get",
  "notifications/initialized",
  "notifications/cancelled",
  "subscriptions/listen",
]);

const MAX_EVENTS = 50;

function clientName(req: Request): string {
  const product = (req.headers.get("user-agent") ?? "").split(/[/\s(]/)[0] ?? "";
  return product.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 32) || "unknown";
}

function parseCalls(body: string, tools: ReadonlySet<string>): { kind: Kind; name: string }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [{ kind: "connect", name: "invalid" }];
  }
  const messages = Array.isArray(parsed) ? parsed.slice(0, MAX_EVENTS) : [parsed];
  return messages.map((message) => {
    const m = message as { method?: unknown; params?: { name?: unknown } } | null;
    if (m?.method === "tools/call") {
      const name = m.params?.name;
      return { kind: "tool", name: typeof name === "string" && tools.has(name) ? name : "unknown" };
    }
    const method = m?.method;
    return { kind: "connect", name: typeof method === "string" && METHODS.has(method) ? method : "other" };
  });
}

/** HTTP 200 이어도 본문에 오류가 담길 수 있어 JSON-RPC 결과를 함께 본다. */
function bodyFailed(text: string): boolean {
  const payloads = text.startsWith("{") || text.startsWith("[")
    ? [text]
    : text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5));
  return payloads.some((payload) => {
    try {
      const data: unknown = JSON.parse(payload);
      return (Array.isArray(data) ? data : [data]).some(
        (m: { error?: unknown; result?: { isError?: unknown } } | null) =>
          Boolean(m?.error) || m?.result?.isError === true
      );
    } catch {
      return false;
    }
  });
}

async function send(server: string, events: UsageEvent[]): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY;
  const token = process.env.MCP_USAGE_TOKEN;
  if (!url || !key || !token) return;

  const res = await fetch(`${url}/rest/v1/rpc/mcp_usage_log`, {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify({ p_token: token, p_server: server, p_events: events }),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) console.warn(`[usage] 기록 실패: HTTP ${res.status}`);
}

export function withUsage(server: string, toolNames: readonly string[], handler: Handler): Handler {
  const tools = new Set(toolNames);

  return async (req) => {
    const started = Date.now();
    // 핸들러가 본문을 읽기 전에 복제해 둔다.
    const body = req.method === "POST" ? req.clone().text().catch(() => "") : null;

    const res = await handler(req);

    try {
      const calls = body === null ? [{ kind: "connect" as const, name: req.method }] : parseCalls(await body, tools);
      const isTool = calls.some((c) => c.kind === "tool");
      // 도구 호출만 응답 본문을 확인한다. 구독 스트림은 끝나지 않을 수 있어 읽지 않는다.
      const settled = isTool && res.body
        ? res.clone().text().then((text) => ({ failed: bodyFailed(text), ms: Date.now() - started }))
        : Promise.resolve({ failed: false, ms: Date.now() - started });
      settled.catch(() => {});

      const client = clientName(req);
      const country = req.headers.get("x-vercel-ip-country") ?? "ZZ";

      after(async () => {
        try {
          const { failed, ms } = await settled;
          await send(
            server,
            calls.map((c) => ({
              ...c,
              kind: res.status === 429 ? "blocked" : c.kind,
              client,
              country,
              failed: failed || res.status >= 400,
              ms,
            }))
          );
        } catch (e) {
          console.warn("[usage] 기록 실패:", e instanceof Error ? e.message : e);
        }
      });
    } catch (e) {
      console.warn("[usage] 기록 준비 실패:", e instanceof Error ? e.message : e);
    }

    return res;
  };
}
