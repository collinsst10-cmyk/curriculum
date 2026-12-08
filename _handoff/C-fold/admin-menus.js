'use strict';
/* =========================================================
 * 메뉴 관리: 대상(교직원 유형·담당 업무·사람)을 고르고 → 그 대상의 메뉴 표시를 정하고 → 그 사람 입장의 메뉴를 바로 미리 본다
 *  - 저장 위치 config/site.menus(모든 사용자가 이미 구독, 추가 조회 없음). 자료 모양·메뉴 id·값(0 숨김, 1 보임, 없으면 따름)은 예전 그대로.
 *    사람은 이메일이 아니라 교직원 번호로 적는다.
 *  - 적용 순서 유형 → 업무 → 사람(MenuModel.decide, 실제 메뉴 적용 menu-view.js 와 같은 계산). 업무가 여럿이면 하나라도 '보임'이면 보인다(예전 정책).
 *  - 권한이 없는 메뉴는 보이게 할 수 없다(권한 관리에서 정함). 표시만 바꾸고 자료 접근은 바꾸지 않는다.
 *  - 유형 분류는 교직원 분류 체계(StaffClass)를 따라 묶어 보여 준다. 예전 표(매트릭스)는 「전체 설정 현황」에서 그대로 쓴다.
 * ========================================================= */
