// Only run in a fresh, private pair of local emulators.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import ExcelJS from 'exceljs';
const env=process.env;
assert.equal(env.GCLOUD_PROJECT,'demo-yongwon');
assert.equal(env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8188');
assert.equal(env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9198');
initializeApp({projectId:'demo-yongwon'});
const db=getFirestore(),year='2026',password=randomUUID(),stamp=randomUUID().slice(0,8);
const put=(p,d)=>db.doc(p).create(d);
const origin='http://127.0.0.1:8844';
const school='config/school';
await put(school,{year});
async function teacher(id,room){
  const email=id+stamp+'@example.org';
  await getAuth().createUser({email,password,emailVerified:true});
  await put('allowed/'+email,{userType:'staff'});
  if(room)await put('rosterYears/2026/homerooms/'+email,{classId:room});
  else{
    await put('staffAccounts/'+email,{staffId:'T'});
    await put('staffYears/2026',{employment:{T:{status:'active',position:'연구부장'}}});
  }
  const res=await fetch('http://127.0.0.1:9198/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  const {idToken}=await res.json();assert.ok(idToken);
  const api=async(action,params={},denied=false)=>{
    const r=await fetch('http://127.0.0.1:8787/promotion',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer '+idToken},body:JSON.stringify({year,grade:1,action,...params})});
    if(denied){assert.equal(r.ok,false);return;}
    if(!r.ok)throw Error(action+' '+r.status+' '+await r.text());
    if(action==='watch')return r.body.getReader();
    if(action==='excel')return r.arrayBuffer();
    return r.json();
  };
  api.token=idToken;return api;
}
const [leader,a,b]=await Promise.all([teacher('lead'),teacher('a','1-1'),teacher('b','1-2')]);
const source='rosterYears/2026/memberships';
for(let grade=1;grade<=6;grade++)for(const cls of [1,2]){
  const id='s'+grade+cls;
  await put(source+'/'+id,{year,studentId:id,grade,cls,no:1,status:'enrolled',classId:grade+'-'+cls,displayName:'예시'+cls,englishName:cls===2?'Alex':''});
}
const original=async()=>JSON.stringify((await db.collection(source).get()).docs.map(d=>d.data()));
const before=await original();
const config={version:0,rooms:2,start:'2020-01-01',end:'2099-01-01'};
await leader('settings',config);
await a('settings',config,true);await a('read',{grade:2},true);
assert.equal((await a('read')).waiting.length,1);
await a('move',{version:1,id:'s12',to:1},true);
const stream=await a('watch');
await stream.read();
await a('move',{version:1,id:'s11',to:1});
assert.ok(!(await stream.read()).done);await stream.cancel();
await b('move',{version:2,id:'s11',to:0},true);
const race=await Promise.allSettled([b('move',{version:2,id:'s11',to:2}),b('move',{version:2,id:'s12',to:1})]);
assert.equal(race.filter(s=>s.status==='fulfilled').length,1);
let d=await leader('read');
if(d.left)await leader('move',{version:d.version,id:'s12',to:1});
d=await leader('read');
const concurrent=await Promise.allSettled([a('confirm',{version:d.version}),leader('move',{version:d.version,id:'s12',to:2})]);
assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
if(concurrent[1].status==='fulfilled'){d=await leader('read');await a('confirm',{version:d.version});}
assert.equal((await b('read')).status,'확정');
await leader('move',{version:d.version+1,id:'s11',to:1},true);
await a('unlock',{version:d.version+1,reason:'확인'},true);
await leader('unlock',{version:d.version+1,reason:'조정'});
await b('move',{version:d.version,id:'s12',to:2},true);
await a('confirm',{version:d.version+2});
const v=d.version+3;
const book=new ExcelJS.Workbook();await book.xlsx.load(await leader('excel'));
assert.equal(book.worksheets.length,2);
const versions={1:v};
for(let grade=2;grade<=5;grade++){
  await leader('settings',{...config,grade});
  for(const cls of [1,2])await leader('move',{grade,version:cls,id:'s'+grade+cls,to:1});
  await leader('confirm',{grade,version:3});versions[grade]=4;
}
await leader('batch',{versions:{...versions,5:3}},true);
assert.ok((await db.collection('rosterYears/2027/memberships').get()).empty);
await leader('batch',{versions});
assert.equal((await db.collection('rosterYears/2027/memberships').get()).size,10);
assert.equal((await db.doc('rosterYears/2027/memberships/s22').get()).data().no,1);
await leader('promote',{version:v+1},true);
await leader('graduate',{grade:6,version:0,date:'2026-01-01',holds:['s62']});
assert.deepEqual((await leader('effective',{grade:6})).ids,['s61']);
await leader('graduate',{grade:6,version:1,date:'2026-01-01',holds:['s62']},true);
assert.equal(before,await original());
const url='http://127.0.0.1:8188/v1/projects/demo-yongwon/databases/(default)/documents/';
for(const [key,expected] of [[source+'/s11',200],[source+'/s12',403],['promotionYears/2026/boards/1',403]]){
 const r=await fetch(url+key,{headers:{authorization:'Bearer '+a.token}});assert.equal(r.status,expected,key);
}
const direct=await fetch(url+'promotionYears/2026/boards/1',{method:'PATCH',headers:{authorization:'Bearer '+a.token,'content-type':'application/json'},body:JSON.stringify({fields:{v:{integerValue:'999'}}})});
assert.equal(direct.status,403);
await db.doc('config/school').update({year:'2027'});
await db.doc('rosterYears/2027/homerooms/'+getEmail(a.token)).create({classId:'2-1'});
function getEmail(token){return JSON.parse(Buffer.from(token.split('.')[1],'base64url')).email;}
await a('read',{},true);
assert.ok((await a('summary',{year:'2027'})).summary.stats.summary.length===2);
console.log('PASS: stream, roles, concurrent writes, lock/unlock, Excel, atomic 5 grades, graduation, 12 source rows unchanged, Firestore read rules');
await db.terminate();
