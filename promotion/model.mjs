import {createHash} from 'node:crypto';

export class Blocked extends Error {}
export function check(ok, reason='접근 권한이 없습니다.') {
  if (!ok) throw new Blocked(reason);
}
export const day = () => new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const date = v => /^20\d\d-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const byId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const ko = new Intl.Collator('ko');
const en = new Intl.Collator('en',{sensitivity:'accent'});
function compare(a,b) {
  const x=a.englishName?.trim(), y=b.englishName?.trim();
  return Number(!!y)-Number(!!x) || (x ? en.compare(x,y) : ko.compare(a.displayName,b.displayName))
    || (a.birthDate||'9999').localeCompare(b.birthDate||'9999') || byId(a,b);
}
export const digest = rows => createHash('sha256').update(JSON.stringify(rows.slice().sort(byId),
  ['id','classId','no','displayName','englishName','birthDate','sex','mig','country','fatherCountry','motherCountry','learningBelowStandard','learningSupport','dodreamParticipating','diet','health'])).digest('hex');
const count = (rows,fn) => {
  const m=new Map();
  for(const r of rows){ const k=fn(r) || '미입력'; m.set(k,(m.get(k)||0)+1); }
  return [...m].sort(([a],[b])=>a.localeCompare(b,'ko'));
};
const flag = v => v == null || v==='' ? '미입력' : v===false || v==='해당 없음' || (Array.isArray(v)&&!v.length) ? '해당 없음' : '해당';
export function analyze(rows) {
  const n=rows.length, flags=k=>count(rows,r=>flag(r[k]));
  const below=rows.filter(r=>r.learningBelowStandard===true).length;
  const support=rows.filter(r=>r.learningSupport===true || r.dodreamParticipating===true).length;
  const origin=count(rows,r=>r.cls+'반');
  return {sex:count(rows,r=>({m:'남',f:'여'})[r.sex]),
    mig:count(rows,r=>({foreign:'외국인',mid:'중도입국',domestic:'국내출생','':'비이주배경'})[r.mig]),
    learning:count(rows,r=>r.learningBelowStandard===true?'미도달':r.learningBelowStandard===false?'해당 없음':null),
    origin, countries:count(rows,r=>[...new Set([r.fatherCountry,r.motherCountry].filter(Boolean))].sort().join(' · ')||r.country),
    diet:flags('diet'),health:flags('health'),support:flags('learningSupport'),dodream:flags('dodreamParticipating'),
    summary:[n ? '기존 '+origin.length+'개 반에서 '+n+'명 배정' : '배정 학생 없음',
      '미도달 등록 '+below+'명 · 학습 지원 등록 '+support+'명']};
}
export function blank() {return {v:0,status:'편성 중',rooms:0,places:{},last:{},graduates:{},holds:[]};}
export function validate(rows,g) {
  check(rows.every(r=>r.id===r.studentId && r.grade===g && r.classId===g+'-'+r.cls && r.displayName && Number.isInteger(r.no))
    && new Set(rows.map(r=>r.id)).size===rows.length && new Set(rows.map(r=>r.classId+'/'+r.no)).size===rows.length,'원본 명렬표를 확인하세요.');
}
export function arrangement(rows,b) {
  const groups=Array.from({length:b.rooms},(_,i)=>({cls:i+1,students:[]}));
  const waiting=[], progress=new Map();
  for(const r of rows.slice().sort(compare)){
    const p=progress.get(r.cls)||{cls:r.cls,total:0,done:0};
    p.total++; progress.set(r.cls,p);
    const c=groups[b.places[r.id]-1];
    if(c){c.students.push(r);p.done++;} else waiting.push(r);
  }
  return {waiting,progress:[...progress.values()].sort((a,b)=>a.cls-b.cls),groups:groups.map(c=>({
    cls:c.cls,stats:analyze(c.students),students:c.students.map((r,i)=>({id:r.id,no:i+1}))
  }))};
}
export function view(rows,b,user,g,snapshot,today=day()){
  check(user.lead||user.grade===g);
  const own=r=>user.lead||user.room===r.classId;
  const card=(r,no)=>({id:r.id,name:r.displayName,english:r.englishName||'',sex:r.sex||'',from:r.classId,no,own:own(r),
    ...(own(r)?{current:r.no,birth:r.birthDate||''}:{})});
  const result={grade:g,version:b.v,status:b.status,total:rows.length,start:b.start,end:b.end,rooms:b.rooms,
    editable:b.status==='편성 중' && today>=b.start && today<=b.end};
  if(g===6)return {...result,holds:b.holds,students:rows.map(r=>({...card(r,r.no),date:b.graduates[r.id]||''}))};
  const {waiting,progress,groups}=arrangement(rows,b);
  const lookup=new Map(rows.map(r=>[r.id,r]));
  const changed=!!b.hash && digest(rows)!==b.hash;
  return {...result,changed,progress,left:waiting.length,waiting:waiting.filter(own).map(r=>card(r,null)),
    groups:(snapshot?.groups||groups).map(c=>({...c,students:c.students.map(({id,no})=>lookup.has(id)?card(lookup.get(id),no):{id,no,name:'명렬표 변경'})})),
    undoVersion:Math.max(0,...Object.values(b.last).filter(v=>v.actor===user.email&&!v.undo&&lookup.has(v.id)).map(v=>v.v)),undo:Object.entries(b.last).filter(([,v])=>v.actor===user.email && !v.undo && lookup.has(v.id)).sort((a,b)=>b[1].v-a[1].v)[0]?.[0]||null};
}
export function change(rows,old,u,g,q,today=day()){
  check(u.lead||u.grade===g);
  check(q.version===old.v,'다른 변경이 저장되었습니다. 최신 상태를 확인하세요.');
  validate(rows,g);
  const b=structuredClone(old), hash=digest(rows), actor=u.email;
  const log={actor,action:q.action,v:++b.v};
  if(g===6){
    check(u.lead && q.action==='graduate' && date(q.date));
    const ids=new Set(rows.map(r=>r.id));
    check(Array.isArray(q.holds)&&q.holds.every(id=>ids.has(id)&&!b.graduates[id]));
    b.holds=[...new Set(q.holds)];
    log.ids=rows.filter(r=>!b.holds.includes(r.id)&&!b.graduates[r.id]).map(r=>r.id);
    check(log.ids.length,'새로 처리할 졸업 대상이 없습니다.');
    for(const id of log.ids)b.graduates[id]=q.date;
    log.date=q.date;
    return {b,log};
  }
  if(q.action==='unlock'){
    check(u.lead && b.status==='확정' && typeof q.reason==='string' && q.reason.trim() && q.reason.length<=300);
    log.reason=q.reason.trim(); b.status='편성 중'; b.last={}; delete b.snapshot;
    return {b,log};
  }
  if(q.action==='promote'){
    check(u.lead && b.status==='확정' && b.hash===hash,'확정 상태와 원본 명렬표를 확인하세요.');
    b.status='진급 처리 완료'; return {b,log};
  }
  check(b.status==='편성 중','확정되어 수정할 수 없습니다.');
  if(q.action==='settings'){
    check(u.lead && Number.isInteger(q.rooms) && q.rooms>=1 && q.rooms<=20 && date(q.start)&&date(q.end)&&q.start<=q.end,'권한·학급 수·기간을 확인하세요.');
    check(!Object.values(b.places).some(n=>n>q.rooms),'없어질 반의 학생을 먼저 이동하세요.');
    check(Object.keys(b.places).every(id=>rows.some(r=>r.id===id)),'전출 등으로 대상이 달라졌습니다. 배정 이력을 확인하세요.');
    Object.assign(b,{rooms:q.rooms,start:q.start,end:q.end,hash});
    Object.assign(log,{rooms:q.rooms,start:q.start,end:q.end,hash});
    return {b,log};
  }
  check(b.rooms && b.hash===hash,'명렬표가 변경되었습니다. 부장교사가 설정을 다시 확인하세요.');
  if(q.action==='confirm'){
    const {groups,waiting}=arrangement(rows,b);
    check(rows.length && !waiting.length && Object.keys(b.places).length===rows.length && groups.every(c=>c.students.length<=99),'미배정·중복·번호 범위를 확인하세요.');
    b.status='확정'; b.snapshot=b.v;
    return {b,log,snapshot:{groups,hash,actor,v:b.v}};
  }
  check(today>=b.start&&today<=b.end,'편성 기간이 아닙니다.');
  check(['move','undo'].includes(q.action));
  const r=rows.find(r=>r.id===q.id);
  check(r);
  const from=b.places[r.id]||0, prev=b.last[r.id], undo=q.action==='undo';
  if(undo)check(prev?.actor===actor&&!prev.undo && prev.v===q.moveVersion,'이미 변경된 배정입니다.');
  const to=undo?prev.from:q.to;
  check(Number.isInteger(to)&&to>=0&&to<=b.rooms&&to!==from,'이동할 반을 확인하세요.');
  check(u.lead||u.room===r.classId||(from&&to));
  if(to)b.places[r.id]=to;else delete b.places[r.id];
  b.last[r.id]={actor,id:r.id,v:b.v,from,to,undo};
  Object.assign(log,b.last[r.id]);
  return {b,log};
}
