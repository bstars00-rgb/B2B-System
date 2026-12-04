import { allHotels, hotelCodeOf } from './hotelDb';
import { MARKET_ONLY_RULES } from './marketOnlyRates';

/**
 * 호텔 타리프 목데이터 — 기획: docs/plan/feature-hotel-tariff-calendar.md (1.5차), QA: docs/test/qa-hotel-tariff.md
 *
 * 실서비스 전제 (Aiden 2026-12-04):
 *   타리프는 저장된 표가 아니라 ELLIS가 **조회할 때마다 실시간으로 계산**한다(재고·판매 제한·여행사 판매 규칙·마크업).
 *   날짜 수 × 룸타입 × 요금제만큼 계산이 늘어 서버 부하가 크다 → **한 번 조회는 최대 1개월(31일)**,
 *   조회 버튼을 눌러야 계산, 같은 조건은 10분 동안 결과 재사용, 사용자당 조회 한도.
 *   요금은 룸타입·요금제·인원별로 다르다 → 룸타입 × 요금제 행, 인원 초과 룸타입 제외, 요금제별 판매 제한.
 * 프로토타입: 호텔 기준가에서 룸타입·요금제·인원·요일·성수기 가중과 결정론적 변동으로 만든다. **프로토타입 · 폐기 가능.**
 */

/** 한 번 조회할 수 있는 최대 일수 (1개월) */
export const MAX_DAYS = 31;
/** 시작일 한도 — 오늘부터 365일(판매 기간) */
export const MAX_AHEAD_DAYS = 365;
/** 같은 조건(호텔·기간·인원) 결과 재사용 시간 */
export const CACHE_MINUTES = 10;
/** 사용자당 조회 한도: QUERY_WINDOW_MIN분에 QUERY_LIMIT건 (재사용 결과는 세지 않음) */
export const QUERY_LIMIT = 20;
export const QUERY_WINDOW_MIN = 10;
/** 관심 호텔 최대 수 — 일괄 다운로드·메일 구독 대상 */
export const MAX_FAVS = 10;

export type DayStatus = 'available' | 'on_request' | 'sold_out' | 'closed';

export interface TariffRoom {
  id: string;
  name: string;
  /** 최대 성인 수 */
  maxAdults: number;
  /** 최대 인원 (성인 + 아동) */
  maxOcc: number;
  factor: number;
}

export interface TariffPlan {
  id: string;
  roomId: string;
  roomName: string;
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

export interface TariffRow {
  plan: TariffPlan;
  days: TariffDay[];
}

export interface TariffQuery {
  hotelId: string;
  start: string;
  end: string;
  /** 객실당 성인 */
  adults: number;
  /** 객실당 아동 */
  children: number;
}

export interface TariffResult {
  query: TariffQuery;
  dates: string[];
  rooms: TariffRoom[];
  rows: TariffRow[];
  /** 인원 조건 때문에 뺀 룸타입 */
  excluded: { room: TariffRoom; reason: 'adults' | 'occupancy' }[];
  fetchedAt: number;
}

export type TariffAccess = 'ok' | 'restricted' | 'third_party';

export interface TariffHotel {
  id: string;
  code: string;
  name: string;
  city: string;
  cityKo: string;
  star: number;
  currency: string;
  access: TariffAccess;
}

/** 시연용 — 호텔이 타리프 공개를 허용하지 않음 (실서비스: ELLIS 호텔별 "타리프 공개" 설정) */
const RESTRICTED = new Set(['HTL-TYO-02']);
/** 시연용 — 3rd party 공급 호텔. 날짜마다 외부 공급사를 호출해야 해서 타리프 제외 */
const THIRD_PARTY = new Set(['HTL-TYO-05', 'HTL-OSA-13']);

export function tariffAccess(hotelId: string): TariffAccess {
  if (THIRD_PARTY.has(hotelId)) return 'third_party';
  if (RESTRICTED.has(hotelId)) return 'restricted';
  return 'ok';
}

export function tariffHotels(): TariffHotel[] {
  return allHotels().map((h) => ({
    id: h.id,
    code: hotelCodeOf(h.id),
    name: h.name,
    city: h.city.nameEn,
    cityKo: h.city.destination,
    star: h.star,
    currency: h.city.currency,
    access: tariffAccess(h.id),
  }));
}

const hash = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  // 마지막 글자만 다른 입력(연속 날짜)이 비슷한 값으로 몰리지 않게 섞는다 (fmix32)
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
};

const roundFor = (v: number, cur: string) => {
  if (cur === 'KRW' || cur === 'VND') return Math.round(v / 100) * 100;
  if (cur === 'JPY') return Math.round(v / 10) * 10;
  return Math.round(v * 100) / 100;
};

