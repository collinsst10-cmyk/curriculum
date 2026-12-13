(() => {
  'use strict';
  // Set only after review. Never accept endpoint URLs from query strings or school data.
  const endpoint = '';
  const root=document.getElementById('tab-promotion');
  const find=s=>root.querySelector(s);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const pct=(n,d)=>d?+(100*n/d).toFixed(1)+'%':'—';
  const btn=(a,t,off=false,cls='')=>`<button type="button" class="${cls}" data-action="${a}" ${off?'disabled':''}>${t}</button>`;
  const access=()=>window.promotionAccess?.()&&!Cloud.viewRole&&!(Cloud.realAdmin()&&!Cloud.isAdmin());
  TAB_GUARDS.promotion=()=>!!access();
  let data,controller,seq=0,busy=false,drag=null,fold=false,mode='board',people=[],live=false,queued=false,overview=[],warning='';
  const tabs={settings:'반편성 설정',board:'반편성',promote:'진급 처리',grad:'졸업 처리'};
  const actives=()=>data.lead?Object.keys(tabs):data.grade===6?['grad']:['board','promote'];
  const status=()=>{
    if(find('.p-state'))find('.p-state').textContent=warning||(busy?'저장 중…':!navigator.onLine?'오프라인':live?'서버 확인 · v'+data.version:'연결 확인 중');
    if(find('.p-people'))find('.p-people').textContent=live?people.map(x=>x.split('@')[0]).join(' · '):'';
  };
  async function api(body,ctrl=controller){
    const token=await Cloud.user.getIdToken();
    const res=await fetch(endpoint,{method:'POST',signal:ctrl?.signal,cache:'no-store',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({year:promotionAccess().year,...body})});
    if(!res.ok)throw Error((await res.text()).slice(0,160));
    if(body.action==='watch')return res.body;
    return body.action==='excel'?res.blob():res.json();
  }
  if(endpoint){
    window.promotionRoster=async (includeSix,summary)=>{
      const [completed,prior]=await Promise.all([
        includeSix?api({action:'effective'},null):null,
        summary?api({action:'summary'},null):null
      ]);
      return {completed:new Set(completed?.ids),summary:prior?.summary?.stats?.summary};
    };
  }
  function stop(){
    controller?.abort(); controller=null; seq++; data=null; busy=live=queued=false;
    people=[]; drag=null; warning='';overview=[];root.replaceChildren();
  }
  async function sync(){
    if(!data||busy||drag||find('dialog[open]')||find('form.dirty')){queued=true;return;}
    const request=++seq;
    try{
      const d=await api({action:'read',grade:data.grade});
      if(request!==seq)return;
      if(busy||drag||find('dialog[open]')||find('form.dirty')){queued=true;return;}
      queued=false;
      if(JSON.stringify(d)!==JSON.stringify(data)){
        data=d; paint();
      }
    }catch(e){if(request===seq)failed(e);}
  }
  function failed(e){
    stop();root.innerHTML='<p role="alert">'+esc(e.message)+'</p>'+btn('retry','다시 연결');
  }
  async function watch(ctrl,grade){
    while(!ctrl.signal.aborted){
      try{
        const stream=await api({action:'watch',grade},ctrl);
        let text='';
        for await(const chunk of stream.pipeThrough(new TextDecoderStream())){
          if(ctrl.signal.aborted)return;
          text+=chunk;
          const lines=text.split('\n');text=lines.pop();
          for(const line of lines){
            const ev=JSON.parse(line);
            live=true;if(ev.people)people=ev.people;
            status();if(ev.refresh)sync();
          }
        }
      }catch(e){if(ctrl.signal.aborted)return;}
      if(ctrl.signal.aborted)return;
      live=false;people=[];status();
      await new Promise(r=>setTimeout(r,2000));
      if(!ctrl.signal.aborted)await sync();
    }
  }
  async function open(grade=0,next='board'){
    stop();
    if(!access()||curTab!=='promotion')return;
    if(!endpoint){root.textContent='진급·졸업 관리 서버가 연결되지 않았습니다. 학생정보는 변경되지 않습니다.';return;}
    const ctrl=controller=new AbortController();
    root.textContent='학년도와 권한 확인 중…';
    try{
      const initial=await api({action:'read',grade},ctrl);
      if(ctrl.signal.aborted)return;
      data=initial;
      mode=data.grade===6?'grad':next;
      if(data.lead&&mode==='promote'){
        const list=await Promise.all([1,2,3,4,5].map(g=>g===data.grade?data:api({action:'read',grade:g},ctrl)));
        if(ctrl.signal.aborted)return;
        overview=list;
      }
      fold=false;paint();watch(ctrl,data.grade);
    }catch(e){if(!ctrl.signal.aborted)failed(e);}
  }
  async function save(action,fields={}){
    if(!data||busy||!live||!navigator.onLine){warning='연결 확인 후 다시 시도하세요.';status();return;}
    const ctrl=controller;
    busy=true;seq++;warning='';status();root.inert=true;
    try{
      const result=await api({action,grade:data.grade,version:data.version,...fields},ctrl);
      if(ctrl.signal.aborted)return;
      if(action==='excel'){
        const link=document.createElement('a');
        link.href=URL.createObjectURL(result);link.download=data.year+'_'+data.grade+'학년_명렬표.xlsx';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);return;
      }
      if(mode==='promote'||action==='settings'){await open(data.grade,mode);return;}
      const next=await api({action:'read',grade:data.grade},ctrl);
      if(!ctrl.signal.aborted){data=next;paint();}
    }catch(e){
      if(!ctrl.signal.aborted){warning='처리 확인 필요 · '+e.message;find('form')?.classList.remove('dirty');queued=true;}
    }finally{
      if(ctrl===controller){busy=false;status();if(queued)sync();}
      root.inert=false;
    }
  }
  function card(s){
    const movable=data.editable&&!data.changed;
    return `<button class="p-student" data-id="${esc(s.id)}" draggable="${movable}">
      <span>${movable?'⠿ ':''}${s.no||'–'}</span><b>${esc(s.name)}<small>${esc(s.english)}</small></b>
      <small>${({m:'남',f:'여'})[s.sex]||'–'}<br>${esc(s.from)}</small></button>`;
  }
  function board(d){
    const n=d.total-d.left, can=d.editable&&!d.changed;
    const waiting=d.waiting.length;
    if(waiting)fold=false;
    return `<div class="p-scroll">
    <section class="p-page">
      <div class="p-strip"><strong>${n} / ${d.total}명　${pct(n,d.total)}</strong><b>미배정 ${d.left}명</b>
      ${d.progress.map(p=>`<label>${p.cls}반 <progress value="${p.done}" max="${p.total}"></progress> ${p.done}/${p.total}</label>`).join('')}
      <span class="p-grow"></span>${btn('undo','↶ 실행 취소',!can||!d.undo)}
      ${d.status==='편성 중'?btn('confirm','학년 확정',!!d.left||!d.total||!d.rooms||d.changed,'p-main'):d.status==='확정'&&d.lead?btn('unlock','확정 해제'):''}</div>
      ${d.rooms&&!d.editable&&d.status==='편성 중'?'<b>편성 기간 '+esc(d.start)+' ~ '+esc(d.end)+' · 조회 전용</b>':''}
      ${d.changed?'<b>원본 명렬표 변경 · 부장교사 확인 필요</b>':''}
      ${d.rooms?`<div class="p-layout ${fold?'fold':''}">
        ${fold?btn('fold','미배정 열기'):`<article data-to="0"><h3>${d.lead?'전체':'내 학급'} 미배정 · ${waiting}명 ${!waiting?btn('fold','접기'):''}</h3>
        <div class="p-cards">${d.waiting.map(card).join('')||'배정 완료'}</div></article>`}
        <div class="p-rooms">${d.groups.map(c=>`<article data-to="${c.cls}"><h3>${c.cls}반 <span>${c.students.length}명</span></h3><div class="p-cards">${c.students.map(card).join('')||'<small>이곳으로 이동</small>'}</div></article>`).join('')}</div>
        </div>`:'<p>반편성 설정에서 학급 수와 기간을 지정해 주세요.</p>'}
      ${btn('down','학급 구성 분석　↓',false,'p-jump')}
    </section>
    <section class="p-page">${analysis(d)}${btn('up','반편성 작업　↑',false,'p-jump')}</section></div>`;
  }
  const colors={'남':'#416da6','여':'#a44870','외국인':'#416da6','국내출생':'#75bfba','중도입국':'#b0a6d6','비이주배경':'#e4e9f0','미입력':'#9da8b7','미도달':'#cc9540','해당 없음':'#e4e9f0'};
  function analysis(d){
    const groups=d.groups, sizes=groups.map(c=>c.students.length);
    const total=sizes.reduce((a,b)=>a+b,0);
    const rows=[
      ['성별','sex',['남','여']],
      ['이주배경','mig',['외국인','국내출생','중도입국','비이주배경']],
      ['기초학력','learning',['미도달','해당 없음']]
    ];
    function legend(key,keys){
      const labels=groups.some(c=>new Map(c.stats[key]).has('미입력'))?[...keys,'미입력']:keys;
      return '<div class="pa-legend">'+labels.map(k=>`<span><i style="background:${colors[k]}"></i>${k}</span>`).join('')+'</div>';
    }
    function cell(c,key,keys){
      const n=c.students.length;
      if(!n)return '<td>—</td>';
      const counts=new Map(c.stats[key]), num=k=>counts.get(k)||0;
      const labels=[...keys,'미입력'].filter(num);
      const value=key==='mig'?keys.slice(0,3).reduce((s,k)=>s+num(k),0):num('미도달');
      const main=key==='sex'?keys.map(k=>k+' <strong>'+num(k)+'</strong>명').join('　'):
        (key==='learning'?'미도달 ':'이주배경 ')+'<strong>'+value+'</strong>명 <small>'+pct(value,n)+'</small>';
      const detail=labels.map(k=>k+' '+num(k)+'명 ('+pct(num(k),n)+')').join(' · ');
      return `<td><div class="pa-value">${num('미입력')===n?'미입력':main}${num('미입력')&&num('미입력')<n?'<small>미입력 '+num('미입력')+'명</small>':''}</div>
        <div class="pa-track" role="img" aria-label="${detail}" title="${detail}">${labels.map(k=>`<i title="${k} ${num(k)}명 · ${pct(num(k),n)}" style="flex:${num(k)};background:${colors[k]};color:${['남','여','외국인'].includes(k)?'#fff':'#10233d'}"><b>${num(k)}<span>명</span></b></i>`).join('')}</div>
        <div class="pa-detail">${labels.map(k=>`<span><i style="background:${colors[k]}"></i>${k} ${num(k)}명 · ${pct(num(k),n)}</span>`).join('')}</div></td>`;
    }
    const tips=[];
    if(groups.length>1&&d.status==='편성 중'){
      const lo=Math.min(...sizes),hi=Math.max(...sizes);
      const room=n=>groups[sizes.indexOf(n)].cls+'반';
      if(hi-lo>=2)tips.push(d.left?room(lo)+'에 미배정 학생을 먼저 배정하면 인원 차이를 줄일 수 있습니다.':
        room(hi)+'과 '+room(lo)+'의 인원이 '+(hi-lo)+'명 차이 납니다. 배정을 조정해 보세요.');
      if(!d.left&&total&&groups.every(c=>c.students.length&&!new Map(c.stats.learning).get('미입력'))){
        const nums=groups.map(c=>new Map(c.stats.learning).get('미도달')||0);
        const gap=Math.max(...nums)-Math.min(...nums);
        if(gap>=2)tips.push('기초학력 미도달 인원이 반별로 최대 '+gap+'명 차이 납니다. 학습 지원 계획을 확인하세요.');
      }
    }
    return `<div class="pa-head"><strong>학급 구성 분석</strong><span>배정 ${total}명 기준 · 미배정 ${d.left}명 제외</span>
      <label><input type="checkbox"> 세부 수치</label></div>
      <div class="p-table pa-panel"><table style="min-width:${216+groups.length*252}px"><thead><tr><th>분석 항목</th>${groups.map(c=>`<td>${c.cls}반　${c.students.length}명</td>`).join('')}</tr></thead>
      <tbody>${rows.map(([label,key,keys])=>`<tr><th scope="row">${label}${legend(key,keys)}</th>${groups.map(c=>cell(c,key,keys)).join('')}</tr>`).join('')}</tbody></table></div>
      ${tips.length?'<div class="pa-note"><b>개선사항</b><div>'+tips.join('<br>')+'</div></div>':''}`;
  }
  function settings(d){
    return `<form class="p-strip"><b>${d.year}학년도 ${d.grade}학년 ${d.total}명 → ${+d.year+1}학년도 ${d.grade+1}학년</b>
    <label>학급 수 <input name="rooms" type="number" min="1" max="20" required value="${d.rooms||1}"></label>
    <output>평균 ${(d.total/(d.rooms||1)).toFixed(1)}명</output>
    <label>시작 <input type="date" name="start" required value="${esc(d.start)}"></label>
    <label>마감 <input type="date" name="end" required value="${esc(d.end)}"></label>
    <button class="p-main" ${d.status==='편성 중'?'':'disabled'}>설정 저장</button></form>`;
  }
  function promote(d){
    return `${d.lead?`<div class="p-strip">${overview.map(s=>btn('grade-'+s.grade,s.grade+'학년 · '+s.status+' '+(s.total-s.left)+'/'+s.total)).join('')}
    ${btn('batch','일괄 진급',overview.some(s=>s.status!=='확정'||s.changed))}
    ${btn('promote','이 학년 진급',d.status!=='확정'||d.changed,'p-main')}${btn('excel','명렬표 Excel',d.status==='편성 중'||d.changed)}</div>`:''}
    ${d.status==='편성 중'?'<p>확정 대기 중</p>':`<details open><summary>확정 명렬표</summary><div class="p-rooms">${d.groups.map(c=>`<article><h3>${c.cls}반 · ${c.students.length}명</h3>${c.students.map(s=>'<p>'+s.no+'　'+esc(s.name)+' '+esc(s.english)+'</p>').join('')}</article>`).join('')}</div></details>${analysis(d)}`}`;
  }
  function grad(d){
    const rows=d.students.slice().sort((a,b)=>a.from.localeCompare(b.from,'ko',{numeric:true})||a.no-b.no);
    const today=new Date(Date.now()+32400000).toISOString().slice(0,10);
    const done=rows.filter(s=>s.date&&s.date<=today).length;
    return `<form><div class="p-strip"><strong>졸업생 ${done}명 · 재학생 ${rows.length-done}명</strong>
    <label><input type="checkbox" name="only"> 졸업생만</label>
    ${d.lead?'<label>졸업일 <input type="date" name="date" required></label><button class="p-main">졸업 처리</button>'+btn('excel','명렬표 Excel'):''}</div>
    <div class="p-table"><table><thead><tr><th>학급</th><td>번호</td><td>이름</td><td>상태</td><td>처리 보류</td></tr></thead><tbody>
    ${rows.map(s=>`<tr data-done="${!!s.date&&s.date<=today}"><th>${esc(s.from)}</th><td>${s.no}</td><td>${esc(s.name)}　${esc(s.english)}</td>
    <td>${s.date?(s.date<=today?'졸업 ':'예정 ')+esc(s.date):d.holds.includes(s.id)?'보류':'대상'}</td>
    <td>${s.date?'—':`<input type="checkbox" aria-label="${esc(s.name)} 보류" name="hold" value="${esc(s.id)}" ${d.holds.includes(s.id)?'checked':''} ${d.lead?'':'disabled'}>`}</td></tr>`).join('')}</tbody></table></div></form>`;
  }
  function size(){
    const el=find('.p-scroll');
    if(el)el.style.height=Math.max(390,innerHeight-el.getBoundingClientRect().top-scrollY-12)+'px';
  }
  function paint(){
    const pos=new Map([...root.querySelectorAll('[data-id]')].map(el=>[el.dataset.id,el.getBoundingClientRect()]));
    const showDetails=find('.pa-head input')?.checked;
    const bottom=find('.p-scroll')?.scrollTop>100;
    const offsets=[...root.querySelectorAll('article,.p-rooms,.p-table')].map(e=>[e.scrollLeft,e.scrollTop]);
    if(!actives().includes(mode))mode=data.grade===6?'grad':'board';
    const d=data;
    const title=mode==='grad'?d.year+'학년도 졸업 처리':(+d.year+1)+'학년도 '+(d.grade+1)+'학년 '+(mode==='board'?'반편성':tabs[mode]);
    root.innerHTML=`<div class="p-head"><h2>${title}</h2>
    ${d.lead&&mode!=='grad'?`<select aria-label="기준 학년">${[1,2,3,4,5].map(g=>'<option value="'+g+'" '+(g===d.grade?'selected':'')+'>현재 '+g+'학년</option>').join('')}</select>`:''}
    <span>${d.grade===6?'':d.status}</span><small class="p-people"></small><small role="status" class="p-state"></small><span class="p-grow"></span>
    <nav>${actives().map(k=>btn(k,tabs[k],false,k===mode?'p-main':'')).join('')}</nav></div>
    ${({board,settings,promote,grad})[mode](d)}<dialog></dialog>`;
    if(showDetails&&find('.pa-head input'))find('.pa-head input').checked=true;
    status();size();
    if(bottom&&find('.p-scroll'))find('.p-scroll').scrollTop=find('.p-scroll').clientHeight;
    root.querySelectorAll('article,.p-rooms,.p-table').forEach((e,i)=>offsets[i]&&e.scrollTo(...offsets[i]));
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)root.querySelectorAll('[data-id]').forEach(el=>{
      const p=pos.get(el.dataset.id),r=el.getBoundingClientRect();
      if(p)el.animate([{transform:'translate('+(p.x-r.x)+'px,'+(p.y-r.y)+'px)'},{transform:'none'}],{duration:250,easing:'ease-out'});
    });
  }
  const all=()=>[...data.waiting,...data.groups.flatMap(c=>c.students)];
  function pick(id){
    const s=all().find(s=>s.id===id),dlg=find('dialog');
    const options=data.groups.filter(c=>!c.students.includes(s)).map(c=>btn('to-'+c.cls,c.cls+'반')).join('');
    dlg.innerHTML=`<h3>${esc(s.name)}　${esc(s.english)}</h3><p>기존 ${esc(s.from)} ${s.own?s.current+'번 · '+esc(s.birth):''}</p>
    ${data.editable&&!data.changed?options+(s.own&&s.no?btn('to-0','배정 취소'):''):''}${btn('close','닫기')}`;
    dlg.dataset.student=id;dlg.onclose=()=>{if(queued&&!busy)sync();};dlg.showModal();
  }
  root.addEventListener('click',e=>{
    const el=e.target.closest('button');if(!el||busy)return;
    const a=el.dataset.action;
    if(a==='retry')return open();
    if(!data||!a&&!el.dataset.id)return;
    if(el.dataset.id)return pick(el.dataset.id);
    if(Object.hasOwn(tabs,a))return open(a==='grad'?6:data.grade===6?1:data.grade,a);
    if(a.startsWith('grade-'))return open(+a.slice(6),'promote');
    if((a==='down'||a==='up') && getComputedStyle(find('.p-scroll')).overflowY==='visible')
      return find(a==='down'?'.p-page:last-child':'.p-page:first-child').scrollIntoView();
    if(a==='down'||a==='up')return find('.p-scroll').scrollTo({top:a==='down'?find('.p-scroll').clientHeight:0,behavior:'smooth'});
    if(a==='fold'){fold=!fold;paint();return;}
    if(a==='close')return find('dialog').close();
    if(a.startsWith('to-')){
      const dlg=find('dialog');dlg.close();return save('move',{id:dlg.dataset.student,to:+a.slice(3)});
    }
    if(a==='undo')return save(a,{id:data.undo,moveVersion:data.undoVersion});
    if(a==='excel')return save(a);
    if(a==='unlock'){const reason=prompt('확정 해제 사유');if(reason?.trim())save(a,{reason});}
    if(a==='confirm'&&confirm(data.groups.map(c=>c.cls+'반 '+c.students.length+'명').join(' · ')+'\n학년 전체를 확정하고 잠글까요?'))save(a);
    if(a==='promote'&&confirm(data.grade+'학년의 차년도 학적을 생성할까요?'))save(a);
    if(a==='batch'&&confirm('1~5학년 전체의 차년도 학적을 생성할까요?'))save(a,{versions:Object.fromEntries(overview.map(d=>[d.grade,d.version]))});
  });
  root.addEventListener('change',e=>{
    if(e.target.matches('select'))open(+e.target.value,mode);
    if(e.target.name==='only')root.querySelectorAll('[data-done="false"]').forEach(el=>el.hidden=e.target.checked);
  });
  root.addEventListener('input',e=>{
    if(e.target.form&&e.target.name!=='only')e.target.form.classList.add('dirty');
    if(e.target.name==='rooms')find('output').textContent=e.target.valueAsNumber>0?'평균 '+(data.total/e.target.valueAsNumber).toFixed(1)+'명':'—';
  });
  root.addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    if(mode==='settings')save('settings',{rooms:+f.get('rooms'),start:f.get('start'),end:f.get('end')});
    if(mode==='grad'){
      const holds=f.getAll('hold'),n=data.students.filter(s=>!s.date).length-holds.length;
      if(confirm(f.get('date')+' 기준 '+n+'명 졸업, '+holds.length+'명 보류로 처리할까요?'))save('graduate',{holds,date:f.get('date')});
    }
  });
  function clearDrag(){
    drag=null;root.classList.remove('dragging');find('.drop')?.classList.remove('drop');
    if(queued&&!busy)sync();
  }
  root.addEventListener('dragstart',e=>{
    const el=e.target.closest('[data-id]');if(!el||!data.editable||busy)return e.preventDefault();
    drag=el.dataset.id;e.dataTransfer.setData('text/plain','move');root.classList.add('dragging');
  });
  root.addEventListener('dragover',e=>{
    const zone=e.target.closest('[data-to]');if(!drag||!zone)return;
    e.preventDefault();find('.drop')?.classList.remove('drop');zone.classList.add('drop');
  });
  root.addEventListener('drop',e=>{
    e.preventDefault();const zone=e.target.closest('[data-to]');
    if(zone&&drag)save('move',{id:drag,to:+zone.dataset.to});clearDrag();
  });
  root.addEventListener('dragend',clearDrag);
  RENDER.promotion=()=>{if(!controller)open();};
  new MutationObserver(()=>{if(!root.classList.contains('active'))stop();}).observe(root,{attributes:true,attributeFilter:['class']});
  document.addEventListener('promotion-access',()=>{
    const menu=document.querySelector('[data-tab="promotion"]');
    if(menu)menu.hidden=!access()||!document.querySelector('[data-go="cls"].active');
    if(curTab==='promotion')open();
  });
  document.addEventListener('cloud-change',stop);
  window.addEventListener('resize',size);
  window.addEventListener('offline',()=>{live=false;status();});
  window.addEventListener('online',()=>{if(data)open(data.grade,mode);});
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted&&curTab==='promotion')open();});
})();
