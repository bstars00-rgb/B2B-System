// 호텔 타리프 계산 규칙 QA (docs/test/qa-hotel-tariff.md)
// 실행: npm run qa:tariff
// 기간 제한·룸타입×요금제·인원·재사용·조회 한도·구독 저장값·CSV 양식을 검사한다. 날짜 기준 2026-12-04.
const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
(globalThis as any).localStorage = mem();
(globalThis as any).sessionStorage = mem();

import {
  validateRange, computeTariff, lowestByDay, tariffCsvSection, tariffHotels, roomsOf, plansOf,
  cachedTariff, storeTariff, recordQueries, queriesUsed, retryAfterSec, loadSub, saveFavs, loadFavs,
  MAX_DAYS, QUERY_LIMIT, MAX_FAVS, addDays, spanDays,
} from '../src/mocks/tariff';

const today = '2026-12-04';
let pass = 0, fail = 0;
const ok = (id: string, cond: boolean, detail = '') => {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${id}${detail ? ' — ' + detail : ''}`);
};

// ── 기간 제한 ──
ok('R1 31일 허용', validateRange('2026-12-18', addDays('2026-12-18', 30), today) === null);
ok('R2 32일 거부', validateRange('2026-12-18', addDays('2026-12-18', 31), today) === 'too_long');
ok('R3 종료<시작 거부', validateRange('2026-12-18', '2026-12-10', today) === 'end_before_start');
ok('R4 지난 시작일 거부', validateRange('2026-12-01', '2026-12-10', today) === 'start_past');
ok('R5 365일 넘는 시작일 거부', validateRange(addDays(today, 366), addDays(today, 370), today) === 'too_far');
ok('R6 형식 오류 거부', validateRange('2026-12', '2026-12-10', today) === 'invalid');
ok('R7 당일 1일 허용', validateRange(today, today, today) === null);
ok('R8 월 경계(12/18~1/17)=31일', spanDays('2026-12-18', '2027-01-17') === MAX_DAYS);

// ── 룸타입 × 요금제 ──
const H = 'HTL-OSA-16'; // KOKO HOTEL
const q2 = { hotelId: H, start: '2026-12-18', end: '2027-01-17' };
const r2 = computeTariff(q2, today);
ok('M1 날짜 수 = 31', r2.dates.length === 31);
ok('M2 룸타입 3개 이상', r2.rooms.length >= 3, `${r2.rooms.length}개: ${r2.rooms.map((r) => r.name).join(', ')}`);
ok('M3 행 = 룸타입별 요금제 합', r2.rows.length === plansOf(H).length, `${r2.rows.length}행`);
ok('M4 모든 행의 날짜 수 = 31', r2.rows.every((r) => r.days.length === 31));
// 룸타입 재고: 같은 룸의 요금제는 같은 날 함께 만실
let soldConsistent = true;
r2.rooms.forEach((rm) => {
  const rs = r2.rows.filter((r) => r.plan.roomId === rm.id);
  r2.dates.forEach((_, i) => {
    const sold = rs.map((r) => r.days[i].status === 'sold_out');
    if (sold.some(Boolean) && !sold.every(Boolean)) soldConsistent = false;
  });
});
ok('M5 만실은 룸타입 단위(그 룸 요금제 전부)', soldConsistent);
// 성수기 특가 판매 중지
const peakNrf = r2.rows.filter((r) => !r.plan.refundable).flatMap((r) => r.days.filter((d) => { const md = d.date.slice(5); return md >= '12-24' || md <= '01-03'; }));
ok('M6 성수기(12/24~1/3) 특가는 판매 중지 또는 만실', peakNrf.length > 0 && peakNrf.every((d) => d.status === 'closed' || d.status === 'sold_out'), `${peakNrf.length}칸`);
// 판매 불가면 금액 없음
ok('M7 만실·판매 중지 칸은 금액 없음', r2.rows.every((r) => r.days.every((d) => (d.status === 'sold_out' || d.status === 'closed') === (d.rate === null))));
ok('M8 최소 숙박 12/30~1/2 = 2박', r2.rows.every((r) => r.days.every((d) => { const md = d.date.slice(5); const inWin = md >= '12-30' || md <= '01-02'; return inWin ? d.minStay === 2 : d.minStay === undefined; })));
// 최저가
const low = lowestByDay(r2.rows, r2.dates);
let lowOk = true;
low.forEach((l, i) => {
  const c = r2.rows.map((r) => r.days[i].rate).filter((v): v is number => v !== null);
  if (c.length === 0 ? l.rate !== null : l.rate !== Math.min(...c)) lowOk = false;
  if (l.rate !== null && !l.plan) lowOk = false;
});
ok('M9 달력 최저가 = 그날 판매 중 요금 최솟값, 어느 룸·요금제인지 함께', lowOk);
// 연속 날짜 몰림
const runs = (arr: boolean[]) => { let mx = 0, c = 0; arr.forEach((b) => { c = b ? c + 1 : 0; mx = Math.max(mx, c); }); return mx; };
const rqRun = Math.max(...r2.rows.map((r) => runs(r.days.map((d) => d.status === 'on_request'))));
ok('M10 온리퀘스트가 연속으로 몰리지 않음(최장 3일 이하)', rqRun <= 3, `최장 ${rqRun}일`);
// 날짜 결정론
ok('M11 같은 조건이면 같은 요금', JSON.stringify(computeTariff(q2, today).rows) === JSON.stringify(r2.rows));
// 주말 > 평일 (같은 요금제, 성수기 밖)
const flex = r2.rows[0];
const fri = flex.days.find((d) => d.date === '2026-12-18')!; const tue = flex.days.find((d) => d.date === '2026-12-22')!;
ok('M12 금요일 요금 > 화요일 요금(같은 요금제)', fri.rate !== null && tue.rate !== null ? fri.rate > tue.rate : true, `${fri.rate} / ${tue.rate}`);
// 7일만 조회해도 겹치는 날짜는 31일 조회와 같은 요금·상태
const r7 = computeTariff({ ...q2, end: addDays(q2.start, 6) }, today);
ok('M13 기간 길이와 상관없이 같은 날짜는 같은 요금·상태', r7.dates.length === 7 && r7.rows.every((r, i) => r.days.every((d, j) => d.rate === r2.rows[i].days[j].rate && d.status === r2.rows[i].days[j].status)));

// ── 인원 ──
// 요금은 객실당(1실 1박) — 인원은 조회 조건에도 요금에도 없다 (Aiden 2026-12-04)
ok('P1 조회 조건 = 호텔·시작일·종료일 (인원 없음)', Object.keys(r2.query).sort().join(',') === 'end,hotelId,start');
ok('P2 룸타입을 인원으로 빼지 않음(호텔의 룸타입 전부)', r2.rooms.length === roomsOf(H).length);
ok('P3 모든 룸타입에 요금 기준 인원 정보', r2.rooms.every((r) => r.maxAdults >= 1 && r.maxOcc >= r.maxAdults));

// ── Market Only ──
const mo = computeTariff({ hotelId: 'HTL-OSA-11', start: '2026-12-18', end: '2026-12-31' }, today);
ok('MO1 Market Only 요금제는 대표 룸타입에만 1개', mo.rows.filter((r) => r.plan.marketOnly).length === 1 && mo.rows.find((r) => r.plan.marketOnly)!.plan.roomId === 'r1');
ok('MO2 Market Only 없는 호텔은 0개', r2.rows.every((r) => !r.plan.marketOnly));

// ── 공개 범위 ──
const hs = tariffHotels();
ok('A1 3rd party 호텔 access=third_party', hs.find((h) => h.id === 'HTL-OSA-13')!.access === 'third_party');
ok('A2 비공개 호텔 access=restricted', hs.find((h) => h.id === 'HTL-TYO-02')!.access === 'restricted');

// ── 결과 재사용 · 조회 한도 ──
ok('C1 저장 전 재사용 없음', cachedTariff(q2) === null);
storeTariff(r2);
ok('C2 같은 조건 재사용', cachedTariff(q2) === r2);
ok('C3 호텔이 다르면 재사용 안 함', cachedTariff({ ...q2, hotelId: 'HTL-OSA-11' }) === null);
ok('C4 기간이 다르면 재사용 안 함', cachedTariff({ ...q2, end: '2027-01-16' }) === null);
recordQueries(QUERY_LIMIT - 1);
ok('L1 19건 사용 후 1건 가능', retryAfterSec(1) === 0 && queriesUsed() === QUERY_LIMIT - 1);
ok('L2 19건 사용 후 2건 묶음(일괄 다운로드)은 거부', retryAfterSec(2) > 0, `${retryAfterSec(2)}초 뒤`);
recordQueries(1);
ok('L3 20건 사용 후 거부 + 대기 시간 안내', retryAfterSec(1) > 0 && retryAfterSec(1) <= 600, `${retryAfterSec(1)}초`);

// ── 관심 호텔 · 구독 ──
saveFavs(Array.from({ length: 12 }, (_, i) => `H${i}`));
ok('F1 관심 호텔은 최대 10곳 저장', loadFavs().length === MAX_FAVS);
localStorage.setItem('omh_tariff_sub', JSON.stringify({ on: true, frequency: 'daily', months: 3, recipients: ['a@b.com'] }));
const s = loadSub('x@y.com');
ok('S1 예전 3개월 구독값은 1개월(31일)로 바뀜', s.days === 31 && s.on && s.frequency === 'daily');

// ── CSV ──
const koko = hs.find((h) => h.id === H)!;
const csv = tariffCsvSection(koko, r2, 'ATTIC TOURS', true);
ok('X1 머리에 기간·일수·1실 1박(룸타입별 기준 인원)·고객사', /기간 2026-12-18 ~ 2027-01-17 \(31일\)/.test(csv[1]) && /1실 1박 청구 금액\(세금 포함, 룸타입별 기준 인원\)/.test(csv[1]) && !/성인/.test(csv[1]) && /ATTIC TOURS/.test(csv[1]));
ok('X2 열 = 5 + 31일', csv[2].split(',').length === 5 + 31);
ok('X3 행 수 = 요금제 행 + 머리 3 + 안내 1', csv.length === r2.rows.length + 4);
ok('X4 월 경계 날짜 열(12-31, 01-01)', csv[2].includes('12-31') && csv[2].includes('01-01'));
ok('X5 최소 숙박 표기 (2박~)', csv.some((l) => l.includes('(2박~)')));
ok('X6 룸타입별 기준 인원 열("성인 n인", 총 인원 표기 없음)', csv[2].includes('기준 인원') && csv.slice(3, 3 + r2.rows.length).every((l) => /,성인 \d인,/.test(l) && !/총 \d/.test(l)));
ok('X8 RQ 설명(리퀘스트·호텔 확인 후 확정)', csv[csv.length - 1].includes('RQ = 리퀘스트(바로 확정되지 않고 호텔이 확인한 뒤 확정)'));
ok('X7 안내 문구(외부 공개 금지)', csv[csv.length - 1].includes('외부 공개 금지'));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
