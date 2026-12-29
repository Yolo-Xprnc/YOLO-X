let S = null; // server state
let selectedCats = new Set();
let selectedRoomExp = {}; // roomId -> expId chosen in that room's checklist (one at a time, for claiming)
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
// Checklist item: one active tick per user+experience (no repeats/double
// points), but a tick can be unselected — challenged or ticked by mistake —
// which removes its points and frees it to be selected again later.
function expCard(e){
  const done = isDone(e);
  return `<label class="check-item${done?' ticked':''}">
    <input type="checkbox" ${done?'checked':''} onchange="tickDone('${e.id}',this)"
      aria-label="${done?'Ticked — unselect: ':'Tick as done: '}${esc(e.title)}">
    <span class="check-body"><span class="check-title">${esc(e.title)} <span class="pts">+${e.points}</span>${done?' <span class="badge verified">Done ✓</span>':''}</span>
    <span class="meta">${esc(e.place)}<br>
    ${e.pctDone}% of people have done this${e.pctIsEstimate?' (early estimate)':''} · ${e.doneBy} on Yolo-X${done?' · ticked — tap to unselect (points removed)':''}</span></span></label>`;
}
window.tickDone=(id,box)=>{
  const e=S.catalog.find(x=>x.id===id), title=e?e.title:'this experience';
  if(box.checked){
    if(!confirm(`Tick "${title}" as done?\n\nYou can unselect it later if you ticked by mistake — unselecting removes its points.`)){
      box.checked=false; return;
    }
    act('/api/toggle-done',{expId:id,done:true});
  } else {
    if(!confirm(`Unselect "${title}"?\n\nIts ${e?e.points:''} points will be removed, along with any room claim for it. You can select it again later.`)){
      box.checked=true; return;
    }
    act('/api/toggle-done',{expId:id,done:false});
  }
};
// Kept for Level Up's "I did it" button — same tick, with confirmation.
window.toggleDone=(id,done)=>{
  const e=S.catalog.find(x=>x.id===id);
  if(e && isDone(e)) return toast('Already selected — unselect it in the checklist first if you want to pick it again.');
  if(!confirm(`Tick "${e?e.title:'this experience'}" as done?\n\nYou can unselect it later if you ticked by mistake — unselecting removes its points.`)) return;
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
    <p class="hint">Your checklist, grouped by category. Tick what you have done. Ticked by mistake, or challenged? Tap again to unselect — points are removed and you can select it again later.</p>`;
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
// Room checklist: same grouped checklist as Solo, per room. Each experience
// shows its state for the current user — available to select, already ticked
// (solo), or already claimed in this room. A ticked/claimed item cannot be
// selected again while active, but tapping it unselects it (challenged or
// ticked by mistake): claim + points are removed and it can be selected
// again later. Selecting one available item arms the photo-proof claim.
function roomChecklist(r){
  const myClaims={};
  for(const c of r.claims) if(c.playerId===S.me.id && c.expId && !myClaims[c.expId]) myClaims[c.expId]=c;
  const sel=selectedRoomExp[r.id];
  const item=e=>{
    const claim=myClaims[e.id], done=isDone(e), taken=!!claim||done, chosen=!taken&&sel===e.id;
    const badge=claim?` <span class="badge ${esc(claim.verdict)}">Claimed in this room · ${esc(claim.verdict)}</span>`
      :done?' <span class="badge verified">Ticked ✓</span>'
      :chosen?' <span class="badge selected-badge">Selected</span>':'';
    const note=claim?`claimed (${claim.verdict}) — tap to unselect/withdraw`
      :done?'ticked — tap to unselect'
      :chosen?'selected — add photo proof below, then Claim it':'tap to select for claiming';
    return `<label class="check-item room-check${taken?' ticked':''}${chosen?' selected':''}" data-room-check="${r.id}" data-exp="${e.id}">
      <input type="checkbox" ${taken||chosen?'checked':''}
        onchange="${taken?`unselectRoomExp('${r.id}','${e.id}','${claim?claim.id:''}',this)`:`selectRoomExp('${r.id}','${e.id}',this)`}"
        aria-label="${taken?'Selected — unselect: ':'Select to claim: '}${esc(e.title)}">
      <span class="check-body"><span class="check-title">${esc(e.title)} <span class="pts">+${e.points}</span>${badge}</span>
      <span class="meta">${esc(e.place)} · ${e.pctDone}% have done this · ${note}</span></span></label>`;
  };
  return groupedByCategory(S.catalog).map(([cat,items])=>{
    const locked=items.filter(e=>myClaims[e.id]||isDone(e)).length; // active selections
    return `<details class="check-group room-group"><summary><b>${esc(cat)}</b>
      <span class="badge">${locked}/${items.length} selected</span></summary>
      ${items.map(item).join('')}</details>`;
  }).join('');
}
window.selectRoomExp=(roomId,expId,box)=>{
  // One selection at a time per room (it feeds the single claim + photo below).
  if(box.checked) selectedRoomExp[roomId]=expId;
  else if(selectedRoomExp[roomId]===expId) delete selectedRoomExp[roomId];
  document.querySelectorAll(`[data-room-check="${roomId}"]`).forEach(el=>{
    const on=el.dataset.exp===selectedRoomExp[roomId];
    el.classList.toggle('selected',on);
    const input=el.querySelector('input[type=checkbox]');
    const exp=S.catalog.find(x=>x.id===el.dataset.exp);
    if(input && exp && !isDone(exp)) input.checked=on; // leave ticked/claimed items checked
  });
  const e=S.catalog.find(x=>x.id===selectedRoomExp[roomId]);
  const el=$('claimSelected-'+roomId);
  if(el) el.textContent=e?`Selected: ${e.title} (+${e.points}) — add photo proof, then Claim it.`
    :'Nothing selected yet — tick one available experience above.';
};
window.unselectRoomExp=(roomId,expId,claimId,box)=>{
  const e=S.catalog.find(x=>x.id===expId), title=e?e.title:'this experience';
  if(box.checked) return; // only unchecking unselects
  const what=claimId?'Your claim in this room (with its votes and competition points) and the tick will be removed.'
    :'The tick and its points will be removed.';
  if(!confirm(`Unselect "${title}"?\n\n${what} You can select it again later.`)){ box.checked=true; return; }
  if(claimId) act('/api/rooms/unclaim',{roomId,claimId});
  else act('/api/toggle-done',{expId,done:false});
};
window.withdrawClaim=(roomId,claimId)=>{
  const room=S.myRooms.find(r=>r.id===roomId), c=room&&room.claims.find(x=>x.id===claimId);
  if(!c) return;
  if(!confirm(`Unselect "${c.title}"?\n\nYour ${c.verdict} claim and its ${c.points} competition points will be removed. You can select it again later — a reclaim goes through believe/challenge fresh.`)) return;
  act('/api/rooms/unclaim',{roomId,claimId});
};
function roomHtml(r){
  const others=r.members.filter(m=>m.id!==S.me.id);
  const selExp=S.catalog.find(e=>e.id===selectedRoomExp[r.id] && !isDone(e));
  return `<div class="card"><h3>${esc(r.name)} <span class="badge">Code: ${esc(r.code)}</span></h3>
  <p class="hint">Share the code — friends join from this same link, no Muse needed.</p>
  <h4>Leaderboard — most unique life</h4>
  <table>${r.leaderboard.map((m,i)=>`<tr><td>${i+1}. ${esc(m.name)}</td><td>${m.competitionPoints} comp pts</td><td>${m.points} total · ${esc(m.tier)}</td></tr>`).join('')}</table>
  <h4>Room checklist — claim an experience</h4>
  <p class="hint">Grouped by category — tap a category to open it. Tick one available experience to select it.
  Anything you have already ticked or claimed shows its state and cannot be selected again while active —
  tap it to unselect (e.g. if challenged or ticked by mistake); points are removed and you can select it again later.</p>
  ${roomChecklist(r)}
  <p class="hint" id="claimSelected-${r.id}">${selExp?`Selected: ${esc(selExp.title)} (+${selExp.points}) — add photo proof, then Claim it.`:'Nothing selected yet — tick one available experience above.'}</p>
  <input id="claimCustom-${r.id}" placeholder="…or write your own experience">
  <label class="hint">Photo proof (optional, small image)<input type="file" accept="image/*" id="claimPhoto-${r.id}"></label>
  <button class="primary" onclick="claim('${r.id}')">Claim it</button>
  <h4>Invite a friend to do one together</h4>
  <p class="hint">Only experiences you have not ticked or claimed yet.</p>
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
    ${mine?`<button class="small" onclick="withdrawClaim('${r.id}','${c.id}')">Unselect / withdraw claim</button>`
    :`<button class="small primary" onclick="verdict('${r.id}','${c.id}',true)">Believe it ✓</button>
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
  const expId=selectedRoomExp[roomId]||null;
  const exp=expId?S.catalog.find(e=>e.id===expId):null;
  if(custom && exp) return toast('Pick one: either the checklist selection or your own written experience, not both.');
  if(!custom && !exp) return toast('Tick one available experience in the room checklist first — or write your own.');
  if(exp && isDone(exp)) return toast('Already selected — unselect it first if you want to claim it again.');
  const label=custom||exp.title;
  if(!confirm(`Claim "${label}" in this room?

You can unselect it later (e.g. if challenged) — unselecting removes the claim and its points.`)) return;
  const file=$('claimPhoto-'+roomId).files[0];
  const send=photo=>{ delete selectedRoomExp[roomId];
    act('/api/rooms/claim',{roomId,expId:custom?null:expId,customTitle:custom||null,photo}); };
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
