'use strict';
/* =========================================================
 * 초등 학교교육과정 편성 도우미 - 메인 로직
 * ========================================================= */
const STORE_KEY = 'school-curriculum-planner-v1';
const DEFAULT_SCHOOL = '용원초등학교';
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const GRADES = [1, 2, 3, 4, 5, 6];
const TYPE_LABEL = { school: '수업일', event: '행사', holiday: '공휴일', closure: '재량휴업일', vacation: '방학', weekend: '주말' };

/* ---------- 날짜 유틸 ---------- */
const pad = n => String(n).padStart(2, '0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtK = s => { const d = parse(s); return `${d.getMonth() + 1}.${d.getDate()}.(${WD[d.getDay()]})`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);
const bandOf = g => BANDS[g <= 2 ? 0 : g <= 4 ? 1 : 2];

/* ---------- 상태 ---------- */
let state;

let curGrade = 1;
let _yearCache = null;

function holidayList(y) { return PRESET_HOLIDAYS[y] || fixedHolidays(y); }
function holidayMap(y) {
  const m = {};
  holidayList(y).forEach(([ds, name, check]) => { m[ds] = { name, check: !!check }; });
  return m;
}

function defaultSemesters(y) {
  const hm = holidayMap(y);
  const isOff = d => d.getDay() === 0 || d.getDay() === 6 || hm[fmt(d)];
  let s1s = new Date(y, 2, 2); while (isOff(s1s)) s1s = addDays(s1s, 1);
  let s1e = new Date(y, 6, 24); while (s1e.getDay() !== 5) s1e = addDays(s1e, -1);
  let s2s = new Date(y, 7, 16); while (s2s.getDay() !== 1) s2s = addDays(s2s, 1);
  while (isOff(s2s)) s2s = addDays(s2s, 1);
  // 2027학년도는 1월 21일 종업: 1월 10~21일을 수업일로 계산한다.
  let s2e = y === 2027 ? new Date(2028, 0, 21) : new Date(y + 1, 0, 5);
  while (s2e.getDay() !== 5) s2e = addDays(s2e, 1);
  return semFull({ s1Start: fmt(s1s), s1End: fmt(s1e), s2Start: fmt(s2s), s2End: fmt(s2e) }, y);
}

/**
 * 학기·방학 모델
 *  s1Start(1학기 개학) · summer[시작, 끝] · winter[시작, 끝] · s2End(학년 마지막 수업일)
 *  → s1End = 여름방학 시작 전날, s2Start = 여름방학 끝 다음 날 (자동)
 *  겨울방학이 2월 말 전에 끝나면, 그 뒤 ~ s2End 까지는 2학기 수업일(2월 등교)
 */
function semFull(s, y = state.school.year) {
  const t = { ...s };
  if (!t.summer) t.summer = [fmt(addDays(parse(t.s1End), 1)), fmt(addDays(parse(t.s2Start), -1))];
  if (!t.winter) t.winter = [fmt(addDays(parse(t.s2End), 1)), fmt(new Date(y + 1, 2, 0))];
  return t;
}
/** 개학일·방학·종업일 입력값으로 학기 기간 계산 */
function semFromInputs(v) {
  return {
    s1Start: v.s1Start,
    s1End: fmt(addDays(parse(v.summer[0]), -1)),
    s2Start: fmt(addDays(parse(v.summer[1]), 1)),
    s2End: v.s2End,
    summer: v.summer, winter: v.winter,
    // 입학일·졸업일은 그대로 유지(학사일정 현황에서 정함)
    entrance: v.entrance ?? ((typeof calSemRaw === 'function' && calSemRaw() && calSemRaw().entrance) || ''),
    graduation: v.graduation ?? ((typeof calSemRaw === 'function' && calSemRaw() && calSemRaw().graduation) || ''),
  };
}

function defaultPeriods(g) {
  return g <= 2 ? [5, 4, 5, 4, 5] : g <= 4 ? [6, 5, 5, 5, 5] : [6, 6, 6, 5, 6];
}

function split(v) { return { s1: Math.ceil(v / 2), s2: Math.floor(v / 2) }; }

/** 창체 활동별 기준 시수: 시수 편제 › '창체 활동별 기준시수 설정'에서 바꾼 값이 있으면 그것 */
function chaStdOf(b) { return (typeof state === 'object' && state && state.chaStd && state.chaStd[b.id]) || b.chaDef; }
function defaultHours(g) {
  const b = bandOf(g); const h = {};
  b.groups.forEach(gr => gr.subs.forEach(s => { h[s.key] = split(s.def); }));
  const std = chaStdOf(b);
  CHA_PARTS.forEach(p => { h[p.key] = split(std[p.key]); });
  h.sat = { s1: 0, s2: 0 };
  h.satB = { s1: 0, s2: 0 };   // 학교자율시간 B
  return h;
}

function defaultState() {
  const now = new Date();
  // 11월 이후라면 다음 학년도를 기본으로
  const y = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
  const s = {
    version: 1,
    school: { name: DEFAULT_SCHOOL, year: y, classes: {}, periods: {} },
    sem: defaultSemesters(y),
    days: {},
    hours: {},
    satName: {},
    timetable: {},
    jundam: [],
    schedule: [],
  };
  GRADES.forEach(g => {
    s.school.classes[g] = 2;
    s.school.periods[g] = defaultPeriods(g);
    s.hours[g] = defaultHours(g);
    s.satName[g] = '';
    s.timetable[g] = { 1: emptyGrid(), 2: emptyGrid() };
  });
  return s;
}
const MAX_PERIODS = 8;
/* 학년도 전환 시 기존 형식의 편성 데이터를 학년도별로 보관한다. */
const YEAR_PLAN_FIELDS = [
  'sem', 'days', 'hours', 'satName', 'satNameB', 'timetable',
  'jundam', 'env', 'chaMode', 'chaStd', 'shortDays', 'staffAssignmentLinks'
];
const YEAR_SCHOOL_FIELDS = ['classes', 'periods', 'kclass'];

function captureYearPlan(plan) {
  const copyFields = (source, fields) => Object.fromEntries(
    fields.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]])
  );
  return structuredClone({
    ...copyFields(plan, YEAR_PLAN_FIELDS),
    school: copyFields(plan.school, YEAR_SCHOOL_FIELDS)
  });
}

function switchPlanYear(plan, year) {
  const previousYear = plan.school.year;
  if (!Number.isInteger(year) || year < 1900 || year > 9998 || previousYear === year) return plan;

  const yearPlans = { ...plan.yearPlans, [previousYear]: captureYearPlan(plan) };
  const saved = yearPlans[year];
  const next = saved || captureYearPlan(defaultState());
  const priorHours = !saved && plan.yearArchive?.[year];
  const priorEnvironment = !saved && plan.envArchive?.[year];
  const result = { ...plan, yearPlans, school: { ...plan.school, year } };
  for (const key of YEAR_PLAN_FIELDS) delete result[key];
  for (const key of YEAR_SCHOOL_FIELDS) delete result.school[key];
  const { school, ...fields } = structuredClone(next);
  Object.assign(result, fields);
  Object.assign(result.school, school);
  if (!saved) {
    result.sem = defaultSemesters(year);
    // 구버전은 여러 학년도의 날짜를 한 객체에 저장했다.
    const from = `${year}-03-01`, until = `${year + 1}-03-01`;
    for (const archived of Object.values(yearPlans)) {
      for (const [date, item] of Object.entries(archived.days || {})) {
        if (date >= from && date < until) result.days[date] = structuredClone(item);
      }
    }
    if (priorHours) {
      for (const key of ['hours', 'satName', 'satNameB', 'chaMode']) {
        if (Object.hasOwn(priorHours, key)) result[key] = structuredClone(priorHours[key]);
      }
      if (priorHours.classes) result.school.classes = structuredClone(priorHours.classes);
    }
    if (priorEnvironment) result.env = structuredClone(priorEnvironment);
  }
  // 활성 자료는 기존 모듈이 사용하므로 사본을 중복 보관하지 않는다.
  delete yearPlans[year];
  return normalize(result);
}


function emptyGrid() { return Array.from({ length: 5 }, () => Array(MAX_PERIODS).fill('')); }

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { state = normalize(JSON.parse(raw)); return; }
  } catch (e) { console.warn(e); }
  state = defaultState();
}

/** 불러온 데이터에 빠진 항목을 기본값으로 보충 */
function normalize(s) {
  const d = defaultState();
  s.school = Object.assign(d.school, s.school || {});
  delete s.school.neis;
  if (!s.school.name) s.school.name = DEFAULT_SCHOOL;
  s.sem = Object.assign(defaultSemesters(s.school.year), s.sem || {});
  s.days = s.days || {};
  s.hours = s.hours || {};
  s.satName = s.satName || {};
  s.satNameB = s.satNameB || {};   // 학교자율시간 B 과목명
  s.timetable = s.timetable || {};
  s.jundam = Array.isArray(s.jundam) ? s.jundam : [];
  GRADES.forEach(g => {
    s.timetable[g] = s.timetable[g] || {};
    [1, 2].forEach(k => { if (!Array.isArray(s.timetable[g][k])) s.timetable[g][k] = emptyGrid(); });
    s.school.classes[g] ??= 2;
    s.school.periods[g] ??= defaultPeriods(g);
    s.hours[g] = Object.assign(defaultHours(g), s.hours[g] || {});
    s.satName[g] ??= '';
  });
  s.schedule = Array.isArray(s.schedule) ? s.schedule : [];
  return s;
}

/* =========================================================
 * 역할별 화면: 관리자(편성·편집) / 선생님(게시된 교육과정·학사일정 조회 + 교육활동 신청)
 * ========================================================= */
const isTeacherView = () => !!(window.App && App.role && App.role() === 'teacher');
// 선생님에게는 조회만 되는 화면
const RO_SECTIONS = ['tab-school', 'tab-env', 'tab-cal', 'tab-event', 'tab-hours', 'tab-review', 'tab-tt', 'tab-run', 'tab-jd', 'tab-schedule'];
function applyRoleView() {
  const t = isTeacherView();
  document.body.classList.toggle('role-teacher', t);
  document.querySelectorAll('[data-tlabel]').forEach(b => {
    if (!b.dataset.alabel) b.dataset.alabel = b.textContent;
    b.textContent = t ? b.dataset.tlabel : b.dataset.alabel;
  });
  RO_SECTIONS.forEach(id => {
    const sec = $(id); if (!sec) return;
    sec.querySelectorAll('input, select, textarea, button').forEach(el => {
      if (el.closest('.ro-ok')) return;
      if (t) { if (!el.disabled) { el.disabled = true; el.dataset.ro = '1'; } }
      else if (el.dataset.ro) { el.disabled = false; delete el.dataset.ro; }
    });
  });
}
// 화면이 다시 그려질 때마다(학년 전환 등) 조회 전용 상태를 유지
new MutationObserver(() => { if (isTeacherView()) requestAnimationFrame(applyRoleView); })
  .observe(document.querySelector('main'), { childList: true, subtree: true });

let saveTimer;
function save() {
  if (isTeacherView()) { updateTitles(); return; }   // 선생님 화면은 조회 전용: 저장하지 않음
  _yearCache = null;
  $('saveState').textContent = '저장 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 300);
  document.dispatchEvent(new Event('save-pending'));
  updateTitles();
}
/** 지금 바로 이 PC에 쓰고 클라우드 동기화를 요청 */
function writeNow() {
  saveTimer = null;
  // 학년도별 시수 편제 사본(다음 해 '작년편제 불러오기'·'작년시수 편제표'에 씀)
  state.yearArchive = state.yearArchive || {};
  state.yearArchive[state.school.year] = JSON.parse(JSON.stringify({ hours: state.hours, satName: state.satName, satNameB: state.satNameB, chaMode: state.chaMode || 'part', classes: state.school.classes }));
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
  $('saveState').textContent = '이 PC에 저장됨 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  if (window.App && App.onSave) App.onSave();   // 클라우드 동기화(cloud.js)
  if (window.Haksa && Haksa.onSaved) Haksa.onSaved();   // 학교 정보 공유(haksa.js)
  document.dispatchEvent(new Event('save-done'));
}
/** '저장' 단추: 기다리는 저장을 바로 실행 */
function saveNow() {
  if (isTeacherView()) return;
  if (saveTimer) { clearTimeout(saveTimer); writeNow(); }
  else writeNow();
}

