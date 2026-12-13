import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blank,change,view,arrangement,analyze,Blocked} from './model.mjs';
import {authorize,nextYear,execute} from './service.mjs';

const rows=['차','가','한','나','가'].map((name,i)=>Object.freeze({
 id:'s'+i,studentId:'s'+i,grade:1,classId:i<2?'1-1':'1-2',cls:i<2?1:2,no:i+1,
 displayName:name,englishName:['zoo','','Amy','amy',''][i],birthDate:i===3?'2019-01-01':'2019-02-01',
 status:'enrolled',sex:i%2?'m':'f',mig:i?'mid':'',learningBelowStandard:i===2
}));
const a={grade:1,room:'1-1',email:'a'},b={grade:1,room:'1-2',email:'b'},lead={lead:true,email:'l'};
const run=(board,u,action,q={})=>change(rows,board,u,1,{version:board.v,action,...q},'2026-12-13');
const config={start:'2026-12-01',end:'2027-01-01',rooms:2};
const setup=()=>run(blank(),lead,'settings',config).b;
const move=(board,id,to,u=lead)=>run(board,u,'move',{id,to}).b;
const full=()=>rows.reduce((x,r)=>move(x,r.id,1),setup());
test('role bindings and class ownership',async()=>{
 const docs={'config/school':{year:2026},'allowed/a':{},'staffAccounts/a':{staffId:'T'},'staffYears/2026/ownHomerooms/T':{classId:'1-1'},'staffYears/2026/classOwners/1-1':{staffId:'T'}};
 const auth=()=>authorize(async p=>docs[p],'a','2026');
 assert.deepEqual(await auth(),{...a,lead:false});
 docs['staffYears/2026/classOwners/1-1'].staffId='U';await assert.rejects(auth,Blocked);
 docs['staffYears/2026']={employment:{T:{status:'active',position:'교무부장'}}};assert.ok((await auth()).lead);
 docs['allowed/a'].userType='general';await assert.rejects(auth,Blocked);
});
test('private waiting list, same grade move and restricted cancellation',()=>{
 const x=setup();assert.equal(view(rows,x,a,1).waiting.length,2);
 assert.throws(()=>view(rows,x,{grade:2},1),Blocked);
 assert.throws(()=>move(x,'s2',1,a),Blocked);
 const y=move(x,'s0',1,a);
 assert.equal(view(rows,y,b,1).groups[0].students[0].birth,undefined);
 assert.throws(()=>move(y,'s0',0,b),Blocked);
 const z=move(y,'s0',2,b);assert.equal(move(z,'s0',0,a).places.s0,undefined);
 assert.throws(()=>run(z,a,'undo',{id:'s0',moveVersion:y.v}),Blocked);
 assert.equal(run(z,b,'undo',{id:'s0',moveVersion:z.v}).b.places.s0,1);
});
test('stable English, birthday, Hangul and ID order, renumber both classes',()=>{
 const x=full(), input=JSON.stringify(rows);
 assert.deepEqual(arrangement([...rows].reverse(),x).groups[0].students.map(r=>r.id),['s3','s2','s0','s1','s4']);
 assert.deepEqual(arrangement(rows,move(x,'s3',2)).groups.map(c=>c.students.map(s=>s.no)),[[1,2,3,4],[1]]);
 assert.equal(JSON.stringify(rows),input);
});
test('invalid settings, roster drift and incomplete confirmation rejected',()=>{
 assert.throws(()=>run(blank(),b,'settings',config),Blocked);
 assert.throws(()=>run(setup(),a,'confirm'),Blocked);
 assert.throws(()=>run(move(setup(),'s0',2),lead,'settings',{...config,rooms:1}),Blocked);
 const x=full();assert.throws(()=>change(rows.slice(1),x,a,1,{action:'confirm',version:x.v}),Blocked);
});
test('snapshot, lock, version conflict, unlock and finalization',()=>{
 const x=full(),locked=run(x,a,'confirm');
 assert.throws(()=>move(locked.b,'s1',2),Blocked);
 assert.throws(()=>run(locked.b,b,'unlock',{reason:'조정'}),Blocked);
 const reopened=run(locked.b,lead,'unlock',{reason:'조정'}).b;
 assert.throws(()=>run(reopened,a,'move',{id:'s1',to:2,version:x.v}),Blocked);
 assert.throws(()=>run(locked.b,a,'promote'),Blocked);
 const done=run(locked.b,lead,'promote').b;
 assert.throws(()=>run(done,lead,'promote'),Blocked);
 assert.throws(()=>run(done,lead,'unlock',{reason:'조정'}),Blocked);
 const writes=nextYear(rows,locked.snapshot,'2026',1);
 assert.ok(writes.every(([k])=>k.includes('/2027/')));
 assert.equal(writes.find(([k])=>k.endsWith('/s3'))[1].no,1);
});
test('analysis excludes waiting and distinguishes unknown from none',()=>{
 const x=move(setup(),'s0',2);
 assert.deepEqual(arrangement(rows,x).groups[1].stats.sex,[['여',1]]);
 assert.equal(analyze([{}, {learningBelowStandard:false}]).learning.length,2);
});
test('graduation hold, duplicate and role guards',()=>{
 const six=rows.map(r=>({...r,grade:6,classId:'6-'+r.cls}));
 const grad=(x,u,holds)=>change(six,x,u,6,{version:x.v,action:'graduate',date:'2027-02-01',holds});
 assert.throws(()=>grad(blank(),{grade:6},[]),Blocked);
 const one=grad(blank(),lead,['s0']);assert.equal(one.log.ids.length,4);
 assert.throws(()=>grad(one.b,lead,['s0']),Blocked);
 assert.deepEqual(grad(one.b,lead,[]).log.ids,['s0']);
});
test('serial transactions reject stale concurrent write and preserve source paths',async()=>{
 const map=new Map([['config/school',{year:2026}],['allowed/l',{}],['staffAccounts/l',{staffId:'T'}],['staffYears/2026',{employment:{T:{position:'연구부장',status:'active'}}}]]);
 let pending=Promise.resolve();
 const db={doc:k=>k,collection:k=>({where:()=>({k})}),runTransaction:fn=>{
  const writes=[];
  const p=pending.then(()=>fn({get:async key=>key.k?{docs:rows.map(r=>({id:r.id,data:()=>r}))}:{data:()=>map.get(key)},
    create:(k,v)=>writes.push([k,v]),set:(k,v)=>writes.push([k,v])})).then(out=>{writes.forEach(([k,v])=>map.set(k,v));return out;});
  pending=p.catch(()=>{});return p;
 }};
 const go=q=>execute(db,'l',{year:'2026',grade:1,...q},0);
 await go({action:'settings',version:0,start:'2020-01-01',end:'2099-01-01',rooms:2});
 const result=await Promise.allSettled([1,2].map(to=>go({action:'move',id:'s0',to,version:1})));
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await go({action:'read'})).left,4);
 assert.ok([...map.keys()].every(k=>!k.startsWith('rosterYears/')));
});
