let S = null; // server state
let selectedCats = new Set();
// Less scrolling/ticking: search + one-category-at-a-time filters for the
// Solo checklist and each room's activities. Kept in module state so a
// re-render after ticking does not lose your place or your search.
let soloQuery='', soloCat='All', soloShow='all'; // soloShow: all|left|done
let roomQuery={}, roomCat={}; // roomId -> search text / category ('All' default)
const matchesQuery=(e,q)=>{ q=(q||'').trim().toLowerCase(); if(!q) return true;
  const hay=(e.title+' '+e.place+' '+e.category).toLowerCase();
  return q.split(/\s+/).every(w=>hay.includes(w)); };
// Tap anywhere on a compact row to tick/select it (not just the checkbox).
// Clicks on the hint expander, links, buttons or the checkbox itself are
// left alone.
window.rowTap=(ev,el)=>{ if(ev.target.closest('details,a,button,input,label')) return;
  const box=el.querySelector('input[type=checkbox]'); if(box) box.click(); };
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
// First-page landing: the About blurb + kaleidoscope shows until the visitor
// taps "Enter Yolo-X", then entry is remembered on this phone/browser.
// Room invite links bypass the landing entirely (straight to sign-in/room),
// and About buttons in the header/footer bring the landing back any time.
const ENTERED_KEY='yolox-entered';
const storageGet=key=>{ try{ return localStorage.getItem(key); }catch(e){ return null; } };
const storageSet=(key,value)=>{ try{ localStorage.setItem(key,value); }catch(e){} };
let hasEntered = !!pendingRoomCode || storageGet(ENTERED_KEY)==='1';
let showingLanding = !hasEntered;
if(pendingRoomCode) storageSet(ENTERED_KEY,'1'); // invited in = entered
function applyLanding(){
  document.documentElement.classList.toggle('yolox-entered',hasEntered);
  document.documentElement.classList.toggle('yolox-about',showingLanding);
  const enter=$('enterBtn');
  if(enter) enter.textContent = hasEntered ? 'Back to Yolo-X →' : 'Enter Yolo-X →';
}
function enterApp(){
  hasEntered=true; showingLanding=false;
  storageSet(ENTERED_KEY,'1');
  applyLanding();
  window.scrollTo(0,0);
  const target = (S&&S.me) ? document.querySelector('#tabs button.active') : $('authName');
  if(target&&target.focus) target.focus({preventScroll:true});
  maybeStartQuick5(); // unseen zero-tick user entering from landing/About
}
function showAbout(){
  showingLanding=true;
  applyLanding();
  window.scrollTo(0,0);
  const enter=$('enterBtn'); if(enter&&enter.focus) enter.focus({preventScroll:true});
}
$('enterBtn').onclick=enterApp;
$('aboutBtn').onclick=showAbout;
$('aboutFooterBtn').onclick=showAbout;
const quick5BtnEl=$('quick5Btn');
if(quick5BtnEl) quick5BtnEl.addEventListener('click',()=>startQuick5());
applyLanding();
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
    localStorage.setItem('yolox-token', r.token);
    hasEntered=true; showingLanding=false; storageSet(ENTERED_KEY,'1'); applyLanding();
    await refresh();
    if(pendingRoomCode) await joinPendingRoom(); // invited: straight into the room first
    else toast('Welcome to Yolo-X, '+r.me.name+'!');
    maybeStartQuick5(); // punchy first step, after any room join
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
  hasEntered=true; showingLanding=false; storageSet(ENTERED_KEY,'1'); applyLanding();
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
$('subBtn').onclick=async()=>{ const ok=await act('/api/submit',{title:$('subTitle').value,category:$('subCategory').value,place:$('subPlace').value});
  if(ok){ $('subTitle').value=''; $('subPlace').value=''; } };
