import { headers } from "next/headers";

import { AGENCIES } from "@/lib/agencies";
import { BACKFILL_END, DATA_START, DEPARTMENT_CUTOFF } from "@/lib/constants";
import { agencySummary, lastCollection } from "@/lib/queries";
import CopyButton from "./copy-button";

// 접속한 호스트로 엔드포인트를 만들어야 하므로 요청 시점에 렌더링합니다.
export const dynamic = "force-dynamic";

const TOOLS = [
  ["press_search", "제목 키워드·기관·기간·부서로 검색"],
  ["press_latest", "최근 N일 발행분과 수집 신선도 경고"],
  ["press_get", "id 또는 원문 URL로 단건 메타데이터"],
  ["press_daily_briefing", "특정 날짜 발행분을 기관별로 묶어 반환"],
  ["press_list_agencies", "기관별 코드·누적 건수·수집 시작일"],
  ["press_stats", "기간·기관·시간단위별 발행량 집계"],
  ["press_coverage", "미수집일과 기관별 수집 실패 이력"],
] as const;

/** 수록 현황은 이 서버가 살아 있는지 보여주는 지표이기도 합니다. 실패해도 페이지는 뜹니다. */
async function loadLedger() {
  try {
    const [summary, collection] = await Promise.all([agencySummary(), lastCollection()]);
    return {
      total: summary.reduce((n, s) => n + Number(s.total), 0),
      latest: summary.reduce((d, s) => (s.last_on > d ? s.last_on : d), ""),
      collectedOn: collection?.target_date ?? null,
    };
  } catch {
    return null;
  }
}

export default async function Home() {
  const host = (await headers()).get("host") ?? "gqai-govtpress-mcp.vercel.app";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;
  const endpoint = `${origin}/mcp`;
  const register = `claude mcp add --transport http govtpress ${endpoint}`;
  const ledger = await loadLedger();

  return (
    <main className="sheet">
      <header className="masthead rise">
        <div>
          <h1 className="wordmark">govtpress-mcp</h1>
          <p className="tagline">
            대한민국 20개 정부기관 보도자료를
            <br />
            제목 수준으로 색인하는 MCP 서버
          </p>
        </div>
        <div className="seal" aria-hidden="true">
          <span>
            읽기
            <br />
            전용
          </span>
        </div>
      </header>

      <section className="section rise" style={{ animationDelay: "80ms" }}>
        <div className="section-no">01</div>
        <div>
          <h2 className="section-title">연결</h2>
          <div className="field">
            <div className="field-label">endpoint</div>
            <div className="slab">
              <code>{endpoint}</code>
              <CopyButton value={endpoint} label="엔드포인트" />
            </div>
          </div>
          <div className="field">
            <div className="field-label">register</div>
            <div className="slab">
              <code>{register}</code>
              <CopyButton value={register} label="등록 명령" />
            </div>
          </div>
        </div>
      </section>

      <section className="section rise" style={{ animationDelay: "160ms" }}>
        <div className="section-no">02</div>
        <div>
          <h2 className="section-title">수록 범위</h2>
          {ledger ? (
            <dl className="ledger">
              <div>
                <dt>수록</dt>
                <dd>
                  {ledger.total.toLocaleString("ko-KR")}
                  <small> 건</small>
                </dd>
              </div>
              <div>
                <dt>기관</dt>
                <dd>
                  {AGENCIES.length}
                  <small> 개</small>
                </dd>
              </div>
              <div>
                <dt>최신 발행</dt>
                <dd>
                  <small>{ledger.latest || "—"}</small>
                </dd>
              </div>
              <div>
                <dt>최신 수집</dt>
                <dd>
                  <small>{ledger.collectedOn ?? "확인 불가"}</small>
                </dd>
              </div>
            </dl>
          ) : (
            <p className="lede">
              수록 현황을 불러오지 못했습니다. 데이터베이스 연결을 확인하세요 — 도구 호출도 함께
              실패하는 상태일 수 있습니다.
            </p>
          )}
          <p className="lede" style={{ marginTop: "1.15rem", marginBottom: 0 }}>
            {DATA_START}부터 수록합니다. {BACKFILL_END}까지는 기관 게시판을 소급 수집해 채운
            구간이고, 이후는 하루 단위 수집분입니다. 일 단위 수집에는 누락이 섞여 있어(2026-07
            실측 약 5%) 건수는 하한으로 보세요.
          </p>
          <div className="agencies">
            {AGENCIES.map((a) => (
              <span key={a.code}>
                <b>{a.code}</b>
                {a.nameKo}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="section rise" style={{ animationDelay: "240ms" }}>
        <div className="section-no">03</div>
        <div>
          <h2 className="section-title">도구 7개</h2>
          <div className="tools">
            {TOOLS.map(([name, desc]) => (
              <div className="tool" key={name}>
                <code>{name}</code>
                <p>{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section rise" style={{ animationDelay: "320ms" }}>
        <div className="section-no">04</div>
        <div>
          <h2 className="section-title">제공하지 않는 것</h2>
          <ul className="caveats">
            <li>
              <b>본문과 요약이 없습니다.</b>
              <span>
                &ldquo;무엇이 언제 발표됐는지&rdquo; 찾아주는 색인입니다. 내용은 각 결과의 원문
                링크에서 확인하세요.
              </span>
            </li>
            <li>
              <b>검색은 제목만 대상입니다.</b>
              <span>제목에 없는 단어로는 찾을 수 없습니다. 결과가 없으면 더 짧은 키워드로 다시 시도하세요.</span>
            </li>
            <li>
              <b>첨부파일(PDF·HWP)은 다루지 않습니다.</b>
              <span>담당부서는 {DEPARTMENT_CUTOFF} 이전 자료에만 있습니다.</span>
            </li>
          </ul>
        </div>
      </section>

      <footer className="colophon">
        <span>READ-ONLY · MCP STREAMABLE HTTP</span>
        <a href="https://github.com/yongkyu4803/GQAI-GovtPress-mcp">GITHUB</a>
      </footer>
    </main>
  );
}