function updateTitles() {
  const t = `${state.school.name || '학교명 미입력'} · ${state.school.year}학년도`;
  $('printTitle').textContent = `${state.school.year}학년도 교육과정`;
  document.title = `${state.school.name || '초등학교'} 교육과정 편성 도우미`;
}
/** 상단 머리글 높이에 맞춰 하위 메뉴 고정 위치 조정 */
function fitStickyTabs() { document.documentElement.style.setProperty('--hdr', (document.querySelector('.topbar').offsetHeight + 14) + 'px'); }
window.addEventListener('resize', fitStickyTabs);
document.addEventListener('DOMContentLoaded', fitStickyTabs);

function applyOperatingYear(year, settings) {
  const previousYear = Number(state.school.year);
  const changed = previousYear !== Number(year);
  if (changed) {
    clearTimeout(saveTimer);
    saveTimer = null;
    state = switchPlanYear(state, Number(year));
    App.onOperatingYearChange?.();
  }
  if (settings) {
    if (settings.classes) state.school.classes = { ...state.school.classes, ...settings.classes };
    if (settings.kclass !== undefined) state.school.kclass = settings.kclass;
    if (Array.isArray(settings.bell)) {
      state.env ||= {};
      if (changed && JSON.stringify(state.env.bell?.rows || []) !== JSON.stringify(settings.bell)) delete state.env.bellCfg;
      state.env.bell = { ...state.env.bell, rows: settings.bell };
    }
  }
  _yearCache = null;
  if (!isTeacherView()) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (error) { console.warn('학년도별 자료를 이 PC에 보관하지 못했습니다.', error); }
  }
  updateTitles();
  if (changed) {
    homeMonth = null;
    document.dispatchEvent(new CustomEvent('year-change', { detail: { previousYear, year: Number(year) } }));
  }
  if (RENDER[curTab]) rerenderKeepFocus(() => RENDER[curTab]());
}

function alignImportedPlan(data) {
  const plan = normalize(data);
  const shared = window.Haksa?.operatingYear;
  return shared ? switchPlanYear(plan, shared) : plan;
}

/** 다른 모듈(cloud.js)이 쓰는 상태 접근 API */
window.App = {
  onSave: null,
  getState: () => state,
  /** 외부(클라우드)에서 받은 데이터로 교체. onSave 를 호출하지 않음 */
  setState(data) {
    state = alignImportedPlan(data);
    _yearCache = null;
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    updateTitles();
    rerenderKeepFocus(() => RENDER[curTab]());
  },
};

/* =========================================================
 * 학사일정 저장 위치
 *  - 승인된 계정으로 로그인 + 학교 공용 학사일정이 있으면: 클라우드(haksa.js, 관리자만 수정)
 *  - 그 외: 이 PC(state.days / state.sem)
 * ========================================================= */
const haksaShared = () => !!(window.Haksa && Haksa.active);
const calDays = () => haksaShared() ? Haksa.days : state.days;
const calSemRaw = () => haksaShared() && Haksa.sem ? Haksa.sem : state.sem;
/** 이전에 저장된 2027학년도 1월 수업 기간의 누락을 읽을 때 보정한다. */
function legacyJanuarySem(s) {
  const winter = semFull(s).winter;
  if (state.school.year !== 2027 || s.s2End !== '2028-01-07' ||
      winter[0] < '2028-01-08' || winter[0] > '2028-01-24') return s;
  return { ...s, s2End: '2028-01-21', winter: [winter[0] === '2028-01-08' ? '2028-01-22' : winter[0], winter[1]] };
}
const calSem = () => legacyJanuarySem(calSemRaw());
const canEditCal = () => !haksaShared() || Haksa.canEdit();
/** 날짜별 일정 쓰기. patch = { 'YYYY-MM-DD': 항목 | null(삭제) } */
async function writeDays(patch) {
  if (haksaShared()) return Haksa.writeDays(patch);
  Object.entries(patch).forEach(([ds, e]) => { if (e) state.days[ds] = e; else delete state.days[ds]; });
  save();
}
async function writeSem(sem) {
  if (haksaShared()) return Haksa.writeSem(sem);
  state.sem = sem; save();
}

const calendarPlans = () => haksaShared() ? Haksa.eventPlans : (state.eventPlans?.[state.school.year] || {});
function calendarEvents(ds, day, plans = calendarPlans()) {
  const legacy = 'legacy-' + ds;
  const items = Object.entries(plans).filter(([, p]) => p.dates?.includes(ds));
  if (day?.type === 'event' && !Object.hasOwn(plans, legacy)) {
    items.unshift([legacy, { kind: 'event', name: day.name, grades: day.grades || [], subjects: Object.fromEntries(
      Array.from({ length: Number(day.hrs) || 0 }, (_, i) => [i + 1, day.area || 'cha_auto'])) }]);
  }
  return items.filter(([, p]) => p.kind !== 'adjust').map(([id, p]) => ({ ...p, id }));
}
function eventTargets(p, grade, classNumber) {
  return (!p.grades?.length || p.grades.includes(grade))
    && (!p.classNumber || p.classNumber === classNumber);
}
function calendarPeriods(day, grade, classNumber) {
  if (!day.isSchool) return [];
  const num = day.dow >= 1 && day.dow <= 5 ? day.dow - 1 : 4;
  const base = Number(state.school.periods[grade]?.[num]) || 0;
  const adjustment = day.adjustments.find(p => eventTargets(p, grade, classNumber));
  return adjustment?.periods || Array.from({ length: base }, (_, i) => i + 1);
}

/* =========================================================
 * 학사일정 계산
 * ========================================================= */
function semOf(ds) {
  const { s1Start, s1End, s2Start, s2End } = calSem();
  if (ds >= s1Start && ds <= s1End) return 1;
  if (ds >= s2Start && ds <= s2End) return 2;
  return 0;
}

/** 여름·겨울방학 기간이면 이름 */
function vacName(ds) {
  const s = semFull(calSem());
  if (s.summer && ds >= s.summer[0] && ds <= s.summer[1]) return '여름방학';
  if (s.winter && ds >= s.winter[0] && ds <= s.winter[1]) return '겨울방학';
  return '';
}

/** 학년도 전체 날짜 정보 (3/1 ~ 다음해 2월 말) */
function computeYear() {
  if (_yearCache) return _yearCache;
  const y = state.school.year;
  const hm = holidayMap(y);
  const plans = calendarPlans();
  const out = [];
  for (let d = new Date(y, 2, 1); d < new Date(y + 1, 2, 1); d = addDays(d, 1)) {
    const ds = fmt(d), dow = d.getDay();
    const ov = calDays()[ds];
    const hol = hm[ds];
    const events = calendarEvents(ds, ov, plans);
    const adjustments = Object.values(plans).filter(p => p.kind === 'adjust' && p.dates.includes(ds));
    let sem = semOf(ds), type, name = ov?.type === 'event' ? '' : ov?.name || '';
    if (ov?.type === 'school') {
      type = 'school';
      if (!sem) sem = ds < calSem().s2Start ? 1 : 2;
    } else if (ov && ['holiday', 'closure', 'vacation'].includes(ov.type)) {
      type = ov.type;
    } else if (hol) {
      type = 'holiday'; name = name || hol.name;
    } else if (dow === 0 || dow === 6) {
      type = 'weekend';
    } else if (vacName(ds)) {
      type = 'vacation'; name = name || vacName(ds); sem = 0;
    } else if (!sem) {
      type = 'vacation';
    } else {
      type = events.length ? 'event' : 'school';
    }
    const isSchool = type === 'school' || type === 'event';
    if (!name && hol && type !== 'holiday') name = hol.name;
    if (isSchool && events.length) { type = 'event'; name = events.map(p => p.name).join(' · '); }
    out.push({ ds, d: new Date(d), dow, month: d.getMonth(), year: d.getFullYear(), type, name, isSchool, sem: isSchool ? sem : 0, events, adjustments });
  }
  _yearCache = out;
  return out;
}

function weekKey(d) { const m = addDays(d, -((d.getDay() + 6) % 7)); return fmt(m); }

function dayStats() {
  const days = computeYear();
  const months = [];
  for (let i = 0; i < 12; i++) {
    const y = state.school.year + (i >= 10 ? 1 : 0), m = (2 + i) % 12;
    const list = days.filter(x => x.year === y && x.month === m);
    months.push({
      y, m, total: list.length,
      school: list.filter(x => x.isSchool).length,
      s1: list.filter(x => x.sem === 1).length,
      s2: list.filter(x => x.sem === 2).length,
      events: list.filter(x => x.type === 'event').length,
      closure: list.filter(x => x.type === 'closure').length,
      holiday: list.filter(x => x.type === 'holiday' && x.dow > 0 && x.dow < 6).length,
    });
  }
  const sem = { 1: null, 2: null };
  [1, 2].forEach(s => {
    const list = days.filter(x => x.sem === s);
    const wd = [0, 0, 0, 0, 0, 0, 0];
    list.forEach(x => wd[x.dow]++);
    sem[s] = { days: list.length, wd, weeks: new Set(list.map(x => weekKey(x.d))).size };
  });
  // 주차 (월요일 시작, 3월 첫 주부터)
  const weeks = []; const wmap = {};
  days.forEach(x => {
    const k = weekKey(x.d);
    if (!wmap[k]) { wmap[k] = { key: k, days: [], no: weeks.length + 1 }; weeks.push(wmap[k]); }
    wmap[k].days.push(x);
  });
  weeks.forEach(w => {
    w.school = w.days.filter(x => x.isSchool);
    w.sem = w.school.length ? w.school[0].sem : 0;
    w.label = `${fmtK(w.days[0].ds).replace(/\(.\)/, '')}~${fmtK(w.days[w.days.length - 1].ds).replace(/\(.\)/, '')}`;
  });
  return { months, sem, weeks, total: sem[1].days + sem[2].days };
}

/** 행사일이 학년 g 에 해당하는지 */
/** 학년 g 의 행사 활용 창체 시수 {cha_auto, cha_club, cha_career} */
function eventHours(g) {
  const r = { cha_auto: 0, cha_club: 0, cha_career: 0 };
  computeYear().forEach(x => {
    Object.values(calendarSubjects(x, g)).forEach(k => { if (Object.hasOwn(r, k)) r[k]++; });
  });
  return r;
}

/** 학년 g, 학기 s 의 수업 가능 시수 */
function capacity(g, s) {
  return computeYear().reduce((total, day) => total + (day.sem === s ? calendarPeriods(day, g).length : 0), 0);
}

function calendarSubjects(day, grade, classNumber) {
  const periods = calendarPeriods(day, grade, classNumber);
  const subjects = {};
  day.events.filter(p => eventTargets(p, grade, classNumber)).forEach(p => {
    Object.entries(p.subjects).forEach(([period, key]) => {
      if (periods.includes(Number(period))) subjects[period] = key;
    });
  });
  return subjects;
}

/* =========================================================
 * 시수 계산·검토
 * ========================================================= */
const hv = (g, k, s) => Number(state.hours[g]?.[k]?.[s]) || 0;
const ann = (g, k) => hv(g, k, 's1') + hv(g, k, 's2');

function gradeKeys(g) {
  const b = bandOf(g); const keys = [];
  b.groups.forEach(gr => gr.subs.forEach(s => keys.push(s.key)));
  CHA_PARTS.forEach(p => keys.push(p.key));
  if (g >= 3) keys.push('sat', 'satB');
  return keys;
}
const gradeSem = (g, s) => gradeKeys(g).reduce((t, k) => t + hv(g, k, s), 0);
const gradeTotal = g => gradeSem(g, 's1') + gradeSem(g, 's2');
const chaTotal = g => CHA_PARTS.reduce((t, p) => t + ann(g, p.key), 0);