// Feedback & reviews (Suggest tab): optional 1-5 stars + text, signed-in
// players only, visible ONLY to the owner in the Owner tab.
let feedbackRating=0;
function renderFeedbackStars(){
  const box=$('feedbackStars'); if(!box) return;
  box.innerHTML=[1,2,3,4,5].map(n=>
    `<button type="button" class="star-btn${n<=feedbackRating?' on':''}" role="radio" aria-checked="${n===feedbackRating}" aria-label="${n} star${n===1?'':'s'}" onclick="setFeedbackRating(${n})">${n<=feedbackRating?'★':'☆'}</button>`).join('')
    +(feedbackRating?`<span class="hint">${feedbackRating}/5</span>`:'<span class="hint">Tap to rate (optional)</span>');
}
window.setFeedbackRating=n=>{ feedbackRating=(feedbackRating===n?0:n); renderFeedbackStars(); };
const feedbackBtnEl=$('feedbackBtn');
if(feedbackBtnEl) feedbackBtnEl.onclick=async()=>{
  const ok=await act('/api/feedback',{rating:feedbackRating||null,text:$('feedbackText').value});
  if(ok){ $('feedbackText').value=''; feedbackRating=0; renderFeedbackStars(); }
};
renderFeedbackStars();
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
// Vibrant redesign: every category has its own colour pair + icon, used on
// category cards/chips, checklist rows, progress bars and dashboard rows.
// Colours are bright on the deep-plum base (all >4.5:1 on cards) and take
// dark-plum text when used as a filled chip.
const CAT_STYLE = {
  'Hosting & Social':      {icon:'🥂', c:'#ff5d73', c2:'#ffb347'},
  'Festivals & Carnivals': {icon:'🎪', c:'#e93fd8', c2:'#8b5cf6'},
  'Sports':                {icon:'🏅', c:'#a3e635', c2:'#2ee6c8'},
  'Creatives':             {icon:'🎨', c:'#c084fc', c2:'#f472b6'},
  'Local City':            {icon:'🌆', c:'#ffd166', c2:'#fb923c'},
  'Wild Earth':            {icon:'🌋', c:'#fb923c', c2:'#a3e635'},
  'Ocean & Ice':           {icon:'🌊', c:'#38bdf8', c2:'#2ee6c8'},
  'Heights & Speed':       {icon:'🪂', c:'#818cf8', c2:'#38bdf8'},
  'Food & Drink':          {icon:'🍜', c:'#fb7185', c2:'#ffd166'},
  'People & Culture':      {icon:'🌍', c:'#2ee6c8', c2:'#ffd166'},
  'Body & Mind':           {icon:'🧘', c:'#f472b6', c2:'#818cf8'},
};
const catStyle = c => CAT_STYLE[c] || {icon:'✨', c:'#ffd166', c2:'#ff5d73'};
const catVars = c => { const v=catStyle(c); return `--cat:${v.c};--cat2:${v.c2}`; };
const catLabel = c => `${catStyle(c).icon} ${esc(c)}`;
const catPill = c => `<span class="cat-pill" style="${catVars(c)}">${catLabel(c)}</span>`;
// Rarity colour-coding for points: legendary glows gold/purple, rare pink,
// uncommon teal, everyday sky. Thresholds span the catalog's 4-18 points.
const rarityClass = pts => pts>=15?'rarity-legendary':pts>=12?'rarity-rare':pts>=9?'rarity-uncommon':'rarity-everyday';
const ptsHtml = e => `<span class="pts ${rarityClass(e.points)}" title="${e.points} rarity points">+${e.points}</span>`;
// Helpful hints + booking/info links for how to actually tick an experience.
// Catalog entries carry hint + link {label,url}; promoted entries without
// them get a structured cheapest-first fallback (where/when/who/proof).
// External links open in a new tab; prices and availability are never
// guaranteed.
function hintHtml(e){
  const hint=e.hint||`Start least expensive: check the free/community option near ${e.place||'you'} first (community venue, public session or off-peak slot), then compare paid operators and book the cheapest reputable one 1–2 weeks ahead. Pick the season/time of day that suits it best, take 2–6 friends, check age/health/permit and dress rules before paying, and bring what the venue lists plus a backup day for weather. It counts when you do the real thing, not just watch — proof is a photo of you mid-experience with the venue or landmark in frame.`;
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

// Defined before Quick 5 (its first user) so startQuick5 can never hit a
// temporal-dead-zone error if invoked early.
const isDone = e => !!(S && S.me && S.me.done && S.me.done[e.id]);
// ⚡ Quick 5 — punchy first step (first family feedback: show 5 experiences
// from common to rare to keep a new user interested). One card at a time,
// common -> legendary, Done it / Not yet, instant points, score reveal.
// Preferred five span five categories and the full rarity range; any already
// ticked (or retired/missing) is swapped for the nearest unticked experience
// in the same rarity band, so replaying always shows fresh picks.
const QUICK5_PICKS=[
  {id:'hosted-a-games-night', icon:'🎲', label:'Common', hook:'Start easy — most people have done this one.'},
  {id:'desert-safari-with-bedouin-camp-dinner', icon:'🏜️', label:'Uncommon', hook:'A Dubai classic — but not everyone has.'},
  {id:'skydived-tandem-or-solo', icon:'🪂', label:'Rare', hook:'Now we are talking. Freefall rare.'},
  {id:'ate-a-python-or-other-extreme-delicacy', icon:'🐍', label:'Very rare', hook:'Very few plates look like this.'},
  {id:'visited-antarctica', icon:'🐧', label:'Legendary', hook:'The end of the Earth. Almost nobody.'},
];
const QUICK5_BANDS=[[0,6],[7,10],[11,13],[14,16],[17,99]]; // points per step
let quick5=null; // {items:[{exp,icon,label,hook}], index, gained, doneTitles, busy}
const quick5SeenKey=()=>S&&S.me?'yolox-quick5-seen:'+S.me.id:null;
function quick5Items(){
  if(!S||!S.me||!Array.isArray(S.catalog)) return [];
  const used=new Set(), usedCats=new Set(), items=[];
  QUICK5_PICKS.forEach((pick,i)=>{
    let exp=S.catalog.find(e=>e.id===pick.id&&!isDone(e)&&!used.has(e.id));
    if(!exp){ // nearest unticked in this rarity band, new category preferred
      const [lo,hi]=QUICK5_BANDS[i];
      exp=S.catalog.filter(e=>!isDone(e)&&!used.has(e.id)&&e.points>=lo&&e.points<=hi)
        .sort((a,b)=>(usedCats.has(a.category)-usedCats.has(b.category))
          ||Math.abs(a.points-(lo+hi)/2)-Math.abs(b.points-(lo+hi)/2)
          ||(b.seedPct||0)-(a.seedPct||0))[0];
    }
    if(exp){ used.add(exp.id); usedCats.add(exp.category);
      items.push({exp,icon:pick.icon,label:pick.label,hook:pick.hook}); }
  });
  // Keep the escalating common -> rare order even after swaps.
  return items.sort((a,b)=>a.exp.points-b.exp.points||(b.exp.seedPct||0)-(a.exp.seedPct||0));
}
function maybeStartQuick5(){
  // New users (nothing ticked yet) get it once, after sign-in and after any
  // invite-link room join — it never blocks joining. Skip/exit always shown.
  if(!S||!S.me||quick5||showingLanding) return;
  if(S.me.doneCount>0) return;
  if(storageGet(quick5SeenKey())==='1') return;
  startQuick5();
}
let quick5ReturnScroll=null; // page scroll to restore when Quick 5 closes
window.startQuick5=()=>{
  // A tap must always do something visible — never fail silently.
  try{
    if(!S||!S.me) return toast('Sign in first (name + PIN), then take the Quick 5.');
    const items=quick5Items();
    if(!items.length) return toast('You have ticked everything in the Quick 5 range — legendary. 🎉');
    // Appear at the top immediately: remember where the user was, jump the
    // page to the top, then open the (top-anchored) overlay.
    if(!quick5) quick5ReturnScroll=window.scrollY||window.pageYOffset||0;
    window.scrollTo(0,0);
    quick5={items,index:0,gained:0,doneTitles:[],busy:false};
    renderQuick5();
  }catch(e){
    quick5=null;
    const box=$('quick5'); if(box) box.classList.add('hidden');
    document.body.classList.remove('quick5-open');
    if(quick5ReturnScroll!==null){ window.scrollTo(0,quick5ReturnScroll); quick5ReturnScroll=null; }
    toast('Quick 5 hit a snag — please refresh and try again.');
  }
};
function closeQuick5(){
  const key=quick5SeenKey(); if(key) storageSet(key,'1');
  quick5=null;
  $('quick5').classList.add('hidden');
  document.body.classList.remove('quick5-open');
  // Back to where the user was before Quick 5 jumped the page to the top.
  // (quick5Go overrides this with its own scrollTo(0,0) after closing.)
  if(quick5ReturnScroll!==null){ window.scrollTo(0,quick5ReturnScroll); quick5ReturnScroll=null; }
}
window.skipQuick5=()=>{ closeQuick5(); toast('No problem — replay any time with ⚡ Quick 5 up top.'); };
function quick5Dots(){
  return `<div class="quick5-dots" aria-label="Step ${Math.min(quick5.index+1,quick5.items.length)} of ${quick5.items.length}">${
    quick5.items.map((_,i)=>`<span class="${i<quick5.index?'done':i===quick5.index?'now':''}"></span>`).join('')}</div>`;
}
function renderQuick5(){
  if(!quick5) return;
  const box=$('quick5'); box.classList.remove('hidden');
  document.body.classList.add('quick5-open');
  // Every card starts at the top of the viewport/overlay, never mid-scroll.
  box.scrollTop=0;
  const cardEl=$('quick5Card'); if(cardEl) cardEl.scrollTop=0;
  if(quick5.index>=quick5.items.length){ // score reveal
    const total=S.me.points, gained=quick5.gained;
    $('quick5Card').innerHTML=`
      <button class="quick5-exit" onclick="skipQuick5()" aria-label="Close Quick 5">✕</button>
      ${quick5Dots()}
      <div class="quick5-icon" aria-hidden="true">🎉</div>
      <p class="quick5-rarity">Quick 5 complete</p>
      <h2 id="quick5Title" class="quick5-reveal">You scored ${total} pts</h2>
      <p class="quick5-hook">${gained?`+${gained} from the Quick 5 — rarer than you thought?`:'Nothing ticked yet — your first rare one is waiting.'}
      ${quick5.doneTitles.length?`<br>Ticked: ${quick5.doneTitles.map(esc).join(' · ')}`:''}
      <br><span class="hint">${esc(S.me.tier)} · ${S.me.doneCount} experiences ticked. Solo picks count automatically in your rooms (75% comp until friends believe them).</span></p>
      <div class="quick5-ctas">
        <button class="primary" onclick="quick5Go('together')">👥 Rooms & leaderboard</button>
        <button onclick="quick5Go('solo')">✨ See the full checklist</button>
        <button onclick="quick5Go('levelup')">🚀 Level Up — what next?</button>
      </div>`;
    return;
  }
  const {exp:e,icon,label,hook}=quick5.items[quick5.index];
  $('quick5Card').innerHTML=`
    <button class="quick5-exit" onclick="skipQuick5()" aria-label="Skip Quick 5">✕ Skip</button>
    ${quick5Dots()}
    <p class="quick5-step">${quick5.index+1} / ${quick5.items.length} · common → legendary</p>
    <div class="quick5-icon" style="${catVars(e.category)}" aria-hidden="true">${icon}</div>
    <p class="quick5-rarity">${esc(label)} · ${ptsHtml(e)}</p>
    <h2 id="quick5Title" class="quick5-title">${esc(e.title)}</h2>
    <p class="quick5-hook">${esc(hook)}<br>
      <span class="meta">${catPill(e.category)} ${esc(e.place)} · ${e.pctDone??e.seedPct??'—'}% have done this${e.pctIsEstimate?' (early estimate)':''}</span></p>
    <div class="quick5-actions">
      <button class="primary quick5-done" ${quick5.busy?'disabled':''} onclick="quick5Answer(true)">Done it ✓</button>
      <button class="quick5-notyet" ${quick5.busy?'disabled':''} onclick="quick5Answer(false)">Not yet →</button>
    </div>
    <p class="hint quick5-swipe">Tap, or swipe right = done it · left = not yet. Points land instantly.</p>`;
  const doneBtn=document.querySelector('.quick5-done');
  if(doneBtn&&doneBtn.focus) doneBtn.focus({preventScroll:true});
}
window.quick5Answer=async done=>{
  if(!quick5||quick5.busy) return;
  const item=quick5.items[quick5.index]; if(!item) return;
  if(done){
    quick5.busy=true; renderQuick5();
    const ok=await act('/api/toggle-done',{expId:item.exp.id,done:true});
    quick5.busy=false;
    if(!ok){ renderQuick5(); return; } // stay on this card; toast explains
    quick5.gained+=item.exp.points;
    quick5.doneTitles.push(item.exp.title);
  }
  quick5.index+=1;
  renderQuick5();
};
window.quick5Go=tab=>{ closeQuick5(); showTab(tab); window.scrollTo(0,0); };
// Swipe: right = Done it, left = Not yet (buttons remain the main control).
(()=>{ let x0=null;
  document.addEventListener('touchstart',ev=>{
    x0=quick5&&ev.target.closest&&ev.target.closest('#quick5Card')&&!ev.target.closest('button')?ev.changedTouches[0].clientX:null;
  },{passive:true});
  document.addEventListener('touchend',ev=>{
    if(x0===null||!quick5) return;
    const dx=ev.changedTouches[0].clientX-x0; x0=null;
    if(Math.abs(dx)>70) quick5Answer(dx>0);
  },{passive:true});
})();
function render(){
  const openKeep=[...document.querySelectorAll('details[data-keep][open]')].map(d=>d.dataset.keep);
  const scrollY=window.scrollY;
  const loggedIn = !!S.me;
  $('auth').classList.toggle('hidden', loggedIn);
  $('tabs').classList.toggle('hidden', !loggedIn);
  $('app').classList.toggle('hidden', !loggedIn);
  // First-page unique-user count: aggregate only, visible to everyone
  // (signed in or not). One count per registered player — signing back in
  // with the same name + PIN does not add another.
  const uniqueUsers = S.uniqueUserCount ?? S.playerCount ?? 0;
  const uniqueLabel = `👥 ${uniqueUsers} unique player${uniqueUsers===1?'':'s'}`;
  $('userCount').textContent = uniqueLabel;
  const landingCount=$('landingUserCount');
  if(landingCount) landingCount.textContent = uniqueLabel;
  // Header/first page: name, badges and points only — no uniqueness tier
  // label here. Tier stays in the Solo score panel.
  const q5btn=$('quick5Btn'); if(q5btn) q5btn.classList.toggle('hidden',!loggedIn);
  // Unread activity badge on the Together tab.
  const unread=(S.activity&&S.activity.unreadCount)||0;
  const tBadge=$('togetherBadge');
  if(tBadge){ tBadge.textContent=unread>99?'99+':String(unread);
    tBadge.classList.toggle('hidden',!loggedIn||!unread);
    tBadge.setAttribute('aria-label',unread+' unread activit'+(unread===1?'y':'ies')); }
  $('meBar').innerHTML = loggedIn ? `<span class="me-pill">${esc(S.me.name)}${badgeIcons(S.me.badges)} · <b>${S.me.points} pts</b>${S.me.rewardPoints?` <span title="Suggestion reward points">🎁 ${S.me.rewardPoints}</span>`:''}</span>` : '';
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
  // Restore expanded sections + scroll position so ticking/claiming does
  // not collapse the room you were in or throw you back to the top.
  for(const k of openKeep){ const d=document.querySelector(`details[data-keep="${k}"]`); if(d) d.open=true; }
  if(scrollY) window.scrollTo(0,scrollY);
}
// Solo checklist item: one tick per user+experience (total points counted
// once). A tick is picked up automatically in the player's rooms as an
// unverified claim (75% comp points until believed). Unselecting the tick
// removes total points and its claims/comp in every room.
function expCard(e){
  const done = isDone(e);
  return `<div class="check-item compact${done?' ticked':''}" style="${catVars(e.category)}" onclick="rowTap(event,this)">
    <input type="checkbox" ${done?'checked':''} onchange="tickDone('${e.id}',this)"
      aria-label="${done?'Ticked — unselect: ':'Tick as done: '}${esc(e.title)}">
    <span class="check-body"><span class="check-title">${esc(e.title)} ${ptsHtml(e)}${done?' <span class="badge verified">Done ✓</span>':''}</span>
    <span class="meta">${catPill(e.category)} ${esc(e.place)} · ${e.pctDone}% have done this${e.pctIsEstimate?' (early estimate)':''} · ${e.doneBy} on Yolo-X</span>
    ${hintHtml(e)}</span></div>`;
}
// No confirmation dialog per tick — tap to tick, tap again to unselect
// (that is the undo). Batch tick-all still confirms, since it is many.
window.tickDone=(id,box)=>{ const row=box.closest('.check-item');
  if(row&&box.checked){ row.classList.remove('pop'); void row.offsetWidth; row.classList.add('pop'); }
  act('/api/toggle-done',{expId:id,done:box.checked}); };
// Kept for Level Up's "I did it" button — same instant tick.
window.toggleDone=(id,done)=>{
  const e=S.catalog.find(x=>x.id===id);
  if(e && isDone(e)) return toast('Already ticked — it already counts in your rooms automatically.');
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
    `<optgroup label="${catStyle(cat).icon} ${esc(cat)}">${items.map(e=>`<option value="${e.id}">${esc(e.title)} (+${e.points})</option>`).join('')}</optgroup>`).join('');
}
function soloVisible(){
  return S.catalog.filter(e=>selectedCats.has(e.category)
    && (soloCat==='All'||e.category===soloCat)
    && matchesQuery(e,soloQuery)
    && (soloShow==='all'||(soloShow==='done')===isDone(e)));
}
function soloDeckHtml(){
  const visible=soloVisible();
  const left=visible.filter(e=>!isDone(e));
  const bar=`<div class="sticky-bar"><span><b>${S.me.doneCount}</b> ticked · <b>${S.me.points}</b> pts</span>
    ${left.length?`<button class="small primary" onclick="tickMany('view')">✓ Tick all ${left.length} shown (+${left.reduce((sum,e)=>sum+e.points,0)})</button>`
      :'<span class="hint">All shown ticked 🎉</span>'}</div>`;
  // Default view: category grid with progress — tap a category instead of
  // scrolling through all 132. Search / a chosen category / To-do / Done
  // switch to a flat compact list you can tick straight from.
  if(soloCat==='All' && !soloQuery.trim() && soloShow==='all'){
    const cats=S.categories.filter(c=>selectedCats.has(c));
    return `<div class="cat-grid">${cats.map(c=>{
      const items=S.catalog.filter(e=>e.category===c), ticked=items.filter(isDone).length;
      return `<button class="cat-card" style="${catVars(c)}" onclick="setSoloCat(decodeURIComponent('${encodeURIComponent(c)}'))">
        <span class="cat-icon" aria-hidden="true">${catStyle(c).icon}</span><b>${esc(c)}</b><span>${ticked}/${items.length} ticked</span>
        <span class="dash-bar"><span style="width:${items.length?Math.round(100*ticked/items.length):0}%"></span></span>
        </button>`;}).join('')}</div>
      <p class="hint">Tap a category, or search above to find and tick an experience directly. Tap any row to tick it — tap again to unselect.</p>${bar}`;
  }
  return (visible.length?visible.map(expCard).join('')
    :'<p class="hint">Nothing matches — try a different search or category.</p>')+bar;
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
  $('scorePanel').classList.add('score-card');
  $('scorePanel').innerHTML=`<div class="score">${S.me.points}</div><div class="tier">${esc(S.me.tier)}${badgeIcons(S.me.badges)}</div>
    <p>${standing()}<br><span class="hint">${S.me.rewardPoints?`🎁 Includes ${S.me.rewardPoints} suggestion reward pts (${S.me.experiencePoints??(S.me.points-S.me.rewardPoints)} from experiences). `:''}In your selected interests: ${myPts} of ${maxPts} pts · ${S.me.doneCount} experiences ticked. Solo picks count automatically in your rooms (75% comp until believed).</span></p>
    ${badgeProgress}`;
  // Sticky toolbar: search + show filter + category chips (one category at
  // a time, with progress), so the checklist is never one giant scroll.
  const catChip=c=>{
    const items=c==='All'?mine:S.catalog.filter(e=>e.category===c);
    const ticked=items.filter(isDone).length;
    return c==='All'
      ? `<button class="chip ${soloCat===c?'on':''}" onclick="setSoloCat('All')">✨ All ${ticked}/${items.length}</button>`
      : `<button class="chip cat-chip ${soloCat===c?'on':''}" style="${catVars(c)}" onclick="setSoloCat(decodeURIComponent('${encodeURIComponent(c)}'))">${catLabel(c)} ${ticked}/${items.length}</button>`;
  };
  $('chips').innerHTML=`<div class="toolbar">
    <input id="soloSearch" type="search" placeholder="🔎 Search experiences — e.g. skydiving, Hatta, stage"
      value="${esc(soloQuery)}" oninput="soloSearchInput(this)" aria-label="Search experiences">
    <div class="chip-row">${['all','left','done'].map(v=>
      `<button class="chip ${soloShow===v?'on':''}" onclick="setSoloShow('${v}')">${{all:'All',left:'To do',done:'Done ✓'}[v]}</button>`).join('')}
      <span class="hint" id="soloCount"></span></div>
    <div class="chip-row">${catChip('All')}${S.categories.filter(c=>selectedCats.has(c)).map(catChip).join('')}</div>
    <details class="howto"><summary>Mix interests</summary>
      <div>${S.categories.map(c=>
        `<button class="chip cat-chip ${selectedCats.has(c)?'on':''}" style="${catVars(c)}" onclick="toggleCat(decodeURIComponent('${encodeURIComponent(c)}'))">${catLabel(c)}</button>`).join('')}</div>
    </details></div>`;
  $('deck').innerHTML=soloDeckHtml();
  updateSoloCount();
  renderOpenInvites();
}
// 🤝 Open to invites from like-minded people (Chips, 2026-12-30): opt-in in
// Solo, pick categories and/or specific experiences you want to do. Only
// opted-in people are discoverable, only by other opted-in people, and only
// shared interests are shown. Opt out any time to disappear.
let openDraft=null; // {open,categories:Set,expIds:Set} while editing
function renderOpenInvites(){
  const box=$('openInvites'); if(!box||!S.me) return;
  const prefs=S.me.openToInvites||{open:false,categories:[],expIds:[]};
  if(!openDraft) openDraft={open:!!prefs.open,categories:new Set(prefs.categories||[]),expIds:new Set(prefs.expIds||[])};
  const notDone=S.catalog.filter(e=>!isDone(e));
  box.innerHTML=`<div class="card open-invites-card">
    <h3>🤝 Open to invites from like-minded people</h3>
    <p class="hint">Say what you want to do, and people who want the same — even if you are not in a room together — can invite you to do it together. Only people who also opt in can see you, and only your shared interests are shown. No room names or codes. Turn it off any time to disappear.</p>
    <label class="open-toggle"><input type="checkbox" id="openToggle" ${openDraft.open?'checked':''} onchange="openDraft.open=this.checked">
      <b>I'm open to invites</b></label>
    <p class="hint">Categories you are interested in:</p>
    <div>${S.categories.map(c=>`<button type="button" class="chip cat-chip ${openDraft.categories.has(c)?'on':''}" style="${catVars(c)}" onclick="toggleOpenCat(decodeURIComponent('${encodeURIComponent(c)}'))">${catLabel(c)}</button>`).join('')}</div>
    <details class="howto" data-keep="open-exps"><summary>🎯 Specific experiences I want to do (${openDraft.expIds.size} picked)</summary>
      <div class="open-exp-list">${notDone.map(e=>`<label class="open-exp"><input type="checkbox" ${openDraft.expIds.has(e.id)?'checked':''} onchange="toggleOpenExp('${e.id}',this.checked)"> ${esc(e.title)} ${ptsHtml(e)} <span class="meta">${esc(e.category)}</span></label>`).join('')}</div>
    </details>
    <button class="primary" onclick="saveOpenInvites()">Save — ${openDraft.open?'make me discoverable':'stay hidden'}</button>
    ${prefs.open?'<p class="hint">✅ You are discoverable. Matches are in the Together tab under “Like-minded people”.</p>':''}
  </div>`;
}
window.toggleOpenCat=c=>{ openDraft.categories.has(c)?openDraft.categories.delete(c):openDraft.categories.add(c); renderOpenInvites(); };
window.toggleOpenExp=(id,on)=>{ on?openDraft.expIds.add(id):openDraft.expIds.delete(id);
  const sum=document.querySelector('details[data-keep="open-exps"] summary');
  if(sum) sum.textContent=`🎯 Specific experiences I want to do (${openDraft.expIds.size} picked)`; };