// ───────────── 날짜 ─────────────
const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}
/** start~end 포함 일수 */
export function spanDays(start: string, end: string): number {
  return Math.round((new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime()) / 86400000) + 1;
}
export function datesBetween(start: string, end: string): string[] {
  const n = spanDays(start, end);
  return n < 1 ? [] : Array.from({ length: n }, (_, i) => addDays(start, i));
}

export type RangeError = 'invalid' | 'start_past' | 'too_far' | 'end_before_start' | 'too_long';
/** 조회 기간 검사 — 화면 입력 제한과 별도로 한 번 더 막는다 (서버도 같은 규칙) */
export function validateRange(start: string, end: string, today: string): RangeError | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 'invalid';
  if (start < today) return 'start_past';
  if (start > addDays(today, MAX_AHEAD_DAYS)) return 'too_far';
  if (end < start) return 'end_before_start';
  if (spanDays(start, end) > MAX_DAYS) return 'too_long';
  return null;
}

// ───────────── 룸타입 × 요금제 ─────────────
const ROOM_POOL: Omit<TariffRoom, 'id'>[] = [
  { name: 'Standard Twin', maxAdults: 2, maxOcc: 3, factor: 1.06 },
  { name: 'Deluxe Twin', maxAdults: 2, maxOcc: 3, factor: 1.32 },
  { name: 'Triple Room', maxAdults: 3, maxOcc: 4, factor: 1.48 },
  { name: 'Junior Suite', maxAdults: 3, maxOcc: 4, factor: 2.05 },
];

export function roomsOf(hotelId: string): TariffRoom[] {
  const h = allHotels().find((x) => x.id === hotelId);
  if (!h) return [];
  const main: TariffRoom = { id: 'r1', name: h.roomType ?? 'Standard Double', maxAdults: 2, maxOcc: 3, factor: 1 };
  const extra = 2 + Math.floor(hash(`${hotelId}|rooms`) * 2); // 2~3개
  const picked = [...ROOM_POOL]
    .filter((r) => r.name.toLowerCase() !== main.name.toLowerCase())
    .sort((a, b) => hash(`${hotelId}|${a.name}`) - hash(`${hotelId}|${b.name}`))
    .slice(0, extra)
    .sort((a, b) => a.factor - b.factor);
  return [main, ...picked.map((r, i) => ({ ...r, id: `r${i + 2}` }))];
}

export function plansOf(hotelId: string): TariffPlan[] {
  const rooms = roomsOf(hotelId);
  const mo = MARKET_ONLY_RULES.find((r) => r.hotelId === hotelId);
  const out: TariffPlan[] = [];
  rooms.forEach((r, i) => {
    const base = { roomId: r.id, roomName: r.name };
    out.push({ ...base, id: `${r.id}-flex`, plan: '베스트 플렉시블', meal: 'room_only', refundable: true, factor: 1 });
    if (i === 0 && mo) out.push({ ...base, id: `${r.id}-mo`, plan: mo.planName, meal: 'room_only', refundable: true, marketOnly: true, factor: mo.factor });
    if (r.factor < 2 && hash(`${hotelId}|${r.id}|nrf`) > 0.25)
      out.push({ ...base, id: `${r.id}-nrf`, plan: '논리펀더블 특가', meal: 'room_only', refundable: false, factor: 0.85 });
    if (hash(`${hotelId}|${r.id}|bf`) > 0.2)
      out.push({ ...base, id: `${r.id}-bf`, plan: '조식 포함 플렉시블', meal: 'breakfast', refundable: true, factor: 1.2 });
  });
  return out;
}

/** 인원 가중 (객실당) — 1인 사용 할인, 3인 엑스트라 베드, 아동 1명당 가산 */
const occFactor = (adults: number, children: number) => (adults <= 1 ? 0.9 : adults === 2 ? 1 : 1.28 + (adults - 3) * 0.25) + children * 0.12;

/** 연말연시 성수기 (시연 규칙) */
const isPeak = (d: string) => {
  const md = d.slice(5);
  return md >= '12-24' || md <= '01-03';
};

