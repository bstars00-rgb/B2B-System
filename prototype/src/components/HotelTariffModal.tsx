import { useMemo, useState } from 'react';
import EnhBadge from './EnhBadge';
import { loadPortalLang } from '../utils/portalLang';
import MarketOnlyTag from './MarketOnlyTag';
import { todayIso } from '../utils/dashboardStats';
import {
  daysInMonth,
  downloadCsv,
  loadFavs,
  loadSub,
  lowestByDay,
  plansOf,
  saveFavs,
  saveSub,
  tariffCsvSection,
  tariffHotels,
  type TariffHotel,
  tariffMonth,
  type DayStatus,
  type TariffDay,
  type TariffSubscription,
} from '../mocks/tariff';

/**
 * 호텔 타리프 — 호텔별 월 요금 캘린더 (1.5차, 2026-12-04). 기획: docs/plan/feature-hotel-tariff-calendar.md
 * 별도 메뉴 없이 Create Booking 검색 결과의 호텔 카드(및 룸 리스트)에서 연다 (2026-12-04 Aiden).
 * 지금은 세일즈가 매일 ELLIS에서 요금을 내려받아 양식을 맞춰 메일로 보낸다 → 여행사가 검색하다가 바로 보고 내려받고 메일로 구독.
 * 달력(일별 최저 판매 요금) · 요금표(요금제 × 날짜) · 날짜 상세 → 그 날짜로 예약 · 엑셀(CSV) 다운로드 · 메일 구독(시연).
 * **프로토타입 · 폐기 가능.**
 */

const AGENCY = 'ATTIC TOURS';
const LOGIN_EMAIL = 'tyosales@attic-tours.com';

