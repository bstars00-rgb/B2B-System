import { useEffect, useMemo, useRef, useState } from 'react';
import EnhBadge from './EnhBadge';
import { loadPortalLang } from '../utils/portalLang';
import MarketOnlyTag from './MarketOnlyTag';
import { todayIso } from '../utils/dashboardStats';
import {
  addDays,
  CACHE_MINUTES,
  cachedTariff,
  computeTariff,
  downloadCsv,
  loadFavs,
  loadSub,
  lowestByDay,
  MAX_AHEAD_DAYS,
  MAX_DAYS,
  MAX_FAVS,
  QUERY_LIMIT,
  QUERY_WINDOW_MIN,
  queriesUsed,
  recordQueries,
  retryAfterSec,
  saveFavs,
  saveSub,
  spanDays,
  storeTariff,
  tariffCsvSection,
  tariffAccess,
  tariffHotels,
  validateRange,
  type DayStatus,
  type LowestDay,
  type RangeError,
  type SubDays,
  type TariffHotel,
  type TariffQuery,
  type TariffResult,
  type TariffRow,
  type TariffSubscription,
} from '../mocks/tariff';

/**
 * 호텔 타리프 창 (1.5차). 기획: docs/plan/feature-hotel-tariff-calendar.md · QA: docs/test/qa-hotel-tariff.md
 * 별도 메뉴 없이 Create Booking 검색 결과의 호텔 카드와 룸 리스트에서 연다 (2026-12-04 Aiden).
 * 요금은 ELLIS가 조회 때마다 실시간 계산 → 한 번에 최대 1개월(31일), 조회 버튼으로만 계산, 같은 조건 10분 재사용, 조회 한도.
 * 룸타입 × 요금제 행, 객실당 인원으로 룸타입 제외, 필터는 받은 결과 안에서만(재조회 없음).
 * **프로토타입 · 폐기 가능.**
 */

const AGENCY = 'ATTIC TOURS';
const LOGIN_EMAIL = 'tyosales@attic-tours.com';
const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

