import { allHotels, hotelCodeOf } from './hotelDb';
import { MARKET_ONLY_RULES } from './marketOnlyRates';

/**
 * 호텔 타리프(월별 요금 캘린더) 목데이터 — 기획: docs/plan/feature-hotel-tariff-calendar.md (2026-12-04, 1.5차).
 * 실서비스: ELLIS에 등록된 직계약 호텔의 계약 요금·재고·판매 제한(만실·온리퀘스트·최소 숙박)을
 *   로그인한 여행사의 판매 규칙(Include/Exclude, 마켓 전용요금, 마크업)으로 계산한 청구 금액으로 보여 준다.
 * 프로토타입: 호텔 기준가(hotelDb base)에서 요일·연말 가중과 결정론적 변동으로 일별 요금을 만든다.
 *   요금제 구성은 룸 리스트(지목 호텔 검색)와 같다. **프로토타입 · 폐기 가능.**
 */

export type DayStatus = 'available' | 'on_request' | 'sold_out' | 'closed';

export interface TariffPlan {
  id: string;
  roomType: string;
  plan: string;
  meal: 'breakfast' | 'room_only';
  refundable: boolean;
  marketOnly?: boolean;
  factor: number;
}

export interface TariffDay {
  date: string;
  /** 1실 1박 청구 금액(세금 포함) — 판매 불가면 null */
  rate: number | null;
  status: DayStatus;
  /** 최소 숙박일 (2 이상일 때만) */
  minStay?: number;
}

export interface TariffHotel {
  id: string;
  code: string;
  name: string;
  city: string;
  cityKo: string;
  star: number;
  currency: string;
  /** 시연: 호텔이 타리프 공개를 허용하지 않은 경우 */
  restricted: boolean;
}

/** 시연용 — 타리프를 제공하지 않는 호텔 (실서비스: ELLIS 호텔별 "타리프 공개" 설정) */
const RESTRICTED = new Set(['HTL-TYO-02']);

export function tariffHotels(): TariffHotel[] {
  return allHotels().map((h) => ({
    id: h.id,
    code: hotelCodeOf(h.id),
    name: h.name,
    city: h.city.nameEn,
    cityKo: h.city.destination,
    star: h.star,
    currency: h.city.currency,
    restricted: RESTRICTED.has(h.id),
  }));
}

export function plansOf(hotelId: string): TariffPlan[] {
  const h = allHotels().find((x) => x.id === hotelId);
  if (!h) return [];
  const room = h.roomType ?? '스탠다드 트윈';
  const plans: TariffPlan[] = [
    { id: 'p1', roomType: room, plan: '베스트 플렉시블', meal: 'room_only', refundable: true, factor: 1 },
    { id: 'p2', roomType: room, plan: '논리펀더블 특가', meal: 'room_only', refundable: false, factor: 0.85 },
    { id: 'p3', roomType: h.roomType ? `${h.roomType} - High Floor` : '디럭스 킹', plan: '조식 포함 플렉시블', meal: 'breakfast', refundable: true, factor: 1.28 },
    { id: 'p4', roomType: '이그제큐티브 스위트', plan: '스위트 조식 포함', meal: 'breakfast', refundable: true, factor: 1.9 },
  ];
  const mo = MARKET_ONLY_RULES.find((r) => r.hotelId === hotelId);
  if (mo) plans.splice(1, 0, { id: 'mo', roomType: room, plan: mo.planName, meal: 'room_only', refundable: true, marketOnly: true, factor: mo.factor });
  return plans;
}

const hash = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return (x >>> 0) / 4294967295;
};

const roundFor = (v: number, cur: string) => {
  if (cur === 'KRW' || cur === 'VND') return Math.round(v / 100) * 100;
  if (cur === 'JPY') return Math.round(v / 10) * 10;
  return Math.round(v * 100) / 100;
};

