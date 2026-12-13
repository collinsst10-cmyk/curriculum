// Single process behind an approved TLS proxy. No credentials in the client.
import {createServer} from 'node:http';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import ExcelJS from 'exceljs';
import {execute} from './service.mjs';
import {check,Blocked} from './model.mjs';

const {PROMOTION_ORIGIN:origin,GCLOUD_PROJECT:projectId,FIRESTORE_EMULATOR_HOST:fs,FIREBASE_AUTH_EMULATOR_HOST:auth}=process.env;
const local=h=>/^127\.0\.0\.1:\d+$/.test(h||'');
if(!origin||new URL(origin).origin!==origin||!projectId)throw Error('Specify origin and project');
if(fs||auth||process.env.PROMOTION_LIVE_PROJECT!==projectId){
  if(!local(fs)||!local(auth)||!projectId.startsWith('demo-'))throw Error('Both local emulators and a demo project required');
}else if(!origin.startsWith('https://'))throw Error('HTTPS required');
initializeApp({projectId});
const db=getFirestore(), channels=new Map();
function broadcast(key,refresh){
  const group=channels.get(key);
  if(!group)return;
  const people=[...new Set([...group.values()])];
  for(const res of group.keys())res.write(JSON.stringify({people,refresh})+'\n');
}
function subscribe(res,key,email,exp){
  const group=channels.get(key)||new Map();
  channels.set(key,group); group.set(res,email);
  res.setHeader('Content-Type','application/x-ndjson');
  res.setHeader('X-Accel-Buffering','no');
  res.write('{"refresh":true}\n');
  broadcast(key,false);
  const pulse=setInterval(()=>res.write('{}\n'),12000);
  const timeout=setTimeout(()=>res.end(),Math.min(120000,exp-Date.now()));
  res.once('close',()=>{
    clearInterval(pulse); clearTimeout(timeout);
    group.delete(res);
    if(!group.size)channels.delete(key);else broadcast(key,false);
  });
}
async function workbook(data){
  const book=new ExcelJS.Workbook();
  const groups=data.grade===6?[{cls:6,students:data.students}]:data.groups;
  for(const group of groups){
    const grad=data.grade===6;
    const sheet=book.addWorksheet(grad?'졸업 대상':group.cls+'반');
    sheet.addRow(['기존 학급',grad?'번호':'차년도 번호','이름','영어 이름','성별',grad?'졸업일 / 상태':'차년도 학급']);
    for(const r of group.students)sheet.addRow([r.from,r.no,String(r.name),String(r.english||''),({m:'남',f:'여'})[r.sex]||'',
      grad?r.date||(data.holds.includes(r.id)?'보류':'대상'):(data.grade+1)+'-'+group.cls]);
    sheet.columns.forEach(c=>c.width=21);
    sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
    sheet.getRow(1).eachCell(c=>c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF183965'}});
    sheet.views=[{state:'frozen',ySplit:1}];
  }
  return book.xlsx.writeBuffer();
}
createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    check(req.url==='/promotion'&&req.headers.origin===origin);
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    res.setHeader('Access-Control-Allow-Methods','POST');
    if(req.method==='OPTIONS')return res.end();
    check(req.method==='POST'&&req.headers.authorization?.startsWith('Bearer '));
    const token=await getAuth().verifyIdToken(req.headers.authorization.slice(7),true);
    const expiry=Math.min(token.exp,token.auth_time+28800)*1000;
    check(token.email_verified && token.firebase.sign_in_provider==='password' && expiry>Date.now());
    const email=token.email.toLowerCase();
    let raw='';
    req.setEncoding('utf8');
    for await(const part of req){raw+=part;check(raw.length<64000);}
    const q=JSON.parse(raw);
    const read=['watch','excel'].includes(q.action);
    const data=await execute(db,email,read?{...q,action:'read'}:q,FieldValue.serverTimestamp());
    if(q.action==='watch')return subscribe(res,q.year+'/'+data.grade,email,expiry);
    if(q.action==='excel'){
      check(data.lead && (data.grade===6||data.status!=='편성 중'&&!data.changed));
      const xlsx=await workbook(data);
      res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.end(xlsx);
    }
    for(const item of data.results||[])broadcast(q.year+'/'+item.grade,true);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(data));
  }catch(err){
    if(res.headersSent)return res.end();
    res.statusCode=err instanceof Blocked?409:err.code===6?409:403;
    res.end(err instanceof Blocked?err.message:err.code===6?'이미 등록된 학적입니다.':'접속 권한 또는 저장 상태를 확인하세요.');
  }
}).listen(8787,'127.0.0.1');