function bandCheck(b) {
  const [ga, gb] = b.grades;
  const groups = b.groups.map(gr => {
    const sum = gr.subs.reduce((t, s) => t + ann(ga, s.key) + ann(gb, s.key), 0);
    const diff = sum - gr.base, rate = diff / gr.base;
    let level = 'ok', msg = diff === 0 ? '기준' : diff > 0 ? '증배' : '감축';
    if (gr.noReduce && diff < 0) { level = 'err'; msg = '감축 불가'; }
    else if (Math.abs(rate) > 0.2 + 1e-9) { level = 'err'; msg = '20% 초과'; }
    return { gr, sum, diff, rate, level, msg };
  });
  const cha = chaTotal(ga) + chaTotal(gb);
  const sat = ann(ga, 'sat') + ann(gb, 'sat') + ann(ga, 'satB') + ann(gb, 'satB');
  const total = gradeTotal(ga) + gradeTotal(gb);
  return {
    groups,
    cha: { sum: cha, diff: cha - b.cha, level: cha < b.cha ? 'warn' : 'ok' },
    sat,
    total: { sum: total, diff: total - b.total, level: total < b.total ? 'err' : 'ok' },
  };
}

function collectIssues() {
  const issues = [];
  const st = dayStats();
  const y = state.school.year;
  const { s1Start, s1End, s2Start, s2End } = calSem();
  if (!(s1Start <= s1End && s1End < s2Start && s2Start <= s2End)) issues.push(['err', '학기 기간이 올바르지 않습니다. (1학기 종료일 < 2학기 시작일 순서 확인)']);
  if (!PRESET_HOLIDAYS[y]) issues.push(['warn', `${y}학년도는 음력 공휴일(설·추석·부처님오신날)과 대체공휴일이 자동 입력되지 않습니다. 학사일정에서 직접 추가하세요.`]);
  holidayList(y).filter(h => h[2]).forEach(h => issues.push(['warn', `${fmtK(h[0])} ${h[1]}: 공휴일 지정 여부를 확인하세요. (공휴일이 아니면 학사일정에서 '수업일로 지정')`]));
  if (st.total < MIN_SCHOOL_DAYS) issues.push(['err', `연간 수업일수 ${st.total}일 — 법정 기준 ${MIN_SCHOOL_DAYS}일 이상에 ${MIN_SCHOOL_DAYS - st.total}일 부족합니다.`]);
  else issues.push(['ok', `연간 수업일수 ${st.total}일 (1학기 ${st.sem[1].days}일, 2학기 ${st.sem[2].days}일) — 법정 기준 ${MIN_SCHOOL_DAYS}일 충족`]);

  BANDS.forEach(b => {
    const c = bandCheck(b);
    c.groups.filter(x => x.level !== 'ok').forEach(x => {
      issues.push(['err', `${b.label} ${x.gr.name}: ${x.sum}시간 (기준 ${x.gr.base}, ${x.diff > 0 ? '+' : ''}${x.diff}, ${(x.rate * 100).toFixed(1)}%) — ${x.msg === '감축 불가' ? '체육·예술은 감축할 수 없습니다.' : '증감 허용 범위(±20%)를 벗어났습니다.'}`]);
    });
    if (c.cha.level !== 'ok') issues.push(['warn', `${b.label} 창의적 체험활동 ${c.cha.sum}시간 — 기준 ${b.cha}시간보다 ${-c.cha.diff}시간 적습니다. 학교자율시간 편성 근거를 확인하세요.`]);
    if (c.total.level !== 'ok') issues.push(['err', `${b.label} 총 수업시간 ${c.total.sum}시간 — 최소 기준 ${b.total}시간에 ${-c.total.diff}시간 부족합니다.`]);
    else issues.push(['ok', `${b.label} 총 수업시간 ${c.total.sum}시간 (기준 ${b.total}, +${c.total.diff})`]);
  });

  GRADES.forEach(g => {
    [1, 2].forEach(s => {
      const cap = capacity(g, s, st), asg = gradeSem(g, 's' + s);
      if (asg > cap) issues.push(['err', `${g}학년 ${s}학기 배정 ${asg}시간이 수업 가능 시수 ${cap}시간을 ${asg - cap}시간 초과합니다. (요일별 교시 또는 시수 조정)`]);
    });
    if (g >= 3 && ann(g, 'sat') > 0 && !state.satName[g]) issues.push(['warn', `${g}학년 학교자율시간 과목(활동)명이 입력되지 않았습니다.`]);
  });
  return issues;
}

/* =========================================================
 * 렌더링: ① 기본 정보
 * ========================================================= */
function renderInfo() {
  $('schoolRo').hidden = !isTeacherView();   // 학교 정보는 운영자·개발자만 고침
  $('inSchool').value = state.school.name;
  $('tab-school').querySelectorAll('[data-school-detail]').forEach(field => {
    if (document.activeElement !== field) field.value = state.school.details?.[field.dataset.schoolDetail] || '';
  });
  renderSchoolNeis();
  const ys = $('inYear'); const y0 = new Date().getFullYear();
  ys.innerHTML = '';
  for (let y = y0 - 1; y <= y0 + 3; y++) ys.add(new Option(`${y}학년도${PRESET_HOLIDAYS[y] ? '' : ' (공휴일 직접 입력)'}`, y));
  if (![...ys.options].some(option => Number(option.value) === state.school.year)) ys.add(new Option(state.school.year + '학년도', state.school.year));
  ys.value = state.school.year;

  // 한국어학급 수: 학급 현황 설정·한국어학급 운영에 쓰임 (지금 시간표는 최대 3개 학급)
  const kc = Number(state.school.kclass ?? 3);
  $('tblClasses').innerHTML = `<tr>${GRADES.map(g => `<th>${g}학년</th>`).join('')}<th>계</th><th class="kc-col">한국어학급</th></tr>
    <tr>${GRADES.map(g => `<td><input data-cls="${g}" inputmode="numeric" value="${state.school.classes[g]}"></td>`).join('')}
    <td class="num"><b>${GRADES.reduce((t, g) => t + (Number(state.school.classes[g]) || 0), 0)}</b></td>
    <td class="kc-col"><input data-kcls="1" inputmode="numeric" value="${kc}" title="한국어학급 수 (0~3)"></td></tr>`;
  updateSchoolEditControls();

  const st = dayStats();
  $('tblPeriods').innerHTML = `<tr><th>학년</th>${['월', '화', '수', '목', '금'].map(d => `<th>${d}</th>`).join('')}<th>주당 교시</th><th>1학기 가능 시수</th><th>2학기 가능 시수</th><th>연간 가능 시수</th><th>연간 배정 시수</th></tr>` +
    GRADES.map(g => {
      const p = state.school.periods[g];
      const c1 = capacity(g, 1, st), c2 = capacity(g, 2, st), asg = gradeTotal(g);
      return `<tr><td>${g}학년</td>${p.map((v, i) => `<td><input data-per="${g}" data-i="${i}" inputmode="numeric" value="${v}"></td>`).join('')}
        <td class="num">${p.reduce((t, v) => t + (Number(v) || 0), 0)}</td><td class="num">${c1}</td><td class="num">${c2}</td>
        <td class="num"><b>${c1 + c2}</b></td><td class="num ${asg > c1 + c2 ? 'neg' : ''}">${asg}</td></tr>`;
    }).join('');
}

const canSeeSchoolNeis = () => !!(window.Cloud?.ready && !Cloud.isGeneral);
function renderSchoolNeis() {
  const visible = canSeeSchoolNeis();
  $('schoolNeisField').hidden = $('neisHint').hidden = !visible;
  if (!visible || document.activeElement !== $('inNeis')) $('inNeis').value = visible ? window.Haksa?.neis || '' : '';
}
document.addEventListener('school-neis-change', renderSchoolNeis);
const canEditOperatingYear = () => !!window.Cloud?.ready && Cloud.isAdmin() && canEditSchool();

function schoolWebsiteUrl(value) {
  try {
    const url = new URL(value.trim());
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* 주소가 비어 있거나 올바르지 않으면 링크를 표시하지 않는다. */ }
  return '';
}

function renderSchoolWebsite(editable) {
  const url = schoolWebsiteUrl(state.school.details?.website || '');
  setSchoolWebsiteLink('schoolWebsiteLink', url);
  $('schoolWebsiteDescription').hidden = !url;
  $('schoolWebsiteEmpty').hidden = !!url;
  const editor = $('schoolWebsiteEdit');
  editor.hidden = !editable;
  if (!editable) {
    editor.open = false;
    $('schoolWebsiteAddress').value = '';
    setSchoolWebsiteLink('schoolWebsitePreview', '');
  } else if (!editor.open) {
    $('schoolWebsiteAddress').value = state.school.details?.website || '';
    setSchoolWebsiteLink('schoolWebsitePreview', url);
  }
}

function setSchoolWebsiteLink(id, url) {
  const link = $(id);
  link.hidden = !url;
  if (url) link.href = url;
  else link.removeAttribute('href');
}

const canEditSchool = () => !isTeacherView() && (window.App.canEditSchool?.() ?? !window.FIREBASE_CONFIG);
function updateSchoolEditControls() {
  const editable = canEditSchool();
  $('schoolUnlockRow').hidden = editable || !window.Cloud?.isAdmin();
  $('schoolAddressSearch').hidden = !editable;
  $('tab-school').querySelectorAll('input, select').forEach(input => { input.disabled = !editable; });
  $('inYear').disabled = !canEditOperatingYear();
  const facts = [['anniversary', 'schoolHistoryAnniversary'], ['foundation', 'schoolHistoryFoundation']];
  for (const [key, id] of facts) {
    $('tab-school').querySelector(`[data-school-detail="${key}"]`).hidden = !editable;
    const value = $(id);
    value.hidden = editable;
    value.textContent = state.school.details?.[key] || '미등록';
  }
  renderSchoolWebsite(editable);
}

let schoolPostcodeLoader;
function loadSchoolPostcode() {
  schoolPostcodeLoader ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
    script.onload = () => window.kakao?.Postcode ? resolve(window.kakao.Postcode) : reject();
    script.onerror = () => { script.remove(); reject(); };
    document.head.append(script);
  }).catch(error => { schoolPostcodeLoader = undefined; throw error; });
  return schoolPostcodeLoader;
}

async function searchSchoolAddress() {
  if (!canEditSchool()) return;
  const dialog = $('schoolAddressDialog');
  const results = $('schoolAddressResults');
  const loading = $('schoolAddressLoading');
  const message = $('schoolAddressMessage');
  results.replaceChildren();
  results.hidden = true;
  loading.hidden = false;
  loading.textContent = '주소 검색을 불러오는 중입니다.';
  message.hidden = true;
  dialog.showModal();
  try {
    const Postcode = await loadSchoolPostcode();
    if (!dialog.open || results.childElementCount) return;
    const postcode = new Postcode({
      width: '100%',
      height: '100%',
      oncomplete(data) {
        if (!dialog.open || !canEditSchool()) return;
        const address = data.roadAddress || data.autoRoadAddress;
        if (!address) {
          loading.textContent = '도로명 주소가 있는 검색 결과를 선택해 주세요.';
          loading.hidden = false;
          return;
        }
        const details = {
          postalCode: data.zonecode || '',
          address,
          englishAddress: data.roadAddressEnglish || data.autoRoadAddressEnglish || ''
        };
        Object.assign(state.school.details ||= {}, details);
        for (const [key, value] of Object.entries(details)) {
          dialog.closest('#tab-school').querySelector(`[data-school-detail="${key}"]`).value = value;
        }
        save();
        dialog.close();
        message.textContent = '선택한 주소를 적용했습니다.';
        message.hidden = false;
      },
      autoClose: false
    });
    loading.hidden = true;
    results.hidden = false;
    postcode.embed(results, { autoClose: false });
  } catch {
    loading.textContent = '주소 검색을 불러오지 못했습니다. 다시 시도하거나 주소를 직접 입력해 주세요.';
    loading.hidden = false;
  }
}

/* =========================================================
 * 렌더링: ② 학사일정
 * ========================================================= */
