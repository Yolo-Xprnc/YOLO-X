let S = null; // server state
let selectedCats = new Set();
let selectedRoomExp = {}; // roomId -> Set of expIds chosen in that room's checklist (multi-select, for batch claiming)
let ownerKey = sessionStorage.getItem('yolox-owner') || '';
// Shareable room invite links: /?room=CODE (case-insensitive). Opening one
// auto-joins that room — immediately if signed in, or right after sign-in.
let pendingRoomCode = (() => {
  const raw = new URLSearchParams(location.search).get('room')
    || new URLSearchParams(location.hash.replace(/^#/, '')).get('room') || '';
  return raw.trim().toUpperCase();
})();
function cleanInviteUrl(){
  const url = new URL(location.href);
  url.searchParams.delete('room');
  if (new URLSearchParams(url.hash.replace(/^#/, '')).has('room')) url.hash = '';
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}
function roomInviteLink(code){
  const base = location.pathname.endsWith('/') ? location.pathname
    : location.pathname.replace(/[^/]*$/, '');
  return location.origin + base + '?room=' + encodeURIComponent(code);
}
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
async function act(path, body){ try{ S = await api(path, body); if(S.notice) toast(S.notice); render(); return true; }
  catch(e){ toast(e.message); return false; } }

$('authBtn').onclick = async () => {
  try{ const r = await api('/api/register',{name:$('authName').value,pin:$('authPin').value});
    localStorage.setItem('yolox-token', r.token); await refresh();
    if(pendingRoomCode) await joinPendingRoom(); // invited: straight into the room
    else toast('Welcome to Yolo-X, '+r.me.name+'!');
  }catch(e){ toast(e.message); }
};
function showTab(name){
  document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('active',x.dataset.tab===name));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('hidden',t.id!=='tab-'+name));
}
document.querySelectorAll('#tabs button').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
async function joinPendingRoom(){
  const code = pendingRoomCode;
  pendingRoomCode = ''; // one attempt only — never re-trigger on refresh
  cleanInviteUrl();
  const note = $('inviteNote'); if(note) note.classList.add('hidden');
  if(!/^[A-Z0-9]{6}$/.test(code)){
    toast('That invite link looks broken — room codes are 6 characters. Ask your friend to resend the link, or enter the code manually below.');
    showTab('together'); return;
  }
  const ok = await act('/api/rooms/join',{code}); // server toast: welcome / already in / no such room
  showTab('together');
  if(ok){
    const room = S.myRooms.find(r=>r.code===code);
    const el = room && $('room-'+room.id);
    if(el) el.scrollIntoView({behavior:'smooth',block:'start'});
  }
}
window.copyInviteLink = async (code) => {
  const room = S && (S.myRooms.find(r=>r.code===code) || (S.allRooms||[]).find(r=>r.code===code));
  const name = room ? room.name : 'our room';
  const link = roomInviteLink(code);
  const text = `Join my Yolo-X room "${name}": ${link} — sign in with a name + PIN and you'll land straight in the room.`;
  if(navigator.share){
    try{ await navigator.share({title:'Yolo-X — '+name, text, url:link}); return; }
    catch(e){ if(e && e.name==='AbortError') return; }
  }
  try{ await navigator.clipboard.writeText(link); toast('Invite link copied — paste it to your friends: '+link); }
  catch(e){ prompt('Copy this invite link:', link); }
};
// Room deletion: the app owner (Owner tab, OWNER_KEY) can delete any room;
// a room's creator can delete their own room from its Together card. The
// server enforces both — this is just the strong confirmation: type the
// exact room name, then confirm once more. Deleting removes the room, its
// claims/invites/group moments/leaderboard/competition points and invite
// link for everyone, but keeps every player's solo ticks (including ticks
// earned via claims/shared plans there), total points and badges.
window.deleteRoom=async roomId=>{
  const mine=S.myRooms.find(r=>r.id===roomId);
  const listed=(S.allRooms||[]).find(r=>r.id===roomId);
  const room=mine||listed;
  if(!room) return toast('That room no longer exists — it may already have been deleted.');
  const members=mine?mine.members.length:(listed.memberCount??listed.members?.length??0);
  const claims=mine?mine.claims.length:(listed.claimsCount??0);
  const invites=mine?mine.invites.length:(listed.invitesCount??0);
  const typed=prompt(
    `Delete room "${room.name}" permanently?\n\n`+
    `${members} member${members===1?'':'s'} will lose access. Its ${claims} claim${claims===1?'':'s'}, `+
    `${invites} invite${invites===1?'':'s'}/shared plan${invites===1?'':'s'}, group moments, leaderboard `+
    `and competition points will be removed, and its invite link will stop working.\n\n`+
    `Everyone keeps their solo ticks (including ticks earned through claims or shared plans in this room), total points and badges.\n\n`+
    `Type the room name exactly to continue:`);
  if(typed===null) return; // cancelled
  if(typed.trim()!==room.name) return toast(`Room name did not match — "${room.name}" was not deleted.`);
  if(!confirm(`Really delete "${room.name}"? This cannot be undone.`)) return;
  const ok=await act('/api/rooms/delete',{roomId,confirmName:typed.trim()});
  if(ok) delete selectedRoomExp[roomId];
};
$('createRoom').onclick=()=>act('/api/rooms/create',{name:$('roomName').value});
$('joinRoom').onclick=()=>act('/api/rooms/join',{code:$('joinCode').value});
$('subBtn').onclick=()=>act('/api/submit',{title:$('subTitle').value,category:$('subCategory').value,place:$('subPlace').value});
$('ownerBtn').onclick=async()=>{ ownerKey=$('ownerKey').value; sessionStorage.setItem('yolox-owner',ownerKey);
  try{ await refresh(); toast(S.reviewQueue?'Curation unlocked.':'That owner key was not accepted.'); }catch(e){ toast(e.message);} };

// Achievement badges, computed server-side from what a player has currently
// crossed off: 🧭 All-rounder (at least 1 from each category) and
// ⭐ 10+ club (more than 10 in total). Shown next to names everywhere.
function badgeIcons(badges){
  return (badges||[]).map(b=>
    ` <span class="player-badge" title="${esc(b.label)} — ${esc(b.description)}" aria-label="${esc(b.label)} badge">${esc(b.icon)}</span>`).join('');
}
const BADGE_LEGEND = '🧭 All-rounder = at least 1 crossed off from each category · ⭐ 10+ club = more than 10 crossed off in total';
// Helpful hints + booking/info links for how to actually tick an experience.
// Catalog entries carry hint + link {label,url}; promoted entries without
// them get a generic fallback. External links open in a new tab; prices and
// availability are never guaranteed.
function hintHtml(e){
  const hint=e.hint||`Start with ${e.place||'a reputable local operator'} — book ahead in season, check age/health/permit rules, and keep a weather backup day.`;
  const link=e.link&&e.link.url?e.link:null;
  return `<details class="howto"><summary>💡 How to tick it</summary>
    <p>${esc(hint)}</p>
    ${link?`<a class="howto-link" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label||'Search/book options')} ↗</a>
    <span class="howto-note">External link · prices/availability not guaranteed</span>`:''}
  </details>`;
}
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
  // First-page unique-user count: aggregate only, visible to everyone
  // (signed in or not). One count per registered player — signing back in
  // with the same name + PIN does not add another.
  const uniqueUsers = S.uniqueUserCount ?? S.playerCount ?? 0;
  $('userCount').textContent = `👥 ${uniqueUsers} unique player${uniqueUsers===1?'':'s'}`;
  // Header/first page: name, badges and points only — no uniqueness tier
  // label here. Tier stays in the Solo score panel.
  $('meBar').innerHTML = loggedIn ? `<span class="badge">${esc(S.me.name)}${badgeIcons(S.me.badges)} · ${S.me.points} pts</span>` : '';
  $('history').innerHTML = S.history.map(h=>`<div class="hist"><b>${esc(h.at)}</b> — ${esc(h.text)}</div>`).join('');
  $('catalogMeta').textContent = `Curated catalog: ${S.catalogCount} of max ${S.cap} rarest experiences · ${S.playerCount} players`;
  const note = $('inviteNote');
  if(note){
    if(!loggedIn && pendingRoomCode){
      note.textContent = `🎉 You're invited to a Yolo-X room (code ${pendingRoomCode}). Pick a name + PIN below and you'll go straight into the room — no code to re-enter.`;
      note.classList.remove('hidden');
      if(!$('joinCode').value) $('joinCode').value = pendingRoomCode;
    } else note.classList.add('hidden');
  }
  if(!loggedIn) return;
  if(!selectedCats.size) S.categories.forEach(c=>selectedCats.add(c));
  renderTogether(); renderDashboard(); renderSolo(); renderLevelUp(); renderSubmit(); renderOwner();
}
const isDone = e => !!(S.me.done||{})[e.id];
// Checklist item: one active tick per user+experience (no repeats/double
// points), but a tick can be unselected — challenged or ticked by mistake —
// which removes its points and frees it to be selected again later.
function expCard(e){
  const done = isDone(e);
  return `<div class="check-item${done?' ticked':''}">
    <input type="checkbox" ${done?'checked':''} onchange="tickDone('${e.id}',this)"
      aria-label="${done?'Ticked — unselect: ':'Tick as done: '}${esc(e.title)}">
    <span class="check-body"><span class="check-title">${esc(e.title)} <span class="pts">+${e.points}</span>${done?' <span class="badge verified">Done ✓</span>':''}</span>
    <span class="meta">${esc(e.place)}<br>
    ${e.pctDone}% of people have done this${e.pctIsEstimate?' (early estimate)':''} · ${e.doneBy} on Yolo-X${done?' · ticked — tap checkbox to unselect (points removed)':''}</span>
    ${hintHtml(e)}</span></div>`;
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
  const hasBadge=id=>(S.me.badges||[]).some(b=>b.id===id);
  const missing=(S.me.missingCategories||[]);
  const badgeProgress=`
    <p class="badge-progress">🧭 <b>All-rounder</b> ${hasBadge('all-rounder')?'— earned! 🎉'
      :`— ${S.me.categoriesCovered}/${S.me.categoriesTotal} categories covered${missing.length?` · still to cross off: ${missing.map(esc).join(', ')}`:''}`}<br>
    ⭐ <b>10+ club</b> ${hasBadge('ten-plus')?'— earned! 🎉'
      :`— ${S.me.doneCount} crossed off · ${11-S.me.doneCount} more to join (more than 10 in total)`}</p>`;
  $('scorePanel').innerHTML=`<div class="score">${S.me.points}</div><div class="tier">${esc(S.me.tier)}${badgeIcons(S.me.badges)}</div>
    <p>${standing()}<br><span class="hint">In your selected interests: ${myPts} of ${maxPts} pts · ${S.me.doneCount} experiences ticked</span></p>
    ${badgeProgress}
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
// Dashboard: aggregate player activity only — most common (ticked by most
// players), rarest (by catalog points and by least-ticked), and most invited
// (friends inviting each other to do it together). Counts are real; seed %
// is the catalog's early rarity estimate, labelled as such.
function renderDashboard(){
  const d=S.dashboard;
  if(!d){ $('dashboard').innerHTML='<p class="hint">Dashboard loading…</p>'; return; }
  const mine=id=>(S.me.done||{})[id]?' <span class="badge verified">You ✓</span>':'';
  const bar=(n,max)=>`<span class="dash-bar"><span style="width:${max?Math.max(4,Math.round(100*n/max)):0}%"></span></span>`;
  const row=(e,i,main,meta,max,n,showHow)=>`<div class="dash-row">
    <span class="dash-rank">${i+1}</span>
    <span class="dash-body"><span class="dash-title">${esc(e.title)} <span class="pts">+${e.points}</span>${mine(e.id)}</span>
    <span class="meta">${esc(e.category)} · ${esc(e.place||'')} · ${meta}</span>${bar(n,max)}${showHow?hintHtml(e):''}</span>
    <span class="dash-count">${main}</span></div>`;
  const commonMax=d.mostCommon.length?d.mostCommon[0].doneBy:0;
  const invitedMax=d.mostInvited.length?d.mostInvited[0].invites:0;
  const tickMeta=e=>`${e.doneBy} of ${d.playerCount} players (${e.pctDoneReal}%) · seed estimate ${e.seedPct}%`;
  $('dashboard').innerHTML=`
  <div class="dash-stats">
    <div class="dash-stat"><b>${d.playerCount}</b><span>players</span></div>
    <div class="dash-stat"><b>${d.totalTicks}</b><span>experiences ticked</span></div>
    <div class="dash-stat"><b>${d.totalInvites}</b><span>friend invites</span></div>
    <div class="dash-stat"><b>${d.roomCount}</b><span>rooms</span></div>
  </div>
  ${d.earlyDays?'<p class="hint">Early days — with few players, counts move fast. Percentages below are real Yolo-X players; “seed estimate” is the catalog’s starting guess at how rare each experience is in the wider world.</p>':''}
  <section class="card"><h3>🏅 Badge holders</h3>
    <p class="hint">${BADGE_LEGEND}</p>
    ${(()=>{ const holders=S.players.filter(p=>(p.badges||[]).length);
      return holders.length?holders.map((p,i)=>`<div class="dash-row">
        <span class="dash-rank">${i+1}</span>
        <span class="dash-body"><span class="dash-title">${esc(p.name)}${badgeIcons(p.badges)}${p.id===S.me.id?' <span class="badge verified">You ✓</span>':''}</span>
        <span class="meta">${p.badges.map(b=>esc(b.icon)+' '+esc(b.label)).join(' · ')} · ${p.doneCount} crossed off · ${p.categoriesCovered}/${p.categoriesTotal} categories</span></span>
        <span class="dash-count">${p.points}</span></div>`).join('')
      :'<p class="hint">No badge holders yet — cross off at least 1 from each category, or more than 10 in total, and your name lands here.</p>'; })()}
  </section>
  <section class="card"><h3>🔥 Most common — ticked by most players</h3>
    ${d.mostCommon.length?d.mostCommon.map((e,i)=>row(e,i,`${e.doneBy}`,tickMeta(e),commonMax,e.doneBy)).join('')
      :'<p class="hint">Nothing ticked yet — be the first. Tick experiences in Solo or claim them in a room and they will rank here.</p>'}
  </section>
  <section class="card"><h3>💌 Most invited — friends asking friends</h3>
    <p class="hint">Experiences people most invite another friend to do together.</p>
    ${d.mostInvited.length?d.mostInvited.map((e,i)=>row(e,i,`${e.invites}`,
      `${e.invites} invite${e.invites===1?'':'s'} · ${e.invitesAccepted} accepted · ${e.invitesCompleted} done together · ticked by ${e.doneBy} (${e.pctDoneReal}%)`,
      invitedMax,e.invites,true)).join('')
      :'<p class="hint">No invites yet — invite a friend to do an experience together from any room, and the most-wanted ones will rank here.</p>'}
  </section>
  <section class="card"><h3>💎 Rarest in the catalog</h3>
    <p class="hint">Highest rarity points, lowest seed estimate — the legendary end of Yolo-X. Tap “💡 How to tick it” for practical hints and booking/info links.</p>
    ${d.rarestByCatalog.map((e,i)=>row(e,i,`+${e.points}`,tickMeta(e),d.rarestByCatalog[0].points,e.points,true)).join('')}
  </section>
  <section class="card"><h3>🦄 Least ticked on Yolo-X</h3>
    <p class="hint">Fewest players have done these so far — tick one and you are officially rare here.</p>
    ${d.leastTicked.map((e,i)=>row(e,i,`${e.doneBy}`,tickMeta(e),Math.max(1,commonMax),e.doneBy,true)).join('')}
  </section>
  <p class="hint">How this counts: each player counts once per experience (solo tick, room claim, or completed shared plan). Invites count every invite created, in any room. Retired experiences are excluded${d.retiredExcluded?` (${d.retiredExcluded} retired right now)`:''}. Only totals are shown — never who ticked or invited what.</p>`;
}
function renderLevelUp(){
  const notDone=S.catalog.filter(e=>!(S.me.done||{})[e.id]).sort((a,b)=>b.points-a.points);
  const quick=notDone.filter(e=>e.points<=9).slice(0,5), big=notDone.slice(0,8);
  const item=e=>`<div class="exp"><h4>${esc(e.title)} <span class="pts">+${e.points}</span></h4>
    <div class="meta">${esc(e.place)} · only ${e.pctDone}% have done it<br>
    Doing this takes you to <b>${S.me.points+e.points} pts</b></div>
    ${hintHtml(e)}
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
// (solo), or already claimed in this room. Multiple available experiences
// can be selected at once and claimed together in one batch (one optional
// photo proof attaches to the whole batch; a written-in custom experience
// can ride along in the same claim). A ticked/claimed item cannot be
// selected again while active, but tapping it unselects it (challenged or
// ticked by mistake): claim + points are removed and it can be selected
// again later.
function roomSelection(r){
  // Prune stale picks (claimed/ticked since selecting, e.g. via Solo).
  const sel=selectedRoomExp[r.id]||new Set();
  for(const id of [...sel]) if(isDone({id}) || !S.catalog.some(e=>e.id===id)) sel.delete(id);
  selectedRoomExp[r.id]=sel;
  return sel;
}
function roomChecklist(r){
  const myClaims={};
  for(const c of r.claims) if(c.playerId===S.me.id && c.expId && !myClaims[c.expId]) myClaims[c.expId]=c;
  const sel=roomSelection(r);
  const item=e=>{
    const claim=myClaims[e.id], done=isDone(e), taken=!!claim||done, chosen=!taken&&sel.has(e.id);
    const badge=claim?` <span class="badge ${esc(claim.verdict)}" data-badge>Claimed in this room · ${esc(claim.verdict)}</span>`
      :done?' <span class="badge verified" data-badge>Ticked ✓</span>'
      :chosen?' <span class="badge selected-badge" data-badge>Selected</span>':' <span data-badge></span>';
    const note=claim?`claimed (${claim.verdict}) — tap to unselect/withdraw`
      :done?'ticked — tap to unselect'
      :chosen?'selected — claim it below with the rest of your picks':'tap to select for claiming';
    return `<div class="check-item room-check${taken?' ticked':''}${chosen?' selected':''}" data-room-check="${r.id}" data-exp="${e.id}">
      <input type="checkbox" ${taken||chosen?'checked':''}
        onchange="${taken?`unselectRoomExp('${r.id}','${e.id}','${claim?claim.id:''}',this)`:`selectRoomExp('${r.id}','${e.id}',this)`}"
        aria-label="${taken?'Selected — unselect: ':'Select to claim: '}${esc(e.title)}">
      <span class="check-body"><span class="check-title">${esc(e.title)} <span class="pts">+${e.points}</span>${badge}</span>
      <span class="meta">${esc(e.place)} · ${e.pctDone}% have done this · <span data-note>${note}</span></span>
      ${hintHtml(e)}</span></div>`;
  };
  return groupedByCategory(S.catalog).map(([cat,items])=>{
    const locked=items.filter(e=>myClaims[e.id]||isDone(e)).length; // active selections
    const picked=items.filter(e=>sel.has(e.id)).length;
    return `<details class="check-group room-group"><summary><b>${esc(cat)}</b>
      <span class="badge" data-group-badge="${r.id}" data-cat="${esc(cat)}">${locked}/${items.length} done${picked?` · ${picked} selected`:''}</span></summary>
      ${items.map(item).join('')}</details>`;
  }).join('');
}
function claimSummaryHtml(r){
  const sel=[...roomSelection(r)].map(id=>S.catalog.find(e=>e.id===id)).filter(Boolean);
  if(!sel.length) return 'Nothing selected yet — tick as many available experiences above as you like.';
  const pts=sel.reduce((sum,e)=>sum+e.points,0);
  return `${sel.length} selected (+${pts} pts): ${sel.map(e=>esc(e.title)).join(' · ')} — add one photo proof for the batch if you like, then claim them all.`;
}
function updateClaimBar(roomId){
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const sel=roomSelection(room);
  const el=$('claimSelected-'+roomId);
  if(el) el.innerHTML=claimSummaryHtml(room);
  const btn=$('claimBtn-'+roomId);
  if(btn) btn.textContent=sel.size?`Claim ${sel.size} selected`:'Claim it';
  // Refresh per-category selected counts without re-rendering (which would
  // collapse the open category groups and lose the photo/custom inputs).
  document.querySelectorAll(`[data-group-badge="${roomId}"]`).forEach(badge=>{
    const items=S.catalog.filter(e=>e.category===badge.dataset.cat);
    const locked=items.filter(e=>isDone(e)).length;
    const picked=items.filter(e=>sel.has(e.id)).length;
    badge.textContent=`${locked}/${items.length} done${picked?` · ${picked} selected`:''}`;
  });
}
window.selectRoomExp=(roomId,expId,box)=>{
  // Multi-select: picks accumulate until claimed together in one batch.
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const sel=roomSelection(room);
  if(box.checked) sel.add(expId); else sel.delete(expId);
  const el=document.querySelector(`[data-room-check="${roomId}"][data-exp="${expId}"]`);
  if(el){
    el.classList.toggle('selected',box.checked);
    const badge=el.querySelector('[data-badge]');
    if(badge){ badge.className=box.checked?'badge selected-badge':''; badge.textContent=box.checked?'Selected':''; }
    const note=el.querySelector('[data-note]');
    if(note) note.textContent=box.checked?'selected — claim it below with the rest of your picks':'tap to select for claiming';
  }
  updateClaimBar(roomId);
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
  const selCount=roomSelection(r).size;
  return `<div class="card" id="room-${r.id}"><h3>${esc(r.name)} <span class="badge">Code: ${esc(r.code)}</span></h3>
  <p class="hint">Share the invite link — friends sign in and land straight in this room, no code to type, no Muse needed.</p>
  <button class="small primary" onclick="copyInviteLink('${esc(r.code)}')">Copy invite link</button>
  <span class="hint">${esc(roomInviteLink(r.code))}</span>
  ${r.ownerId===S.me.id?`<div><button class="small danger" onclick="deleteRoom('${r.id}')">🗑 Delete this room</button>
  <span class="hint">You created this room. Deleting removes it for everyone; solo ticks, total points and badges are kept.</span></div>`:''}
  <h4>🏆 Leaderboard — most unique life</h4>
  <p class="hint">Highest competition points on top.<br>${BADGE_LEGEND}</p>
  <table class="leaderboard">${[...r.leaderboard].sort((a,b)=>b.competitionPoints-a.competitionPoints||b.points-a.points||a.name.localeCompare(b.name)).map((m,i)=>`<tr class="${i===0?'leader':''}"><td>${['🥇','🥈','🥉'][i]||''} ${i+1}. ${esc(m.name)}${badgeIcons(m.badges)}${i===0?' 👑':''}</td><td><strong>${m.competitionPoints}</strong> comp pts</td><td>${m.points} total</td></tr>`).join('')}</table>
  <h4>Room checklist — claim experiences</h4>
  <p class="hint">Grouped by category — tap a category to open it. Tick as many available experiences as you like,
  then claim them all together. Anything you have already ticked or claimed shows its state and cannot be
  selected again while active — tap it to unselect (e.g. if challenged or ticked by mistake); points are
  removed and you can select it again later.</p>
  ${roomChecklist(r)}
  <p class="claim-summary" id="claimSelected-${r.id}">${claimSummaryHtml(r)}</p>
  <input id="claimCustom-${r.id}" placeholder="…and/or write your own experience to claim with them">
  <label class="hint">Photo proof (optional, small image — one photo attaches to the whole batch)<input type="file" accept="image/*" id="claimPhoto-${r.id}"></label>
  <button class="primary" id="claimBtn-${r.id}" onclick="claim('${r.id}')">${selCount?`Claim ${selCount} selected`:'Claim it'}</button>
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
  return `<div class="exp"><h4>${esc(c.playerName)}${badgeIcons(c.playerBadges)}: ${esc(c.title)} <span class="pts">+${c.points}</span>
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
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const custom=$('claimCustom-'+roomId).value.trim();
  const exps=[...roomSelection(room)].map(id=>S.catalog.find(e=>e.id===id)).filter(Boolean);
  if(!custom && !exps.length) return toast('Tick at least one available experience in the room checklist first — or write your own.');
  if(exps.length+(custom?1:0)>20) return toast('Claim up to 20 experiences at a time — split this into two batches.');
  const titles=exps.map(e=>e.title).concat(custom?[custom]:[]);
  const pts=exps.reduce((sum,e)=>sum+e.points,0)+(custom?10:0);
  if(!confirm(`Claim ${titles.length} experience${titles.length===1?'':'s'} in this room (+${pts} pts before believe/challenge)?\n\n${titles.map(t=>'• '+t).join('\n')}\n\nYou can unselect any of them later (e.g. if challenged) — unselecting removes that claim and its points.`)) return;
  const file=$('claimPhoto-'+roomId).files[0];
  const send=async photo=>{
    const ok=await act('/api/rooms/claim',{roomId,expIds:exps.map(e=>e.id),customTitle:custom||null,photo});
    if(ok) delete selectedRoomExp[roomId]; // batch claimed; picks are now ticked/claimed
  };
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
  $('mySubs').innerHTML=S.mySubmissions.length?'<h4>Your suggestions</h4>'+S.mySubmissions.map(s=>
    `<p>${esc(s.title)} <span class="badge">${esc(s.status)}</span></p>`).join(''):'';
}
function renderOwner(){
  if(!S.reviewQueue){ $('ownerPanel').innerHTML=ownerKey?'<p class="hint">Key not accepted.</p>':''; return; }
  const allRooms=S.allRooms||[], access=S.playerRoomAccess||[], sum=S.roomAccessSummary||{};
  const fmtDate=ts=>ts?new Date(ts).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):'—';
  $('ownerPanel').innerHTML=`
  <h4>🏠 All rooms (${allRooms.length})</h4>
  <p class="hint">${sum.rooms??allRooms.length} rooms · ${sum.players??S.playerCount} players · ${sum.memberships??0} memberships · ${sum.pendingClaims??0} pending claims. Newest first. Owner-only — nobody else can see this list. As owner you can delete any room (typed-name confirmation; members keep their solo ticks, total points and badges).</p>
  ${allRooms.map(r=>`<div class="exp"><h4>${esc(r.name)} <span class="badge">Code: ${esc(r.code)}</span>${r.pendingClaims?`<span class="badge pending">⏳ ${r.pendingClaims} pending claim${r.pendingClaims===1?'':'s'}</span>`:''}${r.challengedClaims?`<span class="badge challenged">⚔️ ${r.challengedClaims} challenged</span>`:''}</h4>
    <div class="meta">Owner: ${esc(r.ownerName)} · ${r.memberCount} member${r.memberCount===1?'':'s'} · ${r.claimsCount} claims · ${r.invitesCount} invites${r.pendingInvites?` (${r.pendingInvites} pending)`:''} · created ${fmtDate(r.createdAt)}</div>
    <div class="meta">👀 Can view: ${r.members.length?r.members.map(m=>esc(m.name)+(m.isOwner?' 👑':'')).join(', '):'nobody'}</div>
    <div class="meta">${esc(roomInviteLink(r.code))}</div>
    <button class="small" onclick="copyInviteLink('${esc(r.code)}')">Copy invite link</button>
    <button class="small danger" onclick="deleteRoom('${r.id}')">🗑 Delete room</button></div>`).join('')||'<p class="hint">No rooms yet.</p>'}
  <h4>👀 Who can view which rooms</h4>
  ${access.map(p=>`<div class="exp"><h4>${esc(p.name)} <span class="badge">${p.roomCount} room${p.roomCount===1?'':'s'}</span></h4>
    <div class="meta">${p.rooms.length?p.rooms.map(r=>esc(r.name)+' ('+esc(r.code)+')'+(r.isOwner?' 👑 owner':'')).join(' · '):'No rooms — solo only'}</div></div>`).join('')||'<p class="hint">No players yet.</p>'}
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
(async () => {
  try{
    await refresh();
    if(pendingRoomCode && S.me) await joinPendingRoom(); // signed in: straight in
    // Signed out: render() shows the invite note; join happens after sign-in.
  }catch(e){ toast(e.message); }
})();
