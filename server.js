// Yolo-X standalone server — zero dependencies, Node 18+
// Data: JSON file (DATA_DIR/db.json). See README for persistence limits on free hosts.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const OWNER_KEY = process.env.OWNER_KEY || 'change-me-owner-key';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'catalog.json'), 'utf8'));
const CAP = 150;
fs.mkdirSync(DATA_DIR, { recursive: true });

let db;
function seed() {
  return {
    players: [], // {id,name,pinHash,token,done:{expId:true},createdAt}
    rooms: [],   // {id,code,name,ownerId,memberIds:[],claims:[],invites:[],createdAt}
    submissions: [], // {id,playerId,title,category,place,status:pending|approved|rejected|promoted,createdAt}
    retired: {}, // expId -> true
    promoted: [], // catalog-shaped entries added by owner
    history: [
      { at: '2026-12-28', text: 'Yolo-X launched with 48 experiences across 6 interests.' },
      { at: '2026-12-29', text: 'Festivals & Carnivals, Sports, Creatives and Hosting & Social added — catalog reached 107.' },
      { at: '2026-12-29', text: 'Curation began: catalog capped at the top 100–150 rarest; most-common experiences can retire.' },
      { at: '2026-12-29', text: 'Local City — Dubai & Abu Dhabi added with 25 experiences. Catalog: 132.' },
    ],
  };
}
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = seed(); save(); }
function save() { fs.writeFileSync(DB_FILE, JSON.stringify(db)); }
const uid = () => crypto.randomBytes(8).toString('hex');
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const catalogAll = () => CATALOG.concat(db.promoted);
const activeCatalog = () => catalogAll().filter(e => !db.retired[e.id]);
const expById = id => catalogAll().find(e => e.id === id);
function scoreOf(player) {
  let pts = 0;
  for (const id of Object.keys(player.done || {})) { const e = expById(id); if (e) pts += e.points; }
  return pts;
}
function tier(pts) {
  if (pts >= 220) return 'Living Legend'; if (pts >= 150) return 'Bucket List Boss';
  if (pts >= 100) return 'Thrill Seeker'; if (pts >= 60) return 'Storyteller';
  if (pts >= 30) return 'Weekend Adventurer'; if (pts >= 10) return 'Curious Soul';
  return 'Just Getting Started';
}
// ---- Moderation ----
const HARD_BLOCK = [
  { re: /\b(suicide|kill myself|self[- ]?harm|end my life|want to die)\b/i, selfHarm: true },
  { re: /\b(assisted (murder|suicide|dying)|euthanasia|mercy killing)\b/i },
  { re: /\b(murder|homicide|killing|killed|kill(ing)? (a|someone|people)|assassinat)/i },
  { re: /\b(rape|raped|sexual assault|molest)/i },
  { re: /\b(gun|guns|firearm|rifle|pistol|shooting|shot someone|weapon|bomb|explosive)\b/i },
];
const SCREEN = /\b(sex|sexual|porn|nude|naked|erotic|fetish|prostitut|escort service|fuck|shit|bitch|whore|nigger|faggot|retard|hate (all|the)|anti[- ]?government|overthrow|protest against the (government|regime)|down with the)\b/i;
function moderate(text) {
  for (const rule of HARD_BLOCK) if (rule.re.test(text)) return { verdict: 'blocked', selfHarm: !!rule.selfHarm };
  if (SCREEN.test(text)) return { verdict: 'held' }; // owner decides
  return { verdict: 'ok' };
}
// ---- HTTP helpers ----
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 6 * 1024 * 1024) { reject(new Error('Too large (max ~6MB — use a smaller photo)')); req.destroy(); } chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
const auth = req => db.players.find(p => p.token && p.token === req.headers['x-token']);
const isOwner = req => req.headers['x-owner-key'] === OWNER_KEY;
const roomOf = id => db.rooms.find(r => r.id === id);
// Single active selection: a user can hold only one tick/claim per experience
// at a time (no double points, repeats rejected), but they may unselect it —
// e.g. if challenged or ticked by mistake — which removes its points and
// frees it to be selected again later, fresh.
const hasDone = (player, expId) => !!(player && expId && (player.done || {})[expId]);
const hasClaimed = (playerId, expId) => !!expId && db.rooms.some(r =>
  r.claims.some(c => c.playerId === playerId && c.expId === expId));