/* 달력 칸 글자: 의미 단위에서만 줄이 바뀌도록 (단어 중간 끊김 없음)
 *  띄어쓰기 + 붙여 쓴 말의 뒤쪽 단위(방학식·대체공휴일·한마당 …) 앞에 줄바꿈 가능 지점(<wbr>)을 넣음 */
const CAL_UNITS = ['현장체험학습', '대체공휴일', '재량휴업일', '체험학습', '공휴일', '휴업일', '방학식', '개학식', '졸업식', '입학식', '종업식', '시업식', '수료식',
  '기념식', '방학', '개학', '운동회', '체육대회', '한마당', '발표회', '학예회', '수련회', '수학여행', '축제', '주간', '기념일', '선거일', '설명회', '총회', '상담',
  '평가', '진단', '교육', '행사', '캠프', '여행', '대회', '캠페인', '연수', '공개수업', '수업', '협의회', '설날', '추석'];
function calendarWord(w) {
  if (w.length <= 3) return esc(w);
  const u = CAL_UNITS.filter(x => w.length > x.length && w.endsWith(x)).sort((a, b) => b.length - a.length)[0];
  return u ? calendarWord(w.slice(0, -u.length)) + '<wbr>' + esc(u) : esc(w);
}
function calendarLabel(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean).map(calendarWord).join(' ');
}

function calendarActivityDot(activities) {
  return activities.length ? '<span class="calendar-activity-dot" aria-hidden="true"></span>' : '';
}

function renderCal() {
  const days = computeYear();
  const today = fmt(new Date());
  // 학기 기간
  const sem = semFull(calSem());
  const semVals = { s1Start: sem.s1Start, summerStart: sem.summer[0], summerEnd: sem.summer[1], winterStart: sem.winter[0], winterEnd: sem.winter[1], s2End: sem.s2End };
  Object.entries(semVals).forEach(([k, v]) => { if (document.activeElement !== $(k)) $(k).value = v; $(k).disabled = !canEditCal(); });
  $('btnDefaultSem').disabled = !canEditCal();
  const nd = (a, b) => Math.round((parse(b) - parse(a)) / 86400000) + 1;
  const stS = dayStats();
  $('semSummary').innerHTML = `1학기 ${fmtK(sem.s1Start)}~${fmtK(sem.s1End)} (수업 ${stS.sem[1].days}일) · 여름방학 ${nd(...sem.summer)}일 · 2학기 ${fmtK(sem.s2Start)}~${fmtK(sem.s2End)} (수업 ${stS.sem[2].days}일) · 겨울방학 ${nd(...sem.winter)}일 · <b>연간 수업일수 ${stS.total}일</b>`;
  const rawSem = semFull(calSemRaw());
  const oldJanuary = rawSem !== legacyJanuarySem(rawSem);
  $('januaryFix').hidden = !oldJanuary;
  if (oldJanuary) $('januaryFix').innerHTML = `<strong>이전에 저장된 종업일이 1월 7일입니다.</strong><span>화면과 수업일수에는 1월 21일 종업으로 보정했습니다. 저장된 날짜도 맞추려면 아래 버튼을 누르세요.</span>${canEditCal() ? '<button id="btnJanuaryFix" class="btn small primary">저장된 날짜 바로잡기</button>' : '<span>저장된 날짜는 관리자만 수정할 수 있습니다.</span>'}`;
  // 저장 위치·권한 안내
  const shared = haksaShared();
  $('calWhere').innerHTML = shared
    ? `<span class="pill ok">학교 공용 학사일정</span> 모든 선생님이 같은 학사일정을 봅니다.${canEditCal() ? ' (관리자: 수정 가능)' : ' 수정은 관리자만 할 수 있습니다.'}`
    : (window.Haksa && Haksa.canCreate && Haksa.canCreate()
      ? `<span class="pill warn">이 PC 학사일정</span> 아직 학교 공용 학사일정이 없습니다. <button class="btn small primary" id="btnHaksaCreate">지금 내용으로 학교 공용 학사일정 만들기</button>`
      : `<span class="pill warn">이 PC 학사일정</span> 로그인하면 학교 공용 학사일정을 봅니다.`);
  $('calEditor').classList.toggle('readonly', !canEditCal());
  // 날짜별 교육활동 수 (교육활동 일정 연계)
  const acts = window.Activities ? Activities.items : {};
  let html = '';
  for (let i = 0; i < 12; i++) {
    const y = state.school.year + (i >= 10 ? 1 : 0), m = (2 + i) % 12;
    const list = days.filter(x => x.year === y && x.month === m);
    const sc = list.filter(x => x.isSchool).length;
    html += `<div class="month"><div class="month-head">${y}년 ${m + 1}월<span>수업일 ${sc}일</span></div><div class="mgrid">`;
    html += WD.map(w => `<div class="dow">${w}</div>`).join('');
    for (let k = 0; k < list[0].dow; k++) html += '<div class="day empty"></div>';
    list.forEach(x => {
      const sel = calPick.has(x.ds) ? ' sel' : '';
      const al = (acts[x.ds] || []).filter(t => t.status !== 'canceled');
      const tip = x.ds + ' ' + TYPE_LABEL[x.type] + (x.name ? ' · ' + x.name : '') + al.map(t => `\n· ${t.kind} ${t.title} (${t.status === 'confirmed' ? '확정' : '신청'})`).join('');
      html += `<button type="button" class="day ${x.type}${sel}${x.ds === today ? ' today' : ''}" data-ds="${x.ds}" aria-pressed="${!!sel}" aria-label="${esc(tip)}" title="${esc(tip)}" ${canEditCal() ? '' : 'disabled'}>
        <span class="d">${x.d.getDate()}</span>${calendarActivityDot(al)}</button>`;
    });
    html += '</div></div>';
  }
  $('calGrid').innerHTML = html;
  const eventRows = days.flatMap(day => day.events.map(event =>
    `<li><time datetime="${day.ds}">${fmtK(day.ds)}</time><span>${esc(event.name || '교내행사')}</span></li>`
  ));
  $('calEventCount').textContent = `${eventRows.length}건`;
  $('calEventList').innerHTML = eventRows.join('');
  $('calEventList').hidden = !eventRows.length;
  $('calEventEmpty').hidden = !!eventRows.length;
  renderCalSide();
}

/* ---------- 공휴일 자동 반영 ----------
 * 학사일정 편성 화면을 열면 공개 공휴일 정보(date.nager.at)를 확인해,
 * 기본 공휴일 목록·학사일정에 없는 새 공휴일(임시공휴일·새 대체공휴일 등)을 자동으로 넣습니다.
 * 이 정보는 가끔 틀릴 수 있어 '자동' 표시를 달고, 관리자가 ✕로 뺄 수 있습니다(뺀 날은 다시 들어오지 않음). */
let holSync = { year: null, added: [], status: '' };
async function syncHolidays() {
  const y = state.school.year;
  if (holSync.year === y || !canEditCal()) return;
  if (window.Cloud && Cloud.ready && window.Haksa && !Haksa.loaded) return;   // 공용 학사일정 불러온 뒤에
  holSync = { year: y, added: [], status: 'checking' };
  try {
    const get = yy => fetch(`https://date.nager.at/api/v3/PublicHolidays/${yy}/KR`).then(r => (r.ok ? r.json() : []));
    const list = [...await get(y), ...await get(y + 1)].filter(h => h.date >= `${y}-03-01` && h.date < `${y + 1}-03-01`);
    const hm = holidayMap(y), cd = calDays(), patch = {};
    list.forEach(h => { if (!hm[h.date] && !cd[h.date] && !patch[h.date]) patch[h.date] = { type: 'holiday', name: h.localName || h.name, auto: true }; });
    if (Object.keys(patch).length) {
      await writeDays(patch);
      holSync.added = Object.entries(patch).map(([d, v]) => `${fmtK(d)} ${v.name}`);
    }
    holSync.status = 'ok';
  } catch (e) { console.warn('공휴일 자동 확인 실패', e); holSync.status = 'fail'; }
  _yearCache = null;
  if (curTab === 'cal') RENDER.cal();
}
function holidaySyncNote() {
  if (holSync.status === 'fail') return '<div class="notice">공휴일 자동 확인에 실패했습니다(인터넷 연결 확인). 기본 공휴일만 표시됩니다.</div>';
  if (holSync.added.length) return `<div class="notice">새 공휴일 ${holSync.added.length}건을 자동 반영했습니다: ${esc(holSync.added.join(', '))}. 잘못된 날짜는 아래 목록에서 ✕로 빼세요.</div>`;
  const autoN = Object.values(calDays()).filter(v => v.auto).length;
  return autoN ? `<div class="hint">자동 반영된 공휴일 ${autoN}건 · 목록에 <span class="pill warn">자동</span> 표시</div>` : '';
}

/* ---------- 학사일정 편성: 달력에서 날짜를 눌러 고르고 구분을 적용 ---------- */
const calPick = new Set();          // 고른 날짜들
let calLastPick = null;             // Shift+클릭 범위 선택용
const edKind = () => (document.querySelector('input[name="edKind"]:checked') || {}).value || 'closure';
const edEtc = () => (document.querySelector('input[name="edEtc"]:checked') || {}).value || 'clear';

function toggleCalPick(ds, shift) {
  if (shift && calLastPick) {
    const [a, b] = calLastPick <= ds ? [calLastPick, ds] : [ds, calLastPick];
    for (let d = parse(a); fmt(d) <= b; d = addDays(d, 1)) calPick.add(fmt(d));
  } else if (calPick.has(ds)) calPick.delete(ds);
  else calPick.add(ds);
  calLastPick = ds;
  // 처음 고른 날에 이미 입력이 있으면 그 구분·내용을 보여 줌
  if (calPick.size === 1) {
    const ov = calDays()[[...calPick][0]];
    if (ov) {
      const k = ov.type === 'closure' ? 'closure' : 'etc';
      document.querySelectorAll('input[name="edKind"]').forEach(i => { i.checked = i.value === k; });
    }
  }
}

function renderCalSide() {
  const picked = [...calPick].sort();
  $('edSel').innerHTML = picked.length
    ? picked.map(ds => `<span class="pick">${fmtK(ds)}</span>`).join('') + ` <button class="x" id="edClearPick" title="선택 해제">✕</button>`
    : '<span class="hint">선택한 날짜 없음</span>';
  $('edSel').classList.toggle('set', picked.length > 0);
  const details = $('calSelectedDetails');
  const activities = window.Activities?.items || {};
  const selected = computeYear().filter(day => calPick.has(day.ds));
  const rows = selected.flatMap(day => {
    const labels = [day.name, ...(activities[day.ds] || []).filter(item => item.status !== 'canceled').map(item => item.title)].filter(Boolean);
    return labels.length ? [`<li><b>${fmtK(day.ds)}</b><span>${labels.map(esc).join(' · ')}</span></li>`] : [];
  });
  details.hidden = !rows.length;
  details.innerHTML = rows.join('');
  const k = edKind();
  $('edEtcBox').hidden = k !== 'etc';
  $('btnApply').disabled = !picked.length || !canEditCal();

  const st = dayStats();
  $('calSummary').innerHTML = `<div>1학기<b>${st.sem[1].days}</b></div><div>2학기<b>${st.sem[2].days}</b></div>
    <div>연간<b class="${st.total < MIN_SCHOOL_DAYS ? 'neg' : ''}">${st.total}</b></div>`;

  $('holidayWarn').innerHTML = holidaySyncNote();
}

async function applyRange() {
  if (!canEditCal()) { alert('학교 공용 학사일정은 관리자만 수정할 수 있습니다.'); return; }
  const picked = [...calPick].sort();
  if (!picked.length) return;
  const k = edKind(), cd = calDays();
  const patch = {};
  if (picked.some(ds => cd[ds]?.type === 'event')) {
    alert('교내행사가 있는 날짜는 교내행사 메뉴에서 수정해 주세요.');
    return;
  }
  picked.forEach(ds => {
    if (k === 'closure') patch[ds] = { type: 'closure', name: '재량휴업일' };
    else if (edEtc() === 'school') patch[ds] = { type: 'school', name: '' };
    else if (cd[ds]?.auto) patch[ds] = { type: 'off', name: '', autoOff: true };
    else if (edEtc() === 'clear') patch[ds] = null;
  });
  if (!Object.keys(patch).length) {
    alert('선택한 날짜에 제외할 자동 공휴일이 없습니다.');
    return;
  }
  try { await writeDays(patch); } catch (e) { alert('저장 실패: ' + e.message); return; }
  calPick.clear(); calLastPick = null;
  renderCal();
}