/** ELLIS 실시간 계산을 흉내 낸다 — 같은 입력이면 항상 같은 값 */
export function computeTariff(q: TariffQuery, today: string): TariffResult {
  const h = allHotels().find((x) => x.id === q.hotelId);
  const dates = datesBetween(q.start, q.end);
  if (!h) return { query: q, dates, rooms: [], rows: [], excluded: [], fetchedAt: Date.now() };
  const cur = h.city.currency;
  const all = roomsOf(h.id);
  const excluded: TariffResult['excluded'] = [];
  const rooms = all.filter((r) => {
    if (q.adults > r.maxAdults) excluded.push({ room: r, reason: 'adults' });
    else if (q.adults + q.children > r.maxOcc) excluded.push({ room: r, reason: 'occupancy' });
    else return true;
    return false;
  });
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const occ = occFactor(q.adults, q.children);
  const rows: TariffRow[] = plansOf(h.id)
    .filter((p) => roomById.has(p.roomId))
    .map((p) => {
      const room = roomById.get(p.roomId)!;
      return {
        plan: p,
        days: dates.map((date) => {
          if (date < today) return { date, rate: null, status: 'closed' as DayStatus };
          const dow = new Date(`${date}T00:00:00`).getDay();
          const weekend = dow === 5 || dow === 6;
          const peak = isPeak(date);
          const roomSold = hash(`${h.id}|${room.id}|${date}`) < (peak ? 0.22 : 0.06); // 룸타입 재고 — 그 룸의 모든 요금제가 만실
          const r = hash(`${h.id}|${p.id}|${date}`);
          let status: DayStatus = 'available';
          // 판정 순서: 룸타입 재고 → 요금제 판매 중지 → 온리퀘스트
          if (roomSold) status = 'sold_out';
          else if (!p.refundable && peak) status = 'closed'; // 특가는 성수기 판매 중지
          else if (p.marketOnly && r > 0.9) status = 'closed';
          else if (r < 0.05) status = 'on_request';
          const vary = 0.96 + hash(`${h.id}|v|${date}`) * 0.08;
          const factor = room.factor * p.factor * occ * (weekend ? 1.18 : 1) * (peak ? 1.32 : 1) * vary;
          const rate = status === 'sold_out' || status === 'closed' ? null : roundFor(h.base * factor * 1.12 * 1.1, cur);
          const md = date.slice(5);
          const minStay = md >= '12-30' || md <= '01-02' ? 2 : undefined;
          return { date, rate, status, minStay };
        }),
      };
    });
  return { query: q, dates, rooms, rows, excluded, fetchedAt: Date.now() };
}

export interface LowestDay extends TariffDay {
  plan?: TariffPlan;
}

/** 날짜별 최저 판매 요금 (주어진 행들 중 판매 가능한 것) */
export function lowestByDay(rows: TariffRow[], dates: string[]): LowestDay[] {
  return dates.map((date, i) => {
    const all = rows.map((r) => ({ plan: r.plan, d: r.days[i] }));
    const cands = all.filter((x) => x.d.rate !== null);
    if (cands.length === 0) {
      const status: DayStatus = all.some((x) => x.d.status === 'sold_out') ? 'sold_out' : 'closed';
      return { date, rate: null, status };
    }
    const best = cands.reduce((a, b) => ((a.d.rate ?? Infinity) <= (b.d.rate ?? Infinity) ? a : b));
    const allRq = cands.every((x) => x.d.status === 'on_request');
    return { ...best.d, status: allRq ? 'on_request' : 'available', plan: best.plan };
  });
}

// ───────────── 결과 재사용 · 조회 한도 ─────────────
const keyOf = (q: TariffQuery) => `${q.hotelId}|${q.start}|${q.end}|${q.adults}|${q.children}`;
const cache = new Map<string, TariffResult>();

export function cachedTariff(q: TariffQuery): TariffResult | null {
  const hit = cache.get(keyOf(q));
  if (hit && Date.now() - hit.fetchedAt < CACHE_MINUTES * 60000) return hit;
  return null;
}
export function storeTariff(r: TariffResult) {
  cache.set(keyOf(r.query), r);
}

const QLOG = 'omh_tariff_q';
const recent = (): number[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(QLOG) ?? '[]');
    const from = Date.now() - QUERY_WINDOW_MIN * 60000;
    return Array.isArray(v) ? v.filter((x) => typeof x === 'number' && x > from) : [];
  } catch {
    return [];
  }
};
export function queriesUsed(): number {
  return recent().length;
}
/** 남은 조회 수가 부족하면 다시 조회할 수 있을 때까지 남은 초 */
export function retryAfterSec(need = 1): number {
  const r = recent().sort((a, b) => a - b);
  if (r.length + need <= QUERY_LIMIT) return 0;
  const idx = r.length + need - QUERY_LIMIT - 1;
  return Math.max(1, Math.ceil((r[idx] + QUERY_WINDOW_MIN * 60000 - Date.now()) / 1000));
}
export function recordQueries(n: number) {
  try {
    const now = Date.now();
    sessionStorage.setItem(QLOG, JSON.stringify([...recent(), ...Array.from({ length: n }, () => now)]));
  } catch {
    // 무시
  }
}

// ───────────── 관심 호텔 · 메일 구독 (이 브라우저에 저장) ─────────────
const FAV_KEY = 'omh_tariff_fav';
const SUB_KEY = 'omh_tariff_sub';

