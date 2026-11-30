'use strict';
/* 학교 공통 날씨 수집(무료 예약 실행용, 의존성 없음)
 *  node tools/weather/collect.cjs <이전 JSON> <새 JSON>
 *  - 환경 변수 KMA_SERVICE_KEY(기상청 단기예보·중기예보), AIRKOREA_SERVICE_KEY(에어코리아 대기오염정보). 없으면 그 자료는 건너뛴다
 *  - 인증키와 요청 주소는 출력하지도 저장하지도 않는다. 오류는 정해 둔 낱말로만 남긴다
 *  - 결과는 최신 값 한 벌뿐(과거 자료를 쌓지 않음). 하루 호출 수를 세어 상한에 닿거나 제공기관이 한도 초과를 알리면 그날은 멈춘다
 *  - 유료 대체 수단은 없다 */
const fs = require('fs');
const C = require('./config.json');
const KST = 9 * 3600e3, MIN = 60e3, HOUR = 3600e3;
const pad = n => String(n).padStart(2, '0');
/** 한국 시각의 조각 */
function kst(ms) { const d = new Date(ms + KST); return { ymd: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`, h: d.getUTCHours(), m: d.getUTCMinutes() }; }
const at = (ymd, hhmm) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), +hhmm.slice(0, 2), +hhmm.slice(2, 4)) - KST;
const nextDay = ms => at(kst(ms).ymd, '0000') + 24 * HOUR;
/** 지금 받을 수 있는 실황 시각(매시 정각, 10분 뒤부터) */
const obsBase = ms => { const t = kst(ms - 11 * MIN); return { date: t.ymd, time: pad(t.h) + '00' }; };
/** 지금 받을 수 있는 단기예보 발표(02·05·…·23시, 10분 뒤부터) */
function fcstBase(ms) { const t = kst(ms - 12 * MIN), h = [23, 20, 17, 14, 11, 8, 5, 2].find(x => x <= t.h); return h === undefined ? { date: kst(ms - 12 * MIN - 3 * HOUR).ymd, time: '2300' } : { date: t.ymd, time: pad(h) + '00' }; }

const num = v => { const n = Number(v); return v === null || v === undefined || v === '' || v === '-' || !Number.isFinite(n) || Math.abs(n) >= 900 ? null : n; };
/** 실황 응답 → { at, temp, pty, reh, wsd, rain } */
function parseObs(items) {
  const v = Object.fromEntries(items.map(i => [i.category, i.obsrValue])), temp = num(v.T1H);
  if (temp === null) throw fail('empty');
  return { at: at(items[0].baseDate, items[0].baseTime), temp, pty: num(v.PTY), reh: num(v.REH), wsd: num(v.WSD) };
}
/** 단기예보 응답 → { at, hours: [{ t, temp, sky, pty, pop }], days: { ymd: { min?, max?, am?, pm? } } }. 시간대별은 오늘·내일만, 하루 요약은 받은 날 모두 */
function parseFcst(items, now) {
  const last = kst(now + 24 * HOUR).ymd, map = new Map(), days = {};
  items.forEach(i => {
    const k = i.fcstDate + i.fcstTime, n = num(i.fcstValue);
    if (i.category === 'TMN' || i.category === 'TMX') { if (n !== null) (days[i.fcstDate] ||= {})[i.category === 'TMN' ? 'min' : 'max'] = n; return; }
    const f = { TMP: 'temp', SKY: 'sky', PTY: 'pty', POP: 'pop' }[i.category];
    if (!f) return;
    if (!map.has(k)) map.set(k, { t: at(i.fcstDate, i.fcstTime), temp: null, sky: null, pty: null, pop: null });
    map.get(k)[f] = n;
  });
  if (!map.size) throw fail('empty');
  const all = [...map.values()].sort((a, b) => a.t - b.t);
  const most = (l, f) => { const n = new Map(); l.map(f).forEach(x => x !== null && n.set(x, (n.get(x) || 0) + 1)); return [...n].sort((p, q) => q[1] - p[1] || q[0] - p[0])[0]?.[0] ?? null; };
  // 하루를 오전(6~11시)·오후(12~17시)로: 하늘은 가장 많은 값, 강수는 한 번이라도 있으면, 확률은 가장 높은 값
  all.forEach(x => { const t = kst(x.t), p = t.h >= 6 && t.h < 12 ? 'am' : t.h >= 12 && t.h < 18 ? 'pm' : ''; if (p) ((days[t.ymd] ||= {})[p] ||= []).push(x); });
  Object.values(days).forEach(d => ['am', 'pm'].forEach(p => { if (!d[p]) return; const l = d[p], wet = l.filter(x => x.pty), pops = l.map(x => x.pop).filter(x => x !== null); d[p] = { sky: most(l, x => x.sky), pty: wet.length ? most(wet, x => x.pty) : 0, pop: pops.length ? Math.max(...pops) : null }; }));
  return { at: at(items[0].baseDate, items[0].baseTime), hours: all.filter(x => kst(x.t).ymd <= last), days };
}
/** 지금 받을 수 있는 중기예보 발표(06·18시, 30분 뒤부터) */
function midBase(ms) { const t = kst(ms - 30 * MIN); return t.h >= 18 ? { date: t.ymd, time: '1800' } : t.h >= 6 ? { date: t.ymd, time: '0600' } : { date: kst(at(t.ymd, '0000') - HOUR).ymd, time: '1800' }; }
/** 중기육상·중기기온 응답 → { ymd: { min?, max?, am?, pm? } }. 8일째부터는 오전·오후를 나누지 않음 */
function parseMid(land, temp, base) {
  const days = {}, text = v => typeof v === 'string' && v.trim() ? v.trim().slice(0, 20) : null;
  for (let n = 3; n <= 10; n++) {
    const d = {}, min = num(temp['taMin' + n]), max = num(temp['taMax' + n]);
    if (min !== null && max !== null) Object.assign(d, { min, max });
    for (const [p, k] of [['am', 'Am'], ['pm', 'Pm']]) { const wf = text(land[`wf${n}${k}`] ?? land['wf' + n]); if (wf) d[p] = { wf, pop: num(land[`rnSt${n}${k}`] ?? land['rnSt' + n]) }; }
    if (d.am || d.min !== undefined) days[kst(at(base.date, '1200') + n * 24 * HOUR).ymd] = d;
  }
  if (!Object.keys(days).length) throw fail('empty');
  return days;
}
/** 에어코리아 응답(최신이 앞) → { at, pm10, pm10Grade, pm25, pm25Grade, flags }. 값을 고치거나 채우지 않는다 */
function parseAir(items) {
  const i = items.find(x => num(x.pm10Value) !== null || num(x.pm25Value) !== null) || items[0];
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(i?.dataTime || '');
  if (!m) throw fail('empty');
  const grade = v => { const n = num(v); return n >= 1 && n <= 4 ? n : null; };
  const pm10 = num(i.pm10Value), pm25 = num(i.pm25Value);
  return { at: at(m[1] + m[2] + m[3], '0000') + (+m[4]) * HOUR + (+m[5]) * MIN, pm10, pm25, pm10Grade: pm10 === null ? null : grade(i.pm10Grade1h ?? i.pm10Grade), pm25Grade: pm25 === null ? null : grade(i.pm25Grade1h ?? i.pm25Grade), pm10Flag: i.pm10Flag || '', pm25Flag: i.pm25Flag || '' };
}

const fail = code => Object.assign(new Error(code), { code });
/** 제공기관 오류 → limit(한도) · key(인증키) · server */
function reason(code, text = '') {
  const s = String(code), t = String(text).toUpperCase();
  if (s === '22' || t.includes('LIMITED_NUMBER') || t.includes('QUOTA')) return 'limit';
  if (['20', '30', '31', '32', '33'].includes(s) || t.includes('SERVICE_KEY') || t.includes('UNREGISTERED') || t.includes('ACCESS_DENIED') || t.includes('DEADLINE_HAS_EXPIRED')) return 'key';
  if (s === '03') return 'empty';
  return 'server';
}
function readBody(status, text) {
  let j = null;
  try { j = JSON.parse(text); } catch { /* 오류는 XML·글로 오기도 함 */ }
  const head = j?.response?.header;
  if (!head) {
    const c = /<returnReasonCode>(\d+)/.exec(text)?.[1] || (status === 429 ? '22' : status === 401 || status === 403 ? '30' : '');
    throw fail(reason(c, text.slice(0, 400)));
  }
  if (head.resultCode !== '00') throw fail(reason(head.resultCode, head.resultMsg));
  const items = j.response.body?.items, list = Array.isArray(items) ? items : items?.item;
  if (!list?.length) throw fail('empty');
  return list;
}

/** 한 기관의 호출 묶음. box = { day, calls, wait(이 시각까지 멈춤), error } */
function caller(box, cap, key, now, fetcher, sleep) {
  const day = kst(now).ymd;
  if (box.day !== day) Object.assign(box, { day, calls: 0 });
  const once = async url => {
    if (box.calls >= cap) throw fail('cap');
    box.calls++;
    let res, text;
    try { res = await fetcher(url, { signal: AbortSignal.timeout(15000), redirect: 'error' }); text = await res.text(); } catch { throw fail('network'); }
    return readBody(res.status, text);
  };
  // 끊김·서버 오류만 한 번 더. 한도·인증키 오류는 다시 부르지 않음
  return async url => { try { return await once(url); } catch (e) { if (!['network', 'server'].includes(e.code)) throw e; await sleep(20000); return once(url); } };
}
const enc = key => { let k = key.trim(); if (/%[0-9A-Fa-f]{2}/.test(k)) try { k = decodeURIComponent(k); } catch { /* 그대로 */ } return encodeURIComponent(k); };

async function collect(prev, env, { now = Date.now(), fetcher = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const out = { v: 1, place: C.place, grid: C.grid, station: C.station, ran: now, next: now + C.everyMinutes * MIN, kma: { day: '', calls: 0, wait: 0, error: '', ok: 0, ...prev?.kma }, air: { day: '', calls: 0, wait: 0, error: '', ok: 0, ...prev?.air }, mid: { day: '', calls: 0, wait: 0, error: '', ok: 0, ...prev?.mid } };
  const { kma, air, mid } = out;
  Object.assign(kma, { cap: C.kmaDailyCap }); Object.assign(air, { cap: C.airDailyCap }); Object.assign(mid, { cap: C.midDailyCap });
  const done = (box, e) => { box.error = e.code || 'server'; if (box.error === 'limit' || box.error === 'cap') box.wait = nextDay(now); else if (box.error === 'key') box.wait = now + 6 * HOUR; };
  const run = async (box, key, cap, work) => {
    if (kst(now).ymd !== box.day) Object.assign(box, { day: kst(now).ymd, calls: 0 });
    if (!key) { box.error = 'nokey'; return; }
    if (box.wait > now) return;
    const call = caller(box, cap, key, now, fetcher, sleep);
    try { if (await work(call, enc(key))) box.ok = now; box.error = ''; box.wait = 0; } catch (e) { done(box, e); }
  };
  await run(kma, env.KMA_SERVICE_KEY, C.kmaDailyCap, async (call, key) => {
    const url = (op, b, rows) => `https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/${op}?serviceKey=${key}&pageNo=1&numOfRows=${rows}&dataType=JSON&base_date=${b.date}&base_time=${b.time}&nx=${C.grid.nx}&ny=${C.grid.ny}`;
    let got = false, miss = null;
    const ob = obsBase(now);
    if (at(ob.date, ob.time) > (kma.obs?.at || 0)) {
      try { kma.obs = parseObs(await call(url('getUltraSrtNcst', ob, 20))); got = true; } catch (e) { if (['limit', 'cap', 'key'].includes(e.code)) throw e; miss = e; }   // 실황만 빠진 때는 예보는 계속 받는다
    }
    const today = kst(now).ymd, keep = (days, fresh) => { const r = {}; for (const d of new Set([...Object.keys(days || {}), ...Object.keys(fresh || {})])) { if (d < today) continue; const v = { ...days?.[d], ...fresh?.[d] }; if (Object.keys(v).length) r[d] = v; } return r; };
    const fb = fcstBase(now);
    if (at(fb.date, fb.time) > (kma.fcst?.at || 0)) { const f = parseFcst(await call(url('getVilageFcst', fb, 1500)), now); kma.fcst = { ...f, days: keep(kma.fcst?.days, f.days) }; got = true; }
    // 오늘 최저·최고는 새벽 발표에만 있으므로, 없을 때 그 발표를 하루 한 번만 더 본다
    const d = kma.fcst.days[today] || {};
    if ((d.min === undefined || d.max === undefined) && kma.dayAsked !== today) {
      kma.dayAsked = today;
      const early = kst(now).h * 60 + kst(now).m >= 2 * 60 + 12 ? { date: today, time: '0200' } : { date: kst(now - 24 * HOUR).ymd, time: '2300' };
      const f = parseFcst(await call(url('getVilageFcst', early, 1500)), now);
      kma.fcst.days = keep(f.days, kma.fcst.days); got = true;
    }
    kma.fcst.hours = kma.fcst.hours.filter(x => x.t >= at(today, '0000'));
    if (got) kma.ok = now;
    if (miss) throw miss;
    return got;
  });
  // 4일째부터는 중기예보(하루 두 번). 활용신청이 따로라 실패해도 다른 자료에는 영향이 없다
  await run(mid, env.KMA_SERVICE_KEY, C.midDailyCap, async (call, key) => {
    const b = midBase(now), today = kst(now).ymd;
    if (at(b.date, b.time) <= (mid.at || 0)) return false;
    const get = (op, id) => call(`https://apis.data.go.kr/1360000/MidFcstInfoService/${op}?serviceKey=${key}&pageNo=1&numOfRows=10&dataType=JSON&regId=${id}&tmFc=${b.date}${b.time}`);
    const land = await get('getMidLandFcst', C.mid.land), temp = await get('getMidTa', C.mid.temp);
    const fresh = parseMid(land[0], temp[0], b);
    mid.days = Object.fromEntries(Object.entries({ ...mid.days, ...fresh }).filter(([d]) => d >= today));
    mid.at = at(b.date, b.time);
    return true;
  });
  await run(air, env.AIRKOREA_SERVICE_KEY, C.airDailyCap, async (call, key) => {
    if (air.data && now - air.data.at < 75 * MIN && air.data.pm10 !== null && air.data.pm25 !== null) return false;   // 한 시간에 한 번 나오는 자료
    const list = await call(`https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty?serviceKey=${key}&returnType=json&numOfRows=3&pageNo=1&stationName=${encodeURIComponent(C.station.name)}&dataTerm=DAILY&ver=1.5`);
    const a = parseAir(list);
    if (!air.data || a.at >= air.data.at) air.data = a;
    return true;
  });
  return out;
}

module.exports = { kst, at, obsBase, fcstBase, midBase, parseMid, parseObs, parseFcst, parseAir, readBody, reason, collect, nextDay };
if (require.main === module) (async () => {
  const [from, to] = process.argv.slice(2);
  if (!process.env.KMA_SERVICE_KEY && !process.env.AIRKOREA_SERVICE_KEY) { console.log('인증키가 등록되지 않아 수집하지 않았습니다.'); return; }
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(from, 'utf8')); } catch { /* 처음 실행 */ }
  const out = await collect(prev, process.env);
  fs.writeFileSync(to, JSON.stringify(out));
  console.log(`기상청 ${out.kma.error || '정상'}(오늘 ${out.kma.calls}회) · 중기 ${out.mid.error || '정상'}(오늘 ${out.mid.calls}회) · 에어코리아 ${out.air.error || '정상'}(오늘 ${out.air.calls}회)`);
})().catch(() => { console.log('수집하지 못했습니다.'); process.exitCode = 1; });