window.saveOpenInvites=async()=>{
  const ok=await act('/api/open-to-invites',{open:!!($('openToggle')&&$('openToggle').checked),
    categories:[...openDraft.categories],expIds:[...openDraft.expIds]});
  if(ok) openDraft=null; // re-seed from saved prefs on next render
};
function updateSoloCount(){ const el=$('soloCount'); if(el) el.textContent=soloVisible().length+' shown'; }
window.setSoloCat=c=>{ soloCat=c; renderSolo(); };
window.setSoloShow=v=>{ soloShow=v; renderSolo(); };
// Typing only re-renders the list, so the search box keeps focus.
window.soloSearchInput=el=>{ soloQuery=el.value; $('deck').innerHTML=soloDeckHtml(); updateSoloCount(); };
window.toggleCat=c=>{ selectedCats.has(c)?selectedCats.delete(c):selectedCats.add(c); if(soloCat!=='All'&&!selectedCats.has(soloCat)) soloCat='All'; renderSolo(); };
window.tickMany=scope=>{
  const pool=scope==='view'?soloVisible()
    :scope==='shown'?S.catalog.filter(e=>selectedCats.has(e.category))
    :S.catalog.filter(e=>e.category===scope);
  const left=pool.filter(e=>!isDone(e));
  if(!left.length) return toast('Everything there is already ticked 🎉');
  const pts=left.reduce((sum,e)=>sum+e.points,0);
  const names=left.slice(0,15).map(e=>'• '+e.title).join('\n');
  if(!confirm(`Tick ${left.length} experience${left.length===1?'':'s'} as done (+${pts} pts)?\n\n${names}${left.length>15?`\n… and ${left.length-15} more`:''}\n\nThey will count automatically in every room you are in — 75% competition points until friends believe them. You can unselect any of them later.`)) return;
  act('/api/toggle-done-many',{expIds:left.map(e=>e.id)});
};
// Dashboard: aggregate player activity only — most common (ticked by most
// players), rarest (by catalog points and by least-ticked), and most invited
// (friends inviting each other to do it together). Counts are real; seed %
// is the catalog's early rarity estimate, labelled as such.
function renderDashboard(){
  const d=S.dashboard;
  if(!d){ $('dashboard').innerHTML='<p class="hint">Dashboard loading…</p>'; return; }
  const mine=id=>(S.me.done||{})[id]?' <span class="badge verified">You ✓</span>':'';
  const bar=(n,max)=>`<span class="dash-bar"><span style="width:${max?Math.max(4,Math.round(100*n/max)):0}%"></span></span>`;
  const row=(e,i,main,meta,max,n,showHow)=>`<div class="dash-row" style="${catVars(e.category)}">
    <span class="dash-rank rank-${i+1}">${['🥇','🥈','🥉'][i]||i+1}</span>
    <span class="dash-body"><span class="dash-title">${esc(e.title)} ${ptsHtml(e)}${mine(e.id)}</span>
    <span class="meta">${catPill(e.category)} ${esc(e.place||'')} · ${meta}</span>${bar(n,max)}${showHow?hintHtml(e):''}</span>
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
  <section class="card dash-card accent-gold"><h3>🏅 Badge holders</h3>
    <p class="hint">${BADGE_LEGEND}<br>🔒 Names are shown only for you and people you share (or shared) a room with — everyone else appears as “A player”.</p>
    ${(()=>{ const holders=S.players.filter(p=>(p.badges||[]).length);
      return holders.length?holders.map((p,i)=>`<div class="dash-row">
        <span class="dash-rank rank-${i+1}">${['🥇','🥈','🥉'][i]||i+1}</span>
        <span class="dash-body"><span class="dash-title">${esc(p.name)}${badgeIcons(p.badges)}${p.id===S.me.id?' <span class="badge verified">You ✓</span>':''}</span>
        <span class="meta">${p.badges.map(b=>esc(b.icon)+' '+esc(b.label)).join(' · ')} · ${p.doneCount} crossed off · ${p.categoriesCovered}/${p.categoriesTotal} categories</span></span>
        <span class="dash-count">${p.points}</span></div>`).join('')
      :'<p class="hint">No badge holders yet — cross off at least 1 from each category, or more than 10 in total, and you land here.</p>'; })()}
  </section>
  <section class="card dash-card accent-fire"><h3>🔥 Most common — ticked by most players</h3>
    ${d.mostCommon.length?d.mostCommon.map((e,i)=>row(e,i,`${e.doneBy}`,tickMeta(e),commonMax,e.doneBy)).join('')
      :'<p class="hint">Nothing ticked yet — be the first. Tick experiences in Solo or claim them in a room and they will rank here.</p>'}
  </section>
  <section class="card dash-card accent-pink"><h3>💌 Most invited — friends asking friends</h3>
    <p class="hint">Experiences people most invite another friend to do together.</p>
    ${d.mostInvited.length?d.mostInvited.map((e,i)=>row(e,i,`${e.invites}`,
      `${e.invites} invite${e.invites===1?'':'s'} · ${e.invitesAccepted} accepted · ${e.invitesCompleted} done together · ticked by ${e.doneBy} (${e.pctDoneReal}%)`,
      invitedMax,e.invites,true)).join('')
      :'<p class="hint">No invites yet — invite a friend to do an experience together from any room, and the most-wanted ones will rank here.</p>'}
  </section>
  <section class="card dash-card accent-violet"><h3>💎 Rarest in the catalog</h3>
    <p class="hint">Highest rarity points, lowest seed estimate — the legendary end of Yolo-X. Tap “💡 How to tick it” for practical hints and booking/info links.</p>
    ${d.rarestByCatalog.map((e,i)=>row(e,i,`+${e.points}`,tickMeta(e),d.rarestByCatalog[0].points,e.points,true)).join('')}
  </section>
  <section class="card dash-card accent-teal"><h3>🦄 Least ticked on Yolo-X</h3>
    <p class="hint">Fewest players have done these so far — tick one and you are officially rare here.</p>
    ${d.leastTicked.map((e,i)=>row(e,i,`${e.doneBy}`,tickMeta(e),Math.max(1,commonMax),e.doneBy,true)).join('')}
  </section>
  <p class="hint">How this counts: each player counts once per experience (solo tick, room claim, or completed shared plan). Invites count every invite created, in rooms or like-minded matching. Retired experiences are excluded${d.retiredExcluded?` (${d.retiredExcluded} retired right now)`:''}. Only totals are shown — never who ticked or invited what.</p>`;
}
function renderLevelUp(){
  const notDone=S.catalog.filter(e=>!(S.me.done||{})[e.id]).sort((a,b)=>b.points-a.points);
  const quick=notDone.filter(e=>e.points<=9).slice(0,5), big=notDone.slice(0,8);
  const item=e=>`<div class="exp level-exp" style="${catVars(e.category)}"><h4>${esc(e.title)} ${ptsHtml(e)}</h4>
    <div class="meta">${catPill(e.category)} ${esc(e.place)} · only ${e.pctDone}% have done it<br>
    Doing this takes you to <b>${S.me.points+e.points} pts</b></div>
    ${hintHtml(e)}
    <button class="small" onclick="toggleDone('${e.id}',true)">I did it ✓</button></div>`;
  $('levelup').innerHTML=`<h3>Quick wins</h3>${quick.map(item).join('')}<h3>Legendary quests</h3>${big.map(item).join('')}`;
}

