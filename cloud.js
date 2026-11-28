/* =========================================================
 * 클라우드 저장 + 로그인·관리자 승인 (Firebase Auth + Cloud Firestore)
 *
 *  컬렉션
 *   admins/{email}    관리자 (Firebase 콘솔에서만 추가)
 *   allowed/{email}   승인된 사용자 (관리자가 추가·해제)
 *   requests/{email}  사용 승인 요청 (본인이 생성, 관리자가 처리)
 *   plans/{id}        교육과정 문서 (소유자 + 공동 편집자)
 * ========================================================= */
(function () {
  'use strict';
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const LAST_PLAN_KEY = 'school-curriculum-planner-lastplan';
  const SID = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const REQUIRE = !!window.FIREBASE_CONFIG && window.REQUIRE_LOGIN !== false;

  let fb = null;            // { auth, db, A, F }
  let fbFailed = false;
  let user = null;
  let access = 'unknown';   // unknown | signedout | verify | none | pending | approved
  let admin = false;
  let profileName = '';     // 가입 때 등록한 이름
  let position = {};       // 직위 { posType:'homeroom'|'subject'|'', posCls:'1-2', posSubj:'영어', head:'교무부장'|'연구부장'|'' } (allowed 문서)
  let developer = false;   // 개발자(관리자 중 config/roles.developers 에 든 계정)
  let userType = 'staff';  // 'staff' 교내 교직원 | 'general' 일반 사용자(공개 정보만)
  let schoolEditUntil = 0;
  let schoolEditTimer;
  let cur = null;           // { id, meta, unsub }
  let pushTimer = null, lastPushed = null;

  const dlg = $('cloudDlg');
  $('cloudClose').addEventListener('click', () => dlg.close());
  $('btnCloud').addEventListener('click', () => { dlg.showModal(); renderPanel($('cloudBody')); });

  /* ---------- 관리자: '선생님 화면으로 보기' (이 탭에서만, 새로고침해도 유지) ---------- */
  let preview = sessionStorage.getItem('viewAsTeacher') === '1';
  /* 개발자: 어떤 권한으로 볼지 고름 (개발자·운영자 = 관리자 권한, 나머지 = 선생님 화면 + 그 직위) */
  const VIEW_ROLES = [['dev', '개발자 (모든 권한)'], ['operator', '운영자(연구부장)'], ['applicant', '가입 신청자 (등록 화면)'], ['general', '일반 사용자'], ['교무부장', '교무부장'], ['homeroom', '학급담임'], ['subject', '교과전담']];
  let viewRole = sessionStorage.getItem('viewRole') || 'dev';
  if (!VIEW_ROLES.some(([role]) => role === viewRole)) viewRole = 'general';
  const isRolePreview = () => preview || (developer && viewRole === 'operator');
  const effAdmin = () => admin && !preview;   // 화면에서 쓰는 관리자 여부
  const isGeneral = () => (developer && preview && viewRole === 'general') || (!admin && userType === 'general');
  /** 화면에서 쓰는 직위: 개발자가 다른 권한으로 볼 때는 그 직위로 흉내 냄 */
  function effPosition() {
    if (!developer || !isRolePreview()) return position;
    if (viewRole === '교무부장') return { posType: '', posCls: '', posSubj: '', head: viewRole };
    if (viewRole === 'homeroom') return { posType: 'homeroom', posCls: position.posCls || '1-1', posSubj: '', head: '' };
    if (viewRole === 'subject') return { posType: 'subject', posCls: '', posSubj: position.posSubj || '영어', head: '' };
    return { posType: '', posCls: '', posSubj: '', head: '' };
  }
  function setViewRole(r) {
    viewRole = r; sessionStorage.setItem('viewRole', r);
    if (r === 'applicant') { previewStep = 'form'; myReq = null; }   // 가입 화면 미리보기는 처음 화면부터
    setPreview(!(r === 'dev' || r === 'operator'));
  }
  function setPreview(on) {
    lockSchool();
    preview = !!on;
    sessionStorage.setItem('viewAsTeacher', preview ? '1' : '0');
    refreshUi();
    if (curTab !== 'home') showTab(curTab);   // 선생님에게 없는 메뉴면 HOME 으로
    window.scrollTo(0, 0);
  }
  $('btnPreview').addEventListener('click', () => setPreview(!preview));
  $('previewBack').addEventListener('click', () => { if (developer) { viewRole = 'dev'; sessionStorage.setItem('viewRole', 'dev'); } setPreview(false); });
  $('roleView').addEventListener('change', e => setViewRole(e.target.value));

  /** 오른쪽 위 표시: "1-2 담임 김준호", "영어전담 이소은" + 부장·운영자·개발자 배지 */
  function posLabel(p) {
    if (p.posType === 'homeroom' && p.posCls) return `${p.posCls} 담임`;
    if (p.posType === 'subject' && p.posSubj) return `${p.posSubj}전담`;
    return '';
  }
  function renderWho() {
    const btn = $('btnCloud'), badge = $('whoBadge');
    if (!user) { btn.innerHTML = '👤 로그인'; badge.hidden = true; return; }
    const name = (profileName || user.displayName || myEmail()).split(' ')[0];
    const p = effPosition(), pl = posLabel(p);
    btn.innerHTML = `${pl ? `<span class="who-pos">${esc(pl)}</span>` : ''}<span class="who-name">${esc(name)}</span>`;
    const tags = [];
    if (effAdmin()) tags.push(developer && !isRolePreview() ? ['dev', '개발자'] : ['op', '운영자(연구부장)']);
    else if (isGeneral()) tags.push(['head', '일반 사용자']);
    if (p.head) tags.push(['head', p.head]);
    badge.innerHTML = tags.map(([c, t]) => `<span class="who-tag ${c}">${esc(t)}</span>`).join('');
    badge.hidden = !tags.length;
  }

  /* ---------- app.js 와의 연결 ---------- */
  Object.assign(window.App, {
    /** 인증이 필요한 사이트는 연결이 끊겼을 때도 메뉴를 잠근다. */
    locked: () => REQUIRE && (access !== 'approved' || isApplicantPreview()),
    isAdmin: effAdmin,
    canEditSchool: () => !window.FIREBASE_CONFIG || (effAdmin() && ((developer && viewRole !== 'operator') || Date.now() < schoolEditUntil)),
    unlockSchool,
    /** 클라우드 설정이 없는 로컬 도구에만 오프라인 관리자 모드를 허용한다. */
    role: () => !window.FIREBASE_CONFIG ? 'admin' : (user && access === 'approved') ? (effAdmin() ? 'admin' : 'teacher') : 'none',
    renderGate,
  });
  RENDER.data = () => renderPanel($('dataCloud'));
  RENDER.admin = renderAdmin;

  /** 다른 모듈(activities.js)이 쓰는 클라우드 접근점. 상태가 바뀌면 'cloud-change' 이벤트 */
  window.Cloud = {
    get ready() { return !!fb && !!user && access === 'approved'; },
    get fb() { return fb; },
    get user() { return user; },
    get configured() { return !!window.FIREBASE_CONFIG && !fbFailed; },
    get profileName() { return profileName; },
    get email() { return myEmail(); },
    isAdmin: effAdmin,
    realAdmin: () => admin,            // 미리보기 중에도 실제 관리자인지
    listPlans: () => listPlans(),       // 작년 자료 불러오기 등에서 씀
    /** '저장' 단추: 기다리는 클라우드 저장을 바로 하고, 다른 화면의 직접 쓰기도 끝날 때까지 기다림. 결과: { cloud, error } */
    flush: async () => {
      let cloud = false, error = '';
      try {
        if (pushTimer) { clearTimeout(pushTimer); await push(); }
        cloud = !!cur;
        if (fb) await fb.F.waitForPendingWrites(fb.db);
      } catch (e) { error = e.message; }
      return { cloud, error };
    },
    get position() { return effPosition(); },          // 직위(개발자가 다른 권한으로 보면 그 직위)
    get developer() { return developer; },
    /** 일반 사용자(외부에 공개해도 되는 정보만 조회). 개발자가 '일반 사용자'로 볼 때도 */
    get isGeneral() { return isGeneral(); },
    get viewRole() { return developer && preview ? viewRole : ''; },
    get previewing() { return admin && preview; },
  };

  function setStatus(msg) { $('cloudState').textContent = msg; $('btnCloud').title = msg + ' · ' + $('saveState').textContent; }
  function hhmm() { return new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }); }
  function fmtTime(ts) { try { return ts ? ts.toDate().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; } catch (e) { return ''; } }
  const myEmail = () => (user && user.email ? user.email.toLowerCase() : '');
  const D = (...p) => fb.F.doc(fb.db, ...p);

  function refreshUi() {
    renderWho();
    $('navAdmin').hidden = !effAdmin();
    $('navDevelopment').hidden = $('navParticipation').hidden = !canOpenStaffMenus();
    $('homeAdmin').hidden = !effAdmin();
    // 운영자: '선생님 화면 보기' 단추 / 개발자: 권한 고르기
    $('btnPreview').hidden = !(admin && !developer && access === 'approved');
    $('btnPreview').textContent = preview ? '🛠 관리자 화면' : '👀 선생님 화면 보기';
    $('roleViewWrap').hidden = !(admin && developer && access === 'approved');
    $('roleView').innerHTML = VIEW_ROLES.map(([v, l]) => `<option value="${v}" ${v === (preview ? viewRole : (viewRole === 'operator' ? 'operator' : 'dev')) ? 'selected' : ''}>${l}</option>`).join('');
    const roleName = developer && isRolePreview() ? (VIEW_ROLES.find(r => r[0] === viewRole) || [, '선생님'])[1] : '선생님';
    $('previewRole').textContent = roleName;
    $('previewBar').hidden = !(admin && isRolePreview());
    document.body.classList.toggle('previewing', !!(admin && preview));
    document.body.classList.toggle('general-user', isGeneral());
    document.dispatchEvent(new Event('cloud-change'));
    applyRoleView();
    const pending = window.App.pendingTab;
    if (window.App.locked() && curTab !== 'home') showTab('home');
    else if (!window.App.locked() && pending) { window.App.pendingTab = null; showTab(pending); }
    else RENDER[curTab]();
    if (dlg.open) renderPanel($('cloudBody'));
  }

  /* ---------- 초기화 ---------- */
  async function init() {
    if (!window.FIREBASE_CONFIG) { refreshUi(); return; }
    setStatus('☁ 연결 중…');
    try {
      if (legacyHost()) { access = 'signedout'; setStatus('새 사이트에서 로그인해 주세요'); refreshUi(); return; }
      const [app, auth, fs] = await Promise.all([
        import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js'),
      ]);
      const a = app.initializeApp(window.FIREBASE_CONFIG);
      const browserAuth = auth.getAuth(a);
      await auth.setPersistence(browserAuth, auth.browserSessionPersistence);
      fb = { auth: browserAuth, db: fs.getFirestore(a), A: auth, F: fs };
      auth.onAuthStateChanged(fb.auth, onAuth);
    } catch (e) {
      console.warn(e);
      fbFailed = true; setStatus('☁ 인증 연결 실패');
      refreshUi();
    }
  }

  // 운영자: 대기 중인 등록 신청 수를 관리자 메뉴에 표시
  let unsubReq = null;
  function watchRequests() {
    if (unsubReq) { unsubReq(); unsubReq = null; }
    const set = n => { $('navAdmin').innerHTML = `관리자${n ? ` <span class="nav-count" title="승인 대기 ${n}명">${n}</span>` : ''}`; };
    set(0);
    if (!admin || access !== 'approved') return;
    unsubReq = fb.F.onSnapshot(fb.F.collection(fb.db, 'requests'), s => { set(s.size); if (curTab === 'admin' && s.docChanges().some(c => c.type === 'added') && !document.querySelector('#adminBody :focus')) renderAdmin(); }, () => set(0));
  }

  const IDLE_LIMIT = 10 * 60 * 1000;
  const SESSION_LIMIT = 8 * 60 * 60 * 1000;
  const SESSION_KEY = 'curriculum.authWindow';
  let authWindow = null, authTimer = null, authEnding = false;

  async function endAuthWindow(message) {
    if (!fb || !user || authEnding) return;
    authEnding = true;
    clearTimeout(authTimer);
    if (curTab !== 'home') App.pendingTab = curTab;
    try {
      await fb.A.signOut(fb.auth);
      setStatus(message);
    } catch {
      setStatus('☁ 로그아웃 실패 · 다시 시도해 주세요');
    } finally { authEnding = false; }
  }

  function checkAuthWindow(activity = false) {
    if (!authWindow || authEnding) return;
    const now = Date.now();
    const deadline = Math.min(authWindow.lastActive + IDLE_LIMIT, authWindow.started + SESSION_LIMIT);
    if (now >= deadline) {
      void endAuthWindow('☁ 세션 종료 · 다시 로그인해 주세요');
      return;
    }
    if (activity && now - authWindow.lastActive >= 1000) {
      authWindow.lastActive = now;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(authWindow));
    }
    clearTimeout(authTimer);
    authTimer = setTimeout(checkAuthWindow, Math.min(authWindow.lastActive + IDLE_LIMIT, authWindow.started + SESSION_LIMIT) - now);
  }

  for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
    document.addEventListener(event, () => checkAuthWindow(!document.hidden), { passive: true });
  }
  document.addEventListener('visibilitychange', () => checkAuthWindow());

  async function onAuth(u) {
    clearTimeout(authTimer);
    authWindow = null;
    lockSchool();
    user = u; admin = false;
    if (!u && unsubReq) { unsubReq(); unsubReq = null; }
    if (!u) {
      sessionStorage.removeItem(SESSION_KEY);
      closePlan(); access = 'signedout'; setStatus('☁ 로그인 필요'); refreshUi(); return;
    }
    access = 'unknown';
    try {
      const token = await u.getIdTokenResult();
      if (user !== u) return;
      if (token.signInProvider !== 'password') {
        await endAuthWindow('☁ 이메일과 비밀번호로 다시 로그인해 주세요');
        return;
      }
      const authStarted = Date.parse(token.authTime);
      if (!Number.isFinite(authStarted)) throw new Error('Missing authentication time');
      const now = Date.now();
      let previous;
      try { previous = JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { previous = null; }
      authWindow = previous?.uid === u.uid && Number.isFinite(previous.started) && Number.isFinite(previous.lastActive)
        ? { uid: u.uid, started: Math.min(previous.started, authStarted), lastActive: previous.lastActive }
        : { uid: u.uid, started: authStarted, lastActive: now };
      if (now >= authWindow.started + SESSION_LIMIT || now >= authWindow.lastActive + IDLE_LIMIT) {
        await endAuthWindow('☁ 세션 종료 · 다시 로그인해 주세요');
        return;
      }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(authWindow));
      checkAuthWindow();
    } catch {
      if (user === u) await endAuthWindow('☁ 인증 상태를 확인하지 못했습니다. 다시 로그인해 주세요');
      return;
    }
    if (!u.emailVerified) { access = 'verify'; setStatus('☁ 이메일 인증 필요'); refreshUi(); return; }
    await checkAccess();
    if (user !== u || authEnding) return;
    if (access === 'approved') {
      setStatus('☁ 로그인됨');
      if (admin) {
        const last = localStorage.getItem(LAST_PLAN_KEY);
        if (last && !cur) { try { await openPlan(last); } catch (e) { localStorage.removeItem(LAST_PLAN_KEY); } }
      }
    } else setStatus(access === 'pending' ? '☁ 승인 대기 중' : '☁ 승인 필요');
    refreshUi();
    watchRequests();
  }

  async function checkAccess() {
    const F = fb.F, e = myEmail();
    const safe = p => p.catch(() => null);
    const [a, al, rq] = await Promise.all([
      safe(F.getDoc(D('admins', e))), safe(F.getDoc(D('allowed', e))), safe(F.getDoc(D('requests', e))),
    ]);
    const isAdm = !!(a && a.exists()), isAllowed = !!(al && al.exists()), isReq = !!(rq && rq.exists());
    admin = isAdm;
    // 가입(승인 요청) 때 등록한 이름. 기록자 이름으로 쓰임
    profileName = isAllowed ? (al.data().name || '') : isReq ? (rq.data().name || '') : '';
    myReq = isReq ? rq.data() : null;
    const ad = isAllowed ? al.data() : {};
    position = { posType: ad.posType || '', posCls: ad.posCls || '', posSubj: ad.posSubj || '', head: ad.head || '' };
    userType = !isAdm && ad.userType === 'general' ? 'general' : 'staff';
    developer = false;
    if (isAdm) { const r = await safe(F.getDoc(D('config', 'roles'))); developer = !!(r && r.exists() && (r.data().developers || []).includes(e)); }
    access = isAdm || isAllowed ? 'approved' : isReq ? 'pending' : 'none';
  }

  /** 내 표시 이름 저장 (본인은 이름만 고칠 수 있음, 관리자는 허용 문서가 없으면 새로 만듦) */
  async function saveMyName(name) {
    name = String(name || '').trim().slice(0, 30);
    if (!name) { alert('이름을 입력하세요.'); return false; }
    const F = fb.F;
    await F.setDoc(D('allowed', myEmail()), admin ? { email: myEmail(), name, addedBy: myEmail(), addedAt: F.serverTimestamp() } : { name }, { merge: true });
    profileName = name;
    refreshUi();
    return true;
  }

  /* ---------- 저장 ---------- */
  window.App.onSave = () => {
    if (!cur || !fb) return;
    setStatus('☁ 저장 대기…');
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, 1200);
  };

  async function push() {
    pushTimer = null;
    if (!cur) return;
    const s = window.App.getState();
    if (window.Haksa?.operatingYear && Number(cur.meta.year) !== Number(s.school.year)) {
      setStatus('☁ 다른 학년도 문서에는 저장되지 않았습니다. 이 PC에 보관했습니다.');
      return;
    }
    const json = JSON.stringify(s);
    if (json === lastPushed) { setStatus(`☁ 저장됨 ${hhmm()}`); return; }
    try {
      setStatus('☁ 저장 중…');
      await fb.F.updateDoc(D('plans', cur.id), {
        stateJson: json, title: s.school.name || '이름 없는 교육과정', year: s.school.year,
        updatedAt: fb.F.serverTimestamp(), updatedBy: myEmail(), session: SID,
      });
      lastPushed = json;
      setStatus(`☁ 저장됨 ${hhmm()}`);
    } catch (e) {
      console.warn(e);
      setStatus('☁ 저장 실패(권한·네트워크 확인)');
    }
  }

  App.flushPlanForYearChange = async () => {
    if (!pushTimer) return;
    clearTimeout(pushTimer);
    await push();
  };
  App.onOperatingYearChange = () => {
    if (cur && Number(cur.meta.year) !== App.getState().school.year) {
      closePlan();
      localStorage.removeItem(LAST_PLAN_KEY);
    }
  };

  /* ---------- 문서 열기/닫기 ---------- */
  async function openPlan(id) {
    const F = fb.F;
    closePlan();
    const ref = D('plans', id);
    const snap = await F.getDoc(ref);
    if (!snap.exists()) throw new Error('문서가 없습니다.');
    cur = { id, meta: snap.data(), unsub: null };
    lastPushed = snap.data().stateJson;
    window.App.setState(JSON.parse(snap.data().stateJson));
    localStorage.setItem(LAST_PLAN_KEY, id);
    setStatus(`☁ ${snap.data().title}`);
    cur.unsub = F.onSnapshot(ref, d => {
      if (!d.exists()) { alert('이 교육과정 문서가 삭제되었습니다. 이 PC 저장 모드로 전환합니다.'); closePlan(); localStorage.removeItem(LAST_PLAN_KEY); return; }
      if (d.metadata.hasPendingWrites) return;
      const data = d.data();
      cur.meta = data;
      if (data.stateJson === lastPushed || pushTimer) return; // 내 변경이 저장 대기 중이면 내 내용 우선
      lastPushed = data.stateJson;
      window.App.setState(JSON.parse(data.stateJson));
      setStatus(`☁ ${data.updatedBy || '다른 사용자'} 수정 반영 ${hhmm()}`);
    }, err => { console.warn(err); setStatus('☁ 동기화 끊김'); });
  }

  function closePlan() {
    if (cur && cur.unsub) cur.unsub();
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
    cur = null; lastPushed = null;
  }

  /* ---------- 문서 목록·생성·공유·삭제 ---------- */
  async function listPlans() {
    const F = fb.F, col = F.collection(fb.db, 'plans');
    const [own, shared] = await Promise.all([
      F.getDocs(F.query(col, F.where('ownerUid', '==', user.uid))),
      F.getDocs(F.query(col, F.where('editors', 'array-contains', user.email))).catch(e => { console.warn('공유 문서 조회 실패', e); return { docs: [] }; }),
    ]);
    const map = new Map();
    [...own.docs, ...shared.docs].forEach(d => map.set(d.id, { id: d.id, ...d.data() }));
    return [...map.values()].sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
  }

  async function createPlan() {
    const F = fb.F, s = window.App.getState();
    const ref = await F.addDoc(F.collection(fb.db, 'plans'), {
      ownerUid: user.uid, ownerEmail: myEmail(), editors: [],
      title: s.school.name || '이름 없는 교육과정', year: s.school.year,
      stateJson: JSON.stringify(s), createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(),
      updatedBy: myEmail(), session: SID,
    });
    await openPlan(ref.id);
  }

  async function sharePlan(p) {
    const v = prompt('함께 편집할 사람의 구글 이메일을 쉼표로 구분해 입력하세요.\n(관리자 승인을 받은 사람만 실제로 열 수 있습니다. 빈칸이면 공유 해제)', (p.editors || []).join(', '));
    if (v === null) return;
    const list = [...new Set(v.split(/[,\s;]+/).map(x => x.trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
    await fb.F.updateDoc(D('plans', p.id), { editors: list });
  }

  async function deletePlan(p) {
    if (!confirm(`"${p.title}" (${p.year}학년도) 문서를 클라우드에서 영구 삭제합니다. 공동 편집자도 더 이상 열 수 없고 되돌릴 수 없습니다. 삭제할까요?`)) return false;
    if (cur && cur.id === p.id) { closePlan(); localStorage.removeItem(LAST_PLAN_KEY); }
    await fb.F.deleteDoc(D('plans', p.id));
    return true;
  }

  const MIN_PASSWORD = 15;
  const LOGIN_EMAIL_KEY = 'curriculum.rememberedEmail';
  const APPLICATION_KEY = 'curriculum.registration';
  const LOGIN_LIMIT_KEY = 'curriculum.loginAttempts';
  const MAIL_LIMIT_KEY = 'curriculum.mailRetryAt';
  const LOGIN_LIMIT = 5;
  const LOCK_DURATION = 10 * 60 * 1000;
  const MAIL_DELAY = 60 * 1000;
  let authPage = 'login', authMessage = '', authBusy = false, authEmailInput = '';

  const legacyHost = () => location.hostname.endsWith('.github.io');
  const authEmail = value => String(value || '').trim().toLowerCase();
  const mailSettings = () => ({ url: new URL('./', location.href).href });
  const applicationDraft = () => {
    try { return JSON.parse(sessionStorage.getItem(APPLICATION_KEY)); } catch { return null; }
  };

  function loginAttempt(email, storage = localStorage, now = Date.now(), failed = false) {
    let stored;
    try { stored = JSON.parse(storage.getItem(LOGIN_LIMIT_KEY)); } catch { stored = null; }
    let state = stored && Object.hasOwn(stored, email) ? stored[email] : null;
    if (!state || state.expires <= now) state = { count: 0, expires: 0 };
    if (failed && state.count < LOGIN_LIMIT) {
      state = { count: state.count + 1, expires: now + LOCK_DURATION };
      const active = Object.entries(stored || {}).filter(([, value]) => value?.expires > now);
      storage.setItem(LOGIN_LIMIT_KEY, JSON.stringify(Object.fromEntries([...active.slice(-24), [email, state]])));
    }
    return { remaining: LOGIN_LIMIT - state.count, seconds: state.count >= LOGIN_LIMIT ? Math.ceil((state.expires - now) / 1000) : 0 };
  }

  function clearLoginAttempts(email) {
    try {
      const stored = JSON.parse(localStorage.getItem(LOGIN_LIMIT_KEY));
      if (stored && Object.hasOwn(stored, email)) { delete stored[email]; localStorage.setItem(LOGIN_LIMIT_KEY, JSON.stringify(stored)); }
    } catch {}
  }

  async function login(form) {
    const email = authEmail(form.elements.suEmail.value);
    const status = loginAttempt(email);
    if (status.seconds) throw new Error('입력이 제한되었습니다. ' + status.seconds + '초 후 다시 시도해 주세요.');
    try {
      await fb.A.signInWithEmailAndPassword(fb.auth, email, form.elements.suPassword.value);
      clearLoginAttempts(email);
      if (form.elements.suRemember.checked) localStorage.setItem(LOGIN_EMAIL_KEY, email);
      else localStorage.removeItem(LOGIN_EMAIL_KEY);
    } catch (error) {
      if (['auth/wrong-password', 'auth/user-not-found', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(error.code)) {
        const next = loginAttempt(email, localStorage, Date.now(), true);
        throw new Error(next.seconds ? '5회 실패하여 10분간 입력이 제한되었습니다.' : '이메일 또는 비밀번호를 확인해 주세요. 남은 횟수: ' + next.remaining + '회');
      }
      throw error;
    } finally { form.elements.suPassword.value = ''; }
  }

  function getMailWait() {
    return Math.max(0, Math.ceil((Number(localStorage.getItem(MAIL_LIMIT_KEY)) - Date.now()) / 1000));
  }

  async function sendAuthMail(send) {
    const wait = getMailWait();
    if (wait) throw new Error(wait + '초 후 이메일을 다시 요청할 수 있습니다.');
    localStorage.setItem(MAIL_LIMIT_KEY, String(Date.now() + MAIL_DELAY));
    fb.auth.languageCode = 'ko';
    await send();
  }

  async function register(form) {
    const data = readSignup(form);
    const email = authEmail(form.elements.suEmail.value);
    const password = form.elements.suPassword.value;
    if (!data.name || !KINDS.some(([kind]) => kind === data.kind)
        || Array.from(password).length < MIN_PASSWORD || password !== form.elements.suConfirm.value) {
      throw new Error('이름, 사용자 유형, 비밀번호 설정 조건을 확인해 주세요.');
    }
    if (getMailWait()) throw new Error(getMailWait() + '초 후 다시 시도해 주세요.');
    sessionStorage.setItem(APPLICATION_KEY, JSON.stringify({ email, ...data }));
    let credential;
    try { credential = await fb.A.createUserWithEmailAndPassword(fb.auth, email, password); }
    catch (error) { sessionStorage.removeItem(APPLICATION_KEY); throw error; }
    finally { form.elements.suPassword.value = form.elements.suConfirm.value = ''; }
    try {
      await sendAuthMail(() => fb.A.sendEmailVerification(credential.user, mailSettings()));
      authMessage = '인증 메일을 보냈습니다. 이메일의 링크를 열어 주세요.';
    } catch (error) {
      authMessage = authError(error) + ' 인증 메일을 다시 요청할 수 있습니다.';
    }
    refreshUi();
  }

  function passwordField(name, label, autocomplete) {
    return `<label class="su-field"><span>${label}</span><input name="${name}" type="password" autocomplete="${autocomplete}" maxlength="256" required></label>`;
  }

  function togglePasswords(form, control) {
    form.querySelectorAll('input[data-password], input[type="password"], input[name="suPassword"], input[name="suConfirm"], input[name="suCurrent"]')
      .forEach(input => { input.type = control.checked ? 'text' : 'password'; });
  }

  function askCurrentPassword(changePassword = false) {
    const box = document.createElement('dialog');
    box.className = 'dlg';
    box.innerHTML = `<form class="signup-card"><div class="su-head"><h2>${changePassword ? '비밀번호 변경' : '운영자 비밀번호 확인'}</h2></div>
      ${passwordField('suCurrent', '현재 비밀번호', 'current-password')}
      ${changePassword ? passwordField('suPassword', '새 비밀번호', 'new-password') + passwordField('suConfirm', '새 비밀번호 재확인', 'new-password') : ''}
      <label><input type="checkbox" data-show-password> 비밀번호 표시</label>
      <p class="hint" aria-live="polite" data-password-hint></p>
      <div class="su-foot"><button class="btn small" type="button" data-close-password>취소</button><button class="btn small primary">확인</button></div></form>`;
    document.body.append(box);
    const form = box.querySelector('form');
    return new Promise(resolve => {
      let result = null;
      box.addEventListener('close', () => { form.reset(); box.remove(); resolve(result); }, { once: true });
      form.addEventListener('change', event => {
        if (event.target.matches('[data-show-password]')) togglePasswords(form, event.target);
      });
      form.addEventListener('input', () => { if (changePassword) showPasswordRequirements(form); });
      form.querySelector('[data-close-password]').onclick = () => box.close();
      form.onsubmit = event => {
        event.preventDefault();
        if (changePassword && !showPasswordRequirements(form)) return;
        result = { current: form.elements.suCurrent.value, next: form.elements.suPassword?.value };
        box.close();
      };
      box.showModal();
      form.elements.suCurrent.focus();
    });
  }

  function showPasswordRequirements(form) {
    const value = form.elements.suPassword?.value || '';
    const confirmation = form.elements.suConfirm?.value || '';
    const enough = Array.from(value).length >= MIN_PASSWORD;
    const matches = !!confirmation && confirmation === value;
    form.querySelector('[data-password-hint]').textContent =
      (enough ? '15자 이상 충족' : '비밀번호는 15자 이상이어야 합니다.') + ' · ' +
      (matches ? '비밀번호 일치' : confirmation ? '비밀번호 불일치' : '비밀번호를 다시 입력해 주세요.');
    return enough && matches;
  }

  async function reauthenticatePassword(account, value) {
    await fb.A.reauthenticateWithCredential(account, fb.A.EmailAuthProvider.credential(account.email, value));
  }

  async function changeOwnPassword() {
    const account = user;
    const values = await askCurrentPassword(true);
    if (!values || !account || account !== user) return;
    await reauthenticatePassword(account, values.current);
    await fb.A.updatePassword(account, values.next);
    authMessage = '비밀번호를 변경했습니다. 새 비밀번호로 다시 로그인해 주세요.';
    await endAuthWindow('☁ 비밀번호 변경 · 다시 로그인해 주세요');
  }
  function lockSchool() {
    clearTimeout(schoolEditTimer);
    schoolEditUntil = 0;
  }

  async function unlockSchool() {
    if (!fb || !effAdmin() || !user) throw new Error('운영자 계정으로 로그인해 주세요.');
    const currentUser = user;
    const values = await askCurrentPassword();
    if (!values || currentUser !== user) return;
    await reauthenticatePassword(currentUser, values.current);
    const token = await currentUser.getIdTokenResult(true);
    if (user?.uid !== currentUser.uid || !effAdmin()) throw new Error('로그인 상태가 바뀌었습니다.');
    schoolEditUntil = Date.parse(token.authTime) + 10 * 60 * 1000;
    if (!(schoolEditUntil > Date.now())) { lockSchool(); throw new Error('최근 계정 확인을 완료하지 못했습니다.'); }
    clearTimeout(schoolEditTimer);
    schoolEditTimer = setTimeout(() => { lockSchool(); if (curTab === 'school') renderInfo(); }, schoolEditUntil - Date.now());
  }
  async function logout() {
    closePlan(); localStorage.removeItem(LAST_PLAN_KEY);
    await fb.A.signOut(fb.auth);
  }

  /* =========================================================
   * 가입(등록 신청): 구글 로그인 → 이름·구분 → 운영자 승인(학급·직위는 운영자가 정함)
   *  requests/{email} { email, name, kind('staff' 교내 교직원 | 'other' 일반 사용자), role, requestedAt }
   * ========================================================= */
  const KINDS = [['staff', '교내 교직원'], ['other', '일반 사용자']];
  const OLD_KINDS = { homeroom: '담임교사', subject: '교과전담교사', special: '비교과 교사' };
  const kindName = k => (KINDS.find(x => x[0] === k) || [, OLD_KINDS[k] || ''])[1];
  let myReq = null;               // 내 신청 내용 (승인 대기 화면에 보여 줌)
  let gateEdit = false;           // 승인 대기 중 '정보 수정'
  let previewStep = 'form';       // 개발자 미리보기: 'form' | 'pending'
  const isApplicantPreview = () => developer && preview && viewRole === 'applicant';

  function readSignup(el) {
    const name = ((el.querySelector('[name="suName"]') || {}).value || '').trim().slice(0, 30);
    const kind = (el.querySelector('[name="suKind"]:checked') || {}).value || '';
    return { name, kind, role: kindName(kind) };
  }
  async function requestAccess(el) {
    const d = readSignup(el);
    if (!d.name) { el.querySelector('[name="suName"]').focus(); return; }
    if (!d.kind) return;
    if (isApplicantPreview()) { myReq = { email: myEmail(), ...d }; previewStep = 'pending'; refreshUi(); return; }   // 미리보기: 보내지 않음
    const data = { email: myEmail(), ...d, requestedAt: fb.F.serverTimestamp() };
    if (access === 'pending') await fb.F.deleteDoc(D('requests', myEmail())).catch(() => {});   // 고쳐서 다시 신청
    await fb.F.setDoc(D('requests', myEmail()), data);
    profileName = d.name; myReq = { ...data, requestedAt: null }; gateEdit = false;
    sessionStorage.removeItem(APPLICATION_KEY);
    access = 'pending'; setStatus('☁ 승인 대기 중'); refreshUi();
  }
  async function cancelRequest() {
    if (!confirm('등록 신청을 취소할까요?')) return;
    await fb.F.deleteDoc(D('requests', myEmail()));
    myReq = null; profileName = ''; access = 'none'; setStatus('☁ 승인 필요'); refreshUi();
  }

  /** 가입 흐름: 로그인 → 정보 입력 → 승인. at = 지금 단계(0~2), wait = 승인 검토 중 */
  function flow(at, wait) {
    const steps = [['로그인', '이메일'], ['정보 입력', '이름 · 구분'], ['승인', '운영자']];
    const st = i => i < at ? 'done' : i === at ? (wait ? 'wait' : 'now') : 'next';
    const tag = { done: '완료', now: '지금', wait: '검토 중' };
    return `<ol class="su-flow" style="--p:${at / 2}">${steps.map(([t, s], i) => `<li class="${st(i)}">
      <i>${st(i) === 'done' ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>' : i + 1}</i>
      <b>${t}</b><small>${tag[st(i)] || s}</small></li>`).join('')}</ol>`;
  }
  const demoTag = demo => demo ? '<span class="su-demo">미리보기</span>' : '';
  function kindChoices(p) {
    return `<div class="su-field"><span>구분</span><div class="su-kinds" role="radiogroup">${KINDS.map(([k, n]) =>
        `<label class="su-kind"><input type="radio" name="suKind" value="${k}" ${p.kind === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>`;
  }

  function signupForm(prev, demo, create = false) {
    const p = prev || {}, ok = p.name && KINDS.some(([k]) => k === p.kind);
    return `<form class="signup-card" data-auth-form="${create ? 'register' : 'request'}">${demoTag(demo)}${flow(create ? 0 : 1)}
      <div class="su-head"><h2>${create ? '회원가입' : '선생님 등록'}</h2><span class="su-mail">${create ? '' : esc(myEmail())}</span></div>
      ${create ? emailField() : ''}
      <label class="su-field"><span>이름</span><input name="suName" type="text" maxlength="30" placeholder="실명" value="${esc(p.name || '')}" autocomplete="name" required></label>
      ${kindChoices(p)}
      ${create ? passwordField('suPassword','비밀번호','new-password') + passwordField('suConfirm','비밀번호 재확인','new-password')
        + '<label><input type="checkbox" data-show-password> 비밀번호 표시</label><p class="hint" data-password-hint aria-live="polite">비밀번호 15자 이상</p>' : ''}
      <p class="hint" data-auth-status role="status"></p>
      <button type="submit" class="su-submit" ${ok ? '' : 'disabled'}>${create ? '인증 메일 보내기' : gateEdit ? '수정해서 다시 신청' : '등록 신청'}</button>
      <div class="su-foot">${gateEdit ? '<button type="button" class="su-link" data-act="editCancel">취소</button>' : ''}${demo ? '' : create
        ? '<button type="button" class="su-link" data-act="loginPage">로그인</button>'
        : '<button type="button" class="su-link" data-act="logout">다른 계정으로 로그인</button>'}</div></form>`;
  }

  function emailField() {
    return `<label class="su-field"><span>이메일</span><input name="suEmail" type="email" value="${esc(authEmailInput || localStorage.getItem(LOGIN_EMAIL_KEY) || '')}" autocomplete="username" maxlength="254" required></label>`;
  }

  function passwordLoginForm() {
    const reset = authPage === 'reset';
    return `<form class="signup-card" data-auth-form="${reset ? 'reset' : 'login'}">
      <div class="su-head center"><h2>${reset ? '비밀번호 찾기 · 기존 계정 전환' : '로그인'}</h2></div>${emailField()}
      ${reset ? '<p class="hint">기존 가입 이메일로 링크를 요청하세요. 계정 전환도 이 링크에서 진행합니다.</p>'
        : passwordField('suPassword','비밀번호','current-password')
          + '<label><input type="checkbox" data-show-password> 비밀번호 표시</label> <label><input type="checkbox" name="suRemember"'
          + (localStorage.getItem(LOGIN_EMAIL_KEY) ? ' checked' : '') + '> 이메일 기억하기</label><p class="hint">공용 PC에서는 브라우저에 비밀번호를 저장하지 마세요.</p>'}
      <p class="hint" data-auth-status role="status">${esc(authMessage)}</p>
      ${reset ? '' : '<p class="hint" data-login-countdown></p>'}
      <button type="submit" class="su-submit">${reset ? '재설정 메일 보내기' : '로그인'}</button>
      <div class="su-foot">${reset ? '<button type="button" class="su-link" data-act="loginPage">로그인</button>'
        : '<button type="button" class="su-link" data-act="resetPage">비밀번호 찾기 · 기존 계정 전환</button> <button type="button" class="su-link" data-act="registerPage">회원가입</button>'}</div></form>`;
  }

  function pendingCard(r, demo) {
    r = r || {};
    return `<div class="signup-card">${demoTag(demo)}${flow(2, true)}
      <div class="su-head"><h2>승인 대기 중</h2><span class="su-mail">${esc(myEmail())}</span></div>
      <dl class="su-sum"><div><dt>이름</dt><dd>${esc(r.name || profileName || '')}</dd></div><div><dt>구분</dt><dd>${esc(kindName(r.kind) || r.role || '-')}</dd></div></dl>
      ${demo ? '<button class="su-submit ghost" data-act="demoBack">입력 화면 보기</button>'
        : `<button class="su-submit" data-act="recheck">승인 확인</button>
           <div class="su-foot"><button class="su-link" data-act="edit">정보 수정</button><button class="su-link" data-act="cancelReq">신청 취소</button><button class="su-link" data-act="logout">로그아웃</button></div>`}</div>`;
  }

  /* =========================================================
   * HOME 의 로그인·가입 안내
   * ========================================================= */
  function renderGate(el) {
    if (!window.FIREBASE_CONFIG) { el.innerHTML = ''; return; }
    if (legacyHost()) {
      el.innerHTML = '<div class="gate">새 로그인 주소는 <a href="https://school-curriculum-478ba.web.app/">용원초등학교 교육과정</a>에서 확인할 수 있습니다.</div>';
      return;
    }
    if (fbFailed) { el.innerHTML = `<div class="gate warn">인증 서버에 연결하지 못했습니다. 연결 상태를 확인한 뒤 새로고침해 주세요.</div>`; return; }
    if (!fb || access === 'unknown') { el.innerHTML = `<div class="gate">연결 중…</div>`; return; }
    if (isApplicantPreview()) {
      el.innerHTML = previewStep === 'pending' ? pendingCard(myReq || { name: '홍길동', kind: 'staff' }, true) : signupForm(myReq, true);
    } else if (access === 'signedout') {
      el.innerHTML = authPage === 'register' ? signupForm(null, false, true) : passwordLoginForm();
    } else if (access === 'verify') {
      el.innerHTML = `<div class="signup-card"><div class="su-head"><h2>이메일 인증</h2><span class="su-mail">${esc(myEmail())}</span></div>
        <p class="hint">${esc(authMessage || '이메일에서 인증 링크를 연 뒤 인증을 확인해 주세요.')}</p>
        <button class="su-submit" data-act="verified">인증 확인</button>
        <div class="su-foot"><button class="su-link" data-act="resend">인증 메일 재발송</button><button class="su-link" data-act="logout">로그아웃</button></div></div>`;
    } else if (access === 'none' || (access === 'pending' && gateEdit)) {
      const draft = applicationDraft();
      el.innerHTML = signupForm(gateEdit ? myReq : draft?.email === myEmail() ? draft : null, false);
    } else if (access === 'pending') {
      el.innerHTML = pendingCard(myReq, false);
    } else {
      el.innerHTML = `<div class="gate ok">✅ <b>${esc(profileName || myEmail())}</b> 선생님 ${admin ? '(관리자)' : ''}
        ${!profileName ? `<p class="neg">등록된 이름이 없습니다. ${admin ? '관리자 메뉴에서 내 이름을 등록하세요.' : '관리자에게 이름 등록을 요청하세요.'}</p>` : ''}
        <p>${cur ? `열린 문서: <b>${esc(cur.meta.title)}</b>` : '열린 클라우드 문서가 없습니다. <a href="#data">자료 관리</a>에서 문서를 만들거나 여세요.'}</p></div>`;
    }
    el.onclick = gateAction;
    const loginForm = el.querySelector('form[data-auth-form="login"]');
    const syncLoginLimit = () => {
      if (!loginForm?.isConnected) return false;
      const limit = loginAttempt(authEmail(loginForm.elements.suEmail.value));
      const countdown = loginForm.querySelector('[data-login-countdown]');
      countdown.textContent = limit.seconds ? '다시 입력할 수 있기까지 ' + limit.seconds + '초' : '';
      loginForm.elements.suPassword.disabled = !!limit.seconds;
      loginForm.querySelector('[type="submit"]').disabled = authBusy || !!limit.seconds;
      return true;
    };
    if (loginForm) {
      syncLoginLimit();
      const timer = setInterval(() => { if (!syncLoginLimit()) clearInterval(timer); }, 1000);
    }
    el.oninput = el.onchange = event => {
      const form = el.querySelector('form[data-auth-form]');
      if (!form) return;
      if (event.target.name === 'suEmail') { authEmailInput = event.target.value; syncLoginLimit(); }
      if (event.target.matches('[data-show-password]')) togglePasswords(form, event.target);
      if (form.dataset.authForm === 'register' || form.dataset.authForm === 'request') {
        const data = readSignup(form);
        const validPassword = form.dataset.authForm !== 'register' || showPasswordRequirements(form);
        form.querySelector('[type="submit"]').disabled = !(data.name && data.kind && validPassword);
      }
    };
    el.onsubmit = async event => {
      event.preventDefault();
      const form = event.target;
      if (authBusy || legacyHost() || !form.matches('[data-auth-form]')) return;
      const status = form.querySelector('[data-auth-status]');
      const button = form.querySelector('[type="submit"]');
      authBusy = button.disabled = true;
      try {
        switch (form.dataset.authForm) {
          case 'login': await login(form); break;
          case 'register': await register(form); break;
          case 'request': await requestAccess(form); break;
          case 'reset': {
            const email = authEmail(form.elements.suEmail.value);
            try { await sendAuthMail(() => fb.A.sendPasswordResetEmail(fb.auth, email, mailSettings())); }
            catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
            status.textContent = '등록된 이메일이면 재설정 링크가 발송됩니다. 로그인 후 이메일 인증이 필요한 경우 안내에 따라 진행해 주세요.';
            break;
          }
        }
      } catch (error) { status.textContent = authError(error); }
      finally { authBusy = button.disabled = false; syncLoginLimit(); }
    };
  }

  function authError(error) {
    switch (error.code) {
      case 'auth/email-already-in-use': return '이미 등록된 이메일입니다. 로그인 또는 비밀번호 찾기를 이용해 주세요.';
      case 'auth/too-many-requests': return '요청이 많아 잠시 제한되었습니다. 나중에 다시 시도해 주세요.';
      case 'auth/network-request-failed': return '네트워크 연결을 확인해 주세요.';
      case 'auth/weak-password': return '비밀번호 조건을 확인해 주세요.';
      case 'auth/operation-not-allowed': return '이메일 로그인이 아직 활성화되지 않았습니다.';
      default: return error.code ? '인증 요청에 실패했습니다. 잠시 후 다시 시도해 주세요.' : error.message;
    }
  }

  async function gateAction(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const card = b.closest('.signup-card') || b.closest('.gate');
    try {
      switch (b.dataset.act) {
        case 'loginPage': case 'registerPage': case 'resetPage':
          authPage = b.dataset.act.replace('Page', ''); authMessage = ''; renderGate(card.parentElement); break;
        case 'verified':
          await fb.A.reload(user);
          await user.getIdToken(true);
          await onAuth(user);
          break;
        case 'resend':
          await sendAuthMail(() => fb.A.sendEmailVerification(user, mailSettings()));
          authMessage = '인증 메일을 다시 보냈습니다.'; refreshUi(); break;
        case 'logout': await logout(); break;
        case 'request': await requestAccess(card); break;
        case 'edit': gateEdit = true; refreshUi(); break;
        case 'editCancel': gateEdit = false; refreshUi(); break;
        case 'cancelReq': await cancelRequest(); break;
        case 'demoBack': previewStep = 'form'; refreshUi(); break;
        case 'recheck': await checkAccess(); if (access === 'approved') await onAuth(user); else { alert('아직 승인되지 않았습니다.'); refreshUi(); } break;
      }
    } catch (err) { alert('실패: ' + err.message); }
  }

  /* =========================================================
   * 클라우드 문서 패널 (자료 관리 화면 + ☁ 대화상자)
   * ========================================================= */
  async function renderPanel(body) {
    if (!body) return;
    if (!window.FIREBASE_CONFIG) {
      body.innerHTML = `<p>클라우드가 설정되지 않았습니다. 지금은 <b>이 PC(브라우저)</b>에만 저장됩니다.</p>
        <p class="hint"><code>cloud-config.js</code>에 Firebase 설정을 넣으면 이메일과 비밀번호로 어디서나 같은 자료를 쓸 수 있습니다. (클라우드_설정_안내.md 참고)</p>`;
      return;
    }
    if (fbFailed) { body.innerHTML = `<p>클라우드 서버에 연결하지 못했습니다. 인터넷 연결 또는 학교 방화벽을 확인하세요.</p>`; return; }
    if (access !== 'approved') { renderGate(body); return; }
    if (!admin) {   // 선생님: 계정 정보만
      body.innerHTML = `<p><b>${esc(profileName || myEmail())}</b> 선생님 (${esc(myEmail())})</p>
        <p class="hint">사용자 유형: ${isGeneral() ? '일반 사용자' : '교내 교직원'}</p>
        <button class="btn small" data-c="password">비밀번호 변경</button>
        <button class="btn small" data-c="lock">화면 잠금</button> <button class="btn small" data-c="logout">로그아웃</button>`;
      body.onclick = async e => {
        const action = e.target.closest('[data-c]')?.dataset.c;
        if (action === 'password') { try { await changeOwnPassword(); } catch (error) { alert(authError(error)); } }
        if (action === 'lock') await endAuthWindow('☁ 화면 잠금 · 다시 로그인해 주세요');
        if (action === 'logout') { await logout(); if (dlg.open) dlg.close(); }
      };
      return;
    }

    body.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px">
        <span>${esc(profileName || myEmail())} (${esc(myEmail())}) ${admin ? '<span class="pill ok">관리자</span>' : ''} · ${cur ? `열린 문서: <b>${esc(cur.meta.title)}</b>` : '열린 문서 없음 (이 PC 저장 모드)'}</span>
        <span class="row"><button class="btn small" data-c="password">비밀번호 변경</button>${cur ? '<button class="btn small" data-c="local">문서 닫기</button>' : ''}<button class="btn small" data-c="lock">화면 잠금</button> <button class="btn small" data-c="logout">로그아웃</button></span>
      </div>
      <button class="btn primary small" data-c="new">+ 지금 화면의 내용으로 새 문서 만들기</button>
      <h3>내 교육과정 문서</h3><div class="plist hint">불러오는 중…</div>`;
    let plans = [];
    const listEl = body.querySelector('.plist');
    try {
      plans = await listPlans();
      listEl.classList.remove('hint');
      listEl.innerHTML = plans.length ? `<table class="tbl compact"><tr><th class="l">제목</th><th>학년도</th><th>소유자</th><th>공동 편집</th><th>최근 수정</th><th></th></tr>` +
        plans.map(p => {
          const mine = p.ownerUid === user.uid;
          return `<tr${cur && cur.id === p.id ? ' class="sub"' : ''}><td class="l">${esc(p.title)}${cur && cur.id === p.id ? ' <span class="pill ok">열림</span>' : ''}</td><td>${esc(p.year)}</td>
            <td>${mine ? '나' : esc(p.ownerEmail)}</td><td>${(p.editors || []).length}명</td>
            <td class="num">${fmtTime(p.updatedAt)}<br><span class="hint">${esc(p.updatedBy || '')}</span></td>
            <td><button class="btn small" data-c="open" data-id="${p.id}">열기</button>
              ${mine ? `<button class="btn small" data-c="share" data-id="${p.id}">공유</button><button class="btn small danger" data-c="del" data-id="${p.id}">삭제</button>` : ''}</td></tr>`;
        }).join('') + '</table>'
        : '아직 클라우드에 저장된 문서가 없습니다. 위 버튼으로 새 문서를 만드세요.';
    } catch (e) { listEl.textContent = '목록을 불러오지 못했습니다: ' + e.message; }

    body.onclick = async e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      const p = plans.find(x => x.id === b.dataset.id);
      try {
        switch (b.dataset.c) {
          case 'password': try { await changeOwnPassword(); } catch (error) { alert(authError(error)); } return;
          case 'lock': await endAuthWindow('☁ 화면 잠금 · 다시 로그인해 주세요'); return;
          case 'logout': await logout(); return;
          case 'local': closePlan(); localStorage.removeItem(LAST_PLAN_KEY); setStatus('☁ 로그인됨'); break;
          case 'new': await createPlan(); break;
          case 'open':
            if (!cur && !confirm('클라우드 문서를 열면 지금 화면의 내용이 그 문서 내용으로 바뀝니다. (필요하면 먼저 백업 저장) 계속할까요?')) return;
            await openPlan(p.id); if (dlg.open) dlg.close(); break;
          case 'share': await sharePlan(p); break;
          case 'del': if (!(await deletePlan(p))) return; break;
        }
        renderPanel(body);
      } catch (err) { alert('실패: ' + err.message); }
    };
  }

  /* =========================================================
   * 관리자: 승인 요청 처리, 허용 사용자 관리
   * ========================================================= */
  async function renderAdmin() {
    const el = $('adminBody');
    if (!admin) { el.innerHTML = '<div class="card">관리자만 볼 수 있습니다.</div>'; return; }
    el.innerHTML = `
      <div class="card adm-req-card"><h2>등록 신청 (승인 대기)</h2><div id="admReq" class="hint">불러오는 중…</div></div>
      <div class="card"><div class="card-head"><h2>허용된 사용자</h2></div>
        <div class="row" style="margin-bottom:10px">
          <input id="admEmail" type="email" placeholder="추가할 구글 이메일" style="width:260px">
          <input id="admMemo" type="text" placeholder="이름(실명)" style="width:160px">
          <button class="btn primary small" data-a="add">일반 사용자로 추가</button>
        </div>
        <p class="hint">운영자(연구부장)는 Firebase에서 지정한 관리자 계정입니다.</p>
        <div id="admAllowed" class="hint">불러오는 중…</div>
        <p class="hint">관리자 계정 추가·변경은 Firebase 콘솔의 <code>admins</code> 컬렉션에서 합니다.</p></div>
      <div class="card"><h2>내 계정</h2>
        <div class="row"><input id="admMyName" type="text" maxlength="30" value="${esc(profileName)}" placeholder="이름(실명)" style="width:160px">
        <button class="btn small primary" data-a="myname">저장</button>
        <span class="hint">관리자 계정의 사이트 표시 이름(일정 기록자 등)입니다.</span></div>
        <div class="row adm-dev"><span>이 계정의 구분: <b class="who-tag ${developer ? 'dev' : 'op'}">${developer ? '개발자' : '운영자(연구부장)'}</b></span>
          ${developer ? '<button class="btn small" data-a="dev">운영자로 바꾸기</button>' : ''}
          <span class="hint">운영자는 사이트 전체를 관리하고 등록 신청을 승인합니다. 개발자는 언제나 운영자 권한을 함께 가지며, 오른쪽 위 '권한 보기'로 모든 직위의 화면과 '가입 신청자(등록 화면)'을 골라 볼 수 있습니다.</span></div></div>`;
    const F = fb.F;
    const taken = {};   // 학급 → 지금 담임 { name, email }
    try {
      const [rq, al] = await Promise.all([F.getDocs(F.collection(fb.db, 'requests')), F.getDocs(F.collection(fb.db, 'allowed'))]);
      const reqs = rq.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.requestedAt?.seconds || 0) - (b.requestedAt?.seconds || 0));
      const allowed = al.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.id.localeCompare(b.id));
      const roles = [['affairs', '교무부장'], ['homeroom', '학급담임'], ['subject', '교과전담'], ['general', '일반 사용자']];
      const roleOf = a => a.userType === 'general' ? 'general' : a.head === '교무부장' ? 'affairs'
        : ['homeroom', 'subject'].includes(a.posType) ? a.posType : '';
      allowed.forEach(a => { if (a.posType === 'homeroom' && a.posCls) taken[a.posCls] = { name: a.name || a.id, email: a.id }; });
      const clsOpts = (cur, grade) => '<option value="">학급 선택</option>' + GRADES.slice().sort((x, y) => (String(y) === String(grade)) - (String(x) === String(grade)))
        .map(g => Array.from({ length: Number(state.school.classes[g]) || 0 }, (_, i) => `${g}-${i + 1}`)
        .map(k => `<option value="${k}" ${k === cur ? 'selected' : ''}>${k}반${taken[k] && k !== cur ? ` (담임: ${esc(taken[k].name)})` : ''}</option>`).join('')).join('');
      const SUBJ = ['영어', '과학', '체육', '음악', '미술', '실과', '도덕', '사회', '수학', '국어', '정보'];
      const subjOpts = cur => '<option value="">과목</option>' + SUBJ.map(s => `<option ${s === cur ? 'selected' : ''}>${s}</option>`).join('');
      const posCell = (a, grade, existing = false) => {
        const role = roleOf(a);
        if (existing && a.id === myEmail()) return `<span class="pill">${developer && !isRolePreview() ? '개발자' : '운영자(연구부장)'}</span>`;
        const options = !role ? `<option value="" ${existing ? '' : 'disabled'}>${existing ? '기존 교직원 권한 유지' : '권한 선택'}</option>` : '';
        return `<div class="adm-pos" data-e="${esc(a.id)}" ${existing ? `data-original-role="${role}" data-original-class="${esc(a.posCls || '')}" data-original-subject="${esc(a.posSubj || '')}"` : ''}>
          <select class="adm-access-role" aria-label="사용자 권한">${options}${roles.map(([value, label]) =>
            `<option value="${value}" ${value === role ? 'selected' : ''}>${label}</option>`).join('')}</select>
          <select class="adm-pc" aria-label="담당 학급">${clsOpts(a.posCls, grade)}</select>
          <select class="adm-ps" aria-label="담당 과목">${subjOpts(a.posSubj)}</select>
        </div>`;
      };
      // 등록 신청: 신청 내용을 보고 운영자가 이름·학급·직위를 정해 승인
      $('admReq').classList.remove('hint');
      $('admReq').innerHTML = reqs.length ? `<div class="adm-reqs">${reqs.map(r => {
        const pre = { id: r.id, userType: r.kind === 'other' ? 'general' : 'staff', posType: r.kind === 'homeroom' || r.kind === 'subject' ? r.kind : '', posCls: '', posSubj: SUBJ.includes(r.subj) ? r.subj : '', head: '' };
        return `<div class="adm-req">
          <div class="adm-req-info"><b>${esc(r.name)}</b> <span class="hint">${esc(r.id)}</span>
            <div class="adm-req-meta"><span class="pill">${esc(r.kind ? kindName(r.kind).split(' (')[0] : (r.role || '구분 없음'))}</span>
              ${r.grade ? `<span>${esc(r.grade)}학년 희망</span>` : ''}${r.subj ? `<span>${esc(r.subj)}</span>` : ''}<span class="hint">${fmtTime(r.requestedAt)} 신청</span></div>
            ${r.memo ? `<p class="adm-req-memo">“${esc(r.memo)}”</p>` : ''}</div>
          <div class="adm-req-set"><label>이름 <input class="adm-rname" data-e="${esc(r.id)}" value="${esc(r.name || '')}" maxlength="30"></label>${posCell(pre, r.grade)}</div>
          <div class="adm-req-btns"><button class="btn small primary" data-a="approve" data-e="${esc(r.id)}" data-r="${esc(r.role || '')}">승인</button>
            <button class="btn small danger" data-a="reject" data-e="${esc(r.id)}">거절</button></div></div>`; }).join('')}</div>
          `
        : '대기 중인 신청이 없습니다.';
      $('admAllowed').classList.remove('hint');
      $('admAllowed').innerHTML = allowed.length ? `<table class="tbl compact adm-users"><tr><th class="l">이메일</th><th>이름 (사이트 표시)</th><th>권한</th><th>담당(신청 때)</th><th>승인자</th><th>승인 시각</th><th></th></tr>` +
        allowed.map(a => `<tr><td class="l">${esc(a.id)}</td>
          <td><input class="adm-name" data-e="${esc(a.id)}" value="${esc(a.name || '')}" style="width:110px"></td>
          <td>${posCell(a, undefined, true)}<button class="btn small primary" data-a="rename" data-e="${esc(a.id)}">저장</button></td>
          <td>${esc(a.role || '')}</td>
          <td>${esc(a.addedBy || '')}</td><td class="num">${fmtTime(a.addedAt)}</td>
          <td><button class="btn small danger" data-a="revoke" data-e="${esc(a.id)}">승인 해제</button></td></tr>`).join('') + '</table>'
        : '아직 허용된 사용자가 없습니다. (관리자는 별도로 항상 허용)';
    } catch (e) { el.insertAdjacentHTML('afterbegin', `<div class="notice">불러오기 실패: ${esc(e.message)}</div>`); }

    const syncPos = box => {
      const role = box.querySelector('.adm-access-role').value;
      box.querySelector('.adm-pc').hidden = role !== 'homeroom';
      box.querySelector('.adm-ps').hidden = role !== 'subject';
    };
    el.querySelectorAll('.adm-pos').forEach(syncPos);
    el.onchange = e => { const box = e.target.closest('.adm-pos'); if (box) syncPos(box); };
    /** 직위 칸 읽기 + 확인(학급·과목 빠짐, 같은 반 담임 겹침) → 직위 또는 null */
    const readPos = email => {
      const box = el.querySelector(`.adm-pos[data-e="${CSS.escape(email)}"]`);
      if (!box && email === myEmail()) return {};
      const role = box.querySelector('.adm-access-role').value;
      if (!role) {
        if (el.querySelector(`.adm-name[data-e="${CSS.escape(email)}"]`)) return {};
        alert('권한을 선택하세요.');
        return null;
      }
      const posType = role === 'homeroom' || role === 'subject' ? role : '';
      const pos = { userType: role === 'general' ? 'general' : 'staff',
        posType, posCls: posType === 'homeroom' ? box.querySelector('.adm-pc').value : '',
        posSubj: posType === 'subject' ? box.querySelector('.adm-ps').value : '',
        head: role === 'affairs' ? '교무부장' : '' };
      if (box.dataset.originalRole === role
        && (role !== 'homeroom' || box.dataset.originalClass === pos.posCls)
        && (role !== 'subject' || box.dataset.originalSubject === pos.posSubj)) return {};
      if (pos.posType === 'homeroom' && !pos.posCls) { alert('담임 학급을 고르세요.'); return null; }
      if (pos.posType === 'subject' && !pos.posSubj) { alert('전담 과목을 고르세요.'); return null; }
      const t = pos.posCls && taken[pos.posCls];
      if (t && t.email !== email && !confirm(`${pos.posCls}반 담임은 지금 ${t.name} 선생님입니다. 이 선생님으로 바꿀까요?\n(${t.name} 선생님의 직위는 '직위 없음'이 됩니다)`)) return null;
      return pos;
    };
    const freeClass = async (pos, email) => {   // 같은 반을 맡던 선생님의 담임 직위를 풂
      const t = pos.posCls && taken[pos.posCls];
      if (t && t.email !== email) await F.setDoc(D('allowed', t.email), { posType: '', posCls: '' }, { merge: true });
    };
    el.onclick = async e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const email = (b.dataset.e || '').toLowerCase();
      try {
        if (b.dataset.a === 'approve') {
          const name = el.querySelector(`.adm-rname[data-e="${CSS.escape(email)}"]`).value.trim();
          if (!name) { alert('이름을 입력하세요.'); return; }
          const pos = readPos(email); if (!pos) return;
          await freeClass(pos, email);
          await F.setDoc(D('allowed', email), { email, name, role: b.dataset.r || '', ...pos, addedBy: myEmail(), addedAt: F.serverTimestamp() });
          await F.deleteDoc(D('requests', email));
        } else if (b.dataset.a === 'reject') {
          if (!confirm(`${email} 의 요청을 거절(삭제)할까요?`)) return;
          await F.deleteDoc(D('requests', email));
        } else if (b.dataset.a === 'revoke') {
          if (!confirm(`${email} 의 사용 승인을 해제합니다. 이 사람은 더 이상 클라우드 문서를 열 수 없습니다. 계속할까요?`)) return;
          await F.deleteDoc(D('allowed', email));
        } else if (b.dataset.a === 'myname') {
          if (!(await saveMyName($('admMyName').value))) return;
        } else if (b.dataset.a === 'rename') {
          const v = el.querySelector(`.adm-name[data-e="${CSS.escape(email)}"]`).value.trim();
          const pos = readPos(email); if (!pos) return;
          await freeClass(pos, email);
          await F.setDoc(D('allowed', email), { name: v, ...pos }, { merge: true });
          if (email === myEmail()) { profileName = v; position = { ...position, ...pos }; refreshUi(); }
        } else if (b.dataset.a === 'dev') {
          if (!developer) return;
          lockSchool();
          const on = !developer;
          await F.setDoc(D('config', 'roles'), { developers: on ? F.arrayUnion(myEmail()) : F.arrayRemove(myEmail()) }, { merge: true });
          developer = on;
          if (!on) { viewRole = 'dev'; sessionStorage.setItem('viewRole', 'dev'); preview = false; sessionStorage.setItem('viewAsTeacher', '0'); }
          refreshUi();
        } else if (b.dataset.a === 'add') {
          const v = $('admEmail').value.trim().toLowerCase();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { alert('이메일 형식을 확인하세요.'); return; }
          await F.setDoc(D('allowed', v), { email: v, name: $('admMemo').value.trim(), ...(!document.querySelector(`.adm-name[data-e="${CSS.escape(v)}"]`) ? { userType: 'general' } : {}), addedBy: myEmail(), addedAt: F.serverTimestamp() }, { merge: true });
          await F.deleteDoc(D('requests', v)).catch(() => {});
        }
        renderAdmin();
      } catch (err) { alert('실패: ' + err.message); }
    };
  }

  window.addEventListener('beforeunload', e => { if (pushTimer) { push(); e.preventDefault(); e.returnValue = ''; } });
  init();
})();
