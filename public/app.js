let S = null; // server state
let selectedCats = new Set();
let ownerKey = sessionStorage.getItem('yolox-owner') || '';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg){ const t=$('toast'); t.textContent=msg; t.style.display='block'; setTimeout(()=>t.style.display='none',4200); }
async function api(path, body){
  const r = await fetch(path,{method: body?'POST':'GET',headers:{'Content-Type':'application/json',
    'x-token':localStorage.getItem('yolox-token')||'','x-owner-key':ownerKey},
    body: body?JSON.stringify(body):undefined});
  const data = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error||'Something went wrong');
  return data;
}
async function refresh(){ S = await api('/api/state'); render(); }
async function act(path, body){ try{ S = await api(path, body); if(S.notice) toast(S.notice); render(); }
  catch(e){ toast(e.message); } }

$('authBtn').onclick = async () => {
  try{ const r = await api('/api/register',{name:$('authName').value,pin:$('authPin').value});
    localStorage.setItem('yolox-token', r.token); await refresh(); toast('Welcome to Yolo-X, '+r.me.name+'!');
  }catch(e){ toast(e.message); }
};
document.querySelectorAll('#tabs button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('active',x===b));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('hidden',t.id!=='tab-'+b.dataset.tab));
});
$('createRoom').onclick=()=>act('/api/rooms/create',{name:$('roomName').value});
$('joinRoom').onclick=()=>act('/api/rooms/join',{code:$('joinCode').value});
$('subBtn').onclick=()=>act('/api/submit',{title:$('subTitle').value,category:$('subCategory').value,place:$('subPlace').value});
$('ownerBtn').onclick=async()=>{ ownerKey=$('ownerKey').value; sessionStorage.setItem('yolox-owner',ownerKey);
  try{ await refresh(); toast(S.reviewQueue?'Curation unlocked.':'That owner key was not accepted.'); }catch(e){ toast(e.message);} };

