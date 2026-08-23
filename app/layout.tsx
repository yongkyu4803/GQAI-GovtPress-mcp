import type { Metadata } from "next";
import { Gowun_Batang, IBM_Plex_Mono, IBM_Plex_Sans_KR } from "next/font/google";

import "./globals.css";

/**
 * 정부 문서 색인이라는 성격에 맞춰, 표제에는 바탕계열 한글 세리프를 씁니다.
 * 코드·식별자는 모노스페이스로 고정해 사용자가 그대로 옮겨 쓸 수 있게 합니다.
 */
// subsets 를 지정하지 않아야 한글 유니코드 레인지까지 실립니다 —
// next/font 의 타입은 이 폰트들의 korean 서브셋을 노출하지 않습니다.
// 대신 preload 를 끄고, 브라우저가 필요한 구간만 내려받게 둡니다.
const display = Gowun_Batang({
  variable: "--font-display",
  weight: ["400", "700"],
  display: "swap",
  preload: false,
});

const body = IBM_Plex_Sans_KR({
  variable: "--font-body",
  weight: ["400", "500", "600"],
  display: "swap",
  preload: false,
});

const mono = IBM_Plex_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "govtpress-mcp — 정부 보도자료 색인",
  description:
    "대한민국 12개 정부기관 보도자료를 제목 수준으로 색인하는 읽기 전용 MCP 서버. 기관·제목·발행일·원문 URL을 제공합니다.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