// 🔔 Activity feed + alerts (Phase 1 retention): server-scoped events from
// your rooms and about you, newest first, at the top of Together. Unread
// items are highlighted; the Together tab carries the unread count badge.
function activityWhen(at){
  const mins=Math.max(0,Math.round((Date.now()-at)/60000));
  if(mins<1) return 'just now';
  if(mins<60) return mins+'m ago';
  const hrs=Math.round(mins/60);
  if(hrs<24) return hrs+'h ago';
  const days=Math.round(hrs/24);
  if(days<7) return days+'d ago';
  return new Date(at).toLocaleDateString(undefined,{day:'numeric',month:'short'});
}
const ACTIVITY_ICONS={claim_created:'🎯',claim_believed:'🎉',claim_challenged:'⚔️',
  invite_sent:'💌',invite_accepted:'🤝',invite_completed:'🏆',room_joined:'👋',
  overtake:'👑',badge_earned:'🏅',player_joined:'✨'};
function activityHtml(){
  const a=S.activity||{feed:[],unreadCount:0};
  if(!a.feed.length) return `<div class="card activity-card"><h3>🔔 Activity</h3>
    <p class="hint">Nothing yet — when friends claim experiences, believe yours, invite you or overtake you, it will land here.</p></div>`;
  return `<div class="card activity-card"><h3>🔔 Activity ${a.unreadCount?`<span class="badge pending">${a.unreadCount} new</span>`:''}</h3>
    ${a.feed.slice(0,20).map(e=>`<div class="activity-item${e.unread?' unread':''}">
      <span class="activity-icon" aria-hidden="true">${ACTIVITY_ICONS[e.type]||'🔔'}</span>
      <span class="activity-body"><span class="activity-text">${esc(e.text)}</span>
      <span class="meta">${activityWhen(e.at)}${e.roomName?' · '+esc(e.roomName):''}${e.unread?' · new':''}</span></span>
      ${e.roomId&&S.myRooms.some(r=>r.id===e.roomId)
        ?`<button class="small activity-open" onclick="openActivity('${e.roomId}','${esc(e.type)}')">Open</button>`:''}
    </div>`).join('')}
    ${a.unreadCount?'<button class="small primary" onclick="markActivitySeen()">Mark all read ✓</button>':''}
  </div>`;
}
window.markActivitySeen=()=>act('/api/activity/seen',{});
window.openActivity=async(roomId,type)=>{
  // Jump to the room (opening claims & proof for claim/verdict alerts),
  // and clear the unread badge since the feed has been seen.
  showTab('together');
  const el=$('room-'+roomId);
  if(el){
    if(['claim_created','claim_believed','claim_challenged'].includes(type)){
      const claims=el.querySelector('details[data-keep^="claims-"]');
      if(claims) claims.open=true;
    }
    el.scrollIntoView({behavior:'smooth',block:'start'});
  }
  if(S.activity&&S.activity.unreadCount) await act('/api/activity/seen',{});
  const el2=$('room-'+roomId);
  if(el2) el2.scrollIntoView({behavior:'smooth',block:'start'});
};
function likeMindedHtml(){
  const prefs=S.me.openToInvites||{open:false};
  if(!prefs.open) return `<div class="card"><h3>🤝 Like-minded people</h3>
    <p class="hint">Want to meet people who want to do the same experiences — even outside your rooms? Turn on <b>“Open to invites”</b> in the Solo tab and pick your interests. Only opted-in people can see each other, and only shared interests are shown.</p>
    <button class="small primary" onclick="showTab('solo')">Set my interests in Solo →</button></div>`;
  const people=S.likeMinded||[];
  return `<div class="card"><h3>🤝 Like-minded people</h3>
    <p class="hint">Opted-in people who share your interests. Invite them to do a shared-interest experience together — no shared room needed.</p>
    ${people.length?people.map(person=>`<div class="exp">
      <h4>${esc(person.name)}${badgeIcons(person.badges)} <span class="badge">${person.points} pts</span>${person.sharedRoom?' <span class="badge verified">in a room with you</span>':''}</h4>
      <div class="meta">${person.sharedCategories.length?'Shared categories: '+person.sharedCategories.map(esc).join(' · '):''}
      ${person.sharedExperiences.length?'<br>Both want: '+person.sharedExperiences.map(e=>esc(e.title)).join(' · '):''}</div>
      ${person.inviteable.length?`<select id="lmExp-${person.id}" aria-label="Experience to invite ${esc(person.name)} to">
        ${person.inviteable.map(e=>`<option value="${e.id}">${esc(e.title)} (+${e.points})</option>`).join('')}</select>
        <button class="small primary" onclick="likeMindedInvite('${person.id}')">💌 Invite ${esc(person.name)}</button>`
      :'<p class="hint">No shared experience left that neither of you has ticked.</p>'}
      <button class="small" onclick="blockPerson('${person.id}',decodeURIComponent('${encodeURIComponent(person.name)}'))">Block</button>
    </div>`).join('')
    :'<p class="hint">No matches yet — add more categories or specific experiences in Solo, and check back as more people opt in.</p>'}
  </div>`;
}
window.likeMindedInvite=personId=>{
  const sel=$('lmExp-'+personId);
  act('/api/like-minded/invite',{toId:personId,expId:sel?sel.value:''});
};
window.blockPerson=(personId,name)=>{
  if(!confirm(`Block ${name}? They will no longer see you in like-minded matching, pending invites between you are cancelled, and they cannot invite you.`)) return;
  act('/api/like-minded/block',{playerId:personId});
};
window.directInviteRespond=(inviteId,action)=>act('/api/direct-invites/respond',{inviteId,action});
function directInvitesHtml(){
  const invs=S.directInvites||[];
  const waiting=invs.filter(i=>i.status==='pending'&&i.toId===S.me.id);
  const sent=invs.filter(i=>i.status==='pending'&&i.fromId===S.me.id);
  const plans=invs.filter(i=>i.status==='accepted');
  const done=invs.filter(i=>i.status==='completed');
  if(!waiting.length&&!sent.length&&!plans.length&&!done.length) return '';
  return `${waiting.length?`<div class="card"><h3>💌 Like-minded invites waiting on you</h3>${waiting.map(i=>
    `<p><b>${esc(i.fromName)}</b> invites you: ${esc(i.title)}<br>
     <button class="small primary" onclick="directInviteRespond('${i.id}','accept')">I'm in!</button>
     <button class="small" onclick="directInviteRespond('${i.id}','decline')">Can't make it</button></p>`).join('')}</div>`:''}
  ${sent.length?`<div class="card"><h3>💌 Invites you sent</h3>${sent.map(i=>
    `<p>Waiting on <b>${esc(i.toName)}</b>: ${esc(i.title)}</p>`).join('')}</div>`:''}
  ${plans.length?`<div class="card"><h3>🎉 Like-minded shared plans</h3>${plans.map(i=>
    `<p><b>${esc(i.title)}</b> with ${esc(i.fromId===S.me.id?i.toName:i.fromName)}<br>
     <button class="small primary" onclick="directInviteRespond('${i.id}','complete')">We did it!</button></p>`).join('')}</div>`:''}
  ${done.length?`<div class="card"><h3>🏆 Done together (like-minded)</h3>${done.map(i=>
    `<p>🏆 ${esc(i.title)} — ${esc(i.fromName)} & ${esc(i.toName)}</p>`).join('')}</div>`:''}`;
}
function renderTogether(){
  const pending=[], plans=[], moments=[];
  for(const r of S.myRooms) for(const i of r.invites){
    if(i.status==='pending'&&i.toId===S.me.id) pending.push({r,i});
    if(i.status==='accepted') plans.push({r,i});
    if(i.status==='completed') moments.push({r,i});
  }
  $('togetherHome').innerHTML = activityHtml() + directInvitesHtml() + likeMindedHtml() + `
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
// Room checklist: same grouped checklist as Solo, per room. Solo picks are
// picked up automatically here as unverified claims (75% comp points until
// friends believe them), so each experience shows its state for the current
// user: counting in this room (auto solo pick / manual claim, pending,
// verified or challenged — tap to withdraw it from this room; the solo tick
// and total points stay), ticked solo but withdrawn from this room (select
// to claim it here again), or not done yet (select to claim manually, with
// optional photo proof; multiple picks claim together in one batch, and a
// written-in custom experience can ride along).
function myClaimIn(r,expId){ return r.claims.find(c=>c.playerId===S.me.id&&c.expId===expId); }
function roomSelection(r){
  // Prune stale picks (now counting in this room, or no longer in catalog).
  const sel=selectedRoomExp[r.id]||new Set();
  for(const id of [...sel]) if(myClaimIn(r,id) || !S.catalog.some(e=>e.id===id)) sel.delete(id);
  selectedRoomExp[r.id]=sel;
  return sel;
}
function roomVisible(r){
  const cat=roomCat[r.id]||'All', q=roomQuery[r.id]||'';
  return S.catalog.filter(e=>(cat==='All'||e.category===cat)&&matchesQuery(e,q));
}
function roomListHtml(r){
  const sel=roomSelection(r);
  const item=e=>{
    const claim=myClaimIn(r,e.id), done=isDone(e), chosen=!claim&&sel.has(e.id);
    const badge=claim?(claim.autoFromSolo
        ?` <span class="badge ${esc(claim.verdict)}" data-badge>Solo pick · ${claim.verdict==='pending'?'unverified (75% comp)':esc(claim.verdict)}</span>`
        :` <span class="badge ${esc(claim.verdict)}" data-badge>Claimed · ${esc(claim.verdict)}</span>`)
      :done?' <span class="badge" data-badge>Ticked solo — not counting here</span>'
      :chosen?' <span class="badge selected-badge" data-badge>Selected</span>':' <span data-badge></span>';
    const note=claim?(claim.autoFromSolo?'auto solo pick — tap to withdraw from this room (solo tick stays)'
        :`claimed (${claim.verdict}) — tap to withdraw from this room (solo tick stays)`)
      :done?'ticked solo but withdrawn here — tap to claim here again'
      :chosen?'selected — claim below':'tap to select';
    return `<div class="check-item compact room-check${claim?' ticked':''}${chosen?' selected':''}" style="${catVars(e.category)}" data-room-check="${r.id}" data-exp="${e.id}" data-solo="${done&&!claim?'1':''}" onclick="rowTap(event,this)">
      <input type="checkbox" ${claim||chosen?'checked':''}
        onchange="${claim?`unselectRoomExp('${r.id}','${e.id}','${claim.id}',this)`:`selectRoomExp('${r.id}','${e.id}',this)`}"
        aria-label="${claim?'Counting in this room — withdraw: ':'Select to claim: '}${esc(e.title)}">
      <span class="check-body"><span class="check-title">${esc(e.title)} ${ptsHtml(e)}${badge}</span>
      <span class="meta">${catPill(e.category)} ${esc(e.place)} · ${e.pctDone}% have done this · <span data-note>${note}</span></span>
      ${hintHtml(e)}</span></div>`;
  };
  const visible=roomVisible(r);
  if(!visible.length) return '<p class="hint">Nothing matches — try a different search or category.</p>';
  // Default: grouped by category, collapsed. Searching or picking one
  // category gives a flat compact list to tick/select straight from.
  if((roomCat[r.id]||'All')==='All' && !(roomQuery[r.id]||'').trim()){
    return groupedByCategory(visible).map(([cat,items])=>{
      const doneCount=items.filter(isDone).length;
      const picked=items.filter(e=>sel.has(e.id)).length;
      return `<details class="check-group room-group" style="${catVars(cat)}" data-keep="roomgroup-${r.id}-${esc(cat)}"><summary><b>${catLabel(cat)}</b>
        <span class="badge" data-group-badge="${r.id}" data-cat="${esc(cat)}">${doneCount}/${items.length} done${picked?` · ${picked} selected`:''}</span></summary>
        ${items.map(item).join('')}</details>`;
    }).join('');
  }
  return visible.map(item).join('');
}
function roomCatChipsHtml(r){
  const cat=roomCat[r.id]||'All';
  const chip=c=>{
    const items=c==='All'?S.catalog:S.catalog.filter(e=>e.category===c);
    const ticked=items.filter(isDone).length;
    return c==='All'
      ? `<button class="chip ${cat===c?'on':''}" onclick="setRoomCat('${r.id}','All')">✨ All ${ticked}/${items.length}</button>`
      : `<button class="chip cat-chip ${cat===c?'on':''}" style="${catVars(c)}" onclick="setRoomCat('${r.id}',decodeURIComponent('${encodeURIComponent(c)}'))">${catLabel(c)} ${ticked}/${items.length}</button>`;
  };
  return chip('All')+S.categories.map(chip).join('');
}
window.setRoomCat=(roomId,cat)=>{
  roomCat[roomId]=cat;
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  $('roomList-'+roomId).innerHTML=roomListHtml(room);
  $('roomChips-'+roomId).innerHTML=roomCatChipsHtml(room);
};
// Typing only re-renders the list, so the search box keeps focus.
window.roomSearchInput=(roomId,el)=>{
  roomQuery[roomId]=el.value;
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  $('roomList-'+roomId).innerHTML=roomListHtml(room);
};
function claimSummaryHtml(r){
  const sel=[...roomSelection(r)].map(id=>S.catalog.find(e=>e.id===id)).filter(Boolean);
  if(!sel.length) return 'Nothing selected yet — your solo picks already count here automatically; select experiences you have not ticked to claim them manually.';
  const pendingPts=sel.reduce((sum,e)=>sum+Math.round(e.points*0.75),0);
  const shown=sel.slice(0,12).map(e=>esc(e.title)).join(' · ');
  return `${sel.length} selected (+${pendingPts} comp pts while unverified): ${shown}${sel.length>12?` · … and ${sel.length-12} more`:''} — add one photo proof for the batch if you like, then claim them all.`;
}
function updateClaimBar(roomId){
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const sel=roomSelection(room);
  const el=$('claimSelected-'+roomId);
  if(el) el.innerHTML=claimSummaryHtml(room);
  const btn=$('claimBtn-'+roomId);
  if(btn) btn.textContent=sel.size?`Claim ${sel.size} selected`:'Claim it';
  const actBadge=$('activitiesBadge-'+roomId);
  if(actBadge) actBadge.textContent=sel.size?`${sel.size} selected`:`${S.catalog.length} experiences`;
  // Refresh per-category selected counts without re-rendering (which would
  // collapse the open category groups and lose the photo/custom inputs).
  document.querySelectorAll(`[data-group-badge="${roomId}"]`).forEach(badge=>{
    const items=S.catalog.filter(e=>e.category===badge.dataset.cat);
    const doneCount=items.filter(e=>isDone(e)).length;
    const picked=items.filter(e=>sel.has(e.id)).length;
    badge.textContent=`${doneCount}/${items.length} done${picked?` · ${picked} selected`:''}`;
  });
}
function setRoomPick(roomId,expId,on){
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const sel=roomSelection(room);
  if(on) sel.add(expId); else sel.delete(expId);
  const el=document.querySelector(`[data-room-check="${roomId}"][data-exp="${expId}"]`);
  if(el){
    const box=el.querySelector('input[type=checkbox]'); if(box) box.checked=on;
    el.classList.toggle('selected',on);
    const solo=el.dataset.solo==='1';
    const badge=el.querySelector('[data-badge]');
    if(badge){ badge.className=on?'badge selected-badge':(solo?'badge':'');
      badge.textContent=on?'Selected':(solo?'Ticked solo — not counting in this room':''); }
    const note=el.querySelector('[data-note]');
    if(note) note.textContent=on?'selected — claim it below with the rest of your picks'
      :(solo?'ticked solo but withdrawn here — select to claim it in this room again':'tap to select for claiming');
  }
}
window.selectAllRoomExp=roomId=>{
  // Select every experience not already counting in this room — up to all
  // 132 catalog experiences in one claim batch.
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const available=S.catalog.filter(e=>!myClaimIn(room,e.id));
  if(!available.length) return toast('Everything already counts in this room 🎉');
  for(const e of available) setRoomPick(roomId,e.id,true);
  updateClaimBar(roomId);
  toast(`${available.length} selected — claim them all below, or clear the selection.`);
};
window.clearRoomSelection=roomId=>{
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  for(const id of [...roomSelection(room)]) setRoomPick(roomId,id,false);
  updateClaimBar(roomId);
};
window.selectRoomExp=(roomId,expId,box)=>{
  // Multi-select: picks accumulate until claimed together in one batch.
  const room=S.myRooms.find(r=>r.id===roomId); if(!room) return;
  const sel=roomSelection(room);
  if(box.checked) sel.add(expId); else sel.delete(expId);
  const el=document.querySelector(`[data-room-check="${roomId}"][data-exp="${expId}"]`);
  if(el){
    el.classList.toggle('selected',box.checked);
    if(box.checked){ el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
    const solo=el.dataset.solo==='1'; // ticked solo, withdrawn from this room
    const badge=el.querySelector('[data-badge]');
    if(badge){ badge.className=box.checked?'badge selected-badge':(solo?'badge':'');
      badge.textContent=box.checked?'Selected':(solo?'Ticked solo — not counting in this room':''); }
    const note=el.querySelector('[data-note]');
    if(note) note.textContent=box.checked?'selected — claim it below with the rest of your picks'
      :(solo?'ticked solo but withdrawn here — select to claim it in this room again':'tap to select for claiming');
  }
  updateClaimBar(roomId);
};
window.unselectRoomExp=(roomId,expId,claimId,box)=>{
  const e=S.catalog.find(x=>x.id===expId), title=e?e.title:'this experience';
  if(box.checked) return; // only unchecking withdraws
  if(!confirm(`Withdraw "${title}" from this room?\n\nIts competition points here will be removed and it will not be picked up again in this room unless you claim it again. Your solo tick and total points stay. (To remove the experience entirely, unselect it in Solo.)`)){ box.checked=true; return; }
  act('/api/rooms/unclaim',{roomId,claimId});
};
window.withdrawClaim=(roomId,claimId)=>{
  const room=S.myRooms.find(r=>r.id===roomId), c=room&&room.claims.find(x=>x.id===claimId);
  if(!c) return;
  if(!confirm(`Withdraw "${c.title}" from this room?\n\nYour ${c.verdict} claim and its ${c.points} competition points here will be removed.${c.expId?' Your solo tick and total points stay, and it will not be picked up again in this room unless you claim it again.':''}`)) return;
  act('/api/rooms/unclaim',{roomId,claimId});
};
function roomHtml(r){
  const others=r.members.filter(m=>m.id!==S.me.id);
  const selCount=roomSelection(r).size;
  // Friends' unverified solo picks waiting for a verdict, grouped by player
  // for one-tap "believe all" (challenge stays per claim).
  const pendingSoloByPlayer={};
  for(const c of r.claims) if(c.autoFromSolo&&c.verdict==='pending'&&c.playerId!==S.me.id)
    (pendingSoloByPlayer[c.playerId]=pendingSoloByPlayer[c.playerId]||[]).push(c);
  const believeAllHtml=Object.entries(pendingSoloByPlayer).map(([pid,claims])=>{
    const name=(r.members.find(m=>m.id===pid)||{}).name||claims[0].playerName||'Friend';
    return `<p><button class="small primary" onclick="believeAllSolo('${r.id}','${pid}','${esc(name)}',${claims.length})">Believe all ${claims.length} solo pick${claims.length===1?'':'s'} by ${esc(name)} ✓</button></p>`;
  }).join('');
  return `<div class="card room-card" id="room-${r.id}"><h3>${esc(r.name)} <span class="badge">Code: ${esc(r.code)}</span></h3>
  <p class="hint">Share the invite link — friends sign in and land straight in this room, no code to type, no Muse needed.</p>
  <button class="small primary" onclick="copyInviteLink('${esc(r.code)}')">Copy invite link</button>
  <span class="hint">${esc(roomInviteLink(r.code))}</span>
  ${r.ownerId===S.me.id?`<div><button class="small danger" onclick="deleteRoom('${r.id}')">🗑 Delete this room</button>
  <span class="hint">You created this room. Deleting removes it for everyone; solo ticks, total points and badges are kept.</span></div>`:''}
  <h4>🏆 Leaderboard — most unique life</h4>
  <p class="hint">Highest competition points on top. Comp points: <b>verified = full</b> ·
  <b>unverified solo picks & pending claims = 75%</b> · <b>challenged = quarter</b>.
  Solo picks are picked up automatically in every room you are in — no need to claim them again;
  friends believe or challenge them below to move them to full or quarter points.<br>${BADGE_LEGEND}</p>
  <table class="leaderboard">${[...r.leaderboard].sort((a,b)=>b.competitionPoints-a.competitionPoints||b.points-a.points||a.name.localeCompare(b.name)).map((m,i)=>`<tr class="rank-row rank-${i+1}${i===0?' leader':''}"><td>${['🥇','🥈','🥉'][i]||''} ${i+1}. ${esc(m.name)}${badgeIcons(m.badges)}${i===0?' 👑':''}</td><td><strong>${m.competitionPoints}</strong> comp pts</td><td>${m.points} total</td></tr>`).join('')}</table>
  <details class="room-section" data-keep="activities-${r.id}"><summary>🎯 Show activities — checklist & claim <span class="badge" id="activitiesBadge-${r.id}">${selCount?`${selCount} selected`:`${S.catalog.length} experiences`}</span></summary>
  <p class="hint">Search or tap a category — no need to scroll through everything. Your solo picks already
  count here automatically as unverified (75% comp points). Tap a row to select experiences you have
  <b>not</b> ticked yet and claim them together (one optional photo for the batch), up to
  <b>all ${S.catalog.length} experiences</b> in one go. Tap a counting item to withdraw it from this
  room only — your solo tick and total points stay.</p>
  <div class="toolbar">
    <input type="search" placeholder="🔎 Search experiences — e.g. skydiving, Hatta, stage"
      value="${esc(roomQuery[r.id]||'')}" oninput="roomSearchInput('${r.id}',this)" aria-label="Search experiences in this room">
    <div class="chip-row" id="roomChips-${r.id}">${roomCatChipsHtml(r)}</div>
  </div>
  <button class="small primary" onclick="selectAllRoomExp('${r.id}')">✓ Select all available</button>
  <button class="small" onclick="clearRoomSelection('${r.id}')">Clear selection</button>
  <div id="roomList-${r.id}">${roomListHtml(r)}</div>
  <input id="claimCustom-${r.id}" placeholder="…and/or write your own experience to claim with them">
  <label class="hint">Photo proof (optional, small image — one photo attaches to the whole batch)<input type="file" accept="image/*" id="claimPhoto-${r.id}"></label>
  <div class="sticky-bar claim-bar"><span class="claim-summary" id="claimSelected-${r.id}">${claimSummaryHtml(r)}</span>
  <button class="primary" id="claimBtn-${r.id}" onclick="claim('${r.id}')">${selCount?`Claim ${selCount} selected`:'Claim it'}</button></div>
  </details>
  <details class="room-section" data-keep="invite-${r.id}"><summary>💌 Invite a friend to do one together</summary>
  <p class="hint">Only experiences you have not ticked or claimed yet.</p>
  <select id="invExp-${r.id}">${groupedOptions(S.catalog.filter(e=>!isDone(e)))}</select>
  <select id="invTo-${r.id}">${others.map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('')||'<option value="">No friends in room yet</option>'}</select>
  <button onclick="invite('${r.id}')">Send invite</button>
  </details>
  <details class="room-section" data-keep="claims-${r.id}"><summary>📸 Claims & proof ${(()=>{ const waiting=r.claims.filter(c=>c.verdict==='pending'&&c.playerId!==S.me.id).length;
    return waiting?`<span class="badge pending">⏳ ${waiting} waiting for believe/challenge</span>`
      :`<span class="badge">${r.claims.length} claim${r.claims.length===1?'':'s'}</span>`; })()}</summary>
  <p class="hint">Solo picks appear here automatically as unverified (75% comp points, photo optional).
  Believe a friend's pick to give full points, or challenge it to drop it to quarter points.</p>
  ${believeAllHtml}
  ${r.claims.map(c=>claimHtml(r,c)).join('')||'<p class="hint">No claims yet. Who has the rarest life?</p>'}
  </details>
  </div>`;
}
function claimHtml(r,c){
  const yes=Object.values(c.votes).filter(v=>v==='yes').length, no=Object.values(c.votes).filter(v=>v==='no').length;
  const mine=c.playerId===S.me.id;
  const verdictBadge=c.verdict==='verified'?'verified ✓'
    :c.verdict==='challenged'?'challenged (quarter pts)'
    :c.autoFromSolo?'solo pick · unverified (75% comp)':'pending (75% comp)';
  return `<div class="exp"><h4>${esc(c.playerName)}${badgeIcons(c.playerBadges)}: ${esc(c.title)} <span class="pts ${rarityClass(c.points)}">+${c.points}</span>
    <span class="badge ${c.verdict}">${verdictBadge}</span></h4>
    ${c.photo?`<img class="proof" src="${c.photo}" alt="Photo proof">`
      :`<p class="meta">${c.autoFromSolo?'Picked up automatically from solo picks — no photo proof yet (optional).':'No photo proof attached.'}</p>`}
    <div class="meta">Have you done it too? Yes ${yes} · No ${no}</div>
    <button class="small" onclick="vote('${r.id}','${c.id}',true)">Yes, me too</button>
    <button class="small" onclick="vote('${r.id}','${c.id}',false)">No</button>
    ${mine?`<label class="hint">${c.photo?'Replace':'Add'} photo proof<input type="file" accept="image/*" id="proofPhoto-${c.id}"></label>
    <button class="small" onclick="claimPhoto('${r.id}','${c.id}')">Upload photo proof</button>
    <button class="small" onclick="withdrawClaim('${r.id}','${c.id}')">Withdraw from this room</button>`
    :`<button class="small primary" onclick="verdict('${r.id}','${c.id}',true)">Believe it ✓</button>
    <button class="small" onclick="verdict('${r.id}','${c.id}',false)">Challenge</button>`}
    </div>`;
}
window.vote=(roomId,claimId,yes)=>act('/api/rooms/vote',{roomId,claimId,yes});
window.verdict=(roomId,claimId,believe)=>act('/api/rooms/verdict',{roomId,claimId,believe});
window.believeAllSolo=(roomId,playerId,name,count)=>{
  if(!confirm(`Believe all ${count} unverified solo pick${count===1?'':'s'} by ${name}?\n\nEach moves from 75% to full competition points in this room.`)) return;
  act('/api/rooms/verdict-all',{roomId,playerId});
};
// Shrink a chosen photo client-side so uploads stay small, then hand the
// data URL to send(). No file chosen -> send(null).
function withShrunkPhoto(file,send){
  if(!file) return send(null);
  const img=new Image(), url=URL.createObjectURL(file);
  img.onload=()=>{
    const scale=Math.min(1,900/img.width), cv=document.createElement('canvas');
    cv.width=img.width*scale; cv.height=img.height*scale;
    cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);
    send(cv.toDataURL('image/jpeg',0.72));
  };
  img.src=url;
}
window.claimPhoto=(roomId,claimId)=>{
  const input=$('proofPhoto-'+claimId), file=input&&input.files[0];
  if(!file) return toast('Choose a photo first, then tap Upload photo proof.');
  withShrunkPhoto(file,photo=>act('/api/rooms/claim-photo',{roomId,claimId,photo}));
};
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
  if(!custom && !exps.length) return toast('Select at least one experience in the room checklist first — or write your own. (Solo picks already count here automatically.)');
  const titles=exps.map(e=>e.title).concat(custom?[custom]:[]);
  const pendingPts=exps.reduce((sum,e)=>sum+Math.round(e.points*0.75),0)+(custom?Math.round(10*0.75):0);
  const shownTitles=titles.slice(0,20).map(t=>'• '+t).join('\n');
  if(!confirm(`Claim ${titles.length} experience${titles.length===1?'':'s'} in this room (+${pendingPts} comp pts while unverified, full points once believed)?\n\n${shownTitles}${titles.length>20?`\n… and ${titles.length-20} more`:''}\n\nClaiming also ticks them solo, so they will count automatically in your other rooms too. You can withdraw any claim from a room later — your solo tick and total points stay.`)) return;
  withShrunkPhoto($('claimPhoto-'+roomId).files[0],async photo=>{
    const ok=await act('/api/rooms/claim',{roomId,expIds:exps.map(e=>e.id),customTitle:custom||null,photo});
    if(ok) delete selectedRoomExp[roomId]; // batch claimed; picks now count in this room
  });
};
function renderSubmit(){
  $('subCategory').innerHTML=S.categories.map(c=>`<option>${esc(c)}</option>`).join('');
  const rewards=S.suggestionRewards||{approved:10,promoted:25};
  $('mySubs').innerHTML=S.mySubmissions.length?'<h4>Your suggestions</h4>'+S.mySubmissions.map(s=>
    `<p>${esc(s.title)} <span class="badge">${esc(s.status)}</span>${s.rewardGranted?` <span class="badge verified">🎁 +${s.rewardGranted} reward pts</span>`
      :s.status==='pending'||s.status==='held'?` <span class="hint">approve = +${rewards.approved} · promote = +${rewards.promoted}</span>`:''}</p>`).join(''):'';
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
  <p class="hint">🎁 Rewards: approve grants the suggester +${(S.suggestionRewards||{}).approved??10} reward pts; promote grants +${(S.suggestionRewards||{}).promoted??25} in total (top-up only if already approved — never paid twice, never clawed back).</p>
  ${S.reviewQueue.map(s=>{ const granted=s.rewardGranted||0;
    const approveLabel=granted>=((S.suggestionRewards||{}).approved??10)?'Approve (reward already paid)':`Approve (+${(S.suggestionRewards||{}).approved??10} reward pts)`;
    const promoteTopUp=Math.max(0,((S.suggestionRewards||{}).promoted??25)-granted);
    return `<div class="exp"><h4>${esc(s.title)}</h4>
    <div class="meta">${esc(s.category)} · ${esc(s.place||'')} · by ${esc(s.playerName)} · ${esc(s.status)}${granted?` · 🎁 +${granted} reward pts paid`:''}</div>
    ${s.status!=='approved'?`<button class="small" onclick="review('${s.id}','approve')">${approveLabel}</button>`:''}
    <button class="small primary" onclick="review('${s.id}','promote')">Promote to catalog${promoteTopUp?` (+${promoteTopUp} reward pts)`:' (reward already paid)'}</button>
    <button class="small" onclick="review('${s.id}','reject')">Reject</button></div>`;}).join('')||'<p class="hint">Queue empty.</p>'}
  <h4>💬 Feedback & reviews (${(S.feedbackSummary||{}).total??(S.feedback||[]).length})${(S.feedbackSummary||{}).unread?` <span class="badge pending">${S.feedbackSummary.unread} unread</span>`:''}</h4>
  <p class="hint">Owner-only — players never see each other's feedback.${(S.feedbackSummary||{}).averageRating?` Average rating ★ ${S.feedbackSummary.averageRating} from ${S.feedbackSummary.ratedCount} review${S.feedbackSummary.ratedCount===1?'':'s'}.`:''}</p>
  ${(S.feedbackSummary||{}).unread?`<button class="small" onclick="feedbackReadAll()">Mark all read ✓</button>`:''}
  ${(S.feedback||[]).map(f=>`<div class="exp${f.read?'':' feedback-unread'}"><h4>${f.rating?'★'.repeat(f.rating)+'☆'.repeat(5-f.rating)+' ':''}${esc(f.name)}${f.read?'':' <span class="badge pending">new</span>'}${f.held?' <span class="badge challenged">screened wording</span>':''}</h4>
    <div class="meta">${fmtDate(f.createdAt)}</div>
    <p>${esc(f.text)}</p>
    ${f.read?'':`<button class="small" onclick="feedbackRead('${f.id}')">Mark read ✓</button>`}
    <button class="small danger" onclick="feedbackDelete('${f.id}')">🗑 Delete</button></div>`).join('')||'<p class="hint">No feedback yet.</p>'}
  <h4>Most common — retire candidates</h4>
  <table>${S.commonRanking.slice(0,25).map(e=>`<tr><td>${esc(e.title)}${e.retired?' (retired)':''}</td>
    <td>${e.doneBy} done</td><td><button class="small" onclick="retire('${e.id}',${!e.retired})">${e.retired?'Restore':'Retire'}</button></td></tr>`).join('')}</table>`;
}
window.review=(submissionId,action)=>act('/api/admin/review',{submissionId,action});
window.feedbackRead=feedbackId=>act('/api/admin/feedback-read',{feedbackId});
window.feedbackReadAll=()=>act('/api/admin/feedback-read',{all:true});
window.feedbackDelete=feedbackId=>{ if(confirm('Delete this feedback permanently?')) act('/api/admin/feedback-delete',{feedbackId}); };
window.retire=(expId,retire)=>act('/api/admin/retire',{expId,retire});
(async () => {
  try{
    await refresh();
    if(pendingRoomCode && S.me) await joinPendingRoom(); // signed in: straight in
    maybeStartQuick5(); // new/zero-tick users: punchy first step (once)
    // Signed out: render() shows the invite note; join happens after sign-in.
  }catch(e){ toast(e.message); }
})();