function standing(){
  if(!S.me || S.playerCount<2) return 'Invite friends to see where you stand among players.';
  const better = S.players.filter(p=>p.points>S.me.points).length;
  const pct = Math.max(1, Math.round(100*(better+1)/S.playerCount));
  return `Top ${pct}% of ${S.playerCount} players worldwide on Yolo-X`;
}
function render(){
  const loggedIn = !!S.me;
  $('auth').classList.toggle('hidden', loggedIn);
  $('tabs').classList.toggle('hidden', !loggedIn);
  $('app').classList.toggle('hidden', !loggedIn);
  $('meBar').innerHTML = loggedIn ? `<span class="badge">${esc(S.me.name)} · ${S.me.points} pts · ${esc(S.me.tier)}</span>` : '';
  $('history').innerHTML = S.history.map(h=>`<div class="hist"><b>${esc(h.at)}</b> — ${esc(h.text)}</div>`).join('');
  $('catalogMeta').textContent = `Curated catalog: ${S.catalogCount} of max ${S.cap} rarest experiences · ${S.playerCount} players`;
  if(!loggedIn) return;
  if(!selectedCats.size) S.categories.forEach(c=>selectedCats.add(c));
  renderTogether(); renderSolo(); renderLevelUp(); renderSubmit(); renderOwner();
}
const isDone = e => !!(S.me.done||{})[e.id];
// Checklist item: ticking is one-way. A ticked experience is locked for that
// user — it cannot be unticked or picked again (server enforces this too).
function expCard(e){
  const done = isDone(e);
  return `<label class="check-item${done?' ticked':''}">
    <input type="checkbox" ${done?'checked disabled':''} onchange="tickDone('${e.id}',this)"
      aria-label="${done?'Already ticked: ':'Tick as done: '}${esc(e.title)}">
    <span class="check-body"><span class="check-title">${esc(e.title)} <span class="pts">+${e.points}</span>${done?' <span class="badge verified">Done ✓</span>':''}</span>
    <span class="meta">${esc(e.place)}<br>
    ${e.pctDone}% of people have done this${e.pctIsEstimate?' (early estimate)':''} · ${e.doneBy} on Yolo-X${done?' · ticked — cannot be picked again':''}</span></span></label>`;
}
window.tickDone=(id,box)=>{
  const e=S.catalog.find(x=>x.id===id);
  if(!box.checked) return;
  if(!confirm(`Tick "${e?e.title:'this experience'}" as done?\n\nTicks are permanent — once ticked, you cannot untick it or pick it again.`)){
    box.checked=false; return;
  }
  act('/api/toggle-done',{expId:id,done:true});
};
// Kept for Level Up's "I did it" button — same one-way tick, with confirmation.
window.toggleDone=(id,done)=>{
  if(!done) return toast('Ticks are permanent on Yolo-X — a ticked experience cannot be unticked or picked again.');
  const e=S.catalog.find(x=>x.id===id);
  if(e && isDone(e)) return toast('Already ticked — each experience can only be picked once.');
  if(!confirm(`Tick "${e?e.title:'this experience'}" as done?\n\nTicks are permanent — once ticked, you cannot untick it or pick it again.`)) return;
  act('/api/toggle-done',{expId:id,done:true});
};
// Experiences grouped by category, in catalog order — used by the checklist
// and by the claim/invite pickers (which only offer unticked experiences).
function groupedByCategory(list){
  return S.categories.map(cat=>[cat,list.filter(e=>e.category===cat)]).filter(([,items])=>items.length);
}
function groupedOptions(list){
  if(!list.length) return '<option value="">All ticked — nothing left to pick 🎉</option>';
  return groupedByCategory(list).map(([cat,items])=>
    `<optgroup label="${esc(cat)}">${items.map(e=>`<option value="${e.id}">${esc(e.title)} (+${e.points})</option>`).join('')}</optgroup>`).join('');
}
function renderSolo(){
  const mine=S.catalog.filter(e=>selectedCats.has(e.category));
  const myPts=mine.filter(e=>(S.me.done||{})[e.id]).reduce((s,e)=>s+e.points,0);
  const maxPts=mine.reduce((s,e)=>s+e.points,0);
  $('scorePanel').innerHTML=`<div class="score">${S.me.points}</div><div class="tier">${esc(S.me.tier)}</div>
    <p>${standing()}<br><span class="hint">In your selected interests: ${myPts} of ${maxPts} pts · ${S.me.doneCount} experiences ticked</span></p>
    <p class="hint">Your checklist, grouped by category. Tick what you have done — ticks are permanent: a ticked experience is locked and cannot be picked again.</p>`;
  $('chips').innerHTML=S.categories.map(c=>
    `<button class="chip ${selectedCats.has(c)?'on':''}" onclick="toggleCat('${esc(c)}')">${esc(c)}</button>`).join('');
  $('deck').innerHTML=groupedByCategory(mine).map(([cat,items])=>{
    const ticked=items.filter(isDone).length;
    return `<section class="check-group"><h3>${esc(cat)} <span class="badge">${ticked}/${items.length} ticked</span></h3>
      ${items.map(expCard).join('')}</section>`;
  }).join('')||'<p class="hint">Pick at least one interest.</p>';
}
window.toggleCat=c=>{ selectedCats.has(c)?selectedCats.delete(c):selectedCats.add(c); renderSolo(); };
function renderLevelUp(){
  const notDone=S.catalog.filter(e=>!(S.me.done||{})[e.id]).sort((a,b)=>b.points-a.points);
  const quick=notDone.filter(e=>e.points<=9).slice(0,5), big=notDone.slice(0,8);
  const item=e=>`<div class="exp"><h4>${esc(e.title)} <span class="pts">+${e.points}</span></h4>
    <div class="meta">${esc(e.place)} · only ${e.pctDone}% have done it<br>
    Doing this takes you to <b>${S.me.points+e.points} pts</b></div>
    <button class="small" onclick="toggleDone('${e.id}',true)">I did it ✓</button></div>`;
  $('levelup').innerHTML=`<h3>Quick wins</h3>${quick.map(item).join('')}<h3>Legendary quests</h3>${big.map(item).join('')}`;
}
function renderTogether(){
  const pending=[], plans=[], moments=[];
  for(const r of S.myRooms) for(const i of r.invites){
    if(i.status==='pending'&&i.toId===S.me.id) pending.push({r,i});
    if(i.status==='accepted') plans.push({r,i});
    if(i.status==='completed') moments.push({r,i});
  }
  $('togetherHome').innerHTML = `
    ${pending.length?`<div class="card"><h3>Invites waiting on you</h3>${pending.map(({r,i})=>
      `<p><b>${esc(i.fromName)}</b> invites you: ${esc(i.title)} <span class="hint">(${esc(r.name)})</span><br>
      <button class="small primary" onclick="inviteRespond('${r.id}','${i.id}','accept')">I'm in!</button>
      <button class="small" onclick="inviteRespond('${r.id}','${i.id}','decline')">Can't make it</button></p>`).join('')}</div>`:''}
    ${plans.length?`<div class="card"><h3>Shared plans</h3>${plans.map(({r,i})=>
      `<p>🎉 <b>${esc(i.title)}</b> with ${esc(i.fromId===S.me.id?i.toName:i.fromName)} <span class="hint">(${esc(r.name)})</span><br>
      <button class="small primary" onclick="inviteRespond('${r.id}','${i.id}','complete')">We did it!</button></p>`).join('')}</div>`:''}
    ${moments.length?`<div class="card"><h3>Group moments</h3>${moments.map(({i})=>
      `<p>🏆 ${esc(i.title)} — ${esc(i.fromName)} & ${esc(i.toName)}</p>`).join('')}</div>`:''}`;
  $('rooms').innerHTML=S.myRooms.map(roomHtml).join('')||'<p class="hint">No rooms yet — create one and share the code with friends.</p>';
}
function roomHtml(r){
  const others=r.members.filter(m=>m.id!==S.me.id);
  return `<div class="card"><h3>${esc(r.name)} <span class="badge">Code: ${esc(r.code)}</span></h3>
  <p class="hint">Share the code — friends join from this same link, no Muse needed.</p>
  <h4>Leaderboard — most unique life</h4>
  <table>${r.leaderboard.map((m,i)=>`<tr><td>${i+1}. ${esc(m.name)}</td><td>${m.competitionPoints} comp pts</td><td>${m.points} total · ${esc(m.tier)}</td></tr>`).join('')}</table>
  <h4>Claim an experience</h4>
  <p class="hint">Only experiences you have not ticked yet — each one can be picked once.</p>
  <select id="claimExp-${r.id}">${groupedOptions(S.catalog.filter(e=>!isDone(e)))}</select>
  <input id="claimCustom-${r.id}" placeholder="…or write your own experience">
  <label class="hint">Photo proof (optional, small image)<input type="file" accept="image/*" id="claimPhoto-${r.id}"></label>
  <button class="primary" onclick="claim('${r.id}')">Claim it</button>
  <h4>Invite a friend to do one together</h4>
  <select id="invExp-${r.id}">${groupedOptions(S.catalog.filter(e=>!isDone(e)))}</select>
  <select id="invTo-${r.id}">${others.map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('')||'<option value="">No friends in room yet</option>'}</select>
  <button onclick="invite('${r.id}')">Send invite</button>
  <h4>Claims & proof</h4>
  ${r.claims.map(c=>claimHtml(r,c)).join('')||'<p class="hint">No claims yet. Who has the rarest life?</p>'}
  </div>`;
}
function claimHtml(r,c){
  const yes=Object.values(c.votes).filter(v=>v==='yes').length, no=Object.values(c.votes).filter(v=>v==='no').length;
  const mine=c.playerId===S.me.id;
  return `<div class="exp"><h4>${esc(c.playerName)}: ${esc(c.title)} <span class="pts">+${c.points}</span>
    <span class="badge ${c.verdict}">${c.verdict==='verified'?'photo-verified ✓':c.verdict}</span></h4>
    ${c.photo?`<img class="proof" src="${c.photo}" alt="Photo proof">`:'<p class="meta">No photo proof attached.</p>'}
    <div class="meta">Have you done it too? Yes ${yes} · No ${no}</div>
    <button class="small" onclick="vote('${r.id}','${c.id}',true)">Yes, me too</button>
    <button class="small" onclick="vote('${r.id}','${c.id}',false)">No</button>
    ${mine?'':`<button class="small primary" onclick="verdict('${r.id}','${c.id}',true)">Believe it ✓</button>
    <button class="small" onclick="verdict('${r.id}','${c.id}',false)">Challenge</button>`}
    </div>`;
}
window.vote=(roomId,claimId,yes)=>act('/api/rooms/vote',{roomId,claimId,yes});
window.verdict=(roomId,claimId,believe)=>act('/api/rooms/verdict',{roomId,claimId,believe});
window.inviteRespond=(roomId,inviteId,action)=>{ act('/api/rooms/invite-respond',{roomId,inviteId,action});
  if(action==='complete') toast('🎉 Group moment! Points for everyone.'); };