(() => {
  const S = window.AdminStore, A = window.AccessModel, P = window.ProfileModel, SP = window.SupportModel, M = window.MenuModel;
  const TYPES = [...P.TYPES, [SP.TYPE, SP.NAME]];
  const AXES = [['types', '교직원 유형별'], ['posts', '담당 업무별'], ['people', '사람별']];
  const BY = { types: '유형', posts: '업무', people: '개인', '': '기본' };
  let mode = 'edit', axis = 'types', draft = null, busy = false;
  const tgt = { types: '', posts: '', people: '' };
  const ui = { q: '', only: false, open: new Set() /* 펼친 상위 메뉴(처음엔 모두 접힘) */, pq: '', pf: '', cmp: '', pv: false };
  const saved = () => M.clean(window.SiteConfig?.menus);
  const changes = () => (draft ? M.diff(saved(), draft) : []);
  const staff = () => S.data.allowed.filter(a => a.active !== false && S.isStaffUser(a) && S.rolesOf(a).staffId);
  let memo = { d: null, m: new Map() };
  const roles = a => { if (memo.d !== S.data) memo = { d: S.data, m: new Map() }; if (!memo.m.has(a.id)) memo.m.set(a.id, S.rolesOf(a)); return memo.m.get(a.id); };
  const bySid = sid => staff().find(a => roles(a).staffId === sid);
  const posts = () => [...new Set([...P.POSTS, ...S.data.allowed.flatMap(a => S.rolesOf(a).posts), ...Object.keys(draft.posts)])];
  const keys = box => (box === 'types' ? TYPES.map(t => t[0]) : box === 'posts' ? posts() : staff().map(a => roles(a).staffId));
  const typeName = k => TYPES.find(t => t[0] === k)?.[1] || k;
  const nameOf = (box, key) => (box === 'types' ? typeName(key) : box === 'people' ? bySid(key)?.name || key : key);
  const cur = () => (tgt[axis] && keys(axis).includes(tgt[axis]) ? tgt[axis] : '');

  /* ---------- 교직원 분류 계층(StaffClass 가 있으면 그것을, 없으면 같은 기준의 기본 묶음) ---------- */
  const SC = () => window.StaffClass;
  const GROUPS = () => SC()?.GROUPS || [['teacher', '교원'], ['office', '행정실'], ['support', '교육공무직'], ['other', '기타']];
  const SUBS = () => SC()?.SUBS || [['mgmt', '관리직'], ['teach', '교사']];
  const FALL = { manager: ['teacher', 'mgmt'], homeroom: ['teacher', 'teach'], subject: ['teacher', 'teach'], special: ['teacher', 'teach'], kclass: ['teacher', 'teach'], office: ['office', ''], support: ['support', ''], other: ['other', ''] };
  function place(type) { const c = SC()?.of?.({ type }); return c?.group ? [c.group, c.group === 'teacher' ? c.sub || 'teach' : ''] : FALL[type] || ['other', '']; }

  /* ---------- 대상의 역할과 권한 ---------- */
  function rolesFor(kind, key) {
    if (kind === 'people') { const a = bySid(key); return a ? roles(a) : null; }
    return kind === 'types' ? { type: key, posts: [], email: '', job: '' } : { type: '', posts: [key], email: '' };
  }
  const who = (kind, key) => { const r = rolesFor(kind, key); return r && { type: r.type, posts: r.posts, sid: kind === 'people' ? key : '' }; };
  /** 권한 관리 기준으로 열 수 있는지. 업무 열은 다른 유형과 함께 맡으므로 막지 않는다 */
  function can(tab, kind, key) {
    if (kind === 'posts') return true;
    const r = rolesFor(kind, key), set = { ...S.data.settings };
    if (!r) return false;
    if (r.type === SP.TYPE) return kind === 'types' ? SP.jobs(set, S.data.work.employment).some(j => SP.jobLevel(tab, j, set) > 0) : SP.level(tab, r, set) > 0 && !A.featureShut(set.features?.[tab], r.email);
    return A.final(tab, r, set).r > 0;
  }

  /* ---------- 값 ---------- */
  const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>';
  const SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3 3.6M6.5 7.6A17 17 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 3.8-.8"/></svg>';
  const LOCKED = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12h10"/></svg>';
  const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>';
  const val = (b, key, tab) => draft[b][key]?.[tab];
  const savedVal = (b, key, tab) => saved()[b][key]?.[tab];
  const excOf = (b, key) => Object.keys(M.clean(draft)[b][key] || {}).length;
  const dirtyOf = (b, key) => changes().some(d => d.box === b && d.key === key);
  function setVal(b, key, tab, v) { const row = draft[b][key] ||= {}; if (v === undefined) delete row[tab]; else row[tab] = v; if (!Object.keys(row).length) delete draft[b][key]; }
  /** 값 이름: 유형은 표시(값 없음)/숨김(0), 업무·사람은 상속(없음)/표시(1)/숨김(0) */
  const codeOf = v => (axis === 'types' ? (v === 0 ? '0' : '1') : v === undefined ? 'i' : String(v));
  const word = (box, v) => (v === 0 ? '숨김' : v === 1 ? '표시' : box === 'types' ? '표시' : '상속');

  /* ---------- 편집기: 대상 선택 ---------- */
  function item(box, key, name, meta) {
    const n = excOf(box, key), mod = dirtyOf(box, key);
    return `<button type="button" class="mn-it${key === tgt[box] ? ' on' : ''}" data-t="${esc(key)}" aria-pressed="${key === tgt[box]}"><span><b>${esc(name)}</b>${meta ? `<small>${esc(meta)}</small>` : ''}</span>${mod ? '<i class="mn-mod" title="저장 전 변경"></i>' : ''}${n ? `<i class="mn-exc" title="직접 정한 설정 ${n}개">${n}</i>` : ''}</button>`;
  }
  const typeCount = k => staff().filter(a => roles(a).type === k).length;
  const holders = p => staff().filter(a => roles(a).posts.includes(p)).map(a => a.name || a.id);
  const personMeta = a => { const r = roles(a); return [r.type === SP.TYPE ? r.job || SP.NAME : typeName(r.type) || '유형 없음', ...r.posts].filter(Boolean).join(' · '); };
  function pickList() {
    if (axis === 'types') return GROUPS().map(([g, gn]) => {
      const ts = TYPES.filter(([k]) => place(k)[0] === g); if (!ts.length) return '';
      const one = ([k, n]) => item('types', k, n, '');
      const body = g === 'teacher' ? SUBS().map(([s, sn]) => { const l = ts.filter(([k]) => place(k)[1] === s); return l.length ? `<div class="mn-ts" title="${esc(sn)}">${l.map(one).join('')}</div>` : ''; }).join('') : ts.map(one).join('');
      return `<div class="mn-tg"><small>${esc(gn)}</small>${body}</div>`;
    }).join('');
    if (axis === 'posts') return posts().map(p => { const h = holders(p); return item('posts', p, p, h.length ? h.slice(0, 2).join(', ') + (h.length > 2 ? ` 외 ${h.length - 2}` : '') : ''); }).join('')
      + '<input class="mn-addp" data-addpost maxlength="30" placeholder="+ 업무 추가" aria-label="업무 추가">';
    const q = ui.pq.trim(), list = staff().filter(a => (!ui.pf || place(roles(a).type)[0] === ui.pf) && (!q || [a.name, personMeta(a)].join(' ').includes(q)));
    return list.map(a => item('people', roles(a).staffId, a.name || a.id, personMeta(a))).join('') || '<div class="mn-empty">찾는 사람이 없습니다</div>';
  }
  function picker() {
    const tools = axis === 'people' ? `<div class="mn-ptools"><input id="mnPQ" type="search" placeholder="이름 검색" value="${esc(ui.pq)}" aria-label="이름 검색"><select id="mnPF" aria-label="유형 필터"><option value="">전체</option>${GROUPS().map(([g, n]) => `<option value="${g}" ${ui.pf === g ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>` : '';
    return `<aside class="mn-pick" aria-label="설정 대상"><h3>설정 대상</h3>${tools}<div class="mn-list">${pickList()}</div></aside>`;
  }

  /* ---------- 편집기: 메뉴 설정. 상위 = 스위치(일괄), 하위 = 점(누를 때마다 바뀜) ---------- */
  const match = (m, t) => { const q = ui.q.trim(); return !q || m.name.includes(q) || t.name.includes(q); };
  const visible = (m, t, key) => match(m, t) && (!ui.only || val(axis, key, t.tab) !== undefined || val(axis, key, t.tab) !== savedVal(axis, key, t.tab));
  const STATE = { '1': '표시', '0': '숨김', i: '상속' };
  function sub(t, key) {
    if (!can(t.tab, axis, key)) return `<span class="mn-sub lock" data-row="${t.tab}" title="권한 관리에서 열 수 없는 화면입니다. 메뉴를 보이게 해도 열리지 않습니다"><span>${esc(t.name)}</span>${LOCK}</span>`;
    const w = who(axis, key), v = val(axis, key, t.tab), e = M.explain(t.tab, w, draft), mod = v !== savedVal(axis, key, t.tab);
    const clash = axis === 'people' && e.conflict, other = ui.cmp && ui.cmp !== key && who(axis, ui.cmp), diff = other && M.shown(t.tab, other, draft) !== e.on;
    const own = v !== undefined, src = e.by ? BY[e.by] + (e.by === 'posts' && e.posts.length ? `(${e.posts.map(p => p.post).join('·')})` : '') : '기본';
    const nextWord = STATE[codeOf(M.next(axis, v))];
    const tip = `${e.on ? '보임' : '숨김'} · 출처 ${src}${clash ? ' · 업무 충돌: ' + e.posts.map(p => `${p.post} ${p.v ? '보임' : '숨김'}`).join(', ') + ' → 하나라도 보이면 보임' : ''}${diff ? ` · 비교 대상은 ${e.on ? '숨김' : '보임'}` : ''}${mod ? ' · 저장 전' : ''} — 누르면 ${nextWord}`;
    return `<button type="button" class="mn-sub${e.on ? '' : ' off'}${own ? ' own' : ''}${mod ? ' mod' : ''}${diff ? ' cmp' : ''}" data-row="${t.tab}" data-tab="${t.tab}" title="${esc(tip)}" aria-label="${esc(t.name)}: ${esc(tip)}"><span>${esc(t.name)}</span>${clash ? '<i class="mn-warn" aria-hidden="true">!</i>' : ''}${own ? `<i class="mn-src s-${axis}">${BY[axis]}</i>` : ''}<i class="mn-dot" aria-hidden="true"></i></button>`;
  }
  function card(m, key) {
    const list = m.tabs.filter(t => visible(m, t, key)); if (!list.length) return '';
    const ok = m.tabs.filter(t => can(t.tab, axis, key)), w = who(axis, key), seen = ok.filter(t => M.shown(t.tab, w, draft)).length;
    const open = ui.open.has(m.group) || !!ui.q.trim() || ui.only, own = ok.some(t => val(axis, key, t.tab) !== undefined);
    const sw = !ok.length ? '' : `<button type="button" class="mn-sw${seen === ok.length ? ' on' : seen ? ' part' : ''}" role="switch" aria-checked="${seen === ok.length ? 'true' : seen ? 'mixed' : 'false'}" data-sw="${m.group}" title="${esc(m.name)} 전체 ${seen ? '숨기기' : '보이기'}"><i></i></button>`;
    return `<section class="mn-gc${open ? ' open' : ''}${seen || !ok.length ? '' : ' none'}${ok.length ? '' : ' lockg'}" data-g="${m.group}"><header><button type="button" class="mn-fold" data-fold="${m.group}" aria-expanded="${open}"><i class="mn-chev" aria-hidden="true"></i><b>${esc(m.name)}</b><span class="mn-cnt" title="보이는 메뉴 / 열 수 있는 메뉴">${seen}/${ok.length}</span></button>`
      + `${axis !== 'types' && own ? `<button type="button" class="mn-inh" data-inh="${m.group}" title="이 메뉴 묶음을 모두 상속으로">↺</button>` : ''}${sw}</header>${open ? `<div class="mn-subs">${list.map(t => sub(t, key)).join('')}</div>` : ''}</section>`;
  }
  function grid(key) { return S.menus().map(m => card(m, key)).join('') || `<div class="mn-empty">${ui.only ? '직접 정한 설정이 없습니다' : '찾는 메뉴가 없습니다'}</div>`; }
  function settings() {
    const key = cur(), label = { types: '교직원 유형', posts: '업무', people: '사람' }[axis];
    if (!key) return `<section class="mn-set idle"><div class="mn-hold"><b>← ${label}을 고르세요</b><span>고른 대상의 메뉴 표시를 여기서 정합니다</span></div></section>`;
    const a = axis === 'people' && bySid(key), n = excOf(axis, key), all = S.menus().every(m => ui.open.has(m.group));
    const meta = axis === 'types' ? `교직원 유형별 기본 메뉴 설정 · ${typeCount(key)}명` : axis === 'posts' ? `업무별 예외 설정 · ${holders(key).length}명 맡음 · 유형 › 업무 › 개인 순` : `개인 예외 설정 · ${personMeta(a)}`;
    const others = keys(axis).filter(k => k !== key).map(k => `<option value="${esc(k)}">${esc(nameOf(axis, k))}</option>`).join('');
    const cmpName = ui.cmp && ui.cmp !== key ? nameOf(axis, ui.cmp) : '';
    return `<section class="mn-set"><div class="mn-sh"><div class="mn-who"><b>${esc(nameOf(axis, key))}</b><small>${esc(meta)}</small></div><span class="ad-sp"></span>
      <details class="mn-more"><summary>설정 도구${n ? ` · 예외 ${n}` : ''}</summary><div><label>다른 대상 설정 복사<select id="mnCopy"><option value="">선택…</option>${others}</select></label>
      <label>비교<select id="mnCmp"><option value="">없음</option>${others.replace(`value="${esc(ui.cmp)}"`, `value="${esc(ui.cmp)}" selected`)}</select></label>
      <button type="button" class="btn small" data-act="reset" ${n ? '' : 'disabled'}>예외 초기화${n ? ' ' + n : ''}</button></div></details></div>
      <div class="mn-st"><input id="mnQ" type="search" placeholder="메뉴 검색" value="${esc(ui.q)}" aria-label="메뉴 검색">${cmpName ? `<span class="mn-cmpon">비교: ${esc(cmpName)} <button type="button" data-act="nocmp" aria-label="비교 끄기">×</button></span>` : ''}<span class="ad-sp"></span>
      <button type="button" class="mn-lnk${ui.only ? ' on' : ''}" data-act="only" aria-pressed="${ui.only}">변경 항목만</button><button type="button" class="mn-lnk" data-act="unfold" ${all ? 'disabled' : ''}>전체 펼치기</button><button type="button" class="mn-lnk" data-act="foldall">전체 접기</button></div>
      <div class="mn-grid">${grid(key)}</div>
      <div class="mn-legend"><span><i class="mn-dot"></i>보임</span><span class="off"><i class="mn-dot"></i>숨김</span>${axis === 'types' ? '' : `<span><i class="mn-src s-${axis}">${BY[axis]}</i>직접 정함 · 표시 없으면 상속</span>`}<span><i class="mn-warn">!</i>업무 충돌</span><span class="lk">${LOCK}권한 없음</span><span class="tip">하위 메뉴를 누를 때마다 ${axis === 'types' ? '표시 ↔ 숨김' : '상속 → 숨김 → 표시'}</span></div></section>`;
  }

  /* ---------- 미리보기: 그 사람에게 보이는 상위·하위 메뉴(실제 적용과 같은 MenuModel 계산) ---------- */
  function target() {
    const key = cur();
    return key ? [axis, key, nameOf(axis, key)] : null;
  }
  function preview() {
    const t = target();
    if (!t) return `<aside class="mn-pv idle"><div class="mn-hold"><span>대상을 고르면 그 사람의 메뉴가 보입니다</span></div></aside>`;
    const [kind, key, name] = t, w = who(kind, key);
    const groups = S.menus().map(m => ({ ...m, tabs: m.tabs.filter(x => can(x.tab, kind, key) && M.shown(x.tab, w, draft)) })).filter(m => m.tabs.length);
    const total = S.menus().reduce((n, m) => n + m.tabs.filter(x => can(x.tab, kind, key)).length, 0), seen = groups.reduce((n, m) => n + m.tabs.length, 0);
    return `<aside class="mn-pv${ui.pv ? ' open' : ''}" aria-label="${esc(name)} 화면 미리보기"><button type="button" class="mn-pv-tg" data-act="pv" aria-expanded="${ui.pv}" title="미리보기 ${ui.pv ? '접기' : '펼치기'}">${EYE}<b>${seen}</b><small>/${total}</small></button>
      <div class="mn-pv-in"><div class="mn-pv-head"><h3>실시간 미리보기</h3><span class="mn-n" title="보이는 메뉴 / 열 수 있는 메뉴">${seen}<small>/${total}</small></span><span class="mn-pv-who">${esc(name)}</span></div>
      <div class="mn-site"><div class="mn-top"><b>${esc(window.SiteConfig?.schoolName || '용원초등학교')}</b><span>${esc(state.school.year)}학년도</span></div>
      <div class="mn-tree">${groups.map(m => `<div class="mn-grp"><b>${esc(m.name)}</b><div>${m.tabs.map(x => `<span class="mn-chip" data-hl="${x.tab}">${esc(x.name.replace(/^현황 /, ''))}</span>`).join('<i>·</i>')}</div></div>`).join('') || '<div class="mn-empty">보이는 메뉴 없음</div>'}</div></div>
      ${Cloud.developer ? `<button type="button" class="btn mn-real" data-real>실제 화면으로 보기 ↗</button>` : ''}</div></aside>`;
  }
  /* ---------- 전체 설정 현황: 예전 표(열 = 유형·업무·설정이 있는 사람) ---------- */
  const cols = () => (axis === 'types' ? TYPES : axis === 'posts' ? posts().map(p => [p, p]) : staff().map(a => roles(a).staffId).filter(id => draft.people[id] || id === tgt.people).map(id => [id, nameOf('people', id)]));
  const inherit = (tab, key) => (axis === 'people' ? M.decide(tab, { ...who('people', key), sid: '' }, draft).on : true);
  const onOf = (tab, key) => { const v = val(axis, key, tab); return v === undefined ? inherit(tab, key) : !!v; };
  function cell(tab, key) {
    const b = axis;
    if (!can(tab, b, key)) return `<td><span class="mn-c no" title="권한 없음">${LOCKED}</span></td>`;
    const v = val(b, key, tab), mod = v !== savedVal(b, key, tab), on = onOf(tab, key);
    const cls = v === undefined ? (on ? 'on' : 'off') + ' inh' : on ? 'on set' : 'off set';
    const tip = (v === undefined ? (b === 'types' ? '보임' : '따름') : v ? '보임' : '숨김') + (mod ? ' · 저장 전' : '');
    return `<td><button type="button" class="mn-c ${cls}${mod ? ' mod' : ''}" data-cell="${tab}" data-key="${esc(key)}" aria-pressed="${!on}" title="${tip}">${on ? EYE : SHUT}</button></td>`;
  }
  function groupCell(m, key) {
    const list = m.tabs.filter(t => can(t.tab, axis, key)).map(t => t.tab);
    if (!list.length) return '<td></td>';
    const vs = [...new Set(list.map(t => val(axis, key, t)))], all = vs.length === 1 ? vs[0] : 'mix', off = list.every(t => !onOf(t, key));
    return `<td><button type="button" class="mn-g${all === 'mix' ? ' mix' : off ? ' off' : ''}" data-gcell="${m.group}" data-key="${esc(key)}" aria-label="${esc(m.name)} 전체">${off ? SHUT : EYE}</button></td>`;
  }
  function table() {
    const c = cols();
    if (!c.length) return '<div class="mn-empty">사람별로 정한 설정이 없습니다</div>';
    const head = c.map(([k, name]) => `<th class="${k === tgt[axis] ? 'pick' : ''}"><button type="button" class="mn-h" data-pick="${esc(k)}" aria-pressed="${k === tgt[axis]}">${esc(name)}</button></th>`).join('');
    const rows = S.menus().map(m => `<tr class="grp"><th class="l">${esc(m.name)}</th>${c.map(([k]) => groupCell(m, k)).join('')}</tr>`
      + m.tabs.map(t => `<tr data-row="${t.tab}"><th class="l">${esc(t.name)}</th>${c.map(([k]) => cell(t.tab, k)).join('')}</tr>`).join('')).join('');
    return `<div class="ac-scroll mn-scroll"><table class="tbl ac-tbl mn-tbl ${axis}"><thead><tr><th class="l">메뉴</th>${head}${axis === 'posts' ? '<th class="mn-add"><input data-addpost maxlength="30" placeholder="+ 업무" aria-label="업무 추가"></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function draw() {
    const root = $('tab-admin-menus'), n = changes().length;
    const keep = [...root.querySelectorAll('.mn-list, .mn-grid, .mn-scroll, .mn-tree')].map(e => [e.className.split(' ')[0], e.scrollTop]);
    root.innerHTML = `<div class="ad-card mn-card ${mode}"><h2><span class="ad-seg in">${AXES.map(([k, t]) => `<button type="button" data-axis="${k}" class="${axis === k ? 'on' : ''}">${t}</button>`).join('')}</span>
      <span class="ad-sp"></span><button type="button" class="mn-all${mode === 'all' ? ' on' : ''}" data-act="mode" aria-pressed="${mode === 'all'}">전체 설정 현황</button>
      ${n ? '<button type="button" class="btn small" data-act="undo">되돌리기</button>' : ''}<button type="button" class="btn small primary" data-act="save" ${n ? '' : 'disabled'}>변경사항 저장${n ? ' ' + n : ''}</button></h2>
      ${mode === 'all' ? `<div class="mn-cols">${table()}${preview()}</div>` : `<div class="mn-ed${ui.pv ? ' pv-open' : ''}">${picker()}${settings()}${preview()}</div>`}</div><dialog id="mnDlg" class="ev-dialog ad-dlg"></dialog>`;
    keep.forEach(([c, top]) => { const e = root.querySelector('.' + c); if (e) e.scrollTop = top; });
  }
  /** 검색처럼 자주 바뀌는 곳만 다시 그림(입력 칸의 커서 유지) */
  function paint(part) {
    const root = $('tab-admin-menus');
    if (part === 'list') { const l = root.querySelector('.mn-list'); if (l) l.innerHTML = pickList(); return; }
    const g = root.querySelector('.mn-grid'); if (g && cur()) g.innerHTML = grid(cur());
  }

  /* ---------- 저장: 바뀌는 항목을 보여 주고 확인 ---------- */
  const line = d => [`${nameOf(d.box, d.key)} — ${S.tabName(d.tab)}`, word(d.box, d.from), word(d.box, d.to), { types: '유형', posts: '업무', people: '사람' }[d.box]];
  function confirmSave() {
    const list = changes(); if (!list.length || busy) return;
    const dlg = $('mnDlg');
    dlg.innerHTML = `<div class="ev-dlg-head"><h2>바뀌는 메뉴 표시 ${list.length}건</h2></div><div class="mn-diff">${list.map(d => { const [n, a, b, k] = line(d); return `<div><i class="mn-src s-${d.box}">${k}</i><span>${esc(n)}</span><em class="w${d.from ?? 'i'}">${a}</em>→<em class="w${d.to ?? 'i'}">${b}</em></div>`; }).join('')}</div>
      <p class="mn-note">메뉴 표시만 바뀝니다. 자료를 열 수 있는 권한은 권한 관리 설정 그대로입니다.</p><div class="ad-foot"><button type="button" class="btn" data-x>취소</button><button type="button" class="btn primary" data-ok>저장</button></div>`;
    dlg.showModal();
    dlg.onclick = e => { if (e.target.closest('[data-x]')) dlg.close(); else if (e.target.closest('[data-ok]')) save().then(ok => ok && dlg.close()); };
  }
  async function save() {
    if (busy) return false;
    const list = changes(); if (!list.length) return true;
    busy = true;
    const { F, db } = Cloud.fb, ref = F.doc(db, 'config', 'site'), menus = M.clean(draft);
    try {
      try { await F.updateDoc(ref, { menus }); } catch (e) { if (e.code !== 'not-found') throw e; await F.setDoc(ref, { menus }, { merge: true }); }
      window.SiteConfig = { ...(window.SiteConfig || {}), menus };
      const name = d => `${nameOf(d.box, d.key)} — ${S.tabName(d.tab)}`, w = v => (v === 0 ? '숨김' : v === 1 ? '보임' : '기본');
      S.audit('메뉴 표시', list.length + '건', list.map(d => name(d) + ': ' + w(d.from)).join(', '), list.map(d => name(d) + ': ' + w(d.to)).join(', '));
      draft = saved(); draw(); toast('메뉴 표시를 저장했습니다');
      document.dispatchEvent(new Event('site-config-change'));
      return true;
    } catch (e) { if (e.code !== 'preview-blocked') toast('저장 실패: ' + e.message, 'err'); return false; } finally { busy = false; }
  }
  /** 실제 화면 미리보기(개발자): 그 유형·업무·사람으로 새로 고친다 */
  function real() {
    const t = target(); if (!t) return;
    const [kind, key] = t, rooms = GRADES.flatMap(g => Array.from({ length: Number(state.school.classes[g]) || 0 }, (_, i) => `${g}-${i + 1}`));
    let p;
    if (kind === 'people') {
      const a = bySid(key), r = roles(a), pos = r.pos || {};
      p = { screen: 'staff', type: r.type, room: pos.posCls || '', subj: pos.posSubj || '', field: pos.field || '', kclass: pos.kclass || '', ...(r.type === SP.TYPE ? { job: r.job } : {}), posts: r.posts, staffId: key, name: a.name || '' };
    } else if (kind === 'types') p = { screen: 'staff', type: key, room: key === 'homeroom' ? rooms[0] || '' : '', kclass: key === 'kclass' ? '1' : '', ...(key === SP.TYPE ? { job: SP.JOBS[0] } : {}), posts: [] };
    else p = { screen: 'staff', type: '', posts: [key] };
    const v = PreviewModel.read(p); if (v) FireGate.go(v);
  }

  AdminShell.view('admin-menus', async () => {
    const root = $('tab-admin-menus');
    if (!root.firstChild) root.innerHTML = '<p class="hint">불러오는 중…</p>';
    try { await S.load(); if (!draft || !changes().length) draft = saved(); draw(); } catch (e) { root.innerHTML = `<p class="notice">불러오지 못했습니다: ${esc(e.message)}</p>`; }
  });
  const root = $('tab-admin-menus');
  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.closest('dialog')) return;
    const act = b.dataset.act, key = cur();
    if (b.dataset.axis) { axis = b.dataset.axis; ui.cmp = ''; draw(); return; }
    if (act === 'mode') { mode = mode === 'all' ? 'edit' : 'all'; draw(); return; }
    if (act === 'undo') { draft = saved(); draw(); return; }
    if (act === 'save') { confirmSave(); return; }
    if (act === 'pv') { ui.pv = !ui.pv; draw(); return; }
    if (act === 'only') { ui.only = !ui.only; draw(); return; }
    if (act === 'unfold') { S.menus().forEach(m => ui.open.add(m.group)); draw(); return; }
    if (act === 'foldall') { ui.open.clear(); draw(); return; }
    if (act === 'nocmp') { ui.cmp = ''; draw(); return; }
    if (act === 'reset') { draft = M.reset(draft, axis, key); draw(); toast(`${nameOf(axis, key)}의 직접 정한 설정을 지웠습니다 · 저장 전`); return; }
    if ('real' in b.dataset) { real(); return; }
    if (b.dataset.t !== undefined) { tgt[axis] = b.dataset.t; if (ui.cmp === tgt[axis]) ui.cmp = ''; draw(); return; }
    if (b.dataset.fold) { const g = b.dataset.fold; ui.open.has(g) ? ui.open.delete(g) : ui.open.add(g); draw(); return; }
    if (key && mode === 'edit') {
      const grpTabs = g => S.menus().find(x => x.group === g).tabs.filter(t => can(t.tab, axis, key)).map(t => t.tab);
      if (b.dataset.sw) { const l = grpTabs(b.dataset.sw), w = who(axis, key), all = l.every(t => M.shown(t, w, draft)); l.forEach(t => setVal(axis, key, t, all ? 0 : axis === 'types' ? undefined : 1)); draw(); return; }
      if (b.dataset.inh) { grpTabs(b.dataset.inh).forEach(t => setVal(axis, key, t, undefined)); draw(); return; }
      if (b.dataset.tab) { setVal(axis, key, b.dataset.tab, M.next(axis, val(axis, key, b.dataset.tab))); draw(); return; }
    }
    /* 전체 설정 현황(예전 표) */
    if (b.dataset.pick !== undefined) { tgt[axis] = b.dataset.pick; draw(); return; }
    const k = b.dataset.key;
    if (b.dataset.gcell) {
      const m = S.menus().find(x => x.group === b.dataset.gcell), list = m.tabs.filter(t => can(t.tab, axis, k)).map(t => t.tab);
      const vs = [...new Set(list.map(t => val(axis, k, t)))], nv = M.next(axis, vs.length === 1 ? vs[0] : undefined);
      list.forEach(t => setVal(axis, k, t, nv)); tgt[axis] = k; draw(); return;
    }
    if (b.dataset.cell) { setVal(axis, k, b.dataset.cell, M.next(axis, val(axis, k, b.dataset.cell))); tgt[axis] = k; draw(); }
  });
  root.addEventListener('input', e => {
    if (e.target.id === 'mnQ') { ui.q = e.target.value; paint('grid'); }
    if (e.target.id === 'mnPQ') { ui.pq = e.target.value; paint('list'); }
  });
  root.addEventListener('change', e => {
    const t = e.target, key = cur();
    if (t.id === 'mnPF') { ui.pf = t.value; paint('list'); return; }
    if (t.id === 'mnCmp') { ui.cmp = t.value; draw(); return; }
    if (t.id === 'mnCopy' && t.value && key) { const from = t.value; draft = M.copy(draft, axis, from, key); draw(); toast(`${nameOf(axis, from)}의 설정을 가져왔습니다 · 저장 전`); return; }
    if ('addpost' in t.dataset) { const v = t.value.replace(/\s+/g, ' ').trim().slice(0, 30); if (v && !posts().includes(v)) draft.posts[v] = {}; if (v) tgt.posts = v; draw(); }
  });
  /* 설정 줄·표의 줄에 마우스를 올리면 미리보기의 같은 메뉴를 강조 */
  root.addEventListener('pointerover', e => {
    const tab = e.target.closest('[data-row]')?.dataset.row || '';
    root.querySelectorAll('.mn-chip').forEach(c => c.classList.toggle('hl', c.dataset.hl === tab));
  });
  document.addEventListener('site-config-change', () => { if (curTab === 'admin-menus' && draft && S.data && !changes().length) { draft = saved(); draw(); } });
  /* 저장하지 않고 나가기 막기: 다른 메뉴로 가는 단추(같은 화면 안 단추는 제외)와 창 닫기 */
  document.addEventListener('click', e => {
    if (curTab !== 'admin-menus' || !draft || !changes().length || root.contains(e.target)) return;
    const go = e.target.closest('[data-tab], [data-m], [data-t], [data-go], [data-to], [data-ng-tab], a[href^="#"]');
    if (!go || go.closest('dialog')) return;
    if (!confirm(`저장하지 않은 메뉴 표시 변경 ${changes().length}건이 있습니다. 나가면 사라집니다. 나갈까요?`)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    draft = saved();
  }, true);
  window.addEventListener('beforeunload', e => { if (draft && changes().length) { e.preventDefault(); e.returnValue = ''; } });
})();
