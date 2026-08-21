import type { VercelConfig } from "@vercel/config/v1";

/**
 * Supabase 프로젝트가 ap-northeast-2(서울)에 있으므로 함수도 icn1 에 고정합니다.
 * 조회 전용 상태 비저장 서버라 Redis 등 외부 의존은 없습니다.
 */
export const config: VercelConfig = {
  framework: "nextjs",
  regions: ["icn1"],
};
