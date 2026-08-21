export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "4rem auto", padding: "0 1.5rem", lineHeight: 1.7 }}>
      <h1 style={{ fontSize: "1.5rem", marginBottom: "0.25rem" }}>govtpress-mcp</h1>
      <p style={{ color: "#666", marginTop: 0 }}>대한민국 정부 보도자료 조회 MCP 서버</p>

      <p>
        12개 정부기관 보도자료의 <strong>제목 색인</strong>을 제공합니다. 본문·요약은 포함하지
        않으며, 내용은 각 보도자료의 원문 링크에서 확인합니다.
      </p>

      <h2 style={{ fontSize: "1rem" }}>엔드포인트</h2>
      <pre style={{ background: "#f5f5f5", padding: "0.75rem", borderRadius: 6, overflowX: "auto" }}>
        <code>/mcp</code>
      </pre>

      <h2 style={{ fontSize: "1rem" }}>등록</h2>
      <pre style={{ background: "#f5f5f5", padding: "0.75rem", borderRadius: 6, overflowX: "auto" }}>
        <code>claude mcp add --transport http govtpress &lt;이 사이트 주소&gt;/mcp</code>
      </pre>

      <p style={{ color: "#666", fontSize: "0.9rem" }}>
        읽기 전용입니다. 자세한 내용은 저장소의 README를 참고하세요.
      </p>
    </main>
  );
}
