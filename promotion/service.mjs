import {blank,check,change,view,validate,day} from './model.mjs';

export async function authorize(read,email,y){
  check(/^20\d{2}$/.test(y)&&typeof y==='string'&&!email.includes('/'));
  const [school,allowed,admin,account]=await Promise.all(['config/school','allowed/'+email,'admins/'+email,'staffAccounts/'+email].map(read));
  check(String(school?.year)===y && (admin || allowed && allowed.userType!=='general'));
  const staff=account?.staffId, base='staffYears/'+y;
  const job=staff && (await read(base))?.employment?.[staff];
  const lead=!!job&&job.status==='active'&&['연구부장','교무부장'].includes(job.position);
  const assigned=staff && await read(base+'/ownHomerooms/'+staff);
  const room=(assigned||await read('rosterYears/'+y+'/homerooms/'+email))?.classId;
  if(!lead){
    check(/^[1-6]-([1-9]|1\d|20)$/.test(room));
    const owner=await read(base+'/classOwners/'+room);
    check(owner ? staff && owner.staffId===staff : !assigned);
  }
  return {email,room:room||'',grade:Number(room?.split('-')[0])||0,lead};
}
export function nextYear(rows,snapshot,y,g){
  const year=String(Number(y)+1), grade=g+1, root='rosterYears/'+year+'/';
  const index=new Map(rows.map(r=>[r.id,r])), writes=[];
  for(const {cls,students,stats} of snapshot.groups){
    const slots={},classId=grade+'-'+cls;
    for(const {id,no} of students){
      const r=index.get(id);
      check(r && !slots[no] && no>=1 && no<=99,'확정 명렬표 오류');
      index.delete(id); slots[no]=id;
      const member={year,grade,cls,classId,no,studentId:id,status:'enrolled',displayName:r.displayName};
      for(const key of ['englishName','birthDate','sex','mig','country','fatherCountry','motherCountry'])
        if(r[key]!=null)member[key]=r[key];
      writes.push([root+'memberships/'+id,member]);
    }
    writes.push([root+'classes/'+classId,{year,grade,cls,slots}],
      ['promotionYears/'+year+'/summaries/'+classId,{statsJson:JSON.stringify(stats),source:y,version:snapshot.v}]);
  }
  check(!index.size,'확정 명렬표 누락');
  return writes;
}
export function execute(db,email,q,stamp){
  const y=q.year;
  return db.runTransaction(async tx=>{
    const read=async path=>(await tx.get(db.doc(path))).data();
    const u=await authorize(read,email,y);
    const root='promotionYears/'+y;
    if(q.action==='watch'){
      check(Number.isInteger(q.grade)&&q.grade>=1&&q.grade<=6&&(u.lead||u.grade===q.grade));
      return {grade:q.grade};
    }
    if(q.action==='effective'){
      check(u.lead||u.grade===6);
      const grads=(await read(root+'/boards/6'))?.graduates||{};
      return {ids:Object.keys(grads).filter(id=>grads[id]<=day())};
    }
    if(q.action==='summary'){
      check(u.room && /^[1-6]-\d+$/.test(u.room));
      const prior=await read(root+'/summaries/'+u.room);
      return {summary:prior?{stats:JSON.parse(prior.statsJson)}:null};
    }
    const grades=q.action==='batch'?[1,2,3,4,5]:[q.grade||u.grade||1];
    if(q.action==='batch')check(u.lead);
    const ops=[],results=[];
    for(const g of grades){
      check(Number.isInteger(g)&&g>=1&&g<=6&&(u.lead||g===u.grade));
      const path=root+'/boards/'+g;
      const b=await read(path)||blank();
      const snap=b.snapshot?await read(path+'/snapshots/'+b.snapshot):null;
      if(snap)snap.groups=snap.groups.map(({statsJson,...group})=>({...group,stats:JSON.parse(statsJson)}));
      check(!b.snapshot||snap?.hash===b.hash,'확정 자료를 확인하세요.');
      const source=db.collection('rosterYears/'+y+'/memberships').where('grade','==',g);
      const rows=(await tx.get(source)).docs.map(d=>({...d.data(),id:d.id})).filter(r=>r.status==='enrolled');
      validate(rows,g);
      if(q.action==='read'){
        return {year:y,lead:u.lead,room:u.room, ...view(rows,b,u,g,snap)};
      }
      const cmd=q.action==='batch'?{action:'promote',version:q.versions?.[g]}:q;
      const result=change(rows,b,u,g,cmd);
      const {b:updated,log,snapshot}=result;
      ops.push(['set',path,updated],['create',path+'/logs/'+updated.v,{...log,at:stamp}]);
      if(snapshot)ops.push(['create',path+'/snapshots/'+updated.v,{...snapshot,at:stamp,
        groups:snapshot.groups.map(({stats,...group})=>({...group,statsJson:JSON.stringify(stats)}))}]);
      if(cmd.action==='promote'){
        const target=db.collection('rosterYears/'+(+y+1)+'/memberships').where('grade','==',g+1);
        check((await tx.get(target)).empty,'차년도에 이미 명렬표가 있습니다.');
        for(const [key,data] of nextYear(rows,snap,y,g))ops.push(['create',key,data]);
      }
      if(cmd.action==='graduate'){
        for(const studentId of log.ids){
          const r=rows.find(s=>s.id===studentId);
          ops.push(['create',root+'/graduates/'+studentId,{studentId,year:y,date:log.date,classId:r.classId,actor:email,at:stamp}]);
        }
      }
      results.push({grade:g,version:updated.v});
    }
    for(const [method,path,data] of ops)tx[method](db.doc(path),data);
    return {results};
  });
}
