import { createClient } from "@supabase/supabase-js";

/**
 * 읽기 전용 Supabase 클라이언트.
 *
 * anon 키만 사용합니다 — 대상 테이블/뷰의 RLS 정책이 SELECT 만 허용하므로
 * service_role 키를 배포 환경에 둘 이유가 없습니다. (PRD NFR-3)
 *
 * 모듈 스코프에 두어 Fluid Compute 의 인스턴스 재사용 이점을 받습니다. (PLAN §7 콜드스타트)
 */
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;

if (!url || !key) {
  throw new Error(
    "SUPABASE_URL / SUPABASE_ANON_KEY 환경변수가 없습니다. .env.example 을 참고해 설정하세요."
  );
}

export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