const TX = {
  ko: {
    title: '호텔 타리프',
    sub: '1실 1박 청구 금액(세금 포함) · 룸타입·요금제별 실시간 요금',
    favAdd: '☆ 관심 호텔에 추가',
    favOn: '★ 관심 호텔',
    favFull: `관심 호텔은 ${MAX_FAVS}곳까지입니다. 다른 호텔을 빼고 추가해 주세요.`,
    noFavs: '관심 호텔이 없습니다. ☆를 눌러 추가하세요.',
    period: '기간',
    presets: [
      [7, '7일'],
      [14, '14일'],
      [31, '1개월'],
    ] as [number, string][],
    perRoom: (a: number, c: number, rooms: number) => `객실당 성인 ${a} · 아동 ${c}${rooms > 1 ? ` (검색 ${rooms}실 기준 1실 요금)` : ''}`,
    run: '조회',
    running: '조회 중…',
    rangeHint: `한 번에 최대 ${MAX_DAYS}일(1개월)까지 조회합니다. 요금을 실시간으로 계산하기 때문입니다.`,
    stale: '기간을 바꿨습니다. 조회를 눌러야 새 기간의 요금을 계산합니다. 아래는 이전 조회 결과입니다.',
    err: {
      invalid: '날짜를 확인해 주세요.',
      start_past: '시작일은 오늘 이후여야 합니다.',
      too_far: `시작일은 오늘부터 ${MAX_AHEAD_DAYS}일 안이어야 합니다.`,
      end_before_start: '종료일이 시작일보다 빠릅니다.',
      too_long: `한 번에 최대 ${MAX_DAYS}일(1개월)까지만 조회할 수 있습니다.`,
    } as Record<RangeError, string>,
    limited: (s: number) => `조회가 많습니다. ${Math.floor(s / 60)}분 ${s % 60}초 뒤에 다시 조회할 수 있습니다. (${QUERY_WINDOW_MIN}분에 ${QUERY_LIMIT}건)`,
    loading: (n: number) => `${n}일치 요금을 실시간으로 계산하고 있습니다…`,
    calendar: '달력',
    table: '요금표',
    fRoom: '전체 룸타입',
    fPlan: '전체 요금제',
    fMeal: { all: '식사 전체', breakfast: '조식 포함', room_only: '조식 불포함' },
    fCancel: { all: '취소 조건 전체', free: '무료 취소', nonref: '환불 불가' },
    filterNote: '필터는 받은 결과 안에서만 바뀝니다(다시 조회하지 않음).',
    noRows: '조건에 맞는 요금제가 없습니다. 필터를 풀어 보세요.',
    noRooms: (a: number, c: number) => `객실당 성인 ${a}·아동 ${c}명이 묵을 수 있는 룸타입이 없습니다. 객실 수를 늘려 다시 검색해 주세요.`,
    excluded: (name: string, a: number, o: number) => `${name}: 객실당 인원을 넘어 제외 (최대 성인 ${a} / 총 ${o}명)`,
    download: '엑셀 다운로드',
    downloadFavs: '관심 호텔 일괄 다운로드',
    mail: '메일로 받기',
    mailOn: '메일 구독 중',
    legend: { available: '판매', on_request: '온리퀘스트', sold_out: '만실', closed: '판매 안 함' } as Record<DayStatus, string>,
    minStay: (n: number) => `최소 ${n}박`,
    restricted: '이 호텔은 타리프를 제공하지 않습니다. 날짜를 정해 룸 리스트에서 확인해 주세요.',
    thirdParty: '3rd party 공급 호텔이라 타리프를 제공하지 않습니다. 룸 리스트에서 날짜별로 확인해 주세요.',
    pickDay: '날짜를 누르면 룸타입·요금제별 요금이 보입니다.',
    book: '이 날짜로 예약 →',
    bookNone: '이 날짜는 판매 중인 요금이 없습니다',
    minStayWarn: (m: number, n: number) => `이 날짜는 최소 ${m}박입니다. 검색 박수(${n}박) 대신 ${m}박으로 룸 리스트를 엽니다.`,
    nightsSum: (n: number) => `${n}박 합계`,
    nightsSumNa: '합계는 룸 리스트에서 확인',
    meal: { breakfast: '조식 포함', room_only: '조식 불포함' },
    free: '무료 취소',
    nonref: '환불 불가',
    maxOcc: (a: number, o: number) => `최대 성인 ${a} / 총 ${o}명`,
    roomCol: '룸타입 · 요금제',
    note: '참고용 요금입니다. 예약 시점의 요금과 재고가 우선합니다. 내려받은 파일은 외부에 공개하지 마세요.',
    basis: (cur: string) => `통화 ${cur} · 귀사 판매 조건 적용`,
    meta: (s: string, e: string, n: number, time: string, cached: boolean) => `${s} ~ ${e} (${n}일) · ${time} ${cached ? `조회 결과 재사용 (${CACHE_MINUTES}분 안 같은 조건)` : '실시간 조회'}`,
    quota: (u: number) => `조회 ${u}/${QUERY_LIMIT}건 (${QUERY_WINDOW_MIN}분)`,
    downloaded: (f: string) => `${f} 내려받음 (다운로드 기록 저장)`,
    bulkTitle: '관심 호텔 일괄 다운로드',
    bulkDesc: (n: number, s: string, e: string, need: number) => `관심 호텔 ${n}곳의 ${s} ~ ${e} 타리프를 한 파일로 받습니다. 새로 계산하는 호텔 ${need}곳은 조회 ${need}건을 씁니다.`,
    bulkSkip: (names: string) => `제외: ${names} (타리프 미제공)`,
    bulkGo: '내려받기',
    cancel: '취소',
    subTitle: '타리프 메일 구독',
    subDesc: '관심 호텔의 타리프를 엑셀 파일로 정해진 때 보내 드립니다. 요금 계산은 새벽 시간에 미리 해 둡니다.',
    freq: '보내는 때',
    daily: '매일 09:00',
    weekly: '매주 월요일 09:00',
    range: '기간 (최대 1개월)',
    rangeOpt: (n: SubDays) => (n === 31 ? '발송일부터 1개월(31일)' : `발송일부터 ${n}일`),
    recipients: '받는 사람 (쉼표로 구분)',
    badEmail: (v: string) => `메일 주소를 확인해 주세요: ${v}`,
    hotels: (n: number) => `관심 호텔 ${n}곳 (최대 ${MAX_FAVS}곳)`,
    save: '구독 저장',
    stop: '구독 끄기',
    saved: '구독을 저장했습니다 (시연 — 실제 메일은 보내지 않음)',
    stopped: '구독을 껐습니다',
    preview: '샘플 메일',
    close: '닫기',
    mailSubject: (n: number) => `[오마이호텔 마켓플레이스] 호텔 타리프 ${n}곳`,
    mailBody: (n: number, r: string) => [`${AGENCY} 담당자님,`, `관심 호텔 ${n}곳의 ${r} 타리프를 첨부합니다.`, '요금은 참고용이며 예약 시점의 요금과 재고가 우선합니다.', '구독 설정은 Create Booking의 호텔 타리프 창에서 바꾸거나 끌 수 있습니다.'],
    days: ['일', '월', '화', '수', '목', '금', '토'],
    prev: '이전 기간',
    next: '다음 기간',
  },
  en: {
    title: 'Hotel tariff',
    sub: 'Billing amount per room per night incl. tax · live rates by room type and rate plan',
    favAdd: '☆ Add to My hotels',
    favOn: '★ In My hotels',
    favFull: `You can keep up to ${MAX_FAVS} hotels. Remove one first.`,
    noFavs: 'No hotels yet. Tap ☆ to add this hotel.',
    period: 'Period',
    presets: [
      [7, '7 days'],
      [14, '14 days'],
      [31, '1 month'],
    ] as [number, string][],
    perRoom: (a: number, c: number, rooms: number) => `Per room: ${a} adults · ${c} children${rooms > 1 ? ` (rate for 1 of ${rooms} rooms)` : ''}`,
    run: 'Search',
    running: 'Searching…',
    rangeHint: `Up to ${MAX_DAYS} days (1 month) per search, because rates are calculated live.`,
    stale: 'Period changed. Press Search to calculate it. Below is the previous result.',
    err: {
      invalid: 'Please check the dates.',
      start_past: 'The start date must be today or later.',
      too_far: `The start date must be within ${MAX_AHEAD_DAYS} days from today.`,
      end_before_start: 'The end date is before the start date.',
      too_long: `You can search up to ${MAX_DAYS} days (1 month) at a time.`,
    } as Record<RangeError, string>,
    limited: (s: number) => `Too many searches. Try again in ${Math.floor(s / 60)}m ${s % 60}s. (${QUERY_LIMIT} per ${QUERY_WINDOW_MIN} min)`,
    loading: (n: number) => `Calculating live rates for ${n} days…`,
    calendar: 'Calendar',
    table: 'Tariff table',
    fRoom: 'All room types',
    fPlan: 'All rate plans',
    fMeal: { all: 'All meals', breakfast: 'Breakfast', room_only: 'Room only' },
    fCancel: { all: 'All policies', free: 'Free cancellation', nonref: 'Non-refundable' },
    filterNote: 'Filters work on the loaded result (no new search).',
    noRows: 'No rate plan matches. Clear a filter.',
    noRooms: (a: number, c: number) => `No room type fits ${a} adults and ${c} children per room. Search again with more rooms.`,
    excluded: (name: string, a: number, o: number) => `${name}: excluded, over the occupancy (max ${a} adults / ${o} total)`,
    download: 'Download Excel',
    downloadFavs: 'Download My hotels',
    mail: 'Email me',
    mailOn: 'Subscribed',
    legend: { available: 'On sale', on_request: 'On request', sold_out: 'Full', closed: 'Not on sale' } as Record<DayStatus, string>,
    minStay: (n: number) => `Min ${n} nights`,
    restricted: 'This hotel does not share a tariff. Please check your dates in the room list.',
    thirdParty: 'Third-party supplied hotel, so no tariff. Please check dates in the room list.',
    pickDay: 'Tap a date to see the rate of each room type and plan.',
    book: 'Book this date →',
    bookNone: 'No rate on sale for this date',
    minStayWarn: (m: number, n: number) => `Minimum stay is ${m} nights on this date. The room list opens with ${m} nights instead of ${n}.`,
    nightsSum: (n: number) => `${n}-night total`,
    nightsSumNa: 'See the room list for the total',
    meal: { breakfast: 'Breakfast', room_only: 'Room only' },
    free: 'Free cancellation',
    nonref: 'Non-refundable',
    maxOcc: (a: number, o: number) => `Max ${a} adults / ${o} total`,
    roomCol: 'Room type · Rate plan',
    note: 'Reference rates. Rates and availability at booking prevail. Do not share downloaded files outside your company.',
    basis: (cur: string) => `Currency ${cur} · your selling terms applied`,
    meta: (s: string, e: string, n: number, time: string, cached: boolean) => `${s} ~ ${e} (${n} days) · ${time} ${cached ? `reused result (same search within ${CACHE_MINUTES} min)` : 'live search'}`,
    quota: (u: number) => `${u}/${QUERY_LIMIT} searches (${QUERY_WINDOW_MIN} min)`,
    downloaded: (f: string) => `Downloaded ${f} (download logged)`,
    bulkTitle: 'Download My hotels',
    bulkDesc: (n: number, s: string, e: string, need: number) => `One file with the tariffs of your ${n} hotels for ${s} ~ ${e}. ${need} hotel(s) need a new search and use ${need} of your searches.`,
    bulkSkip: (names: string) => `Skipped: ${names} (no tariff)`,
    bulkGo: 'Download',
    cancel: 'Cancel',
    subTitle: 'Tariff email subscription',
    subDesc: 'We email the tariffs of your hotels as an Excel file on a schedule. Rates are prepared overnight.',
    freq: 'When',
    daily: 'Every day 09:00',
    weekly: 'Every Monday 09:00',
    range: 'Period (up to 1 month)',
    rangeOpt: (n: SubDays) => (n === 31 ? '1 month (31 days) from the send date' : `${n} days from the send date`),
    recipients: 'Recipients (comma separated)',
    badEmail: (v: string) => `Please check this email address: ${v}`,
    hotels: (n: number) => `${n} of ${MAX_FAVS} hotels in My hotels`,
    save: 'Save subscription',
    stop: 'Turn off',
    saved: 'Subscription saved (demo · no real email is sent)',
    stopped: 'Subscription turned off',
    preview: 'Sample email',
    close: 'Close',
    mailSubject: (n: number) => `[OHMYHOTEL Marketplace] Hotel tariffs · ${n} hotels`,
    mailBody: (n: number, r: string) => [`Dear ${AGENCY} team,`, `Attached are the tariffs of your ${n} hotels for ${r}.`, 'Rates are for reference; rates and availability at booking prevail.', 'You can change or stop this subscription in the hotel tariff window of Create Booking.'],
    days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    prev: 'Previous period',
    next: 'Next period',
  },
};