export function loadFavs(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? 'null');
    if (Array.isArray(v)) return v.slice(0, MAX_FAVS);
  } catch {
    // 무시
  }
  return ['HTL-TYO-09', 'HTL-OSA-08'];
}
export function saveFavs(ids: string[]) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(ids.slice(0, MAX_FAVS)));
  } catch {
    // 무시
  }
}

export type SubDays = 7 | 14 | 31;
export interface TariffSubscription {
  on: boolean;
  frequency: 'daily' | 'weekly';
  /** 발송일부터 며칠치 — 최대 1개월(31일) */
  days: SubDays;
  recipients: string[];
}
export function loadSub(defaultEmail: string): TariffSubscription {
  try {
    const v = JSON.parse(localStorage.getItem(SUB_KEY) ?? 'null');
    if (v && typeof v === 'object') {
      const days: SubDays = v.days === 7 || v.days === 14 ? v.days : 31; // 예전 '2·3개월' 저장값은 1개월로
      return { on: !!v.on, frequency: v.frequency === 'daily' ? 'daily' : 'weekly', days, recipients: Array.isArray(v.recipients) ? v.recipients : [defaultEmail] };
    }
  } catch {
    // 무시
  }
  return { on: false, frequency: 'weekly', days: 31, recipients: [defaultEmail] };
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

/** 타리프 표 양식 — 룸타입·요금제가 행, 날짜가 열. 실서비스는 같은 양식의 xlsx */
export function tariffCsvSection(h: TariffHotel, r: TariffResult, agency: string, ko: boolean): string[] {
  const q = r.query;
  const at = new Date(r.fetchedAt);
  const stamp = `${isoOf(at)} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const lines: string[] = [];
  lines.push(esc(ko ? `호텔 타리프 · ${h.name} [${h.code}]` : `Hotel tariff · ${h.name} [${h.code}]`));
  lines.push(
    esc(
      ko
        ? `기간 ${q.start} ~ ${q.end} (${r.dates.length}일) · 객실당 성인 ${q.adults} · 아동 ${q.children} · 통화 ${h.currency} · 1실 1박 청구 금액(세금 포함) · ${agency} 전용 · 조회 ${stamp}`
        : `Period ${q.start} ~ ${q.end} (${r.dates.length} days) · Per room: ${q.adults} adults, ${q.children} children · Currency ${h.currency} · Billing amount per room per night incl. tax · For ${agency} · Retrieved ${stamp}`,
    ),
  );
  lines.push(
    [ko ? '객실' : 'Room type', ko ? '최대 인원' : 'Max occupancy', ko ? '요금제' : 'Rate plan', ko ? '식사' : 'Meal', ko ? '취소' : 'Cancellation', ...r.dates.map((d) => d.slice(5))]
      .map(esc)
      .join(','),
  );
  const roomById = new Map(r.rooms.map((x) => [x.id, x]));
  r.rows.forEach(({ plan: p, days }) => {
    const room = roomById.get(p.roomId);
    const cells = days.map((d) =>
      d.rate !== null
        ? `${d.status === 'on_request' ? 'RQ ' : ''}${d.rate}${d.minStay ? (ko ? ` (${d.minStay}박~)` : ` (min ${d.minStay}N)`) : ''}`
        : d.status === 'sold_out'
          ? ko
            ? '만실'
            : 'Full'
          : '-',
    );
    lines.push(
      [
        p.roomName,
        room ? (ko ? `성인 ${room.maxAdults} / 총 ${room.maxOcc}` : `${room.maxAdults} adults / ${room.maxOcc} total`) : '',
        `${p.plan}${p.marketOnly ? ' (Market Only)' : ''}`,
        p.meal === 'breakfast' ? (ko ? '조식 포함' : 'Breakfast') : ko ? '조식 불포함' : 'Room only',
        p.refundable ? (ko ? '무료 취소' : 'Free cancellation') : ko ? '환불 불가' : 'Non-refundable',
        ...cells,
      ]
        .map(esc)
        .join(','),
    );
  });
  r.excluded.forEach(({ room }) =>
    lines.push(esc(ko ? `※ ${room.name}: 객실당 인원 조건(성인 ${q.adults}·아동 ${q.children})을 넘어 제외 (최대 성인 ${room.maxAdults} / 총 ${room.maxOcc})` : `* ${room.name}: excluded, exceeds occupancy (max ${room.maxAdults} adults / ${room.maxOcc} total)`)),
  );
  lines.push(esc(ko ? '참고용 요금입니다. 예약 시점의 요금과 재고가 우선합니다. RQ = 온리퀘스트, - = 판매 안 함, (n박~) = 최소 숙박. 외부 공개 금지.' : 'Reference rates. Rates and availability at booking prevail. RQ = on request, - = not on sale, (min nN) = minimum stay. Confidential.'));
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
