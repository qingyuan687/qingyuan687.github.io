const $ = id => document.getElementById(id);
const base='/api/monitor';
const phases={CHAT:'对话', IDLE:'待机', BLINDPATH_NAV:'沿盲道行进', SEEKING_CROSSWALK:'寻找斑马线', WAIT_TRAFFIC_LIGHT:'等待信号灯', CROSSING:'通过斑马线', SEEKING_NEXT_BLINDPATH:'寻找下一段盲道', RECOVERY:'重新定位', ITEM_SEARCH:'寻物', TRAFFIC_LIGHT_DETECTION:'识别信号灯'};
const phase = key => phases[key] || key || '阶段未采集';
let active=null, session=null, live=[], cursor=0, timer=null, inspecting=false, follow=true, polling=false;
let selectedEventId=null, timelineSig='', knownEventIds=new Set();
function highlightSelectedEvent(){
  const list=$('timeline');
  if(!list) return;
  for(const b of list.querySelectorAll('button')){
    b.classList.toggle('is-selected', Boolean(selectedEventId && b.dataset.eventId===selectedEventId));
  }
}
async function request(path, method='GET', body){
  const r=await fetch(base+path,{method,cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  if(!r.ok) throw Error((await r.json()).detail || '请求失败');
  return r.json();
}
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
function options(el,items,value,label,empty){
  const prev=el.value, nodes=items.map(x=>new Option(label(x),value(x)));
  el.replaceChildren(...(nodes.length?nodes:[new Option(empty,'')]));
  if(nodes.some(x=>x.value===prev)) el.value=prev;
}
function photo(url,title){
  $('frameTitle').textContent=title;
  const img=$('reviewFrame');
  if(url && img.getAttribute('src')!==url) img.src=url;
  if(!url) img.removeAttribute('src');
  img.hidden=!url; $('noFrame').hidden=!!url;
}
$('reviewFrame').onerror=()=>{ $('reviewFrame').hidden=true; $('noFrame').hidden=false; };
function stop(){clearInterval(timer);timer=null;$('play').textContent='播放';}
function seek(ts,event){
  inspecting=false;cursor=ts;
  selectedEventId=event?.id || null;
  highlightSelectedEvent();
  const frames=session?.frames || [];
  const f=frames.findLast(x=>x.ts<=ts);
  const url=event?event.frame_url:(f && ts-f.ts<2000?f.url:null);
  photo(url,event?describe(event):'测试采样画面');
  $('seek').value=ts;
  $('position').textContent=((ts-session.started_at)/1000).toFixed(1)+' 秒';
}
function describe(e){return clock(e.ts)+'　'+phase(e.state)+(e.kind==='state'?'': ' · '+e.text)+(e.note?' · '+e.note:'');}
function inspect(e){
  if(!e){$('monitorStatus').textContent='这条提示尚无可用的决策记录';return;}
  stop();inspecting=true;
  selectedEventId=e.id || null;
  highlightSelectedEvent();
  photo(e.frame_url,describe(e));
  $('frameTitle').scrollIntoView({block:'nearest'});
}
$('inspect').onclick=()=>inspect(live.find(e=>e.id===$('liveDecision').value));
$('lastGuideButton').onclick=()=>inspect(live.findLast(e=>e.kind==='guidance' && e.text===$('lastGuide').textContent));
async function detail(){
  const id=$('sessions').value;
  if(!id)return;
  const data=await request('/sessions/'+id);
  if(id!==$('sessions').value)return;
  const changed=session?.id!==id;session=data;
  const end=data.ended_at ?? Math.max(data.started_at,...data.frames.slice(-1).map(f=>f.ts),...data.events.slice(-1).map(e=>e.ts));
  Object.assign($('seek'),{min:data.started_at,max:end,disabled:!data.frames.length});
  $('play').disabled=!data.frames.length;$('addMark').disabled=$('exportReport').disabled=false;
  if(changed || (!inspecting && !timer && follow))seek(end);
  const list=$('timeline');
  if(changed){
    knownEventIds=new Set();
    timelineSig='';
    selectedEventId=null;
  }
  const rev=[...data.events].reverse();
  const nextSig=id+'|'+rev.map(e=>e.id+':'+(e.note||'')).join(',');
  if(nextSig!==timelineSig){
    const prevScroll=list.scrollTop;
    const isInitial=!timelineSig;
    const nextIds=new Set();
    list.replaceChildren();
    for(const e of rev){
      nextIds.add(e.id);
      const b=document.createElement('button');
      b.dataset.eventId=e.id;
      b.dataset.kind=e.kind || 'guidance';
      b.textContent=describe(e);
      if(!isInitial && !knownEventIds.has(e.id)) b.classList.add('is-new');
      b.onclick=()=>{stop();follow=false;seek(e.ts,e)};
      list.append(b);
    }
    if(!rev.length) list.textContent='等待导航事件或观察标记';
    knownEventIds=nextIds;
    timelineSig=nextSig;
    if(!isInitial && prevScroll>0) list.scrollTop=prevScroll;
    highlightSelectedEvent();
  }
  const labels=[...$('markType').options].map(o=>o.value);
  $('counts').textContent=['导航提示 '+data.events.filter(e=>e.kind==='guidance').length,...labels.map(k=>k+' '+data.events.filter(e=>e.kind==='mark'&&e.text===k).length)].join(' · ');
}
$('sessions').onchange=()=>{stop();follow=true;inspecting=false;detail().catch(error)};
$('seek').oninput=()=>{stop();follow=false;seek(Number($('seek').value))};
$('play').onclick=()=>{
  if(timer){stop();return}follow=false;
  const end=Number($('seek').max);
  if(cursor>=end)seek(session.started_at);
  const start=cursor, wall=performance.now();$('play').textContent='暂停';
  timer=setInterval(()=>{const t=Math.min(end,start+performance.now()-wall);seek(t);if(t>=end)stop()},120);
};
function error(e){$('monitorStatus').textContent=String(e.message || e)}
async function refresh(){
  const [l,h,c]=await Promise.all([request('/live'),request('/sessions'),fetch('/api/camera/status',{cache:'no-store'}).then(r=>r.json())]);
  active=l.active_session;live=l.events;
  $('phase').textContent=c.esp32_connected && l.state ? phase(l.state) : '等待导航';
  $('toggleTest').textContent=active?'结束测试':'开始测试';$('toggleTest').disabled=false;
  $('diagnosis').textContent=[c.esp32_connected?'眼镜已连接':'眼镜未连接',c.last_frame_at && c.server_time-c.last_frame_at<4000?'服务端正在收帧':'服务端暂无新帧',$('canvas').dataset.lastFrameAt && Date.now()-Number($('canvas').dataset.lastFrameAt)<4000?'浏览器正在显示':'浏览器暂无新画面'].join('　›　');
  options($('liveDecision'),[...live].reverse(),x=>x.id,describe,'尚无决策');
  $('inspect').disabled=!live.length;
  options($('sessions'),h.sessions,x=>x.id,x=>new Date(x.started_at).toLocaleString()+(x.ended_at?' · 已结束':' · 记录中'),'暂无记录');
  if(l.error)error(l.error);
  if($('sessions').value && (!session || session.id!==$('sessions').value || !session.ended_at))await detail();
}
$('toggleTest').onclick=async()=>{
  const b=$('toggleTest');b.disabled=true;
  try{const r=await request(active?'/sessions/'+active+'/stop':'/sessions','POST');stop();await refresh();$('sessions').value=r.id;follow=true;await detail();$('monitorStatus').textContent=r.ended_at?'测试已保存':'正在记录测试';}catch(e){error(e)}finally{b.disabled=false}
};
$('addMark').onclick=async()=>{
  if(!session)return;
  const b=$('addMark');b.disabled=true;
  try{const payload={text:$('markType').value,note:$('observation').value};if(!follow || session.ended_at)payload.ts=Math.round(cursor);
  await request('/sessions/'+session.id+'/marks','POST',payload);$('observation').value='';await detail();$('monitorStatus').textContent='标记已保存';}catch(e){error(e)}finally{b.disabled=false}
};
$('exportReport').onclick=()=>{if(session)location.href=base+'/sessions/'+session.id+'/report.csv'};
async function poll(){if(polling)return;polling=true;try{await refresh()}catch(e){error(e)}finally{polling=false}}
poll();setInterval(poll,2500);