const STATUS_CLS: Record<DayStatus, string> = {
  available: 'bg-white',
  on_request: 'bg-amber-50',
  sold_out: 'bg-rose-50',
  closed: 'bg-slate-50',
};
const DOT: Record<DayStatus, string> = {
  available: 'bg-emerald-500',
  on_request: 'bg-amber-500',
  sold_out: 'bg-rose-500',
  closed: 'bg-slate-300',
};

const fmt = (v: number, cur: string) =>
  v.toLocaleString('en-US', { minimumFractionDigits: ['JPY', 'KRW', 'VND'].includes(cur) ? 0 : 2, maximumFractionDigits: ['JPY', 'KRW', 'VND'].includes(cur) ? 0 : 2 });
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`;
const hm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 예약 링크에 넘길 검색 조건 (Create Booking 검색값) */
export interface TariffSearch {
  checkIn?: string | null;
  nights?: number | null;
  rooms?: number | null;
  /** 전체 객실 합계 성인 */
  adults?: number | null;
  /** 전체 객실 합계 아동 */
  children?: number | null;
}

type Bulk = { hotels: TariffHotel[]; skipped: TariffHotel[]; need: number } | null;

export default function HotelTariffModal({ hotelId, search, onClose }: { hotelId: string; search?: TariffSearch; onClose: () => void }) {
  const ko = loadPortalLang() === 'ko';
  const t = ko ? TX.ko : TX.en;
  const today = todayIso();
  const lastStart = addDays(today, MAX_AHEAD_DAYS);
  const hotels = useMemo(() => tariffHotels(), []);
  const hotel: TariffHotel = hotels.find((h) => h.id === hotelId) ?? hotels[0];

  // 검색 조건 → 객실당 인원 (요금은 1실 기준)
  const rooms = Math.max(1, search?.rooms ?? 1);
  const totalAdults = Math.max(1, search?.adults ?? 2);
  const totalChildren = Math.max(0, search?.children ?? 0);
  const adults = Math.ceil(totalAdults / rooms);
  const children = Math.ceil(totalChildren / rooms);
  const nights = Math.max(1, search?.nights ?? 1);
  const checkIn = search?.checkIn && search.checkIn >= today && search.checkIn <= lastStart ? search.checkIn : null;
  const initStart = checkIn ?? today;

  const [draftStart, setDraftStart] = useState(initStart);
  const [draftEnd, setDraftEnd] = useState(addDays(initStart, MAX_DAYS - 1));
  const [result, setResult] = useState<TariffResult | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [used, setUsed] = useState(queriesUsed());
  const [view, setView] = useState<'calendar' | 'table'>('calendar');
  const [fRoom, setFRoom] = useState('all');
  const [fPlan, setFPlan] = useState('all');
  const [fMeal, setFMeal] = useState<'all' | 'breakfast' | 'room_only'>('all');
  const [fCancel, setFCancel] = useState<'all' | 'free' | 'nonref'>('all');
  const [day, setDay] = useState<string | null>(null);
  const [favs, setFavs] = useState<string[]>(loadFavs);
  const [toast, setToast] = useState<string | null>(null);
  const [bulk, setBulk] = useState<Bulk>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [sub, setSub] = useState<TariffSubscription>(() => loadSub(LOGIN_EMAIL));
  const [subDraft, setSubDraft] = useState<TariffSubscription>(sub);
  const [rcpt, setRcpt] = useState(sub.recipients.join(', '));
  const [rcptErr, setRcptErr] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const timer = useRef<number | null>(null);

  const flash = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2600);
  };

  const run = (start: string, end: string) => {
    if (loading || hotel.access !== 'ok') return;
    const e = validateRange(start, end, today);
    if (e) {
      setErr(t.err[e]);
      return;
    }
    const q: TariffQuery = { hotelId: hotel.id, start, end, adults, children };
    const pickDay = (r: TariffResult) => setDay(checkIn && r.dates.includes(checkIn) ? checkIn : r.dates[0]);
    const hit = cachedTariff(q);
    setErr(null);
    if (hit) {
      setResult(hit);
      setFromCache(true);
      pickDay(hit);
      return;
    }
    const wait = retryAfterSec(1);
    if (wait > 0) {
      setErr(t.limited(wait));
      return;
    }
    recordQueries(1);
    setUsed(queriesUsed());
    setLoading(true);
    timer.current = window.setTimeout(() => {
      const r = computeTariff(q, today);
      storeTariff(r);
      setResult(r);
      setFromCache(false);
      setLoading(false);
      pickDay(r);
    }, 350 + spanDays(start, end) * 20);
  };

  // 처음 열 때 한 번 조회 (검색 체크인부터 1개월). StrictMode 이중 실행에도 조회는 1건만
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      run(draftStart, draftEnd);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Esc — 위에 뜬 작은 창부터 닫는다
  const layer = useRef({ sub: false, bulk: false });
  layer.current = { sub: subOpen, bulk: !!bulk };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (layer.current.sub) setSubOpen(false);
      else if (layer.current.bulk) setBulk(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const draftErr = validateRange(draftStart, draftEnd, today);
  /** 기간을 바꿨지만 아직 조회하지 않음 — 화면 결과와 입력이 다르다 */
  const stale = !!result && !loading && (draftStart !== result.query.start || draftEnd !== result.query.end);
  const setStart = (v: string) => {
    if (!v) return;
    const len = Math.min(MAX_DAYS, Math.max(1, spanDays(draftStart, draftEnd)));
    setDraftStart(v);
    setDraftEnd(addDays(v, len - 1)); // 기간 길이는 유지
  };
  const preset = (n: number) => setDraftEnd(addDays(draftStart, n - 1));
  const shift = (dir: 1 | -1) => {
    if (!result) return;
    const len = result.dates.length;
    let s = addDays(result.query.start, dir * len);
    if (s < today) s = today;
    if (s > lastStart) s = lastStart;
    const e = addDays(s, len - 1);
    setDraftStart(s);
    setDraftEnd(e);
    run(s, e);
  };

  // 필터 — 받은 결과 안에서만
  const rows: TariffRow[] = useMemo(() => {
    if (!result) return [];
    return result.rows.filter(
      ({ plan: p }) =>
        (fRoom === 'all' || p.roomId === fRoom) &&
        (fPlan === 'all' || p.plan === fPlan) &&
        (fMeal === 'all' || p.meal === fMeal) &&
        (fCancel === 'all' || (fCancel === 'free' ? p.refundable : !p.refundable)),
    );
  }, [result, fRoom, fPlan, fMeal, fCancel]);
  // 요금제 목록은 고른 룸타입에 있는 것만
  const planNames = useMemo(() => (result ? [...new Set(result.rows.filter((r) => fRoom === 'all' || r.plan.roomId === fRoom).map((r) => r.plan.plan))] : []), [result, fRoom]);
  const lowest: LowestDay[] = useMemo(() => (result ? lowestByDay(rows, result.dates) : []), [rows, result]);

  // 관심 호텔
  const toggleFav = (id: string) => {
    if (!favs.includes(id) && favs.length >= MAX_FAVS) {
      flash(t.favFull);
      return;
    }
    const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id];
    setFavs(next);
    saveFavs(next);
  };
  const favHotels = favs.map((id) => hotels.find((h) => h.id === id)).filter((h): h is TariffHotel => !!h);

  // 다운로드
  const fileTag = result ? `${result.query.start}_${result.query.end}` : '';
  const downloadOne = () => {
    if (!result) return;
    const f = `Tariff_${hotel.code}_${fileTag}_${AGENCY.replace(/\s+/g, '-')}.csv`;
    downloadCsv(f, tariffCsvSection(hotel, result, AGENCY, ko));
    flash(t.downloaded(f));
  };
  const openBulk = () => {
    if (!result) return;
    const ok = favHotels.filter((h) => h.access === 'ok');
    const need = ok.filter((h) => !cachedTariff({ ...result.query, hotelId: h.id })).length;
    setBulk({ hotels: ok, skipped: favHotels.filter((h) => h.access !== 'ok'), need });
  };
  const runBulk = () => {
    if (!result || !bulk) return;
    const wait = retryAfterSec(bulk.need);
    if (wait > 0) {
      setBulk(null);
      setErr(t.limited(wait));
      return;
    }
    recordQueries(bulk.need);
    setUsed(queriesUsed());
    const lines = bulk.hotels.flatMap((h) => {
      const q = { ...result.query, hotelId: h.id };
      const r = cachedTariff(q) ?? computeTariff(q, today);
      storeTariff(r);
      return [...tariffCsvSection(h, r, AGENCY, ko), ''];
    });
    if (bulk.skipped.length) lines.push(t.bulkSkip(bulk.skipped.map((h) => h.name).join(', ')));
    const f = `Tariff_MyHotels_${fileTag}_${AGENCY.replace(/\s+/g, '-')}.csv`;
    downloadCsv(f, lines);
    setBulk(null);
    flash(t.downloaded(f));
  };

  // 날짜 상세
  const dIdx = result && day ? result.dates.indexOf(day) : -1;
  const dayBase = dIdx >= 0 ? rows.map((r) => ({ row: r, plan: r.plan, d: r.days[dIdx] })) : [];
  const dayOnSale = dayBase.filter((x) => x.d.rate !== null);
  const dayMinStay = Math.max(1, ...dayOnSale.map((x) => x.d.minStay ?? 1));
  // 최소 숙박 날짜는 예약 링크가 최소 박수로 열리므로 합계도 그 박수로 보여 준다
  const bookNights = Math.max(nights, dayMinStay);
  const dayRows = dayBase.map((x) => ({ plan: x.plan, d: x.d, sum: sumNights(x.row, dIdx, bookNights) }));
  const bookHref = (d: string) => {
    const q = new URLSearchParams({ hotel: hotel.code, ci: d, co: addDays(d, bookNights), nights: String(bookNights), rooms: String(rooms), adt: String(totalAdults), chd: String(totalChildren) });
    return `${window.location.pathname}?${q.toString()}`;
  };

  // 달력 칸 — 시작일이 있는 주 일요일부터 종료일이 있는 주 토요일까지
  const cells = useMemo(() => {
    if (!result) return [];
    const s = result.dates[0];
    const e = result.dates[result.dates.length - 1];
    const from = addDays(s, -new Date(`${s}T00:00:00`).getDay());
    const to = addDays(e, 6 - new Date(`${e}T00:00:00`).getDay());
    const byDate = new Map(lowest.map((l) => [l.date, l]));
    const out: { date: string; cell: LowestDay | null }[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, cell: byDate.get(d) ?? null });
    return out;
  }, [result, lowest]);

  const unavailable = hotel.access !== 'ok';
  const subLabel = t.rangeOpt(subDraft.days);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-label={t.title}>
      <button type="button" aria-label={t.close} onClick={onClose} className="fixed inset-0 h-full w-full cursor-default bg-slate-900/50" />
      <div className="relative w-full max-w-6xl rounded-lg bg-slate-50 p-4 shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-[15px] font-bold text-slate-800">
              {t.title}
              <EnhBadge note="호텔 타리프 — Create Booking 검색 결과에서 호텔별 실시간 요금 캘린더·요금표(룸타입×요금제)·엑셀 다운로드·메일 구독. 한 번에 최대 1개월 조회(서버 부하). 세일즈가 매일 ELLIS에서 내려받아 보내던 타리프를 여행사가 직접 봅니다 (1.5차). 프로토타입" />
            </h2>
            <p className="text-[11px] text-slate-500">{t.sub}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-600 hover:border-slate-400">✕ {t.close}</button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          {/* 호텔 머리 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] text-slate-500">[Hotel Code : {hotel.code}] · <span className="text-amber-500">{hotel.star} Star</span> · ◎ {hotel.city}</p>
              <p className="truncate text-[15px] font-bold text-slate-900">{hotel.name}</p>
              <button type="button" onClick={() => toggleFav(hotel.id)} className={`mt-0.5 text-[11px] font-semibold ${favs.includes(hotel.id) ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}>
                {favs.includes(hotel.id) ? t.favOn : t.favAdd}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={downloadOne} disabled={unavailable || !result || loading} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-40">⬇ {t.download}</button>
              <button type="button" onClick={openBulk} disabled={favHotels.length === 0 || !result || loading} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-40">⬇ {t.downloadFavs}</button>
              <button type="button" onClick={() => { setSubDraft(sub); setRcpt(sub.recipients.join(', ')); setRcptErr(null); setPreview(false); setSubOpen(true); }} className={`rounded px-3 py-1.5 text-xs font-semibold ${sub.on ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-brand-500 text-white hover:bg-brand-600'}`}>
                ✉ {sub.on ? t.mailOn : t.mail}
              </button>
            </div>
          </div>

          {unavailable ? (
            <p className="mt-4 rounded border border-slate-200 bg-slate-50 px-4 py-8 text-center text-[13px] text-slate-500">{hotel.access === 'third_party' ? t.thirdParty : t.restricted}</p>
          ) : (
            <>
              {/* 조회 조건 — 기간을 바꾸면 조회 버튼을 눌러야 계산 */}
              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <p className="mb-0.5 text-[11px] font-semibold text-slate-600">{t.period}</p>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={t.prev} title={t.prev} disabled={!result || loading || result.query.start <= today} onClick={() => shift(-1)} className="rounded border border-slate-300 px-2 py-1 disabled:opacity-30">◀</button>
                    <input type="date" aria-label="start" value={draftStart} min={today} max={lastStart} onChange={(e) => setStart(e.target.value)} className="rounded border border-slate-300 px-1.5 py-1" />
                    <span className="text-slate-400">~</span>
                    <input type="date" aria-label="end" value={draftEnd} min={draftStart} max={addDays(draftStart, MAX_DAYS - 1)} onChange={(e) => e.target.value && setDraftEnd(e.target.value)} className="rounded border border-slate-300 px-1.5 py-1" />
                    <button type="button" aria-label={t.next} title={t.next} disabled={!result || loading || addDays(result.query.start, result.dates.length) > lastStart} onClick={() => shift(1)} className="rounded border border-slate-300 px-2 py-1 disabled:opacity-30">▶</button>
                  </div>
                </div>
                <div className="flex overflow-hidden rounded border border-slate-300">
                  {t.presets.map(([n, label]) => (
                    <button key={n} type="button" onClick={() => preset(n)} className={`px-2.5 py-1 ${spanDays(draftStart, draftEnd) === n ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</button>
                  ))}
                </div>
                <button type="button" onClick={() => run(draftStart, draftEnd)} disabled={loading || !!draftErr} className={`rounded px-4 py-1.5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 ${stale && !draftErr ? 'bg-brand-500 ring-2 ring-brand-200 hover:bg-brand-600' : 'bg-slate-800 hover:bg-slate-700'}`}>
                  {loading ? t.running : t.run}
                </button>
                <span className="text-[11px] text-slate-500">{t.perRoom(adults, children, rooms)}</span>
                <span className="ml-auto text-[10px] text-slate-400">{t.quota(used)}</span>
              </div>
              <p className={`mt-1 text-[11px] ${draftErr || err ? 'font-semibold text-rose-600' : 'text-slate-400'}`} role={draftErr || err ? 'alert' : undefined}>
                {draftErr ? t.err[draftErr] : err ?? (stale ? t.stale : t.rangeHint)}
              </p>

              {loading && (
                <div className="mt-3 rounded border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-[13px] text-slate-500">
                  <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-brand-500 align-[-2px]" />
                  {t.loading(spanDays(draftStart, draftEnd))}
                </div>
              )}

              {!loading && result && (
                <>
                  {/* 필터 — 재조회 없음 */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                    <div className="flex overflow-hidden rounded border border-slate-300">
                      {(['calendar', 'table'] as const).map((v) => (
                        <button key={v} type="button" onClick={() => setView(v)} className={`px-3 py-1 ${view === v ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}>
                          {v === 'calendar' ? t.calendar : t.table}
                        </button>
                      ))}
                    </div>
                    <select aria-label={t.fRoom} value={fRoom} onChange={(e) => { setFRoom(e.target.value); setFPlan('all'); }} className="max-w-[220px] rounded border border-slate-300 px-2 py-1">
                      <option value="all">{t.fRoom}</option>
                      {result.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                    <select aria-label={t.fPlan} value={fPlan} onChange={(e) => setFPlan(e.target.value)} className="rounded border border-slate-300 px-2 py-1">
                      <option value="all">{t.fPlan}</option>
                      {planNames.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                    <select aria-label={t.fMeal.all} value={fMeal} onChange={(e) => setFMeal(e.target.value as typeof fMeal)} className="rounded border border-slate-300 px-2 py-1">
                      {(['all', 'breakfast', 'room_only'] as const).map((k) => <option key={k} value={k}>{t.fMeal[k]}</option>)}
                    </select>
                    <select aria-label={t.fCancel.all} value={fCancel} onChange={(e) => setFCancel(e.target.value as typeof fCancel)} className="rounded border border-slate-300 px-2 py-1">
                      {(['all', 'free', 'nonref'] as const).map((k) => <option key={k} value={k}>{t.fCancel[k]}</option>)}
                    </select>
                    <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      {(Object.keys(t.legend) as DayStatus[]).map((s) => (
                        <span key={s} className="flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${DOT[s]}`} />{t.legend[s]}</span>
                      ))}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t.meta(md(result.query.start), md(result.query.end), result.dates.length, hm(result.fetchedAt), fromCache)} · {t.basis(hotel.currency)} · {t.filterNote}
                  </p>
                  {result.excluded.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-[11px] text-amber-700">
                      {result.excluded.map(({ room }) => <li key={room.id}>※ {t.excluded(room.name, room.maxAdults, room.maxOcc)}</li>)}
                    </ul>
                  )}

                  {rows.length === 0 ? (
                    <p className="mt-3 rounded border border-slate-200 bg-slate-50 px-4 py-8 text-center text-[13px] text-slate-500">{result.rows.length === 0 ? t.noRooms(adults, children) : t.noRows}</p>
                  ) : view === 'calendar' ? (
                    <div className="mt-2 grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
                      <div className="grid grid-cols-7 content-start gap-1">
                        {t.days.map((d, i) => (
                          <div key={d} className={`py-1 text-center text-[11px] font-semibold ${i === 0 ? 'text-rose-500' : i === 6 ? 'text-sky-600' : 'text-slate-500'}`}>{d}</div>
                        ))}
                        {cells.map(({ date, cell: c }) => {
                          const label = date === result.dates[0] || date.endsWith('-01') ? md(date) : String(Number(date.slice(8)));
                          if (!c) return <div key={date} className="min-h-[68px] rounded border border-transparent p-1.5 text-[11px] text-slate-300">{label}</div>;
                          return (
                            <button
                              key={date}
                              type="button"
                              onClick={() => setDay(date)}
                              title={c.plan ? `${c.plan.roomName} · ${c.plan.plan}` : t.legend[c.status]}
                              className={`flex min-h-[68px] min-w-0 flex-col items-start rounded border p-1.5 text-left transition ${STATUS_CLS[c.status]} ${day === date ? 'border-brand-500 ring-2 ring-brand-200' : 'border-slate-200 hover:border-brand-300'}`}
                            >
                              <span className="flex w-full items-center justify-between text-[11px] text-slate-500">
                                <span className={date.endsWith('-01') || date === result.dates[0] ? 'font-semibold text-slate-700' : ''}>{label}</span>
                                <span className={`h-1.5 w-1.5 rounded-full ${DOT[c.status]}`} />
                              </span>
                              <span className="mt-auto text-[12px] font-bold text-slate-900">{c.rate !== null ? fmt(c.rate, hotel.currency) : t.legend[c.status]}</span>
                              {c.plan && fRoom === 'all' && <span className="w-full truncate text-[9px] text-slate-400">{c.plan.roomName}</span>}
                              {c.minStay && <span className="text-[9px] text-violet-600">{t.minStay(c.minStay)}</span>}
                            </button>
                          );
                        })}
                      </div>

                      <div className="rounded border border-slate-200 bg-slate-50 p-3">
                        {!day || dIdx < 0 ? (
                          <p className="text-[12px] text-slate-500">{t.pickDay}</p>
                        ) : (
                          <>
                            <p className="text-[13px] font-bold text-slate-800">
                              {new Date(`${day}T00:00:00`).toLocaleDateString(ko ? 'ko-KR' : 'en-US', { month: 'long', day: 'numeric', weekday: 'short' })}
                            </p>
                            <div className="mt-2 max-h-[420px] space-y-2 overflow-y-auto pr-0.5">
                              {result.rooms
                                .filter((rm) => dayRows.some((x) => x.plan.roomId === rm.id))
                                .map((rm) => (
                                  <div key={rm.id} className="rounded border border-slate-200 bg-white">
                                    <p className="border-b border-slate-100 px-2.5 py-1.5 text-[12px] font-semibold text-slate-800">
                                      {rm.name}
                                      <span className="ml-1 text-[10px] font-normal text-slate-400">{t.maxOcc(rm.maxAdults, rm.maxOcc)}</span>
                                    </p>
                                    <ul className="divide-y divide-slate-100">
                                      {dayRows
                                        .filter((x) => x.plan.roomId === rm.id)
                                        .map(({ plan: p, d, sum }) => (
                                          <li key={p.id} className="px-2.5 py-1.5 text-[11px]">
                                            <p className="flex flex-wrap items-center gap-1 text-slate-700">{p.marketOnly && <MarketOnlyTag />}{p.plan} · {t.meal[p.meal]} · {p.refundable ? t.free : t.nonref}</p>
                                            <p className="mt-0.5 flex items-center justify-between">
                                              <span className="flex items-center gap-1 text-slate-500"><span className={`h-1.5 w-1.5 rounded-full ${DOT[d.status]}`} />{t.legend[d.status]}{d.minStay ? ` · ${t.minStay(d.minStay)}` : ''}</span>
                                              <span className="text-[12px] font-bold text-slate-900">{d.rate !== null ? `${hotel.currency} ${fmt(d.rate, hotel.currency)}` : '—'}</span>
                                            </p>
                                            {bookNights > 1 && d.rate !== null && (
                                              <p className="text-right text-[10px] text-slate-500">{sum !== null ? `${t.nightsSum(bookNights)} ${hotel.currency} ${fmt(sum, hotel.currency)}` : t.nightsSumNa}</p>
                                            )}
                                          </li>
                                        ))}
                                    </ul>
                                  </div>
                                ))}
                            </div>
                            {dayOnSale.length === 0 ? (
                              <p className="mt-3 rounded bg-slate-200 py-2 text-center text-[12px] font-semibold text-slate-500">{t.bookNone}</p>
                            ) : (
                              <>
                                {dayMinStay > nights && <p className="mt-2 text-[11px] text-violet-700">{t.minStayWarn(dayMinStay, nights)}</p>}
                                <a href={bookHref(day)} target="_blank" rel="noreferrer" className="mt-2 block rounded bg-brand-500 py-2 text-center text-[12px] font-bold text-white hover:bg-brand-600">
                                  {t.book}
                                </a>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 max-h-[520px] overflow-auto rounded border border-slate-200">
                      <table className="text-[11px]">
                        <thead className="sticky top-0 z-20">
                          <tr className="bg-slate-50 text-slate-500">
                            <th className="sticky left-0 z-10 min-w-[230px] bg-slate-50 px-2 py-1.5 text-left font-semibold">{t.roomCol}</th>
                            {result.dates.map((d) => {
                              const w = new Date(`${d}T00:00:00`).getDay();
                              return (
                                <th key={d} className={`min-w-[58px] bg-slate-50 px-1 py-1.5 text-center font-semibold ${w === 0 ? 'text-rose-500' : w === 6 ? 'text-sky-600' : ''}`}>
                                  {d === result.dates[0] || d.endsWith('-01') ? md(d) : Number(d.slice(8))}
                                  <span className="block text-[9px] font-normal">{t.days[w]}</span>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {result.rooms
                            .filter((rm) => rows.some((r) => r.plan.roomId === rm.id))
                            .flatMap((rm) => [
                              <tr key={`h-${rm.id}`} className="border-t border-slate-200 bg-slate-100">
                                <td className="sticky left-0 z-10 bg-slate-100 px-2 py-1 font-semibold text-slate-800">
                                  {rm.name} <span className="font-normal text-slate-400">· {t.maxOcc(rm.maxAdults, rm.maxOcc)}</span>
                                </td>
                                <td colSpan={result.dates.length} />
                              </tr>,
                              ...rows
                                .filter((r) => r.plan.roomId === rm.id)
                                .map(({ plan: p, days }) => (
                                  <tr key={p.id} className="border-t border-slate-100">
                                    <td className="sticky left-0 z-10 bg-white py-1.5 pl-4 pr-2">
                                      <p className="flex flex-wrap items-center gap-1 text-slate-800">{p.marketOnly && <MarketOnlyTag />}{p.plan}</p>
                                      <p className="text-[10px] text-slate-500">{t.meal[p.meal]} · {p.refundable ? t.free : t.nonref}</p>
                                    </td>
                                    {days.map((d) => (
                                      <td key={d.date} className={`px-1 py-1.5 text-right ${STATUS_CLS[d.status]}`} title={`${t.legend[d.status]}${d.minStay ? ` · ${t.minStay(d.minStay)}` : ''}`}>
                                        {d.rate !== null ? (
                                          <span className={d.status === 'on_request' ? 'text-amber-700' : 'text-slate-800'}>
                                            {d.status === 'on_request' ? 'RQ ' : ''}
                                            {fmt(d.rate, hotel.currency)}
                                            {d.minStay ? <sup className="text-violet-600">{d.minStay}</sup> : null}
                                          </span>
                                        ) : (
                                          <span className="text-slate-400">{d.status === 'sold_out' ? t.legend.sold_out : '-'}</span>
                                        )}
                                      </td>
                                    ))}
                                  </tr>
                                )),
                            ])}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="mt-2 text-[11px] text-slate-400">{t.note}</p>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* 관심 호텔 일괄 다운로드 확인 */}
      {bulk && result && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-6" role="dialog" aria-modal="true" aria-label={t.bulkTitle}>
          <button type="button" aria-label={t.close} onClick={() => setBulk(null)} className="fixed inset-0 h-full w-full cursor-default bg-slate-900/50" />
          <div className="relative w-full max-w-md rounded-lg bg-white p-5 text-[12px] shadow-2xl">
            <p className="text-[15px] font-bold text-slate-900">{t.bulkTitle}</p>
            <p className="mt-2 text-slate-600">{t.bulkDesc(bulk.hotels.length, md(result.query.start), md(result.query.end), bulk.need)}</p>
            <ul className="mt-2 list-disc pl-5 text-slate-500">{bulk.hotels.map((h) => <li key={h.id}>{h.name}</li>)}</ul>
            {bulk.skipped.length > 0 && <p className="mt-2 text-amber-700">{t.bulkSkip(bulk.skipped.map((h) => h.name).join(', '))}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setBulk(null)} className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600">{t.cancel}</button>
              <button type="button" onClick={runBulk} disabled={bulk.hotels.length === 0} className="rounded bg-brand-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-brand-600 disabled:opacity-40">{t.bulkGo}</button>
            </div>
          </div>
        </div>
      )}

      {/* 메일 구독 */}
      {subOpen && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-6" role="dialog" aria-modal="true" aria-label={t.subTitle}>
          <button type="button" aria-label={t.close} onClick={() => setSubOpen(false)} className="fixed inset-0 h-full w-full cursor-default bg-slate-900/50" />
          <div className="relative w-full max-w-lg rounded-lg bg-white p-5 shadow-2xl">
            <p className="text-[15px] font-bold text-slate-900">{t.subTitle}</p>
            <p className="mt-1 text-[12px] text-slate-500">{t.subDesc}</p>
            <div className="mt-4 space-y-3 text-[12px]">
              <div>
                <p className="font-semibold text-slate-700">{t.freq}</p>
                <div className="mt-1 flex gap-3">
                  {(['weekly', 'daily'] as const).map((f) => (
                    <label key={f} className="flex items-center gap-1.5 text-slate-600">
                      <input type="radio" checked={subDraft.frequency === f} onChange={() => setSubDraft((s) => ({ ...s, frequency: f }))} className="accent-brand-500" />
                      {f === 'daily' ? t.daily : t.weekly}
                    </label>
                  ))}
                </div>
              </div>
              <label className="block font-semibold text-slate-700">
                {t.range}
                <select value={subDraft.days} onChange={(e) => setSubDraft((s) => ({ ...s, days: Number(e.target.value) as SubDays }))} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 font-normal">
                  {([7, 14, 31] as SubDays[]).map((n) => <option key={n} value={n}>{t.rangeOpt(n)}</option>)}
                </select>
              </label>
              <p className="font-semibold text-slate-700">
                {t.hotels(favHotels.length)}
                <span className="block font-normal text-slate-500">{favHotels.map((h) => h.name + (h.access !== 'ok' ? ' ✕' : '')).join(' · ') || t.noFavs}</span>
              </p>
              <label className="block font-semibold text-slate-700">
                {t.recipients}
                <input value={rcpt} onChange={(e) => { setRcpt(e.target.value); setRcptErr(null); }} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 font-normal" />
              </label>
              {rcptErr && <p className="font-semibold text-rose-600" role="alert">{rcptErr}</p>}
            </div>
            {preview && (
              <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-700">
                <p className="font-bold">{t.mailSubject(favHotels.length)}</p>
                <p className="text-slate-400">From OHMYHOTEL Marketplace &lt;sales@ohmyhotel.com&gt; · To {rcpt}</p>
                <div className="mt-2 space-y-1">{t.mailBody(favHotels.length, subLabel).map((l) => <p key={l}>{l}</p>)}</div>
                <p className="mt-2 inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1"><span className="rounded bg-emerald-600 px-1 text-[9px] font-bold text-white">XLSX</span>Tariff_MyHotels_{subDraft.days}d_{AGENCY.replace(/\s+/g, '-')}.xlsx</p>
              </div>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setPreview((v) => !v)} className="mr-auto rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600">{t.preview}</button>
              {sub.on && (
                <button type="button" onClick={() => { const s = { ...sub, on: false }; setSub(s); saveSub(s); setSubOpen(false); flash(t.stopped); }} className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600">{t.stop}</button>
              )}
              <button
                type="button"
                disabled={favHotels.length === 0}
                onClick={() => {
                  const list = rcpt.split(',').map((x) => x.trim()).filter(Boolean);
                  const bad = list.find((x) => !EMAIL_RE.test(x));
                  if (list.length === 0 || bad) {
                    setRcptErr(t.badEmail(bad ?? '—'));
                    return;
                  }
                  const s: TariffSubscription = { ...subDraft, on: true, recipients: list };
                  setSub(s);
                  saveSub(s);
                  setSubOpen(false);
                  flash(t.saved);
                }}
                className="rounded bg-brand-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-brand-600 disabled:opacity-40"
              >
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-[12px] text-white shadow-lg">{toast}</div>}
    </div>
  );
}

/** 검색 박수만큼 연속 숙박 합계 — 결과 기간 안에서 모든 날이 판매 중일 때만 */
function sumNights(r: TariffRow, from: number, nights: number): number | null {
  if (from + nights > r.days.length) return null;
  let s = 0;
  for (let i = from; i < from + nights; i++) {
    const v = r.days[i].rate;
    if (v === null) return null;
    s += v;
  }
  return Math.round(s * 100) / 100;
}

/** 검색 결과 호텔 카드·룸 리스트의 Tariff 버튼 — 3rd party·비공개 호텔은 누를 수 없게(조회 자체를 막는다) */
export function TariffButton({ hotelId, onOpen, compact = false }: { hotelId: string; onOpen: () => void; compact?: boolean }) {
  const access = tariffAccess(hotelId);
  const ko = loadPortalLang() === 'ko';
  const size = compact ? 'ml-1 px-2 py-0.5 text-[11px] align-middle' : 'px-3 py-1.5 text-xs';
  if (access !== 'ok') {
    const why =
      access === 'third_party'
        ? ko ? '3rd party 공급 호텔은 타리프를 제공하지 않습니다 (날짜마다 외부 공급사를 호출해야 해서 제외)' : 'No tariff for third-party supplied hotels'
        : ko ? '호텔이 타리프 공개를 허용하지 않았습니다' : 'This hotel does not share a tariff';
    return (
      <span title={why} aria-disabled="true" className={`inline-block shrink-0 cursor-not-allowed rounded border border-dashed border-slate-200 font-medium text-slate-300 ${size}`}>
        📅 Tariff
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      title={ko ? '호텔 타리프 — 룸타입·요금제별 실시간 요금 캘린더·요금표·엑셀 다운로드 (한 번에 최대 1개월)' : 'Hotel tariff — live rate calendar by room type and rate plan (up to 1 month per search)'}
      className={`shrink-0 rounded border border-slate-300 font-medium text-slate-700 hover:border-brand-400 hover:text-brand-600 ${size}`}
    >
      📅 Tariff
    </button>
  );
}