const TX = {
  ko: {
    title: '호텔 타리프',
    sub: '월 요금 캘린더 · 1실 1박 청구 금액(세금 포함)',
    favs: '관심 호텔',
    favAdd: '☆ 관심 호텔에 추가',
    favOn: '★ 관심 호텔',
    noFavs: '관심 호텔이 없습니다. ☆를 눌러 추가하세요.',
    calendar: '달력',
    table: '요금표',
    allPlans: '전체 요금제 (날짜별 최저 판매 요금)',
    download: '엑셀 다운로드',
    downloadFavs: '관심 호텔 전체 다운로드',
    mail: '메일로 받기',
    mailOn: '메일 구독 중',
    legend: { available: '판매', on_request: '온리퀘스트', sold_out: '만실', closed: '판매 안 함' } as Record<DayStatus, string>,
    minStay: (n: number) => `최소 ${n}박`,
    restricted: '이 호텔은 타리프를 제공하지 않습니다. 날짜를 정해 룸 리스트에서 확인해 주세요.',
    pickDay: '날짜를 누르면 요금제별 요금이 보입니다.',
    book: '이 날짜로 예약 →',
    meal: { breakfast: '조식 포함', room_only: '조식 불포함' },
    free: '무료 취소',
    nonref: '환불 불가',
    room: '객실 · 요금제',
    note: '참고용 요금입니다. 예약 시점의 요금과 재고가 우선합니다. 내려받은 파일은 외부에 공개하지 마세요.',
    basis: (cur: string) => `통화 ${cur} · 귀사 판매 조건 적용`,
    downloaded: (f: string) => `${f} 내려받음 (다운로드 기록 저장)`,
    subTitle: '타리프 메일 구독',
    subDesc: '관심 호텔의 타리프를 엑셀 파일로 정해진 때 메일로 보내 드립니다.',
    freq: '보내는 때',
    daily: '매일 09:00',
    weekly: '매주 월요일 09:00',
    range: '기간',
    rangeOpt: (n: number) => (n === 1 ? '이번 달' : `이번 달부터 ${n}개월`),
    recipients: '받는 사람 (쉼표로 구분)',
    hotels: (n: number) => `관심 호텔 ${n}곳`,
    save: '구독 저장',
    stop: '구독 끄기',
    saved: '구독을 저장했습니다 (시연 — 실제 메일은 보내지 않음)',
    stopped: '구독을 껐습니다',
    preview: '샘플 메일',
    close: '닫기',
    mailSubject: (n: number) => `[오마이호텔 마켓플레이스] 호텔 타리프 ${n}곳`,
    mailBody: (n: number, r: string) => [`${AGENCY} 담당자님,`, `관심 호텔 ${n}곳의 ${r} 타리프를 첨부합니다.`, '요금은 참고용이며 예약 시점의 요금과 재고가 우선합니다.', '구독 설정은 Create Booking의 호텔 타리프 창에서 바꾸거나 끌 수 있습니다.'],
    days: ['일', '월', '화', '수', '목', '금', '토'],
    prev: '이전 달',
    next: '다음 달',
  },
  en: {
    title: 'Hotel tariff',
    sub: 'Monthly rate calendar · billing amount per room per night incl. tax',
    favs: 'My hotels',
    favAdd: '☆ Add to My hotels',
    favOn: '★ In My hotels',
    noFavs: 'No hotels yet. Tap ☆ to add this hotel.',
    calendar: 'Calendar',
    table: 'Tariff table',
    allPlans: 'All rate plans (lowest rate on sale per day)',
    download: 'Download Excel',
    downloadFavs: 'Download all my hotels',
    mail: 'Email me',
    mailOn: 'Subscribed',
    legend: { available: 'On sale', on_request: 'On request', sold_out: 'Full', closed: 'Not on sale' } as Record<DayStatus, string>,
    minStay: (n: number) => `Min ${n} nights`,
    restricted: 'This hotel does not share a tariff. Please check your dates in the room list.',
    pickDay: 'Tap a date to see the rate of each plan.',
    book: 'Book this date →',
    meal: { breakfast: 'Breakfast', room_only: 'Room only' },
    free: 'Free cancellation',
    nonref: 'Non-refundable',
    room: 'Room · Rate plan',
    note: 'Reference rates. Rates and availability at booking prevail. Do not share downloaded files outside your company.',
    basis: (cur: string) => `Currency ${cur} · your selling terms applied`,
    downloaded: (f: string) => `Downloaded ${f} (download logged)`,
    subTitle: 'Tariff email subscription',
    subDesc: 'We email the tariffs of your hotels as an Excel file on a schedule.',
    freq: 'When',
    daily: 'Every day 09:00',
    weekly: 'Every Monday 09:00',
    range: 'Period',
    rangeOpt: (n: number) => (n === 1 ? 'This month' : `${n} months from this month`),
    recipients: 'Recipients (comma separated)',
    hotels: (n: number) => `${n} hotel${n > 1 ? 's' : ''} in My hotels`,
    save: 'Save subscription',
    stop: 'Turn off',
    saved: 'Subscription saved (demo · no real email is sent)',
    stopped: 'Subscription turned off',
    preview: 'Sample email',
    close: 'Close',
    mailSubject: (n: number) => `[OHMYHOTEL Marketplace] Hotel tariffs · ${n} hotels`,
    mailBody: (n: number, r: string) => [`Dear ${AGENCY} team,`, `Attached are the tariffs of your ${n} hotels for ${r}.`, 'Rates are for reference; rates and availability at booking prevail.', 'You can change or stop this subscription in the hotel tariff window of Create Booking.'],
    days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    prev: 'Previous month',
    next: 'Next month',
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

const ymOf = (iso: string) => iso.slice(0, 7);
const addMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const fmt = (v: number, cur: string) =>
  v.toLocaleString('en-US', { minimumFractionDigits: ['JPY', 'KRW', 'VND'].includes(cur) ? 0 : 2, maximumFractionDigits: ['JPY', 'KRW', 'VND'].includes(cur) ? 0 : 2 });

/** 예약 링크에 넘길 검색 조건 (Create Booking 검색값) */
export interface TariffSearch {
  checkIn?: string | null;
  nights?: number | null;
  rooms?: number | null;
  adults?: number | null;
  children?: number | null;
}

export default function HotelTariffModal({ hotelId, search, onClose }: { hotelId: string; search?: TariffSearch; onClose: () => void }) {
  const ko = loadPortalLang() === 'ko';
  const t = ko ? TX.ko : TX.en;
  const today = todayIso();
  const hotels = useMemo(() => tariffHotels(), []);
  const [favs, setFavs] = useState<string[]>(loadFavs);
  const start = search?.checkIn && search.checkIn >= today ? search.checkIn : today;
  const [ym, setYm] = useState(ymOf(start));
  const [view, setView] = useState<'calendar' | 'table'>('calendar');
  const [planId, setPlanId] = useState<string>('all');
  const [day, setDay] = useState<string | null>(search?.checkIn && search.checkIn >= today ? search.checkIn : null);
  const [toast, setToast] = useState<string | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [sub, setSub] = useState<TariffSubscription>(() => loadSub(LOGIN_EMAIL));
  const [subDraft, setSubDraft] = useState<TariffSubscription>(sub);
  const [rcpt, setRcpt] = useState(sub.recipients.join(', '));
  const [preview, setPreview] = useState(false);

  const hotel: TariffHotel = hotels.find((h) => h.id === hotelId) ?? hotels[0];
  const nights = Math.max(1, search?.nights ?? 1);
  const bookHref = (d: string) => {
    const co = new Date(`${d}T00:00:00`);
    co.setDate(co.getDate() + nights);
    const coIso = `${co.getFullYear()}-${String(co.getMonth() + 1).padStart(2, '0')}-${String(co.getDate()).padStart(2, '0')}`;
    const q = new URLSearchParams({ hotel: hotel.code, ci: d, co: coIso, nights: String(nights), rooms: String(search?.rooms ?? 1), adt: String(search?.adults ?? 2), chd: String(search?.children ?? 0) });
    return `${window.location.pathname}?${q.toString()}`;
  };
  const plans = useMemo(() => plansOf(hotel.id), [hotel.id]);
  const rows = useMemo(() => plans.map((p) => ({ plan: p, days: tariffMonth(hotel.id, p, ym, today) })), [plans, hotel.id, ym, today]);
  const shown = planId === 'all' ? lowestByDay(rows) : rows.find((r) => r.plan.id === planId)?.days ?? [];
  const minYm = ymOf(today);
  const maxYm = addMonth(minYm, 11);

  const flash = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2600);
  };
  const toggleFav = (id: string) => {
    const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id];
    setFavs(next);
    saveFavs(next);
  };
  const favHotels = favs.map((id) => hotels.find((h) => h.id === id)).filter((h): h is NonNullable<typeof h> => !!h);

  const downloadOne = () => {
    const f = `Tariff_${hotel.code}_${ym}_${AGENCY.replace(/\s+/g, '-')}.csv`;
    downloadCsv(f, tariffCsvSection(hotel, ym, today, AGENCY, ko));
    flash(t.downloaded(f));
  };
  const downloadFavs = () => {
    const lines = favHotels.filter((h) => !h.restricted).flatMap((h) => [...tariffCsvSection(h, ym, today, AGENCY, ko), '']);
    const f = `Tariff_MyHotels_${ym}_${AGENCY.replace(/\s+/g, '-')}.csv`;
    downloadCsv(f, lines);
    flash(t.downloaded(f));
  };

  // 달력 칸: 1일 앞 빈칸
  const days = daysInMonth(ym);
  const lead = new Date(`${days[0]}T00:00:00`).getDay();
  const cells: (TariffDay | null)[] = [...Array.from({ length: lead }, () => null), ...shown];
  const selPlans = day ? rows.map((r) => ({ plan: r.plan, d: r.days.find((x) => x.date === day)! })) : [];
  const monthLabel = new Date(`${ym}-01T00:00:00`).toLocaleDateString(ko ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long' });
  const rangeLabel = t.rangeOpt(subDraft.months);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-label={t.title}>
      <button type="button" aria-label={t.close} onClick={onClose} className="fixed inset-0 h-full w-full cursor-default bg-slate-900/50" />
      <div className="relative w-full max-w-6xl rounded-lg bg-slate-50 p-4 shadow-2xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[15px] font-bold text-slate-800">
            {t.title}
            <EnhBadge note="호텔 타리프 — Create Booking 검색 결과에서 호텔별 월 요금 캘린더·요금표·엑셀 다운로드·메일 구독. 세일즈가 매일 ELLIS에서 내려받아 보내던 타리프를 여행사가 직접 봅니다 (1.5차). 프로토타입" />
          </h2>
          <p className="text-[11px] text-slate-500">{t.sub}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-600 hover:border-slate-400">✕ {t.close}</button>
      </div>

      <div>
        {/* 본문 */}
        <section className="min-w-0 space-y-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">[Hotel Code : {hotel.code}] · <span className="text-amber-500">{hotel.star} Star</span> · ◎ {hotel.city}</p>
                <p className="truncate text-[15px] font-bold text-slate-900">{hotel.name}</p>
                <button type="button" onClick={() => toggleFav(hotel.id)} className={`mt-0.5 text-[11px] font-semibold ${favs.includes(hotel.id) ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}>
                  {favs.includes(hotel.id) ? t.favOn : t.favAdd}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={downloadOne} disabled={hotel.restricted} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-40">⬇ {t.download}</button>
                <button type="button" onClick={downloadFavs} disabled={favHotels.length === 0} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand-400 disabled:opacity-40">⬇ {t.downloadFavs}</button>
                <button type="button" onClick={() => { setSubDraft(sub); setRcpt(sub.recipients.join(', ')); setSubOpen(true); }} className={`rounded px-3 py-1.5 text-xs font-semibold ${sub.on ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-brand-500 text-white hover:bg-brand-600'}`}>
                  ✉ {sub.on ? t.mailOn : t.mail}
                </button>
              </div>
            </div>

            {hotel.restricted ? (
              <p className="mt-4 rounded border border-slate-200 bg-slate-50 px-4 py-8 text-center text-[13px] text-slate-500">{t.restricted}</p>
            ) : (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={t.prev} disabled={ym <= minYm} onClick={() => { setYm(addMonth(ym, -1)); setDay(null); }} className="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-30">◀</button>
                    <span className="w-28 text-center text-[13px] font-bold text-slate-800">{monthLabel}</span>
                    <button type="button" aria-label={t.next} disabled={ym >= maxYm} onClick={() => { setYm(addMonth(ym, 1)); setDay(null); }} className="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-30">▶</button>
                  </div>
                  <div className="flex overflow-hidden rounded border border-slate-300 text-xs">
                    {(['calendar', 'table'] as const).map((v) => (
                      <button key={v} type="button" onClick={() => setView(v)} className={`px-3 py-1 ${view === v ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}>
                        {v === 'calendar' ? t.calendar : t.table}
                      </button>
                    ))}
                  </div>
                  {view === 'calendar' && (
                    <select value={planId} onChange={(e) => setPlanId(e.target.value)} className="max-w-full rounded border border-slate-300 px-2 py-1 text-xs">
                      <option value="all">{t.allPlans}</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>{p.roomType} · {p.plan}{p.marketOnly ? ' (Market Only)' : ''}</option>
                      ))}
                    </select>
                  )}
                  <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {(Object.keys(t.legend) as DayStatus[]).map((s) => (
                      <span key={s} className="flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${DOT[s]}`} />{t.legend[s]}</span>
                    ))}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">{t.basis(hotel.currency)}</p>

                {view === 'calendar' ? (
                  <div className="mt-2 grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
                    <div className="grid grid-cols-7 gap-1">
                      {t.days.map((d, i) => (
                        <div key={d} className={`py-1 text-center text-[11px] font-semibold ${i === 0 ? 'text-rose-500' : i === 6 ? 'text-sky-600' : 'text-slate-500'}`}>{d}</div>
                      ))}
                      {cells.map((c, i) =>
                        c === null ? (
                          <div key={`e${i}`} />
                        ) : (
                          <button
                            key={c.date}
                            type="button"
                            disabled={c.date < today}
                            onClick={() => setDay(c.date)}
                            className={`flex min-h-[64px] flex-col items-start rounded border p-1.5 text-left transition ${STATUS_CLS[c.status]} ${day === c.date ? 'border-brand-500 ring-2 ring-brand-200' : 'border-slate-200 hover:border-brand-300'} disabled:cursor-default disabled:opacity-40`}
                          >
                            <span className="flex w-full items-center justify-between text-[11px] text-slate-500">
                              {Number(c.date.slice(8))}
                              <span className={`h-1.5 w-1.5 rounded-full ${DOT[c.status]}`} />
                            </span>
                            <span className="mt-auto text-[12px] font-bold text-slate-900">{c.rate !== null ? fmt(c.rate, hotel.currency) : c.date < today ? '' : t.legend[c.status]}</span>
                            {c.minStay && <span className="text-[9px] text-violet-600">{t.minStay(c.minStay)}</span>}
                          </button>
                        ),
                      )}
                    </div>

                    <div className="rounded border border-slate-200 bg-slate-50 p-3">
                      {!day ? (
                        <p className="text-[12px] text-slate-500">{t.pickDay}</p>
                      ) : (
                        <>
                          <p className="text-[13px] font-bold text-slate-800">
                            {new Date(`${day}T00:00:00`).toLocaleDateString(ko ? 'ko-KR' : 'en-US', { month: 'long', day: 'numeric', weekday: 'short' })}
                          </p>
                          <ul className="mt-2 space-y-1.5">
                            {selPlans.map(({ plan: p, d }) => (
                              <li key={p.id} className="rounded border border-slate-200 bg-white px-2.5 py-2 text-[12px]">
                                <p className="flex flex-wrap items-center gap-1 font-semibold text-slate-800">
                                  {p.marketOnly && <MarketOnlyTag />}
                                  {p.roomType}
                                </p>
                                <p className="text-[11px] text-slate-500">{p.plan} · {t.meal[p.meal]} · {p.refundable ? t.free : t.nonref}</p>
                                <p className="mt-1 flex items-center justify-between">
                                  <span className="flex items-center gap-1 text-[11px] text-slate-500"><span className={`h-1.5 w-1.5 rounded-full ${DOT[d.status]}`} />{t.legend[d.status]}{d.minStay ? ` · ${t.minStay(d.minStay)}` : ''}</span>
                                  <span className="font-bold text-slate-900">{d.rate !== null ? `${hotel.currency} ${fmt(d.rate, hotel.currency)}` : '—'}</span>
                                </p>
                              </li>
                            ))}
                          </ul>
                          <a
                            href={bookHref(day)}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-3 block rounded bg-brand-500 py-2 text-center text-[12px] font-bold text-white hover:bg-brand-600"
                          >
                            {t.book}
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 overflow-x-auto rounded border border-slate-200">
                    <table className="text-[11px]">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500">
                          <th className="sticky left-0 z-10 min-w-[220px] bg-slate-50 px-2 py-1.5 text-left font-semibold">{t.room}</th>
                          {days.map((d) => {
                            const w = new Date(`${d}T00:00:00`).getDay();
                            return (
                              <th key={d} className={`min-w-[58px] px-1 py-1.5 text-center font-semibold ${w === 0 ? 'text-rose-500' : w === 6 ? 'text-sky-600' : ''}`}>
                                {Number(d.slice(8))}
                                <span className="block text-[9px] font-normal">{t.days[w]}</span>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(({ plan: p, days: ds }) => (
                          <tr key={p.id} className="border-t border-slate-100">
                            <td className="sticky left-0 z-10 bg-white px-2 py-1.5">
                              <p className="flex flex-wrap items-center gap-1 font-semibold text-slate-800">{p.marketOnly && <MarketOnlyTag />}{p.roomType}</p>
                              <p className="text-[10px] text-slate-500">{p.plan} · {t.meal[p.meal]} · {p.refundable ? t.free : t.nonref}</p>
                            </td>
                            {ds.map((d) => (
                              <td key={d.date} className={`px-1 py-1.5 text-right ${STATUS_CLS[d.status]} ${d.date < today ? 'text-slate-300' : ''}`} title={t.legend[d.status]}>
                                {d.date < today ? '' : d.rate !== null ? <span className={d.status === 'on_request' ? 'text-amber-700' : 'text-slate-800'}>{d.status === 'on_request' ? 'RQ ' : ''}{fmt(d.rate, hotel.currency)}</span> : <span className="text-slate-400">{d.status === 'sold_out' ? t.legend.sold_out : '-'}</span>}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="mt-2 text-[11px] text-slate-400">{t.note}</p>
              </>
            )}
          </div>
        </section>
      </div>
      </div>

      {/* 메일 구독 */}
      {subOpen && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-6" role="dialog" aria-modal="true">
          <button type="button" aria-label={t.close} onClick={() => setSubOpen(false)} className="fixed inset-0 h-full w-full cursor-default bg-slate-900/50" />
          <div className="relative w-full max-w-lg rounded-lg bg-white p-5 shadow-2xl">
            <p className="text-[15px] font-bold text-slate-900">{t.subTitle}</p>
            <p className="mt-1 text-[12px] text-slate-500">{t.subDesc}</p>
            <div className="mt-4 space-y-3 text-[12px]">
              <div>
                <p className="font-semibold text-slate-700">{t.freq}</p>
                <div className="mt-1 flex gap-3">
                  {(['daily', 'weekly'] as const).map((f) => (
                    <label key={f} className="flex items-center gap-1.5 text-slate-600">
                      <input type="radio" checked={subDraft.frequency === f} onChange={() => setSubDraft((s) => ({ ...s, frequency: f }))} className="accent-brand-500" />
                      {f === 'daily' ? t.daily : t.weekly}
                    </label>
                  ))}
                </div>
              </div>
              <label className="block font-semibold text-slate-700">
                {t.range}
                <select value={subDraft.months} onChange={(e) => setSubDraft((s) => ({ ...s, months: Number(e.target.value) as 1 | 2 | 3 }))} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 font-normal">
                  {[1, 2, 3].map((n) => <option key={n} value={n}>{t.rangeOpt(n)}</option>)}
                </select>
              </label>
              <p className="font-semibold text-slate-700">{t.hotels(favHotels.length)}<span className="block font-normal text-slate-500">{favHotels.map((h) => h.name).join(' · ') || t.noFavs}</span></p>
              <label className="block font-semibold text-slate-700">
                {t.recipients}
                <input value={rcpt} onChange={(e) => setRcpt(e.target.value)} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 font-normal" />
              </label>
            </div>
            {preview && (
              <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-700">
                <p className="font-bold">{t.mailSubject(favHotels.length)}</p>
                <p className="text-slate-400">From OHMYHOTEL Marketplace &lt;sales@ohmyhotel.com&gt; · To {rcpt}</p>
                <div className="mt-2 space-y-1">{t.mailBody(favHotels.length, rangeLabel).map((l) => <p key={l}>{l}</p>)}</div>
                <p className="mt-2 inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1"><span className="rounded bg-emerald-600 px-1 text-[9px] font-bold text-white">XLSX</span>Tariff_MyHotels_{ym}_{AGENCY.replace(/\s+/g, '-')}.xlsx</p>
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
                  const s: TariffSubscription = { ...subDraft, on: true, recipients: rcpt.split(',').map((x) => x.trim()).filter(Boolean) };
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
