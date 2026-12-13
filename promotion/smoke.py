from pathlib import Path
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as pl:
 b=pl.chromium.launch(executable_path=os.environ.get('CHROME_BIN'))
 p=b.new_page(viewport={'width':2048,'height':1004})
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_content('<header style="height:160px"></header><main><section class="tab active" id="tab-promotion"></section></main>')
 p.add_style_tag(path='style.css')
 p.add_style_tag(path='promotion/ui.css')
 p.add_script_tag(content="""var Cloud={user:{getIdToken:async()=>''},isAdmin:()=>false,realAdmin:()=>false},promotionAccess=()=>({year:'2026'}),TAB_GUARDS={},RENDER={},curTab='promotion';
 let stats={summary:['분포','지원']};for(let k of ['sex','learning','mig','origin','diet','health','support','dodream','countries'])stats[k]=[['미입력',14]];
 let groups=[1,2,3].map(cls=>({cls,stats,students:Array.from({length:14},(_,i)=>({id:cls+'-'+i,no:i+1,name:'예시학생',english:'Example',from:'1-1',sex:'m'}))}));
 let d={version:1,lead:true,grade:1,rooms:3,year:'2026',progress:[{cls:1,total:43,done:42}],total:43,left:1,waiting:[{id:'x',name:'가상학생',from:'1-1',own:true}],groups,editable:true,status:'편성 중'};
 window.fetch=async(_,opts)=>{
 const q=JSON.parse(opts.body);
 if(q.action==='watch')return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify({people:['test']})+'\\n'))}}));
 if(q.action==='move'){groups[q.to-1].students.push({...d.waiting.pop(),no:15});d.left=0;d.version++}
 return new Response(JSON.stringify({...d,grade:q.grade||1,students:groups[0].students,holds:[]}));
 };""")
 p.add_script_tag(content=Path('promotion/ui.js').read_text().replace("const endpoint = ''","const endpoint = '/test'"))
 p.evaluate("RENDER.promotion()")
 p.set_default_timeout(3000)
 p.wait_for_selector('.p-student')
 print(p.evaluate("[...document.querySelectorAll('.p-page,.p-rooms,article,.p-table')].map(el=>[el.clientWidth,el.clientHeight,el.scrollWidth,el.scrollHeight])"))
 p.locator('[data-id="x"]').drag_to(p.locator('[data-to="1"]'))
 p.wait_for_selector('[data-to="1"] [data-id="x"]')
 p.evaluate("d.waiting.push(groups[0].students.pop());d.version++;d.left=1;")
 p.locator('[data-action="board"]').click()
 p.wait_for_selector('[data-to="0"] [data-id="x"]')
 p.locator('[data-id="x"]').click()
 p.locator('[data-action="to-1"]').click()
 p.wait_for_selector('[data-to="1"] [data-id="x"]')
 p.locator('[data-action="down"]').click()
 p.wait_for_timeout(850)
 assert p.locator('.p-scroll').evaluate('el=>Math.abs(el.scrollTop-el.clientHeight)<2')
 print('analysis scroll',p.locator('.p-scroll').evaluate('el=>[el.scrollTop,el.clientHeight]'))
 p.locator('[data-action="up"]').click()
 p.wait_for_timeout(700)
 for wh in [(1440,706),(1024,768),(390,844)]:
  p.set_viewport_size({'width':wh[0],'height':wh[1]});p.wait_for_timeout(120)
  assert p.evaluate('document.body.scrollWidth<=innerWidth')
  print(wh,p.evaluate('[document.body.scrollWidth,document.querySelector(".p-scroll").clientHeight]'))
 p.set_viewport_size({'width':1440,'height':780})
 for action,selector in [('settings','output'),('promote','[data-action="batch"]'),('grad','input[name="date"]')]:
  p.locator('[data-action="'+action+'"]').click();p.wait_for_selector(selector)
 print('errors',errors);assert not errors
 b.close()