/* =========================================================
 * 렌더링: ③ 수업일수
 * ========================================================= */
function renderDays() {
  const st = dayStats();
  const ok = st.total >= MIN_SCHOOL_DAYS;
  $('daysKpi').innerHTML = `
    <div class="kpi"><div class="t">연간 수업일수</div><div class="v">${st.total}일</div>
      <div class="s"><span class="pill ${ok ? 'ok' : 'err'}">${ok ? `기준 충족 (+${st.total - MIN_SCHOOL_DAYS})` : `${MIN_SCHOOL_DAYS - st.total}일 부족`}</span> 법정 ${MIN_SCHOOL_DAYS}일 이상</div></div>
    <div class="kpi"><div class="t">1학기</div><div class="v">${st.sem[1].days}일</div><div class="s">${fmtK(calSem().s1Start)} ~ ${fmtK(calSem().s1End)} · ${st.sem[1].weeks}주</div></div>
    <div class="kpi"><div class="t">2학기</div><div class="v">${st.sem[2].days}일</div><div class="s">${fmtK(calSem().s2Start)} ~ ${fmtK(calSem().s2End)} · ${st.sem[2].weeks}주</div></div>
    <div class="kpi"><div class="t">재량휴업일 / 행사일</div><div class="v">${st.months.reduce((t, m) => t + m.closure, 0)}일 / ${st.months.reduce((t, m) => t + m.events, 0)}일</div><div class="s">학사일정 입력 기준</div></div>`;

  // 월별 수업일수: 한 가지 색 막대(값은 막대 끝에 숫자), 휴업 내용은 옆에 작은 글자
  const maxDays = Math.max(23, ...st.months.map(m => m.school));
  const avg = (st.total / st.months.filter(m => m.school).length || 0).toFixed(1);
  $('monthNote').textContent = `수업일이 있는 달 평균 ${avg}일`;
  $('monthBars').innerHTML = st.months.map(m => {
    const notes = [m.holiday && `공휴일 ${m.holiday}`, m.closure && `재량휴업 ${m.closure}`, m.events && `행사 ${m.events}`].filter(Boolean);
    const vac = !m.school;
    const tip = `${m.y}년 ${m.m + 1}월 · 수업일 ${m.school}일 / 전체 ${m.total}일 · 휴업일 ${m.total - m.school}일` + (notes.length ? ' · ' + notes.join(', ') : '');
    return `<div class="mb-row${vac ? ' vac' : ''}" title="${esc(tip)}">
      <span class="mb-m">${m.m + 1}월</span>
      <span class="mb-track"><span class="mb-fill" style="width:${(m.school / maxDays * 100).toFixed(1)}%"></span></span>
      <span class="mb-v">${vac ? '방학' : `<b>${m.school}</b>일`}</span>
      <span class="mb-note">${esc(notes.join(' · '))}</span></div>`;
  }).join('') +
    `<div class="mb-total"><span>연간</span><b>${st.total}일</b><span class="hint">법정 ${MIN_SCHOOL_DAYS}일 이상 ${st.total >= MIN_SCHOOL_DAYS ? '✅ 충족' : '⛔ 부족'}</span></div>`;

  // 학기별 요일 수업일수: 학기마다 월~금 숫자 타일
  const semBlock = s => {
    const w = st.sem[s].wd, vals = [1, 2, 3, 4, 5].map(d => w[d]), mx = Math.max(...vals), mn = Math.min(...vals);
    return `<div class="sw-sem"><div class="sw-head"><b>${s}학기</b><span>${st.sem[s].days}일 · ${st.sem[s].weeks}주</span></div>
      <div class="sw-tiles">${['월', '화', '수', '목', '금'].map((d, i) => `<div class="sw-tile${vals[i] === mn && mx !== mn ? ' low' : ''}" title="${s}학기 ${d}요일 수업 ${vals[i]}일">
        <span class="sw-d">${d}</span><span class="sw-n">${vals[i]}</span></div>`).join('')}</div></div>`;
  };
  const tot = [1, 2, 3, 4, 5].map(d => st.sem[1].wd[d] + st.sem[2].wd[d]);
  $('semWeek').innerHTML = semBlock(1) + semBlock(2) +
    `<div class="sw-sem total"><div class="sw-head"><b>연간</b><span>${st.total}일 · ${st.sem[1].weeks + st.sem[2].weeks}주</span></div>
      <div class="sw-tiles">${['월', '화', '수', '목', '금'].map((d, i) => `<div class="sw-tile"><span class="sw-d">${d}</span><span class="sw-n">${tot[i]}</span></div>`).join('')}</div></div>
    <p class="hint">요일별 수업일수는 요일마다 시간표가 다를 때 수업 가능 시수 계산에 쓰입니다. 가장 적은 요일은 연한 색으로 표시됩니다.</p>`;

  $('tblCapacity').innerHTML = `<tr><th>학년</th><th>1학기 가능</th><th>1학기 배정</th><th>2학기 가능</th><th>2학기 배정</th><th>연간 여유</th></tr>` +
    GRADES.map(g => {
      const c1 = capacity(g, 1, st), c2 = capacity(g, 2, st), a1 = gradeSem(g, 's1'), a2 = gradeSem(g, 's2');
      const r = c1 + c2 - a1 - a2;
      return `<tr><td>${g}학년</td><td class="num">${c1}</td><td class="num ${a1 > c1 ? 'neg' : ''}">${a1}</td><td class="num">${c2}</td>
        <td class="num ${a2 > c2 ? 'neg' : ''}">${a2}</td><td class="num ${r < 0 ? 'neg' : 'pos'}">${r > 0 ? '+' : ''}${r}</td></tr>`;
    }).join('');
}

/* =========================================================
 * 렌더링: ④ 시수 배정
 * ========================================================= */
const pill = (level, msg) => `<span class="pill ${level}">${msg}</span>`;
const sign = n => (n > 0 ? '+' : '') + n;
const inp = (g, k, s) => `<input data-g="${g}" data-k="${k}" data-s="${s}" inputmode="numeric" value="${hv(g, k, s)}">`;

function renderHours() {
  $('gradeSwitch').innerHTML = GRADES.map(g => `<button class="btn ${g === curGrade ? 'on' : ''}" data-grade="${g}">${g}학년</button>`).join('');
  const g = curGrade, b = bandOf(g), chk = bandCheck(b);
  const other = b.grades.find(x => x !== g);
  $('hoursTitle').textContent = `${g}학년 시수 편제 (${b.label}, 학급 수 ${state.school.classes[g]})`;

  let html = `<tr><th>교과(군)</th><th>과목</th><th>학년 기준<br><span class="hint">(참고)</span></th><th>1학기</th><th>2학기</th><th>연간</th><th>주당<br><span class="hint">(÷${STD_WEEKS})</span></th>
    <th>학년군 합계<br><span class="hint">(${b.grades.join('+')}학년)</span></th><th>학년군 기준</th><th>증감</th><th>판정</th></tr>`;
  b.groups.forEach((gr, gi) => {
    const c = chk.groups[gi], n = gr.subs.length;
    gr.subs.forEach((s, si) => {
      html += `<tr>${si === 0 ? `<td class="grp" rowspan="${n}">${gr.name}${gr.noReduce ? '<br><span class="hint">감축 불가</span>' : ''}</td>` : ''}
        <td>${s.name}</td><td class="num">${s.def}</td><td>${inp(g, s.key, 's1')}</td><td>${inp(g, s.key, 's2')}</td>
        <td class="num"><b>${ann(g, s.key)}</b></td><td class="num">${(ann(g, s.key) / STD_WEEKS).toFixed(1)}</td>
        ${si === 0 ? `<td class="num" rowspan="${n}">${c.sum}<br><span class="hint">${other}학년 ${gr.subs.reduce((t, x) => t + ann(other, x.key), 0)}</span></td>
          <td class="num" rowspan="${n}">${gr.base}</td>
          <td class="num ${c.diff < 0 ? 'neg' : c.diff > 0 ? 'pos' : ''}" rowspan="${n}">${sign(c.diff)}<br><span class="hint">${(c.rate * 100).toFixed(1)}%</span></td>
          <td rowspan="${n}">${pill(c.level, c.msg)}</td>` : ''}</tr>`;
    });
  });
  const subj1 = b.groups.reduce((t, gr) => t + gr.subs.reduce((u, s) => u + hv(g, s.key, 's1'), 0), 0);
  const subj2 = b.groups.reduce((t, gr) => t + gr.subs.reduce((u, s) => u + hv(g, s.key, 's2'), 0), 0);
  const subjBand = chk.groups.reduce((t, c) => t + c.sum, 0), subjBase = b.groups.reduce((t, gr) => t + gr.base, 0);
  html += `<tr class="sub"><td colspan="2"><b>교과 소계</b></td><td class="num">${b.groups.reduce((t, gr) => t + gr.subs.reduce((u, s) => u + s.def, 0), 0)}</td>
    <td class="num">${subj1}</td><td class="num">${subj2}</td><td class="num"><b>${subj1 + subj2}</b></td><td class="num">${((subj1 + subj2) / STD_WEEKS).toFixed(1)}</td>
    <td class="num">${subjBand}</td><td class="num">${subjBase}</td><td class="num">${sign(subjBand - subjBase)}</td><td></td></tr>`;

  const eh = eventHours(g);
  // 창체 '영역별 시수 편성 안함': 한 줄(자율·자치 칸에 합계로 저장)
  if (state.chaMode === 'total') {
    const std = chaStdOf(b);
    html += `<tr><td class="grp">창의적<br>체험활동</td><td>창체 (영역 구분 없음)</td><td class="num">${CHA_PARTS.reduce((t, p) => t + std[p.key], 0)}</td>
      <td>${inp(g, 'cha_auto', 's1')}</td><td>${inp(g, 'cha_auto', 's2')}</td><td class="num"><b>${chaTotal(g)}</b></td><td class="num">${(chaTotal(g) / STD_WEEKS).toFixed(1)}</td>
      <td class="num">${chk.cha.sum}</td><td class="num">${b.cha}</td><td class="num ${chk.cha.diff < 0 ? 'neg' : ''}">${sign(chk.cha.diff)}</td>
      <td>${pill(chk.cha.level, chk.cha.level === 'ok' ? '적정' : '기준 미달')}</td></tr>`;
  } else CHA_PARTS.forEach((p, i) => {
    html += `<tr>${i === 0 ? `<td class="grp" rowspan="3">창의적<br>체험활동</td>` : ''}<td>${p.name}${eh[p.key] ? `<br><span class="hint">행사 ${eh[p.key]}시간 포함</span>` : ''}</td><td class="num">${chaStdOf(b)[p.key]}</td>
      <td>${inp(g, p.key, 's1')}</td><td>${inp(g, p.key, 's2')}</td><td class="num"><b>${ann(g, p.key)}</b></td><td class="num">${(ann(g, p.key) / STD_WEEKS).toFixed(1)}</td>
      ${i === 0 ? `<td class="num" rowspan="3">${chk.cha.sum}<br><span class="hint">${g}학년 ${chaTotal(g)}</span></td><td class="num" rowspan="3">${b.cha}</td>
        <td class="num ${chk.cha.diff < 0 ? 'neg' : ''}" rowspan="3">${sign(chk.cha.diff)}</td><td rowspan="3">${pill(chk.cha.level, chk.cha.level === 'ok' ? '적정' : '기준 미달')}</td>` : ''}</tr>`;
  });

  if (g >= 3) {
    html += `<tr><td class="grp">학교자율시간</td><td><input class="wide" data-satname="${g}" placeholder="과목·활동명" value="${esc(state.satName[g])}"></td><td class="num">-</td>
      <td>${inp(g, 'sat', 's1')}</td><td>${inp(g, 'sat', 's2')}</td><td class="num"><b>${ann(g, 'sat')}</b></td><td class="num">${(ann(g, 'sat') / STD_WEEKS).toFixed(1)}</td>
      <td class="num">${chk.sat}</td><td class="num">-</td><td></td><td><span class="hint">교과·창체 증감으로 확보</span></td></tr>`;
  }
  html += `<tr class="total"><td colspan="2">총 수업시간</td><td class="num">${b.total / 2}</td><td class="num">${gradeSem(g, 's1')}</td><td class="num">${gradeSem(g, 's2')}</td>
    <td class="num">${gradeTotal(g)}</td><td class="num">${(gradeTotal(g) / STD_WEEKS).toFixed(1)}</td><td class="num">${chk.total.sum}</td><td class="num">${b.total}</td>
    <td class="num ${chk.total.diff < 0 ? 'neg' : ''}">${sign(chk.total.diff)}</td><td>${pill(chk.total.level, chk.total.level === 'ok' ? '최소 기준 충족' : '최소 기준 미달')}</td></tr>`;
  $('tblHours').innerHTML = html;

  const st = dayStats();
  $('tblHoursCap').innerHTML = `<tr><th>학기</th><th>수업일수</th><th>요일별 교시(월~금)</th><th>수업 가능 시수</th><th>배정 시수</th><th>차이</th><th>판정</th></tr>` +
    [1, 2].map(s => {
      const cap = capacity(g, s, st), asg = gradeSem(g, 's' + s), d = cap - asg;
      return `<tr><td>${s}학기</td><td class="num">${st.sem[s].days}</td><td>${state.school.periods[g].join(' · ')}</td><td class="num">${cap}</td><td class="num">${asg}</td>
        <td class="num ${d < 0 ? 'neg' : 'pos'}">${sign(d)}</td><td>${pill(d < 0 ? 'err' : 'ok', d < 0 ? '시간 부족' : '여유 ' + d + '시간')}</td></tr>`;
    }).join('');
}

