/**
 * KST 날짜 유틸 — 타임존 처리의 단일 진실 공급원. (PLAN §7 리스크 1)
 *
 * 통합 뷰 press_releases_unified.published_on 은 이미 KST 기준 date 이므로
 * 이 레이어에서는 순수한 'YYYY-MM-DD' 문자열 산술만 다룹니다.
 * Date 객체의 로컬 타임존이 개입하지 않도록 모든 연산을 UTC 기준으로 수행합니다.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateString(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && toDateString(d) === s;
}

function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** 오늘 (Asia/Seoul 기준) */
export function todayKst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateString(d);
}

/** a - b (일수). a 가 더 최근이면 양수. */
export function diffDays(a: string, b: string): number {
  const ms = new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/** 0=일 … 6=토 */
export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** 토요일은 정부 보도자료 발행이 없는 날입니다 — 수집 누락이 아닙니다. (PRD AC-2.3 / AC-7.1) */
export function isSaturday(date: string): boolean {
  return dayOfWeek(date) === 6;
}

const DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];
export const dowKo = (date: string): string => DOW_KO[dayOfWeek(date)];

/** [from, to] 구간의 날짜를 모두 열거합니다. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 구간이 특정 기준일을 걸치는지 (경고 발동 조건 판정용) */
export function spans(from: string, to: string, pivot: string): boolean {
  return from < pivot && to >= pivot;
}