window.invite=roomId=>{
  if(!$('invExp-'+roomId).value) return toast('Nothing left to pick — you have ticked them all.');
  act('/api/rooms/invite',{roomId,expId:$('invExp-'+roomId).value,toId:$('invTo-'+roomId).value});
};
window.claim=roomId=>{
  const custom=$('claimCustom-'+roomId).value.trim();
  if(!custom && !$('claimExp-'+roomId).value) return toast('Nothing left to claim — you have ticked them all, or write your own.');
  const file=$('claimPhoto-'+roomId).files[0];
  const send=photo=>act('/api/rooms/claim',{roomId,expId:custom?null:$('claimExp-'+roomId).value,customTitle:custom||null,photo});
  if(!file) return send(null);
  const img=new Image(), url=URL.createObjectURL(file);
  img.onload=()=>{ // shrink photo client-side so uploads stay small
    const scale=Math.min(1,900/img.width), cv=document.createElement('canvas');
    cv.width=img.width*scale; cv.height=img.height*scale;
    cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);
    send(cv.toDataURL('image/jpeg',0.72));
  };
  img.src=url;
};
function renderSubmit(){
  $('subCategory').innerHTML=S.categories.map(c=>`<option>${esc(c)}</option>`).join('');
  $('mySubs').innerHTML=S.mySubmissions.length?'<h4>Your submissions</h4>'+S.mySubmissions.map(s=>
    `<p>${esc(s.title)} <span class="badge">${esc(s.status)}</span></p>`).join(''):'';
}
function renderOwner(){
  if(!S.reviewQueue){ $('ownerPanel').innerHTML=ownerKey?'<p class="hint">Key not accepted.</p>':''; return; }
  $('ownerPanel').innerHTML=`
  <h4>Review queue (${S.reviewQueue.length})</h4>
  ${S.reviewQueue.map(s=>`<div class="exp"><h4>${esc(s.title)}</h4>
    <div class="meta">${esc(s.category)} · ${esc(s.place||'')} · by ${esc(s.playerName)} · ${esc(s.status)}</div>
    <button class="small" onclick="review('${s.id}','approve')">Approve (profile/rooms)</button>
    <button class="small primary" onclick="review('${s.id}','promote')">Promote to catalog</button>
    <button class="small" onclick="review('${s.id}','reject')">Reject</button></div>`).join('')||'<p class="hint">Queue empty.</p>'}
  <h4>Most common — retire candidates</h4>
  <table>${S.commonRanking.slice(0,25).map(e=>`<tr><td>${esc(e.title)}${e.retired?' (retired)':''}</td>
    <td>${e.doneBy} done</td><td><button class="small" onclick="retire('${e.id}',${!e.retired})">${e.retired?'Restore':'Retire'}</button></td></tr>`).join('')}</table>`;
}
window.review=(submissionId,action)=>act('/api/admin/review',{submissionId,action});
window.retire=(expId,retire)=>act('/api/admin/retire',{expId,retire});
refresh().catch(e=>toast(e.message));