/* =========================================================
 * 렌더링: ⑤ 편제표·검토
 * ========================================================= */
function pyeonjeHtml(forExport = false) {
  const st = dayStats();
  let html = '';
  if (forExport) html += `<h2>${esc(state.school.name)} ${state.school.year}학년도 교육과정 편제 및 시간 배당</h2>`;
  BANDS.forEach(b => {
    const [ga, gb] = b.grades, chk = bandCheck(b);
    const cell = (g, k) => `<td class="num">${hv(g, k, 's1')}</td><td class="num">${hv(g, k, 's2')}</td><td class="num"><b>${ann(g, k)}</b></td>`;
    html += `<div class="card"><h2>${b.label} 편제 및 시간 배당 <span class="hint">(학급 수: ${ga}학년 ${state.school.classes[ga]}, ${gb}학년 ${state.school.classes[gb]})</span></h2>
      <div class="tbl-scroll"><table class="tbl" border="1"><tr><th rowspan="2" colspan="2">구분</th><th rowspan="2">기준 시수</th>
      <th colspan="3">${ga}학년</th><th colspan="3">${gb}학년</th><th rowspan="2">학년군 계</th><th rowspan="2">증감</th><th rowspan="2">판정</th></tr>
      <tr><th>1학기</th><th>2학기</th><th>계</th><th>1학기</th><th>2학기</th><th>계</th></tr>`;
    b.groups.forEach((gr, gi) => {
      const c = chk.groups[gi], n = gr.subs.length;
      gr.subs.forEach((s, si) => {
        html += `<tr>${si === 0 ? `<td rowspan="${n}" ${n === 1 ? 'colspan="2"' : ''}>${gr.name}</td>` : ''}${n > 1 ? `<td>${s.name}</td>` : ''}
          ${si === 0 ? `<td class="num" rowspan="${n}">${gr.base}</td>` : ''}${cell(ga, s.key)}${cell(gb, s.key)}
          ${si === 0 ? `<td class="num" rowspan="${n}"><b>${c.sum}</b></td><td class="num" rowspan="${n}">${sign(c.diff)}</td><td rowspan="${n}">${forExport ? c.msg : pill(c.level, c.msg)}</td>` : ''}</tr>`;
      });
    });
    CHA_PARTS.forEach((p, i) => {
      html += `<tr>${i === 0 ? `<td rowspan="3">창의적<br>체험활동</td>` : ''}<td>${p.name}</td>${i === 0 ? `<td class="num" rowspan="3">${b.cha}</td>` : ''}
        ${cell(ga, p.key)}${cell(gb, p.key)}${i === 0 ? `<td class="num" rowspan="3"><b>${chk.cha.sum}</b></td><td class="num" rowspan="3">${sign(chk.cha.diff)}</td>
        <td rowspan="3">${forExport ? (chk.cha.level === 'ok' ? '적정' : '기준 미달') : pill(chk.cha.level, chk.cha.level === 'ok' ? '적정' : '기준 미달')}</td>` : ''}</tr>`;
    });
    if (ga >= 3) {
      html += `<tr><td>학교자율시간</td><td>${esc([state.satName[ga], state.satName[gb]].filter(Boolean).join(' / ') || '-')}</td><td>-</td>
        ${cell(ga, 'sat')}${cell(gb, 'sat')}<td class="num"><b>${chk.sat}</b></td><td></td><td></td></tr>`;
    }
    html += `<tr class="total"><td colspan="2">총 수업시간</td><td class="num">${b.total}</td>
      <td class="num">${gradeSem(ga, 's1')}</td><td class="num">${gradeSem(ga, 's2')}</td><td class="num">${gradeTotal(ga)}</td>
      <td class="num">${gradeSem(gb, 's1')}</td><td class="num">${gradeSem(gb, 's2')}</td><td class="num">${gradeTotal(gb)}</td>
      <td class="num">${chk.total.sum}</td><td class="num">${sign(chk.total.diff)}</td><td>${chk.total.level === 'ok' ? '충족' : '미달'}</td></tr>
      <tr><td colspan="2">수업일수</td><td class="num">-</td><td colspan="3">1학기 ${st.sem[1].days}일 / 2학기 ${st.sem[2].days}일</td>
      <td colspan="3">연간 ${st.total}일</td><td colspan="3"></td></tr></table></div></div>`;
  });
  return html;
}

function renderTable() {
  const issues = collectIssues();
  $('reviewSummary').innerHTML = `<b>연간 수업일수 ${dayStats().total}일</b><span>확인 필요 ${issues.filter(([lv]) => lv !== 'ok').length}건</span><span>편제표를 확인한 뒤 엑셀로 저장하거나 인쇄할 수 있습니다.</span>`;
  $('issues').innerHTML = issues.map(([lv, msg]) => `<li class="${lv}">${lv === 'err' ? '⛔' : lv === 'warn' ? '⚠️' : '✅'} ${esc(msg)}</li>`).join('');
  $('pyeonje').innerHTML = pyeonjeHtml();
}

/* =========================================================
 * 내보내기
 * ========================================================= */
function download(name, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function downloadXls(name, bodyHtml) {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">
    <style>td,th{border:1px solid #999;padding:4px;text-align:center;mso-number-format:"\\@";} th{background:#eef2f7;}</style></head><body>${bodyHtml}</body></html>`;
  download(name, '﻿' + html, 'application/vnd.ms-excel');
}
const fileBase = () => `${state.school.name || '학교'}_${state.school.year}학년도`;

function exportCal() {
  const days = computeYear(), st = dayStats();
  let html = `<h2>${esc(state.school.name)} ${state.school.year}학년도 학사일정</h2>
    <table border="1"><tr><th>월</th><th>수업일수</th><th>휴업일수</th></tr>` +
    st.months.map(m => `<tr><td>${m.m + 1}월</td><td>${m.school}</td><td>${m.total - m.school}</td></tr>`).join('') +
    `<tr><th>계</th><th>${st.total}</th><th>${days.length - st.total}</th></tr></table><br>
    <table border="1"><tr><th>날짜</th><th>요일</th><th>학기</th><th>구분</th><th>내용</th></tr>` +
    days.filter(x => x.name || ['holiday', 'closure'].includes(x.type)).map(x =>
      `<tr><td>${x.ds}</td><td>${WD[x.dow]}</td><td>${x.sem || ''}</td><td>${TYPE_LABEL[x.type]}</td><td>${esc(x.name)}</td></tr>`).join('') + '</table>';
  downloadXls(`${fileBase()}_학사일정.xls`, html);
}

/* =========================================================
 * 이벤트
 * ========================================================= */
const RENDER = { home: renderHome, data: () => {}, admin: () => {}, info: renderInfo, cal: renderCal, days: renderDays, hours: renderHours, table: renderTable };
const GROUP_FIRST = { home: 'home', haksa: 'hview', schoolinfo: 'school', curr: 'cal', tt: 'tt', act: 'act', kclass: 'kmig', cls: 'roster', learning: 'learning-support', stats: 'stats1', log: 'log', development: 'research-school', participation: 'vote', data: 'data', admin: 'admin' };
// 화면별 접근 확인: false = HOME으로, 문자열 = 그 화면으로 (status.js·log.js가 등록)
const TAB_GUARDS = {};
const lastInGroup = {};
let curTab = 'home';

function groupOf(t) {
  const button = document.querySelector('#tabs [data-tab="' + t + '"], #statsTabs [data-tab="' + t + '"]');
  return button?.dataset.group === 'stats' ? 'schoolinfo' : button?.dataset.group || 'home';
}

const canOpenStaffMenus = () => !!window.Cloud?.ready && !Cloud.isGeneral;
for (const tab of ['research-school', 'research-contest', 'teacher-community', 'teacher-training', 'vote', 'survey']) {
  RENDER[tab] = () => {};
  TAB_GUARDS[tab] = canOpenStaffMenus;
}

/** 화면 전환. 로그인·승인이 필요한데 안 된 경우(App.locked) HOME 으로 */
function showTab(t) {
  if (!RENDER[t] || !$('tab-' + t)) t = 'home';
  if (t !== 'home' && window.App.locked && window.App.locked()) { window.App.pendingTab = t; t = 'home'; }
  if (t === 'admin' && !(window.App.isAdmin && window.App.isAdmin())) t = 'home';
  if (isTeacherView() && ['curr', 'tt', 'data', 'admin'].includes(groupOf(t))) t = 'home';
  if (groupOf(t) === 'tt') t = 'home';   // '시간표 편성' 메뉴는 쓰지 않음
  if (window.Cloud && Cloud.isGeneral && !['home', 'hview'].includes(t)) t = 'home';   // 일반 사용자: 공개 정보(HOME·학사일정)만
  if (TAB_GUARDS[t]) { const ok = TAB_GUARDS[t](); if (ok === false) t = 'home'; else if (typeof ok === 'string') t = ok; }
  const fresh = curTab !== t || !!window.tabFresh;   // 다른 메뉴에서 들어옴 → 화면 안의 작은 메뉴를 처음으로
  curTab = t;
  const g = groupOf(t);
  lastInGroup[g] = t;
  document.querySelectorAll('#mainNav [data-go]').forEach(b => b.classList.toggle('active', b.dataset.go === g));
  const tabs = $('tabs');
  tabs.hidden = g === 'home' || document.querySelectorAll(`#tabs [data-group="${g}"]`).length < 2;
  const adminNow = !!(window.App.isAdmin && window.App.isAdmin());
  const tabOk = tb => !TAB_GUARDS[tb] || TAB_GUARDS[tb]() === true;
  const statsActive = !!$('statsTabs').querySelector('[data-tab="' + t + '"]');
  tabs.querySelectorAll('button').forEach(b => {
    const statsLink = b.dataset.go === 'stats';
    b.hidden = b.dataset.group !== g || (b.classList.contains('admin-tab') && !adminNow) || !tabOk(statsLink ? 'stats-menu' : b.dataset.tab);
    b.classList.toggle('active', statsLink ? statsActive : b.dataset.tab === t);
  });
  $('statsTabs').hidden = !statsActive;
  $('statsTabs').querySelectorAll('button').forEach(b => {
    b.hidden = (b.classList.contains('admin-tab') && !adminNow) || !tabOk(b.dataset.tab);
    b.classList.toggle('active', b.dataset.tab === t);
  });
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + t));
  if (location.hash.slice(1) !== t) history.pushState(null, '', '#' + t);
  window.tabFresh = fresh; RENDER[t](); window.tabFresh = false;
  applyRoleView();
  if (t === 'school') updateSchoolEditControls();
  window.scrollTo(0, 0);
}
/** 상위 메뉴를 누르면 늘 그 메뉴의 첫 하위 메뉴(보이는 것 중 맨 앞)로 감 — 전에 보던 하위 메뉴·화면에 머물지 않음 */
function goGroup(g) {
  const adminNow = !!(window.App.isAdmin && window.App.isAdmin());
  const btn = [...document.querySelectorAll('#tabs [data-tab], #statsTabs [data-tab]')].filter(b => b.dataset.group === g).find(b =>
    !(b.classList.contains('admin-tab') && !adminNow) && (!TAB_GUARDS[b.dataset.tab] || TAB_GUARDS[b.dataset.tab]() === true));
  window.tabFresh = true;   // 각 화면 안의 작은 메뉴(예: 학교사용환경설정 › 학급 현황 설정)도 처음으로
  showTab(btn ? btn.dataset.tab : GROUP_FIRST[g] || 'home');
  window.tabFresh = false;
}

