"use client";

import { useEffect, useState } from "react";

/** 명령줄을 손으로 옮겨 적게 두지 않기 위한 복사 버튼. */
export default function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1800);
    return () => clearTimeout(t);
  }, [done]);

  return (
    <button
      type="button"
      className="copy"
      data-done={done}
      aria-label={`${label} 복사`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
        } catch {
          // 클립보드 권한이 없으면 사용자가 직접 선택해 복사할 수 있도록 둡니다.
        }
      }}
    >
      {done ? "복사됨" : "복사"}
    </button>
  );
}