export function daysInMonth(ym: string): string[] {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(y, m, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`);
}

/** 연말연시 성수기 (시연 규칙) */
const isPeak = (d: string) => {
  const md = d.slice(5);
  return md >= '12-24' || md <= '01-03';
};

/** 호텔 · 요금제 · 월 → 일별 요금. 같은 입력이면 항상 같은 값 */
export function tariffMonth(hotelId: string, plan: TariffPlan, ym: string, today: string): TariffDay[] {
  const h = allHotels().find((x) => x.id === hotelId);
  if (!h) return [];
  const cur = h.city.currency;
  return daysInMonth(ym).map((date) => {
    if (date < today) return { date, rate: null, status: 'closed' as DayStatus };
    const dow = new Date(`${date}T00:00:00`).getDay();
    const weekend = dow === 5 || dow === 6;
    const peak = isPeak(date);
    const r = hash(`${hotelId}|${plan.id}|${date}`);
    const hd = hash(`${hotelId}|${date}`); // 호텔 전체 만실 여부는 요금제와 무관하게 같게
    let status: DayStatus = 'available';
    if (hd < (peak ? 0.16 : 0.05)) status = 'sold_out';
    else if (r < 0.05) status = 'on_request';
    else if (!plan.refundable && (peak || r > 0.93)) status = 'closed'; // 특가는 성수기 판매 중지
    const vary = 0.96 + hash(`${hotelId}|v|${date}`) * 0.08;
    const factor = plan.factor * (weekend ? 1.18 : 1) * (peak ? 1.32 : 1) * vary;
    const rate = status === 'sold_out' || status === 'closed' ? null : roundFor(h.base * factor * 1.12 * 1.1, cur);
    const md = date.slice(5);
    const minStay = md >= '12-30' || md <= '01-02' ? 2 : undefined;
    return { date, rate, status, minStay };
  });
}

/** 날짜별 최저 판매 요금 (선택한 요금제들 중 판매 가능한 것) */
export function lowestByDay(rows: { plan: TariffPlan; days: TariffDay[] }[]): TariffDay[] {
  if (rows.length === 0) return [];
  return rows[0].days.map((_, i) => {
    const cands = rows.map((r) => r.days[i]).filter((d) => d.rate !== null);
    const date = rows[0].days[i].date;
    if (cands.length === 0) {
      const any = rows.map((r) => r.days[i]);
      const status: DayStatus = any.some((d) => d.status === 'sold_out') ? 'sold_out' : 'closed';
      return { date, rate: null, status };
    }
    const best = cands.reduce((a, b) => ((a.rate ?? Infinity) <= (b.rate ?? Infinity) ? a : b));
    const allRq = cands.every((d) => d.status === 'on_request');
    return { ...best, status: allRq ? 'on_request' : 'available' };
  });
}

// ───────────── 관심 호텔 · 메일 구독 (이 브라우저에 저장) ─────────────
const FAV_KEY = 'omh_tariff_fav';
const SUB_KEY = 'omh_tariff_sub';

export function loadFavs(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? 'null');
    if (Array.isArray(v)) return v;
  } catch {
    // 무시
  }
  return ['HTL-TYO-09', 'HTL-OSA-08'];
}
export function saveFavs(ids: string[]) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(ids));
  } catch {
    // 무시
  }
}

export interface TariffSubscription {
  on: boolean;
  frequency: 'daily' | 'weekly';
  months: 1 | 2 | 3;
  recipients: string[];
}
export function loadSub(defaultEmail: string): TariffSubscription {
  try {
    const v = JSON.parse(localStorage.getItem(SUB_KEY) ?? 'null');
    if (v && typeof v === 'object') return v as TariffSubscription;
  } catch {
    // 무시
  }
  return { on: false, frequency: 'weekly', months: 2, recipients: [defaultEmail] };
}
export function saveSub(s: TariffSubscription) {
  try {
    localStorage.setItem(SUB_KEY, JSON.stringify(s));
  } catch {
    // 무시
  }
}

// ───────────── 엑셀(CSV) 내보내기 ─────────────
const esc = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 타리프 표 양식 — 요금제가 행, 날짜가 열. 실서비스는 같은 양식의 xlsx */
export function tariffCsvSection(h: TariffHotel, ym: string, today: string, agency: string, ko: boolean): string[] {
  const plans = plansOf(h.id);
  const days = daysInMonth(ym);
  const lines: string[] = [];
  lines.push(esc(ko ? `호텔 타리프 · ${h.name} [${h.code}]` : `Hotel tariff · ${h.name} [${h.code}]`));
  lines.push(esc(ko ? `월 ${ym} · 통화 ${h.currency} · 1실 1박 청구 금액(세금 포함) · ${agency} 전용 · 생성 ${today}` : `Month ${ym} · Currency ${h.currency} · Billing amount per room per night incl. tax · For ${agency} · Generated ${today}`));
  lines.push([ko ? '객실' : 'Room type', ko ? '요금제' : 'Rate plan', ko ? '식사' : 'Meal', ko ? '취소' : 'Cancellation', ...days.map((d) => d.slice(8))].map(esc).join(','));
  plans.forEach((p) => {
    const row = tariffMonth(h.id, p, ym, today).map((d) =>
      d.rate !== null ? (d.status === 'on_request' ? `RQ ${d.rate}` : d.rate) : d.status === 'sold_out' ? (ko ? '만실' : 'Full') : '-',
    );
    lines.push([
      p.roomType,
      `${p.plan}${p.marketOnly ? ' (Market Only)' : ''}`,
      p.meal === 'breakfast' ? (ko ? '조식 포함' : 'Breakfast') : ko ? '조식 불포함' : 'Room only',
      p.refundable ? (ko ? '무료 취소' : 'Free cancellation') : ko ? '환불 불가' : 'Non-refundable',
      ...row,
    ].map(esc).join(','));
  });
  lines.push(esc(ko ? '참고용 요금입니다. 예약 시점의 요금과 재고가 우선합니다. RQ = 온리퀘스트, - = 판매 안 함. 외부 공개 금지.' : 'Reference rates. Rates and availability at booking prevail. RQ = on request, - = not on sale. Confidential.'));
  return lines;
}

export function downloadCsv(filename: string, lines: string[]) {
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