/* ---------- HOME ---------- */
const ICON = {
  cal: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2"/><circle cx="16.8" cy="9.5" r="2.5"/><path d="M15.8 14.6c2.6.1 4.6 1.8 5.2 4.9"/></svg>',
  check: '<svg viewBox="0 0 24 24"><rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 3.5h6v3H9z"/><path d="M8.8 13.3l2.3 2.3 4.2-4.6"/></svg>',
  act: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.4 5 5.4.6-4 3.7 1.1 5.4L12 15.5l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/></svg>',
};
/** 검토 결과를 짧은 '확인할 항목'으로 묶음 (같은 종류는 건수로) */
const TODO_RULES = [
  [/공휴일 지정 여부/, '공휴일 지정 여부 확인', '#cal'],
  [/음력 공휴일/, '음력 공휴일 입력', '#cal'],
  [/학기 기간/, '학기 기간 확인', '#cal'],
  [/수업일수 .*부족/, '연간 수업일수 190일 미달', '#cal'],
  [/증감 허용|감축할 수 없/, '시수 편제 기준 확인', '#hours'],
  [/창의적 체험활동/, '창체 시수 확인', '#hours'],
  [/총 수업시간.*부족/, '총 수업시간 미달', '#hours'],
  [/수업 가능 시수/, '수업 가능 시수 초과', '#hours'],
  [/학교자율시간/, '학교자율시간 과목명 확인', '#hours'],
];
function homeTodos() {
  const map = new Map();
  collectIssues().filter(x => x[0] !== 'ok').forEach(([lv, msg]) => {
    const r = TODO_RULES.find(([re]) => re.test(msg)) || [null, msg.split(/[:—(]/)[0].trim(), '#hours'];
    const cur = map.get(r[1]) || { label: r[1], href: r[2], n: 0, err: false, tip: [] };
    cur.n++; cur.err = cur.err || lv === 'err'; cur.tip.push(msg);
    map.set(r[1], cur);
  });
  const autoN = Object.values(calDays()).filter(v => v.auto).length;
  if (autoN) map.set('auto', { label: '자동 반영된 공휴일 확인', href: '#cal', n: autoN, tip: ['공개 공휴일 정보로 자동 추가된 날짜입니다. 틀린 날짜는 학사일정 편성에서 빼세요.'] });
  if (window.Haksa && Haksa.canCreate && Haksa.canCreate()) map.set('haksa', { label: '학교 공용 학사일정 만들기', href: '#cal', n: 1, err: true, tip: ['선생님 화면에 학사일정이 보이려면 필요합니다.'] });
  if (window.Cloud && Cloud.ready && Cloud.isAdmin() && !Cloud.profileName) map.set('name', { label: '관리자 이름 등록', href: '#admin', n: 1, tip: ['관리자 메뉴에서 등록'] });
  return [...map.values()];
}
/** 오늘 이후 학사일정 (방학처럼 여러 날은 하나로) */
function upcomingHaksa(limit) {
  const today = fmt(new Date()), out = [];
  computeYear().forEach(x => {
    if (x.ds < today || !x.name || x.type === 'weekend' || x.type === 'school') return;
    const last = out[out.length - 1];
    if (last && last.name === x.name && (parse(x.ds) - parse(last.end)) <= 4 * 86400000) { last.end = x.ds; return; }
    out.push({ start: x.ds, end: x.ds, name: x.name, type: x.type });
  });
  return out.slice(0, limit);
}
const mdLabel = ds => { const d = parse(ds); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };

/* HOME: 이번 달 주요 학사일정 (학사일정 + 교육활동) */
let homeMonth = null;   // 표시 중인 달의 1일
function homeMonthItems(y, m) {
  const pre = `${y}-${pad(m + 1)}`, out = [];
  // 학사일정: 같은 이름이 이어지는 날(방학 등)은 하나로
  computeYear().filter(x => x.ds.startsWith(pre)).forEach(x => {
    if (!x.name || x.type === 'weekend' || x.type === 'school') return;
    const last = out[out.length - 1];
    if (last && !last.act && last.name === x.name && (parse(x.ds) - parse(last.end)) <= 4 * 86400000) { last.end = x.ds; return; }
    out.push({ start: x.ds, end: x.ds, name: x.name, type: x.type, events: x.events });
  });
  // 교육활동(외부강의 등, 취소 제외)
  const acts = window.Activities ? Activities.items : {};
  Object.entries(acts).filter(([d]) => d.startsWith(pre)).forEach(([d, list]) => list.filter(t => t.status !== 'canceled').forEach(t =>
    out.push({ start: d, end: d, name: t.title, type: 'act', kind: t.kind, status: t.status, periods: t.periods })));
  return out.sort((a, b) => a.start.localeCompare(b.start) || (a.type === 'act') - (b.type === 'act'));
}
const HOME_TAG = { holiday: ['공휴일', 'red'], closure: ['재량휴업일', 'amber'], vacation: ['방학', 'green'], event: ['교내행사', 'navy'] };

function renderHomeMonth() {
  if (!homeMonth) {
    const date = parse(OperatingCalendar.activeDate());
    homeMonth = new Date(date.getFullYear(), date.getMonth(), 1);
  }
  const y = homeMonth.getFullYear(), m = homeMonth.getMonth();
  $('monthTitle').textContent = (y === new Date().getFullYear() ? '' : `${y}년 `) + `${m + 1}월 주요 학사일정`;
  const items = homeMonthItems(y, m), today = fmt(new Date());
  $('homeMonth').innerHTML = items.length ? items.map(it => {
    const d = parse(it.start), [tag, tone] = it.type === 'act' ? [`${it.kind} · ${it.status === 'confirmed' ? '확정' : '신청'}`, it.status === 'confirmed' ? 'blue' : 'gray'] : (HOME_TAG[it.type] || ['일정', 'gray']);
    const range = it.end !== it.start ? ` ~ ${parse(it.end).getMonth() + 1}.${parse(it.end).getDate()}` : '';
    const eventPeriods = [...new Set((it.events || []).flatMap(p => Object.keys(p.subjects)))].sort((a, b) => a - b);
    const time = it.type === 'act' ? (it.periods.length >= 6 ? '종일' : it.periods.join('·') + '교시')
      : it.events?.some(p => p.allDay) ? '전일' : eventPeriods.length ? eventPeriods.join('·') + '교시' : '';
    return `<li class="${it.end < today ? 'past' : ''}"><span class="mday"><b>${d.getDate()}</b><small>${WD[d.getDay()]}</small></span>
      <span class="mtxt"><b>${esc(it.name)}</b><small>${range ? `${d.getMonth() + 1}.${d.getDate()}${range} · ` : ''}${esc(time)}</small></span>
      <span class="mtag ${tone}">${esc(tag)}</span></li>`;
  }).join('') : '<li class="empty">이 달에는 등록된 학사일정이 없습니다.</li>';
}

function renderHomeWork() {
  if ($('homeWork').hidden) return;
  const today = new Date();
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const sunday = addDays(monday, 6);
  const start = fmt(monday), end = fmt(sunday);
  const items = homeMonthItems(monday.getFullYear(), monday.getMonth());
  if (start.slice(0, 7) !== end.slice(0, 7)) {
    items.push(...homeMonthItems(sunday.getFullYear(), sunday.getMonth()));
  }
  const week = items.filter(item => item.start <= end && item.end >= start);
  $('homeWeekRange').textContent = fmtK(start) + ' – ' + fmtK(end);
  $('homeWeekList').innerHTML = week.length ? week.map(item => {
    const from = item.start < start ? start : item.start;
    const to = item.end > end ? end : item.end;
    const date = fmtK(from) + (from === to ? '' : ' ~ ' + fmtK(to));
    const status = item.type === 'act' ? (item.status === 'confirmed' ? '확정' : '신청') : '';
    return homeWorkRow(date, item.name, status);
  }).join('') : '<li class="empty">이번 주에 등록된 일정이 없습니다.</li>';

  const uid = window.Cloud?.user?.uid;
  const activities = Object.entries(window.Activities?.items || {});
  const mine = uid ? activities.flatMap(([date, list]) => list
    .filter(item => item.ownerUid === uid && ['pending', 'confirmed'].includes(item.status))
    .map(item => ({ ...item, date }))) : [];
  const pending = mine.filter(item => item.status === 'pending');
  const upcoming = mine.filter(item => item.date >= fmt(today))
    .sort((a, b) => a.date.localeCompare(b.date));
  $('homeActivitySummary').textContent = '확정 전 ' + pending.length + '건 · 예정 ' + upcoming.length + '건';
  $('homeActivityList').innerHTML = upcoming.length ? upcoming.slice(0, 4).map(item => {
    const periods = item.periods?.length ? ' · ' + item.periods.join('·') + '교시' : '';
    return homeWorkRow(fmtK(item.date) + periods, item.title, item.status === 'confirmed' ? '확정' : '신청');
  }).join('') : '<li class="empty">예정된 내 교육활동이 없습니다.</li>';
}

function homeWorkRow(date, title, status) {
  const badge = status ? '<span class="mtag ' + (status === '확정' ? 'blue' : 'gray') + '">' + status + '</span>' : '';
  return '<li><div><small>' + esc(date) + '</small><strong>' + esc(title) + '</strong></div>' + badge + '</li>';
}

function renderHome() {
  const locked = window.App.locked && window.App.locked();
  if (window.App.renderGate) window.App.renderGate($('homeGate')); else $('homeGate').innerHTML = '';
  const gateOk = !locked && !$('homeGate').querySelector('.neg');
  $('homeGate').hidden = gateOk && !!window.FIREBASE_CONFIG;
  $('homePanel').hidden = !!locked;
  $('homeWork').hidden = true;    // 이번 주 학교 일정·내 교육활동은 HOME에서 뺌
  $('homeMoves').hidden = true;   // 학생 전입·전출 알림도 뺌
  $('homeLog').hidden = !!locked || !!(window.Cloud && Cloud.isGeneral);   // 학교운영일지가 HOME의 중심(일반 사용자에게는 숨김)
  if (locked) return;

  renderHomeMonth();
  if (window.HomeLog && !$('homeLog').hidden) HomeLog.render();
  if (window.SchoolStatus) SchoolStatus.renderHome();
}
/** 다시 그린 뒤에도 입력 중이던 칸에 커서를 유지 */
function rerenderKeepFocus(fn) {
  const a = document.activeElement;
  const attrs = a && a.tagName === 'INPUT' ? [...a.attributes].filter(x => x.name.startsWith('data-')).map(x => `[${x.name}="${x.value}"]`).join('') : '';
  const pos = attrs ? a.selectionStart : null;
  fn();
  if (attrs) {
    const n = document.querySelector('input' + attrs);
    if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
  }
}
const toNum = v => Math.max(0, parseInt(String(v).replace(/[^0-9]/g, ''), 10) || 0);

function bind() {
  for (const id of ['tabs', 'statsTabs']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-go]');
    if (g) { e.preventDefault(); goGroup(g.dataset.go); return; }
    const p = e.target.closest('[data-proxy]');
    if (p) $(p.dataset.proxy).click();
  });
  window.addEventListener('popstate', () => showTab(location.hash.slice(1) || 'home'));
  window.addEventListener('hashchange', () => { if (location.hash.slice(1) !== curTab) showTab(location.hash.slice(1) || 'home'); });

  // ① 기본 정보
  $('schoolAddressSearch').addEventListener('click', searchSchoolAddress);
  $('schoolUnlock').addEventListener('click', async () => {
    const button = $('schoolUnlock');
    button.disabled = true;
    try {
      await App.unlockSchool();
      if (curTab === 'school') { updateSchoolEditControls(); $('inSchool').focus(); }
    } catch {
      $('schoolUnlockStatus').textContent = '계정 확인을 완료하지 못했습니다. 현재 계정의 비밀번호를 확인한 뒤 다시 시도해 주세요.';
    } finally { button.disabled = false; }
  });
  $('inSchool').addEventListener('input', e => { if (canEditSchool()) { state.school.name = e.target.value; save(); } });
  $('inNeis').addEventListener('change', async e => {
    if (!canSeeSchoolNeis() || !canEditSchool()) return;
    try { await Haksa.writeNeis(e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 10)); }
    catch (error) { alert('NEIS 학교코드를 저장하지 못했습니다. ' + error.message); }
    finally { renderSchoolNeis(); }
  });
  const websiteAddress = $('schoolWebsiteAddress');
  websiteAddress.addEventListener('input', () => {
    websiteAddress.setCustomValidity('');
    $('schoolWebsiteStatus').textContent = '';
    setSchoolWebsiteLink('schoolWebsitePreview', canEditSchool() ? schoolWebsiteUrl(websiteAddress.value) : '');
  });
  $('schoolWebsiteEdit').addEventListener('toggle', e => {
    if (!e.target.open) renderSchoolWebsite(canEditSchool());
  });
  $('schoolWebsiteForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!canEditSchool()) return;
    const url = schoolWebsiteUrl(websiteAddress.value);
    websiteAddress.setCustomValidity(!url && websiteAddress.value.trim() ? 'https:// 또는 http://로 시작하는 주소를 입력해 주세요.' : '');
    if (!websiteAddress.reportValidity()) return;
    const button = e.currentTarget.querySelector('button');
    const status = $('schoolWebsiteStatus');
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (window.FIREBASE_CONFIG) await Haksa.writeWebsite(url);
      state.school.details ||= {};
      state.school.details.website = url;
      if (!window.FIREBASE_CONFIG) saveNow();
      websiteAddress.value = url;
      renderSchoolWebsite(canEditSchool());
      status.textContent = '홈페이지 주소를 저장했습니다.';
    } catch {
      status.textContent = '홈페이지 주소를 저장하지 못했습니다. 편집 권한과 연결 상태를 확인해 주세요.';
    } finally { button.disabled = false; }
  });
  $('tab-school').addEventListener('change', e => {
    const field = e.target, key = field.dataset.schoolDetail;
    if (!key || !canEditSchool()) return;
    if (key === 'anniversary') {
      const value = field.value.trim();
      field.value = value;
      const date = new Date(value + 'T00:00:00Z');
      const valid = !value || (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value);
      field.setCustomValidity(valid ? '' : '실제 날짜를 연도-월-일 형식으로 입력해 주세요.');
    }
    if (!field.reportValidity()) return;
    state.school.details ||= {};
    state.school.details[key] = field.value.trim();
    save();
  });
  $('inYear').addEventListener('change', async e => {
    if (!canEditOperatingYear()) { e.target.value = state.school.year; return; }
    const input = e.target, year = Number(input.value);
    if (year === state.school.year) return;
    if (!confirm(year + '학년도를 학교 공용 운영 학년도로 설정할까요?')) {
      input.value = state.school.year;
      return;
    }
    input.disabled = true;
    try {
      const next = switchPlanYear(state, year);
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      await App.flushPlanForYearChange?.();
      await Haksa.setOperatingYear(year, next);
      $('operatingYearStatus').textContent = year + '학년도로 전환했습니다.';
    } catch (error) {
      input.value = state.school.year;
      $('operatingYearStatus').textContent = '학년도 전환 실패: ' + error.message;
    } finally { updateSchoolEditControls(); }
  });
  // 학기·방학: 개학일, 여름방학, 겨울방학, 종업일
  ['s1Start', 'summerStart', 'summerEnd', 'winterStart', 'winterEnd', 's2End'].forEach(k => $(k).addEventListener('change', async () => {
    if (!canEditCal()) return;
    const v = { s1Start: $('s1Start').value, summer: [$('summerStart').value, $('summerEnd').value], winter: [$('winterStart').value, $('winterEnd').value], s2End: $('s2End').value };
    if (Object.values(v).flat().some(x => !x)) return;
    if (!(v.s1Start < v.summer[0] && v.summer[0] <= v.summer[1] && v.summer[1] < v.s2End && v.winter[0] <= v.winter[1])) {
      alert('날짜 순서를 확인하세요: 개학일 < 여름방학 시작 ≤ 여름방학 끝 < 종업일, 겨울방학 시작 ≤ 끝'); renderCal(); return;
    }
    try { await writeSem(semFromInputs(v)); } catch (err) { alert('저장 실패: ' + err.message); }
    _yearCache = null; RENDER.cal();
  }));
  $('btnDefaultSem').addEventListener('click', async () => {
    if (!canEditCal()) return;
    if (!confirm('학기·방학 날짜를 학년도 기본값으로 바꿀까요?')) return;
    await writeSem(defaultSemesters(state.school.year)); _yearCache = null; RENDER.cal();
  });
  $('januaryFix').addEventListener('click', async e => {
    if (e.target.id !== 'btnJanuaryFix' || !canEditCal()) return;
    const sem = semFull(calSemRaw());
    if (sem === legacyJanuarySem(sem)) return;
    const fixed = legacyJanuarySem(sem);
    if (!confirm(`2028년 1월 10~21일을 수업 기간으로 바꾸고, 종업일을 1월 21일·겨울방학 시작을 ${fmtK(fixed.winter[0])}로 저장할까요?`)) return;
    try {
      await writeSem(fixed);
      _yearCache = null; RENDER.cal();
    } catch (err) { alert('저장 실패: ' + err.message); }
  });
  // 학급 수(학사일정 화면) · 요일별 교시 수(시수 배정 화면)
  document.querySelector('main').addEventListener('input', e => {
    const t = e.target;
    if ((t.dataset.cls || t.dataset.kcls) && !canEditSchool()) return;
    if (t.dataset.cls) { state.school.classes[t.dataset.cls] = toNum(t.value); }
    else if (t.dataset.kcls) { state.school.kclass = Math.max(0, Math.min(3, toNum(t.value))); }
    else if (t.dataset.per) { state.school.periods[t.dataset.per][t.dataset.i] = Math.min(8, toNum(t.value)); }
    else return;
    save(); rerenderKeepFocus(renderInfo);
  });
  $('btnReset').addEventListener('click', () => {
    if (!confirm('모든 입력(학사일정, 시수 편제 등)을 지우고 처음 상태로 되돌립니다. 되돌릴 수 없습니다. 먼저 백업 저장을 권장합니다. 계속할까요?')) return;
    state = defaultState(); save(); showTab('cal');
  });

  // ② 학사일정
  $('calGrid').addEventListener('click', e => {
    const c = e.target.closest('.day[data-ds]');
    if (!c) return;
    if (!canEditCal()) return;
    toggleCalPick(c.dataset.ds, e.shiftKey);
    if (calPick.size) $('calEditor').open = true;
    renderCal();
    $('calGrid').querySelector(`.day[data-ds="${c.dataset.ds}"]`)?.focus({ preventScroll: true });
  });
  document.addEventListener('click', e => {
    if (curTab !== 'cal' || !calPick.size) return;
    if (e.target.closest('#calGrid .day[data-ds]')) return;
    if (e.target.closest('#calEditor')) return;
    calPick.clear();
    calLastPick = null;
    $('calGrid').querySelectorAll('.day.sel').forEach(day => {
      day.classList.remove('sel');
      day.setAttribute('aria-pressed', 'false');
    });
    renderCalSide();
  }, true);
  $('edSel').addEventListener('click', e => { if (e.target.id === 'edClearPick') { calPick.clear(); calLastPick = null; renderCal(); } });
  $('btnCalendarOverview').addEventListener('click', () => $('calendarOverview').scrollIntoView());
  ['edKind', 'edEtc'].forEach(id => $(id).addEventListener('change', renderCalSide));
  $('btnApply').addEventListener('click', applyRange);
  document.addEventListener('click', e => {
    if (e.target.id !== 'btnHaksaCreate') return;
    if (!confirm('지금 화면의 학사일정(학기 기간·행사·휴업일 등)을 학교 공용 학사일정으로 등록합니다. 이후 모든 선생님이 이 학사일정을 보게 됩니다. 계속할까요?')) return;
    Haksa.createFromLocal().catch(err => alert('만들기 실패: ' + err.message));
  });
  $('btnExportCal').addEventListener('click', exportCal);

  // ④ 시수 배정
  $('gradeSwitch').addEventListener('click', e => { const b = e.target.closest('[data-grade]'); if (b) { curGrade = Number(b.dataset.grade); renderHours(); } });
  $('tblHours').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.satname) { state.satName[t.dataset.satname] = t.value; save(); return; }
    if (!t.dataset.g) return;
    state.hours[t.dataset.g][t.dataset.k][t.dataset.s] = toNum(t.value);
    save(); rerenderKeepFocus(renderHours);
  });
  $('tblHours').addEventListener('focusin', e => { if (e.target.dataset.g) e.target.select(); });
  $('btnFillGrade').addEventListener('click', () => {
    if (!confirm(`${curGrade}학년 시수를 기준값으로 덮어씁니다. 계속할까요?`)) return;
    state.hours[curGrade] = defaultHours(curGrade); save(); renderHours();
  });
  $('btnFillAll').addEventListener('click', () => {
    if (!confirm('전 학년 시수를 기준값으로 덮어씁니다. 계속할까요?')) return;
    GRADES.forEach(g => { state.hours[g] = defaultHours(g); }); save(); renderHours();
  });

  // ⑤ 편제표
  $('btnExportTable').addEventListener('click', () => downloadXls(`${fileBase()}_편제표.xls`, pyeonjeHtml(true)));

  // 상단
  $('btnExportJson').addEventListener('click', () => download(`${fileBase()}_교육과정_백업.json`, JSON.stringify(state, null, 2), 'application/json'));
  $('fileImport').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        if (!data.school || !data.hours) throw new Error('형식 오류');
        if (!confirm('현재 입력을 불러온 백업으로 교체합니다. 계속할까요?')) return;
        state = alignImportedPlan(data); saveNow(); showTab(curTab);
      } catch (err) { alert('백업 파일을 읽을 수 없습니다: ' + err.message); }
      e.target.value = '';
    };
    r.readAsText(f, 'utf-8');
  });
}

/* ---------- 시작 ---------- */
load();
bind();
save();
// 모든 스크립트(features.js, cloud.js)가 등록된 뒤 첫 화면 표시
document.addEventListener('DOMContentLoaded', () => showTab(location.hash.slice(1) || 'home'));


$('tab-school').addEventListener('click', async event => {
  const button = event.target.closest('[data-copy-school-address]');
  if (!button) return;
  const field = $('school-' + button.dataset.copySchoolAddress);
  const status = $('schoolAddressCopyStatus');
  const value = field.value.trim();
  const label = button.dataset.copySchoolAddress === 'address' ? '도로명 주소' : '영문 주소';
  if (!value) {
    status.textContent = label + '가 비어 있습니다.';
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    status.textContent = label + '를 복사했습니다.';
  } catch {
    status.textContent = '자동 복사가 안 됩니다. ' + label + '를 선택해 직접 복사해 주세요.';
  }
});
