import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * 읽기 전용 Supabase 클라이언트.
 *
 * anon 키만 사용합니다 — 대상 테이블/뷰의 RLS 정책이 SELECT 만 허용하므로
 * service_role 키를 배포 환경에 둘 이유가 없습니다. (PRD NFR-3)
 *
 * **첫 사용 시점에 만듭니다.** 모듈 스코프에서 환경변수를 검사하고 throw 하면,
 * 동적 라우트인데도 Next 가 빌드의 "Collecting page data" 단계에서 모듈을 평가하는 탓에
 * **빌드가 런타임 시크릿에 의존**하게 됩니다. 실제로 환경변수가 빌드 단계에 노출되지 않는
 * 배포 환경에서 `Failed to collect page data for /[transport]` 로 빌드가 깨졌습니다.
 * 지연 생성하면 빌드는 시크릿 없이도 통과하고, 설정 누락은 첫 조회 때 드러납니다.
 *
 * 생성된 인스턴스는 모듈 스코프에 캐시되어 Fluid Compute 의 인스턴스 재사용 이점을
 * 그대로 받습니다. (PLAN §7 콜드스타트)
 */
let cached: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (cached) return cached;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      "SUPABASE_URL / SUPABASE_ANON_KEY 환경변수가 없습니다. .env.example 을 참고해 설정하세요."
    );
  }

  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