function publicPlayer(p) { const pts = scoreOf(p); return { id: p.id, name: p.name, points: pts, tier: tier(pts), doneCount: Object.keys(p.done || {}).length }; }
function claimPoints(claim) {
  const e = expById(claim.expId); const base = e ? e.points : (claim.points || 10);
  if (claim.verdict === 'verified') return base;
  if (claim.verdict === 'challenged') return Math.round(base / 4);
  return Math.round(base * 0.75); // pending proof
}
function roomView(room, me) {
  const members = room.memberIds.map(id => db.players.find(p => p.id === id)).filter(Boolean);
  const leaderboard = members.map(p => {
    const comp = room.claims.filter(c => c.playerId === p.id).reduce((s, c) => s + claimPoints(c), 0);
    return { ...publicPlayer(p), competitionPoints: comp };
  }).sort((a, b) => b.competitionPoints - a.competitionPoints || b.points - a.points);
  return {
    id: room.id, code: room.code, name: room.name, ownerId: room.ownerId,
    members: members.map(publicPlayer), leaderboard,
    claims: room.claims.map(c => ({ ...c, title: c.title || (expById(c.expId) || {}).title, points: claimPoints(c),
      playerName: (db.players.find(p => p.id === c.playerId) || {}).name })),
    invites: room.invites.map(i => ({ ...i, title: i.title || (expById(i.expId) || {}).title,
      fromName: (db.players.find(p => p.id === i.fromId) || {}).name,
      toName: (db.players.find(p => p.id === i.toId) || {}).name })),
  };
}
function stateFor(me, owner) {
  const players = db.players.map(publicPlayer).sort((a, b) => b.points - a.points);
  const doneCounts = {};
  for (const p of db.players) for (const id of Object.keys(p.done || {})) doneCounts[id] = (doneCounts[id] || 0) + 1;
  const catalog = activeCatalog().map(e => ({
    ...e,
    doneBy: doneCounts[e.id] || 0,
    pctDone: db.players.length >= 5
      ? Math.round(1000 * (doneCounts[e.id] || 0) / db.players.length) / 10
      : e.seedPct, // seed estimate until enough players
    pctIsEstimate: db.players.length < 5,
  }));
  const out = {
    catalog, catalogCount: catalog.length, cap: CAP,
    categories: [...new Set(catalog.map(e => e.category))],
    players, playerCount: db.players.length,
    history: db.history,
    me: me ? { ...publicPlayer(me), done: me.done || {} } : null,
    myRooms: me ? db.rooms.filter(r => r.memberIds.includes(me.id)).map(r => roomView(r, me)) : [],
    mySubmissions: me ? db.submissions.filter(s => s.playerId === me.id) : [],
  };
  if (owner) {
    out.reviewQueue = db.submissions.filter(s => s.status === 'pending' || s.status === 'held')
      .map(s => ({ ...s, playerName: (db.players.find(p => p.id === s.playerId) || {}).name }));
    out.commonRanking = catalogAll().map(e => ({ id: e.id, title: e.title, category: e.category, points: e.points,
      doneBy: doneCounts[e.id] || 0, retired: !!db.retired[e.id] }))
      .sort((a, b) => b.doneBy - a.doneBy);
  }
  return out;
}

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (!p.startsWith('/api/')) {
      const file = p === '/' ? 'index.html' : p.slice(1);
      const fp = path.join(__dirname, 'public', file);
      if (!fp.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404); return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
      return fs.createReadStream(fp).pipe(res);
    }
    const body = req.method === 'POST' ? await readBody(req) : {};
    const me = auth(req), owner = isOwner(req);
    const needMe = () => { if (!me) { send(res, 401, { error: 'Sign in first (name + PIN).' }); return true; } return false; };

    if (p === '/api/state') return send(res, 200, stateFor(me, owner));
    if (p === '/api/register') {
      const name = String(body.name || '').trim().slice(0, 40), pin = String(body.pin || '');
      if (name.length < 2 || pin.length < 4) return send(res, 400, { error: 'Name (2+ chars) and a 4+ digit PIN needed.' });
      if (moderate(name).verdict !== 'ok') return send(res, 400, { error: 'That name does not fit Yolo-X guidelines.' });
      let player = db.players.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (player) {
        if (player.pinHash !== hash(pin)) return send(res, 401, { error: 'That name is taken — wrong PIN. Pick another name or check your PIN.' });
      } else {
        player = { id: uid(), name, pinHash: hash(pin), done: {}, createdAt: Date.now() };
        db.players.push(player);
      }
      player.token = uid() + uid(); save();
      return send(res, 200, { token: player.token, me: publicPlayer(player) });
    }
    if (needMe()) return;

    if (p === '/api/toggle-done') {
      const e = expById(body.expId); if (!e || (db.retired[e.id] && body.done)) return send(res, 404, { error: 'Experience not in catalog.' });
      me.done = me.done || {};
      if (!body.done) {
        // Unselect: removes the tick, any room claim(s) for it (with their
        // votes/verdicts and competition points), and its solo points.
        // Completed shared-plan invites stay as group-moment history.
        if (!hasDone(me, e.id) && !hasClaimed(me.id, e.id))
          return send(res, 409, { error: `"${e.title}" is not ticked, so there is nothing to unselect.` });
        delete me.done[e.id];
        for (const r of db.rooms) r.claims = r.claims.filter(c => !(c.playerId === me.id && c.expId === e.id));
        save(); return send(res, 200, { ...stateFor(me, owner),
          notice: `Unselected "${e.title}" — its points are removed. You can select it again later.` });
      }
      if (hasDone(me, e.id) || hasClaimed(me.id, e.id))
        return send(res, 409, { error: `You have already selected "${e.title}" — unselect it first if you want to pick it again.` });
      me.done[e.id] = true;
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/create') {
      const name = String(body.name || 'Our room').trim().slice(0, 60) || 'Our room';
      if (moderate(name).verdict !== 'ok') return send(res, 400, { error: 'That room name does not fit Yolo-X guidelines.' });
      let code; do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (db.rooms.some(r => r.code === code));
      const room = { id: uid(), code, name, ownerId: me.id, memberIds: [me.id], claims: [], invites: [], createdAt: Date.now() };
      db.rooms.push(room); save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/join') {
      const room = db.rooms.find(r => r.code === String(body.code || '').trim().toUpperCase());
      if (!room) return send(res, 404, { error: 'No room with that code. Check the 6 characters.' });
      if (!room.memberIds.includes(me.id)) room.memberIds.push(me.id);
      save(); return send(res, 200, stateFor(me, owner));
    }
    // Room-scoped actions
    const room = roomOf(body.roomId);
    const needRoom = () => { if (!room || !room.memberIds.includes(me.id)) { send(res, 403, { error: 'Join the room first.' }); return true; } return false; };

    if (p === '/api/rooms/claim') {
      if (needRoom()) return;
      let expId = body.expId, title = null, points = null;
      if (body.customTitle) {
        title = String(body.customTitle).trim().slice(0, 90);
        const m = moderate(title);
        if (m.verdict === 'blocked') return send(res, 400, { error: m.selfHarm
          ? 'We are really glad you are here. If things feel heavy, please talk to someone you trust or a local helpline — you matter more than any score.'
          : 'That experience cannot be added to Yolo-X.' });
        if (m.verdict === 'held') return send(res, 400, { error: 'That wording needs owner review before it can be used. Try rephrasing.' });
        const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (db.rooms.some(r => r.claims.some(c => c.playerId === me.id && !c.expId && norm(c.title) === norm(title))))
          return send(res, 409, { error: 'You already have an active claim for that experience — unselect it first if you want to claim it again.' });
        // A written-in copy of a catalog experience must go through the
        // checklist, so it cannot bypass the one-selection-per-user lock.
        const catalogMatch = catalogAll().find(e => norm(e.title) === norm(title));
        if (catalogMatch) return send(res, 409, { error: (hasDone(me, catalogMatch.id) || hasClaimed(me.id, catalogMatch.id))
          ? `You have already selected "${catalogMatch.title}" — unselect it first if you want to pick it again.`
          : `"${catalogMatch.title}" is in the checklist — select it there instead of writing it in.` });
        expId = null; points = 10;
      } else if (!expById(expId) || db.retired[expId]) return send(res, 404, { error: 'Pick an experience from the room checklist, or write your own.' });
      else if (hasDone(me, expId) || hasClaimed(me.id, expId))
        return send(res, 409, { error: `You have already selected "${expById(expId).title}" — unselect it first if you want to claim it again.` });
      const photo = typeof body.photo === 'string' && body.photo.startsWith('data:image/') ? body.photo : null;
      if (photo && photo.length > 2_500_000) return send(res, 400, { error: 'Photo too large — please use a smaller image.' });
      room.claims.unshift({ id: uid(), playerId: me.id, expId, title, points, photo,
        verdict: photo ? 'pending' : 'pending', votes: {}, verdicts: {}, createdAt: Date.now() });
      if (expId) { me.done = me.done || {}; me.done[expId] = true; }
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/unclaim') {
      // Withdraw own claim (challenged, mistaken, or any state): removes the
      // claim with its votes/verdicts and competition points — full if
      // verified, quarter if challenged, pending share if pending — and
      // unselects the experience so it can be selected again later, fresh
      // (a reclaim goes through believe/challenge again from scratch).
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId) ||
        room.claims.find(c => c.playerId === me.id && body.expId && c.expId === body.expId);
      if (!claim) return send(res, 404, { error: 'Claim not found in this room.' });
      if (claim.playerId !== me.id) return send(res, 403, { error: 'Only the claimer can unselect their claim.' });
      const title = claim.title || (expById(claim.expId) || {}).title || 'that experience';
      room.claims = room.claims.filter(c => c.id !== claim.id);
      if (claim.expId) { me.done = me.done || {}; delete me.done[claim.expId]; }
      save(); return send(res, 200, { ...stateFor(me, owner),
        notice: `Unselected "${title}" — claim and its points removed. You can select it again later.` });
    }
    if (p === '/api/rooms/vote') { // yes/no: have you done it too / believe the claim context
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId); if (!claim) return send(res, 404, { error: 'Claim not found.' });
      claim.votes[me.id] = body.yes ? 'yes' : 'no';
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/verdict') { // believe / challenge photo proof
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId); if (!claim) return send(res, 404, { error: 'Claim not found.' });
      if (claim.playerId === me.id) return send(res, 400, { error: 'Friends judge your proof — you cannot verify your own.' });
      claim.verdicts[me.id] = body.believe ? 'believe' : 'challenge';
      const vals = Object.values(claim.verdicts);
      const believes = vals.filter(v => v === 'believe').length, challenges = vals.filter(v => v === 'challenge').length;
      claim.verdict = challenges > believes ? 'challenged' : (believes > 0 ? 'verified' : 'pending');
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/invite') {
      if (needRoom()) return;
      const to = db.players.find(x => x.id === body.toId);
      if (!to || !room.memberIds.includes(to.id)) return send(res, 400, { error: 'Pick a friend in this room.' });
      const exp = expById(body.expId);
      if (!exp || db.retired[exp.id]) return send(res, 404, { error: 'Pick an experience.' });
      if (hasDone(me, exp.id) || hasClaimed(me.id, exp.id))
        return send(res, 409, { error: `You have already selected "${exp.title}" — pick one you have not done yet, or unselect it first.` });
      if (hasDone(to, exp.id) || hasClaimed(to.id, exp.id))
        return send(res, 409, { error: `${to.name} has already selected "${exp.title}" — pick an experience neither of you has done.` });
      if (room.invites.some(i => i.expId === exp.id && (i.status === 'pending' || i.status === 'accepted') &&
          ((i.fromId === me.id && i.toId === to.id) || (i.fromId === to.id && i.toId === me.id))))
        return send(res, 409, { error: `You already have a live invite with ${to.name} for "${exp.title}".` });
      room.invites.unshift({ id: uid(), fromId: me.id, toId: to.id, expId: body.expId, status: 'pending', createdAt: Date.now() });
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/invite-respond') {
      if (needRoom()) return;
      const inv = room.invites.find(i => i.id === body.inviteId); if (!inv) return send(res, 404, { error: 'Invite not found.' });
      if (inv.toId !== me.id && inv.fromId !== me.id) return send(res, 403, { error: 'Not your invite.' });
      if (body.action === 'accept' && inv.toId === me.id) {
        // Selected it since the invite arrived? No double selection.
        if (hasDone(me, inv.expId) || hasClaimed(me.id, inv.expId)) {
          inv.status = 'declined'; save();
          return send(res, 409, { error: 'You have already selected that experience, so this invite has been closed — unselect it first if you want to do it together.' });
        }
        inv.status = 'accepted'; // becomes a shared plan
      }
      else if (body.action === 'decline' && inv.toId === me.id) inv.status = 'declined';
      else if (body.action === 'complete' && inv.status === 'accepted') {
        inv.status = 'completed';
        for (const pid of [inv.fromId, inv.toId]) {
          const pl = db.players.find(x => x.id === pid);
          // Award only players who have not already ticked/claimed it — no double points.
          if (!pl || hasDone(pl, inv.expId) || hasClaimed(pid, inv.expId)) continue;
          pl.done = pl.done || {}; pl.done[inv.expId] = true;
          room.claims.unshift({ id: uid(), playerId: pid, expId: inv.expId, title: null, points: null, photo: null,
            verdict: 'verified', votes: {}, verdicts: {}, fromPlan: inv.id, createdAt: Date.now() });
        }
      } else return send(res, 400, { error: 'That action is not available for this invite.' });
      save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/submit') {
      const title = String(body.title || '').trim().slice(0, 90);
      const category = String(body.category || 'Wild Earth').slice(0, 40);
      const place = String(body.place || '').trim().slice(0, 90);
      if (title.length < 4) return send(res, 400, { error: 'Describe the experience in a few words.' });
      const m = moderate(title + ' ' + place);
      if (m.verdict === 'blocked') return send(res, 400, { error: m.selfHarm
        ? 'We are really glad you are here. If things feel heavy, please talk to someone you trust or a local helpline — you matter more than any score.'
        : 'That experience cannot be added to Yolo-X. No suicide/self-harm, killing, sexual violence, guns/weapons or similar content.' });
      db.submissions.unshift({ id: uid(), playerId: me.id, title, category, place,
        status: m.verdict === 'held' ? 'held' : 'pending', createdAt: Date.now() });
      save();
      return send(res, 200, { ...stateFor(me, owner), notice: m.verdict === 'held'
        ? 'Held for owner review — the wording tripped our appropriateness screen.'
        : 'Submitted for owner review. Approved experiences live in your profile/rooms; only exceptional ones join the curated catalog.' });
    }
    // Owner-only curation
    if (p.startsWith('/api/admin/')) {
      if (!owner) return send(res, 403, { error: 'Owner key required.' });
      if (p === '/api/admin/review') {
        const s = db.submissions.find(x => x.id === body.submissionId); if (!s) return send(res, 404, { error: 'Submission not found.' });
        if (body.action === 'reject') s.status = 'rejected';
        else if (body.action === 'approve') s.status = 'approved';
        else if (body.action === 'promote') {
          if (activeCatalog().length >= CAP) return send(res, 400, { error: `Catalog is at the ${CAP} cap — retire a common one first.` });
          const id = s.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + uid().slice(0, 4);
          db.promoted.push({ id, title: s.title, category: s.category, place: s.place || 'Wherever it happens', points: Math.min(18, Math.max(4, +body.points || 12)), seedPct: 2.0 });
          s.status = 'promoted';
          db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${s.title}" promoted into the curated catalog (${activeCatalog().length} experiences).` });
        } else return send(res, 400, { error: 'Unknown action.' });
        save(); return send(res, 200, stateFor(me, owner));
      }
      if (p === '/api/admin/retire') {
        const e = expById(body.expId); if (!e) return send(res, 404, { error: 'Experience not found.' });
        if (body.retire) { db.retired[e.id] = true; db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${e.title}" retired — too common now. Earned points kept. Catalog: ${activeCatalog().length}.` }); }
        else { delete db.retired[e.id]; db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${e.title}" restored to the catalog (${activeCatalog().length} experiences).` }); }
        save(); return send(res, 200, stateFor(me, owner));
      }
    }
    return send(res, 404, { error: 'Unknown endpoint.' });
  } catch (err) {
    return send(res, 500, { error: String(err.message || err) });
  }
});
server.listen(PORT, () => console.log(`Yolo-X running on http://localhost:${PORT}`));
