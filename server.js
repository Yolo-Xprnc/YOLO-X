// Yolo-X standalone server — zero dependencies, Node 18+
// Durable storage: Upstash Redis (free tier) via its REST API when
// UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set, so players,
// rooms, scores, claims and photos survive Render free-plan redeploys and
// restarts. Without those env vars it falls back to a local JSON file
// (DATA_DIR/db.json) for local dev/testing — that file is ephemeral on
// Render's free tier, which is exactly what the hosted database fixes.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const OWNER_KEY = process.env.OWNER_KEY || 'change-me-owner-key';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'catalog.json'), 'utf8'));
const CAP = 150;
// Suggestion rewards (Chips, 2026-12-30): approved suggestion = +10 reward
// points; promoted into the catalog = +25 in total (a +15 top-up if it was
// approved first). Reward points count toward total points/tier/leaderboard
// total, not room competition points. Tracked per submission
// (rewardGranted) so re-approving/re-promoting never pays twice.
const REWARD_APPROVED = 10;
const REWARD_PROMOTED = 25;
const FEEDBACK_CAP = 500; // latest feedback entries kept
const FEEDBACK_MAX_PER_DAY = 5; // per signed-in player, rolling 24h
const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const UPSTASH_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const DB_KEY = process.env.YOLOX_DB_KEY || 'yolo-x:db:v1';
const RETRY_MS = Math.max(250, +process.env.YOLOX_STORAGE_RETRY_MS || 15000);
// Both env vars set -> hosted DB. Neither -> local file. Exactly one ->
// misconfiguration: fail closed with a clear error rather than silently
// falling back to ephemeral storage and losing data on the next redeploy.
const STORAGE_MODE = UPSTASH_URL && UPSTASH_TOKEN ? 'upstash'
  : (!UPSTASH_URL && !UPSTASH_TOKEN ? 'file' : 'misconfigured');
fs.mkdirSync(DATA_DIR, { recursive: true });

let db = null;               // entire app state, loaded before API serves
let storageReady = false;    // API returns 503 until state is loaded
let storageError = null;     // last load/config error (never contains secrets)
let rev = 0;                 // monotonic revision of in-memory state
let lastSavedRev = 0;        // highest revision confirmed durable
let lastSavedAt = null;
let lastSaveError = null;
let pendingSave = null;      // newest snapshot awaiting write (coalesced)
let flushing = false;
let saveWaiters = [];        // {rev, resolve, reject} awaiting durability
let retryTimer = null;

function seed() {
  return {
    players: [], // {id,name,pinHash,token,done:{expId:true},createdAt}
    rooms: [],   // {id,code,name,ownerId,memberIds:[],claims:[],invites:[],createdAt}
    submissions: [], // {id,playerId,title,category,place,status:pending|approved|rejected|promoted,rewardGranted,createdAt}
    feedback: [], // {id,playerId,name,rating,text,held,read,createdAt} — owner-only
    everSharedPairs: [], // "idA:idB" sorted — have ever shared a room (or accepted a direct invite)
    directInvites: [], // like-minded invites outside rooms {id,fromId,toId,expId,status,createdAt}
    activity: [], // retention feed events, capped (see ACTIVITY_CAP below)
    activitySeq: 0, // monotonic event sequence for reliable unread counts
    retired: {}, // expId -> true
    promoted: [], // catalog-shaped entries added by owner
    history: [
      { at: '2026-12-28', text: 'Yolo-X launched with 48 experiences across 6 interests.' },
      { at: '2026-12-29', text: 'Festivals & Carnivals, Sports, Creatives and Hosting & Social added — catalog reached 107.' },
      { at: '2026-12-29', text: 'Curation began: catalog capped at the top 100–150 rarest; most-common experiences can retire.' },
      { at: '2026-12-29', text: 'Local City — Dubai & Abu Dhabi added with 25 experiences. Catalog: 132.' },
      { at: '2026-12-29', text: 'Data moved to a durable hosted database — players, rooms and scores now survive redeploys.' },
    ],
  };
}
function validDb(x) {
  return !!x && Array.isArray(x.players) && Array.isArray(x.rooms) &&
    Array.isArray(x.submissions) && Array.isArray(x.promoted) &&
    Array.isArray(x.history) && x.retired && typeof x.retired === 'object';
}
// Migration-safe defaults for live databases created before the activity
// feed existed: missing fields are filled in, nothing is discarded.
function normalizeDb() {
  let changed = false;
  if (!Array.isArray(db.activity)) { db.activity = []; changed = true; }
  if (!Number.isFinite(db.activitySeq)) {
    db.activitySeq = db.activity.reduce((m, e) => Math.max(m, +e.seq || 0), 0);
    changed = true;
  }
  if (!Array.isArray(db.feedback)) { db.feedback = []; changed = true; }
  if (!Array.isArray(db.everSharedPairs)) { db.everSharedPairs = []; changed = true; }
  if (!Array.isArray(db.directInvites)) { db.directInvites = []; changed = true; }
  // Privacy migration: everyone who currently shares a room counts as
  // "are or were in the same room" from now on, even if the room is later
  // deleted. Pairs are only ever added, never removed.
  for (const r of db.rooms || []) {
    const ids = [...new Set(r.memberIds || [])];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const key = [ids[i], ids[j]].sort().join(':');
      if (!db.everSharedPairs.includes(key)) { db.everSharedPairs.push(key); changed = true; }
    }
  }
  for (const p of db.players) {
    if (!Number.isFinite(p.lastSeenActivity)) { p.lastSeenActivity = 0; changed = true; }
    if (!Number.isFinite(p.lastSeenActivitySeq)) { p.lastSeenActivitySeq = 0; changed = true; }
    if (!Number.isFinite(p.rewardPoints)) { p.rewardPoints = 0; changed = true; }
    if (!p.done || typeof p.done !== 'object') { p.done = {}; changed = true; }
    if (!p.openToInvites || typeof p.openToInvites !== 'object') {
      p.openToInvites = { open: false, categories: [], expIds: [] }; changed = true;
    }
    if (!Array.isArray(p.openToInvites.categories)) { p.openToInvites.categories = []; changed = true; }
    if (!Array.isArray(p.openToInvites.expIds)) { p.openToInvites.expIds = []; changed = true; }
    if (!Array.isArray(p.blockedIds)) { p.blockedIds = []; changed = true; }
  }
  for (const r of db.rooms) {
    if (!Array.isArray(r.memberIds)) { r.memberIds = []; changed = true; }
    if (!Array.isArray(r.claims)) { r.claims = []; changed = true; }
    if (!Array.isArray(r.invites)) { r.invites = []; changed = true; }
    if (!Array.isArray(r.claimOptOuts)) { r.claimOptOuts = []; changed = true; }
  }
  // Suggestion rewards migration: submissions approved/promoted before
  // rewards existed have no rewardGranted marker — grant them their reward
  // once, now, so early suggesters are not left out. The marker makes this
  // one-time; later loads see rewardGranted and never pay again.
  for (const sub of db.submissions) {
    if (Number.isFinite(sub.rewardGranted)) continue;
    if (sub.status === 'approved' || sub.status === 'promoted') {
      grantSuggestionReward(sub, sub.status === 'promoted' ? REWARD_PROMOTED : REWARD_APPROVED,
        sub.status === 'promoted' ? 'promoted' : 'approved');
    } else sub.rewardGranted = 0;
    changed = true;
  }
  return changed;
}
// Stored form is an envelope {rev, savedAt, db}; a plain db object (older
// local file) is accepted as revision 0 so existing local data migrates.
function parseStored(raw, source) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`Stored Yolo-X data in ${source} is not valid JSON — refusing to overwrite it.`); }
  if (parsed && validDb(parsed.db)) return { rev: +parsed.rev || 0, db: parsed.db };
  if (validDb(parsed)) return { rev: 0, db: parsed };
  throw new Error(`Stored Yolo-X data in ${source} has an unexpected shape — refusing to overwrite it.`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function redisCommand(args) {
  let res;
  try {
    res = await fetch(UPSTASH_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new Error(`Cannot reach Upstash Redis (${e.name === 'TimeoutError' ? 'timed out' : e.message}).`); }
  let data = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok || !data || data.error) {
    const detail = data && data.error ? String(data.error).slice(0, 200) : `HTTP ${res.status}`;
    throw new Error(`Upstash Redis error: ${detail}${res.status === 401 ? ' — check UPSTASH_REDIS_REST_TOKEN (use the standard Token, not the Read-Only Token).' : ''}`);
  }
  return data.result;
}
// Atomic compare-and-set: never overwrite a newer revision written by
// another instance, and never overwrite corrupt/unexpected stored data.
const CAS_SCRIPT = `
local cur = redis.call('GET', KEYS[1])
if cur then
  local ok, env = pcall(cjson.decode, cur)
  if not ok or type(env) ~= 'table' or type(env.db) ~= 'table' then return -1 end
  if tonumber(env.rev or 0) > tonumber(ARGV[1]) then return 0 end
end
redis.call('SET', KEYS[1], ARGV[2])
return 1`;
async function writeSnapshot(snap) {
  if (STORAGE_MODE === 'file') {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, snap.payload);
    fs.renameSync(tmp, DB_FILE); // atomic replace
    return;
  }
  let result;
  try {
    result = await redisCommand(['EVAL', CAS_SCRIPT, '1', DB_KEY, String(snap.rev), snap.payload]);
  } catch (e) {
    // A read-only token or scripting restriction surfaces here; retrying the
    // same write a few times covers transient network/5xx blips.
    let lastErr = e;
    for (const wait of [300, 900]) {
      await sleep(wait);
      try { result = await redisCommand(['EVAL', CAS_SCRIPT, '1', DB_KEY, String(snap.rev), snap.payload]); lastErr = null; break; }
      catch (e2) { lastErr = e2; }
    }
    if (lastErr) throw lastErr;
  }
  if (result === 0) { const e = new Error('A newer copy of Yolo-X data exists in the database (another instance saved first). Reloaded the database copy; please retry your last action.'); e.code = 'STORAGE_CONFLICT'; e.status = 503; throw e; }
  if (result !== 1) throw new Error('Stored Yolo-X data in Upstash Redis is corrupt or unexpected — refusing to overwrite it. Check the database key in the Upstash console.');
}
// save() snapshots state, coalesces bursts into the newest snapshot, and
// resolves only once that revision (or a newer one) is durable. Writes are
// serialized, so concurrent mutations cannot interleave or clobber. On
// failure the snapshot stays queued and retries in the background — state
// is kept in memory, never silently dropped or wiped.
function save() {
  if (!db) return Promise.reject(new Error('Storage is not loaded yet.'));
  rev += 1;
  pendingSave = { rev, payload: JSON.stringify({ rev, savedAt: new Date().toISOString(), db }) };
  const done = new Promise((resolve, reject) => saveWaiters.push({ rev, resolve, reject }));
  flushSaves();
  return done;
}
async function flushSaves() {
  if (flushing) return;
  flushing = true;
  try {
    while (pendingSave) {
      const snap = pendingSave; pendingSave = null;
      try {
        await writeSnapshot(snap);
        lastSavedRev = Math.max(lastSavedRev, snap.rev);
        lastSavedAt = new Date().toISOString();
        lastSaveError = null;
        const ready = saveWaiters.filter(w => w.rev <= snap.rev);
        saveWaiters = saveWaiters.filter(w => w.rev > snap.rev);
        ready.forEach(w => w.resolve());
      } catch (err) {
        lastSaveError = err.message;
        console.error(`[storage] Save of revision ${snap.rev} failed: ${err.message}`);
        if (err.code === 'STORAGE_CONFLICT') {
          // Another instance won. Discard stale local snapshots, reload the
          // durable copy, and tell callers to retry against fresh state.
          pendingSave = null;
          const waiters = saveWaiters; saveWaiters = [];
          try { await loadState(); } catch (e) { storageReady = false; storageError = e.message; scheduleStorageRetry(); }
          waiters.forEach(w => w.reject(err));
          break;
        }
        if (!pendingSave) pendingSave = snap; // keep newest for background retry
        const failed = saveWaiters.filter(w => w.rev <= snap.rev);
        saveWaiters = saveWaiters.filter(w => w.rev > snap.rev);
        failed.forEach(w => { const e = new Error(`Could not save to the database: ${err.message} Your change is kept and saving will retry automatically — please wait a moment and refresh.`); e.status = 503; w.reject(e); });
        scheduleSaveRetry();
        break;
      }
    }
  } finally { flushing = false; }
}
function scheduleSaveRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; flushSaves(); }, RETRY_MS);
  if (retryTimer.unref) retryTimer.unref();
}
async function loadState() {
  storageReady = false; // flips true only after load (+ seed save) completes
  if (STORAGE_MODE === 'file') {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      try {
        const stored = parseStored(raw, DB_FILE);
        db = stored.db; rev = stored.rev;
      } catch (e) {
        const backup = `${DB_FILE}.corrupt-${Date.now()}`;
        fs.renameSync(DB_FILE, backup); // preserved, never silently wiped
        console.error(`[storage] ${e.message} Original preserved at ${backup}; starting fresh locally.`);
        db = seed(); rev = 0;
      }
    } else { db = seed(); rev = 0; }
    storageError = null; lastSavedRev = rev;
    const migrated = normalizeDb();
    // Pick up solo ticks recorded before auto-pickup existed (and any other
    // drift) so existing players' comp points appear without re-claiming.
    const pickedUp = syncAllAutoClaims();
    if (rev === 0 || pickedUp || migrated) await save(); // persist seed / migrated legacy file / pickup
    storageReady = true;
    console.log('[storage] Local JSON file mode (no Upstash env vars). Fine for local dev; on Render free tier this file is wiped on redeploy — set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN for durable data.');
    return;
  }
  const raw = await redisCommand(['GET', DB_KEY]);
  if (raw === null || raw === undefined) {
    db = seed(); rev = 0;
  } else {
    const stored = parseStored(String(raw), 'Upstash Redis');
    db = stored.db; rev = stored.rev;
  }
  storageError = null; lastSavedRev = rev;
  const migrated = normalizeDb();
  const pickedUp = syncAllAutoClaims(); // solo ticks from before auto-pickup
  if (rev === 0 || pickedUp || migrated) await save(); // first run / pickup / migration: persist durably
  storageReady = true;
  console.log(`[storage] Upstash Redis durable mode: loaded revision ${rev} (${db.players.length} players, ${db.rooms.length} rooms). Data survives redeploys/restarts.`);
}
function scheduleStorageRetry() {
  if (retryTimer || STORAGE_MODE === 'misconfigured') return;
  retryTimer = setTimeout(() => { retryTimer = null; initStorage(); }, RETRY_MS);
  if (retryTimer.unref) retryTimer.unref();
}
async function initStorage() {
  if (STORAGE_MODE === 'misconfigured') {
    storageReady = false;
    storageError = `Storage misconfigured: ${UPSTASH_URL ? 'UPSTASH_REDIS_REST_TOKEN' : 'UPSTASH_REDIS_REST_URL'} is missing. Set BOTH Upstash env vars in Render (Environment), or neither for local file mode. Refusing to fall back to ephemeral storage.`;
    console.error(`[storage] ${storageError}`);
    return;
  }
  try { await loadState(); }
  catch (e) {
    storageReady = false; storageError = e.message;
    console.error(`[storage] Could not load Yolo-X data: ${e.message} API will return 503 and retry every ${Math.round(RETRY_MS / 1000)}s. Existing database data has NOT been overwritten.`);
    scheduleStorageRetry();
  }
}
const uid = () => crypto.randomBytes(8).toString('hex');
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const catalogAll = () => CATALOG.concat(db.promoted);
const activeCatalog = () => catalogAll().filter(e => !db.retired[e.id]);
const expById = id => catalogAll().find(e => e.id === id);
function experiencePointsOf(player) {
  let pts = 0;
  for (const id of Object.keys(player.done || {})) { const e = expById(id); if (e) pts += e.points; }
  return pts;
}
const rewardPointsOf = player => Math.max(0, +player.rewardPoints || 0);
// Total points = ticked experiences + suggestion reward points. Competition
// points stay claim-based per room and never include rewards.
function scoreOf(player) { return experiencePointsOf(player) + rewardPointsOf(player); }
// Pay a suggestion reward up to `target` total for that submission
// (approved 10, promoted 25). Idempotent: rewardGranted records what has
// already been paid, so approve -> promote pays only the +15 top-up and
// reject/re-approve or double-promote never pays twice. Rewards are never
// clawed back. Returns points actually granted now.
function grantSuggestionReward(submission, target, kind) {
  const already = Math.max(0, +submission.rewardGranted || 0);
  if (already >= target) { submission.rewardGranted = already; return 0; }
  const delta = target - already;
  submission.rewardGranted = target;
  const suggester = db.players.find(x => x.id === submission.playerId);
  if (suggester) {
    suggester.rewardPoints = rewardPointsOf(suggester) + delta;
    emitActivity({ type: 'suggestion_reward', actorId: null, targetId: suggester.id,
      title: submission.title, points: delta, rewardKind: kind,
      audienceIds: [suggester.id] });
  }
  return delta;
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
// Points model (Chips, 2026-12-29): total points are the solo ticks
// (player.done, counted exactly once). Competition points are per room and
// come from claims in that room: verified = full, pending/unverified = 75%,
// challenged = quarter. Solo picks are picked up AUTOMATICALLY in every
// room the player is in: each solo-ticked catalog experience becomes a
// pending "autoFromSolo" claim in that room (no photo needed) that friends
// can believe/challenge, unless a claim for it already exists there (then
// that claim's status governs — never a duplicate) or the player withdrew
// it from that room (a claimOptOuts entry; manually claiming it again
// clears the opt-out). New solo ticks pick up in all the player's rooms;
// joining/creating a room picks up existing solo ticks; startup sync picks
// up solo ticks recorded before this feature existed. Unselecting the solo
// tick removes the tick, its total points and its claims/comp everywhere.
// Withdrawing a claim removes only that room's claim/comp — the solo tick
// and total stay, and the opt-out stops it being auto-picked-up again in
// that room. Retired experiences are not auto-picked-up (their total points
// are kept, as before).
const hasDone = (player, expId) => !!(player && expId && (player.done || {})[expId]);
const hasClaimed = (playerId, expId) => !!expId && db.rooms.some(r =>
  r.claims.some(c => c.playerId === playerId && c.expId === expId));
const claimInRoom = (room, playerId, expId) =>
  room.claims.find(c => c.playerId === playerId && c.expId === expId);
const optedOut = (room, playerId, expId) =>
  (room.claimOptOuts || []).some(o => o.playerId === playerId && o.expId === expId);
// Create pending auto claims for one player's solo ticks in one room.
// Returns how many were created. Idempotent: existing claims (manual, auto,
// verified, challenged) and opt-outs are left exactly as they are.
function ensureAutoClaims(player, room) {
  if (!player || !room || !room.memberIds.includes(player.id)) return 0;
  let created = 0;
  for (const expId of Object.keys(player.done || {})) {
    const exp = expById(expId);
    if (!exp || db.retired[expId]) continue;
    if (claimInRoom(room, player.id, expId) || optedOut(room, player.id, expId)) continue;
    room.claims.push({ id: uid(), playerId: player.id, expId, title: null, points: null,
      photo: null, verdict: 'pending', votes: {}, verdicts: {},
      autoFromSolo: true, createdAt: Date.now() });
    created += 1;
  }
  return created;
}
function ensureAutoClaimsEverywhere(player) {
  return db.rooms.reduce((n, room) => n + ensureAutoClaims(player, room), 0);
}
function syncAllAutoClaims() {
  let created = 0;
  for (const room of db.rooms)
    for (const memberId of room.memberIds) {
      const player = db.players.find(p => p.id === memberId);
      if (player) created += ensureAutoClaims(player, room);
    }
  return created;
}
// Achievement badges (Chips, 2026-12-29): recognition icons for breadth and
// volume, computed from catalog experiences currently ticked/claimed
// (player.done — solo ticks, room claims and completed shared plans all land
// there; written-in custom claims are not catalog experiences and don't
// count). Unselecting can lose a badge again — badges always reflect what
// is currently crossed off.
//   🧭 All-rounder — at least 1 crossed off from EACH category
//   ⭐ 10+ club    — more than 10 crossed off in total (11 or more)
// Retired experiences still count for the player who earned them (points are
// kept on retirement), but the category list to cover is the active catalog's.
function badgesFor(p) {
  const byId = new Map(catalogAll().map(e => [e.id, e]));
  const categories = [...new Set(activeCatalog().map(e => e.category))];
  const covered = new Set();
  let doneCount = 0;
  for (const id of Object.keys(p.done || {})) {
    const e = byId.get(id);
    if (!e) continue;
    doneCount += 1;
    covered.add(e.category);
  }
  const categoriesCovered = categories.filter(c => covered.has(c)).length;
  const badges = [];
  if (categories.length && categoriesCovered === categories.length)
    badges.push({ id: 'all-rounder', icon: '🧭', label: 'All-rounder',
      description: `At least 1 experience crossed off from each of the ${categories.length} categories` });
  if (doneCount > 10)
    badges.push({ id: 'ten-plus', icon: '⭐', label: '10+ club',
      description: 'More than 10 experiences crossed off in total' });
  return { badges, doneCount, categoriesCovered, categoriesTotal: categories.length,
    missingCategories: categories.filter(c => !covered.has(c)) };
}
function publicPlayer(p) {
  const pts = scoreOf(p);
  const { badges, doneCount, categoriesCovered, categoriesTotal } = badgesFor(p);
  return { id: p.id, name: p.name, points: pts, tier: tier(pts),
    experiencePoints: experiencePointsOf(p), rewardPoints: rewardPointsOf(p),
    doneCount, badges, categoriesCovered, categoriesTotal };
}
// ---- Name privacy (Chips, 2026-12-30) ----
// Dashboard / global surfaces hide other users' names unless viewer and
// that user are, or ever were, in the same room (everSharedPairs persists
// past room deletion). Exceptions, by consent/involvement: the owner view,
// your own rooms, people you have a direct invite with, and opted-in
// like-minded discovery (opting in = consent to be visible there).
// Masking is server-side: hidden names/ids never leave in the payload.
const pairKey = (a, b) => [a, b].sort().join(':');
function recordEverShared(a, b) {
  if (!a || !b || a === b) return;
  if (!Array.isArray(db.everSharedPairs)) db.everSharedPairs = [];
  const key = pairKey(a, b);
  if (!db.everSharedPairs.includes(key)) db.everSharedPairs.push(key);
}
function recordRoomCoMembers(room) {
  for (const id of room.memberIds || []) for (const other of room.memberIds || [])
    if (id !== other) recordEverShared(id, other);
}
function knownIdsFor(me) {
  const known = new Set(me ? [me.id] : []);
  if (!me) return known;
  for (const room of db.rooms) if (room.memberIds.includes(me.id))
    for (const id of room.memberIds) known.add(id);
  for (const key of db.everSharedPairs || []) {
    const [a, b] = key.split(':');
    if (a === me.id) known.add(b); else if (b === me.id) known.add(a);
  }
  return known;
}
const openPrefsOf = p => ({
  open: !!(p && p.openToInvites && p.openToInvites.open),
  categories: [...new Set(((p && p.openToInvites && p.openToInvites.categories) || []).map(String))],
  expIds: [...new Set(((p && p.openToInvites && p.openToInvites.expIds) || []).map(String))],
});
// Experiences a player has expressed interest in: specific picks plus every
// active experience in their chosen categories.
function interestExpIds(p) {
  const prefs = openPrefsOf(p), ids = new Set(prefs.expIds.filter(id => expById(id) && !db.retired[id]));
  for (const e of activeCatalog()) if (prefs.categories.includes(e.category)) ids.add(e.id);
  return ids;
}
function likeMindedFor(me) {
  if (!me || !openPrefsOf(me).open) return [];
  const myCats = new Set(openPrefsOf(me).categories), myExps = interestExpIds(me);
  const mySpecific = new Set(openPrefsOf(me).expIds);
  const known = knownIdsFor(me);
  const out = [];
  for (const other of db.players) {
    if (other.id === me.id || !openPrefsOf(other).open) continue;
    if ((me.blockedIds || []).includes(other.id) || (other.blockedIds || []).includes(me.id)) continue;
    const theirCats = openPrefsOf(other).categories, theirExps = interestExpIds(other);
    const sharedCategories = theirCats.filter(c => myCats.has(c));
    const sharedSpecific = openPrefsOf(other).expIds.filter(id => mySpecific.has(id) && expById(id) && !db.retired[id]);
    // Inviteable: shared-interest experiences neither has ticked yet.
    const inviteable = [...theirExps].filter(id => myExps.has(id) && !hasDone(me, id) && !hasDone(other, id))
      .map(id => expById(id)).filter(Boolean)
      .sort((a, b) => b.points - a.points || a.title.localeCompare(b.title));
    if (!sharedCategories.length && !sharedSpecific.length && !inviteable.length) continue;
    out.push({ id: other.id, name: other.name, badges: badgesFor(other).badges,
      points: scoreOf(other), sharedRoom: known.has(other.id),
      sharedCategories,
      sharedExperiences: sharedSpecific.map(id => { const e = expById(id); return { id, title: e.title, category: e.category, points: e.points }; }),
      inviteable: inviteable.slice(0, 20).map(e => ({ id: e.id, title: e.title, category: e.category, points: e.points })),
      matchScore: sharedSpecific.length * 3 + sharedCategories.length * 2 + Math.min(inviteable.length, 10) });
  }
  return out.sort((a, b) => b.matchScore - a.matchScore || b.points - a.points || a.name.localeCompare(b.name));
}
function directInvitesFor(me) {
  if (!me) return [];
  return (db.directInvites || []).filter(i => i.fromId === me.id || i.toId === me.id)
    .map(i => ({ ...i, title: (expById(i.expId) || {}).title || 'an experience',
      fromName: playerName(i.fromId), toName: playerName(i.toId) }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
function claimPoints(claim) {
  const e = expById(claim.expId); const base = e ? e.points : (claim.points || 10);
  if (claim.verdict === 'verified') return base;
  if (claim.verdict === 'challenged') return Math.round(base / 4);
  return Math.round(base * 0.75); // pending proof
}
// ---- Activity feed + alerts (Phase 1 retention) ----
// Server-side events persisted in the same DB state, capped at the latest
// ACTIVITY_CAP. Each event carries an audience snapshot (player ids who may
// see it: members of the room(s) involved at the time, plus anyone it is
// about), so a feed only ever shows events from rooms the viewer is in or
// events about them — joining a room later does not reveal its past, and
// the owner gets their own feed only, not a global one. Batch claims and
// solo auto-pickups coalesce into one "ticked N experiences" event instead
// of spamming the feed. Unread = events after the player's
// lastSeenActivity timestamp/sequence, excluding their own actions.
const ACTIVITY_CAP = 200;
const ACTIVITY_COALESCE_MS = 5 * 60 * 1000;
const playerById = id => db.players.find(p => p.id === id);
const playerName = id => (playerById(id) || {}).name || 'Someone';
function compPointsIn(room, playerId) {
  return room.claims.filter(c => c.playerId === playerId)
    .reduce((s, c) => s + claimPoints(c), 0);
}
function roomAudience(roomIds, extraIds = []) {
  const ids = new Set(extraIds.filter(Boolean));
  for (const roomId of roomIds || []) {
    const room = roomOf(roomId);
    if (room) for (const id of room.memberIds) ids.add(id);
  }
  return [...ids];
}
function emitActivity(event) {
  if (!Array.isArray(db.activity)) db.activity = [];
  if (!Number.isFinite(db.activitySeq)) db.activitySeq = 0;
  const now = Date.now();
  const roomIds = [...new Set((event.roomIds || (event.roomId ? [event.roomId] : [])).filter(Boolean))];
  // Coalesce rapid tick/claim bursts by the same player (Quick 5, tick-all,
  // batch claims, solo auto-pickup) into a single summarised event.
  if (event.type === 'claim_created' && event.actorId) {
    const recent = [...db.activity].reverse().find(e =>
      e.type === 'claim_created' && e.actorId === event.actorId &&
      now - e.at <= ACTIVITY_COALESCE_MS);
    if (recent) {
      recent.count = (recent.count || 1) + (event.count || 1);
      recent.titles = [...new Set([...(recent.titles || (recent.title ? [recent.title] : [])),
        ...(event.titles || (event.title ? [event.title] : []))])].slice(0, 5);
      if (recent.count === 1) recent.title = recent.titles[0] || recent.title;
      else recent.title = null;
      recent.roomIds = [...new Set([...(recent.roomIds || []), ...roomIds])];
      recent.roomId = recent.roomIds[0] || null;
      recent.roomName = recent.roomId ? (roomOf(recent.roomId) || {}).name || recent.roomName : null;
      recent.audienceIds = [...new Set([...(recent.audienceIds || []),
        ...(event.audienceIds || roomAudience(roomIds, [event.actorId, event.targetId]))])];
      recent.at = now;
      db.activitySeq += 1; recent.seq = db.activitySeq;
      db.activity = db.activity.filter(e => e.id !== recent.id).concat(recent).slice(-ACTIVITY_CAP);
      return recent;
    }
  }
  db.activitySeq += 1;
  const stored = {
    id: uid(), seq: db.activitySeq, at: now,
    type: event.type,
    actorId: event.actorId || null,
    targetId: event.targetId || null,
    roomId: roomIds[0] || null,
    roomIds,
    roomName: roomIds.length ? (roomOf(roomIds[0]) || {}).name || event.roomName || null : null,
    expId: event.expId || null,
    title: event.title || null,
    titles: event.titles || (event.title ? [event.title] : []),
    count: event.count || 1,
    badge: event.badge || null,
    points: event.points || null,
    rewardKind: event.rewardKind || null,
    playerCount: event.playerCount || null,
    audienceIds: [...new Set(event.audienceIds ||
      roomAudience(roomIds, [event.actorId, event.targetId]))],
  };
  db.activity.push(stored);
  if (db.activity.length > ACTIVITY_CAP) db.activity = db.activity.slice(-ACTIVITY_CAP);
  return stored;
}
// Leaderboard snapshot for overtake detection: roomId -> Map(playerId ->
// {rank, comp}). Rank uses the same ordering as the leaderboard.
function snapshotRoomRanks(roomIds) {
  const snap = new Map();
  for (const roomId of roomIds || []) {
    const room = roomOf(roomId);
    if (!room) continue;
    const rows = room.memberIds.map(id => playerById(id)).filter(Boolean)
      .map(p => ({ id: p.id, name: p.name, comp: compPointsIn(room, p.id), points: scoreOf(p) }))
      .sort((a, b) => b.comp - a.comp || b.points - a.points || a.name.localeCompare(b.name));
    snap.set(roomId, new Map(rows.map((r, i) => [r.id, { rank: i + 1, comp: r.comp }])));
  }
  return snap;
}
const roomsOfPlayer = playerId => db.rooms.filter(r => r.memberIds.includes(playerId)).map(r => r.id);
// After a comp-changing mutation, emit an overtake event for each player
// who moved ahead of someone who was previously ahead of them in a room
// (strictly more comp points now, so tie-break shuffles do not alert).
function emitOvertakes(before) {
  if (!before || !before.size) return;
  const after = snapshotRoomRanks([...before.keys()]);
  for (const [roomId, beforeRanks] of before) {
    const room = roomOf(roomId), afterRanks = after.get(roomId);
    if (!room || !afterRanks) continue;
    for (const [playerId, now] of afterRanks) {
      const was = beforeRanks.get(playerId);
      if (!was || now.rank >= was.rank) continue;
      for (const [otherId, otherWas] of beforeRanks) {
        if (otherId === playerId) continue;
        const otherNow = afterRanks.get(otherId);
        if (!otherNow) continue;
        if (otherWas.rank < was.rank && now.rank < otherNow.rank && now.comp > otherNow.comp) {
          emitActivity({ type: 'overtake', actorId: playerId, targetId: otherId,
            roomIds: [roomId], count: 1 });
        }
      }
    }
  }
}
function snapshotBadges(playerIds) {
  const snap = new Map();
  for (const id of playerIds || []) {
    const p = playerById(id);
    if (p) snap.set(id, new Set(badgesFor(p).badges.map(b => b.id)));
  }
  return snap;
}
function emitBadgeChanges(before) {
  if (!before) return;
  for (const [playerId, had] of before) {
    const p = playerById(playerId);
    if (!p) continue;
    for (const badge of badgesFor(p).badges) {
      if (had.has(badge.id)) continue;
      const roomIds = roomsOfPlayer(playerId);
      emitActivity({ type: 'badge_earned', actorId: playerId, targetId: playerId,
        roomIds, badge: { id: badge.id, icon: badge.icon, label: badge.label },
        audienceIds: roomAudience(roomIds, [playerId]) });
    }
  }
}
// Friendly, personalised copy for one viewer.
function activityText(e, me) {
  const actor = e.actorId === me.id ? 'You' : playerName(e.actorId);
  const target = e.targetId === me.id ? 'you' : playerName(e.targetId);
  const room = e.roomName ? ` in ${e.roomName}` : '';
  const what = e.count > 1 ? `${e.count} experiences`
    : (e.title || (e.titles && e.titles[0]) || 'an experience');
  switch (e.type) {
    case 'claim_created':
      return e.actorId === me.id
        ? `You ticked ${what}${room} — waiting for friends to believe ${e.count > 1 ? 'them' : 'it'}`
        : `${actor} claimed ${what}${room} — believe ${e.count > 1 ? 'them' : 'it'}?`;
    case 'claim_believed':
      if (e.targetId === me.id) return e.count > 1
        ? `${e.count} of your claims were believed 🎉${room}` : `Your claim was believed 🎉${room}`;
      return e.actorId === me.id
        ? `You believed ${target}'s ${e.count > 1 ? e.count + ' claims' : 'claim'}${room} ✓`
        : `${actor} believed ${target}'s ${e.count > 1 ? e.count + ' claims' : 'claim'}${room}`;
    case 'claim_challenged':
      if (e.targetId === me.id) return `Your claim was challenged${room} — quarter points until friends believe it`;
      return e.actorId === me.id
        ? `You challenged ${target}'s claim${room}`
        : `${actor} challenged ${target}'s claim${room}`;
    case 'invite_sent':
      return e.targetId === me.id
        ? `${actor} invited you to do ${what}${room} 💌`
        : e.actorId === me.id ? `You invited ${target} to do ${what}${room} 💌`
        : `${actor} invited ${target} to do ${what}${room} 💌`;
    case 'invite_accepted':
      return e.targetId === me.id
        ? `${actor} accepted your invite: ${what}${room} 🎉`
        : e.actorId === me.id ? `You accepted ${target}'s invite: ${what}${room} 🎉`
        : `${actor} accepted ${target}'s invite: ${what}${room}`;
    case 'invite_completed':
      return (e.actorId === me.id || e.targetId === me.id)
        ? `🎉 You and ${e.actorId === me.id ? target : actor} did ${what} together${room}!`
        : `🎉 ${actor} and ${target} did ${what} together${room}!`;
    case 'room_joined':
      return e.actorId === me.id ? `You joined ${e.roomName || 'a room'} 🎉`
        : `${actor} joined ${e.roomName || 'your room'} 🎉`;
    case 'overtake':
      return e.targetId === me.id ? `${actor} overtook you${room} 🏆`
        : e.actorId === me.id ? `You overtook ${target}${room} 🏆`
        : `${actor} overtook ${target}${room} 🏆`;
    case 'badge_earned': {
      const b = e.badge ? `${e.badge.icon} ${e.badge.label}` : 'a badge';
      return e.actorId === me.id ? `You earned the ${b} badge 🎉` : `${actor} earned the ${b} badge 🎉`;
    }
    case 'suggestion_reward':
      return e.rewardKind === 'promoted'
        ? `Your suggestion "${what}" was promoted to the catalog 🎉 +${e.points || 0} reward pts`
        : `Your suggestion "${what}" was approved 🎉 +${e.points || 0} reward pts`;
    case 'player_joined':
      return `A new player joined Yolo-X 🎉${e.playerCount ? ` — now ${e.playerCount} unique players` : ''}`;
    default:
      return `${actor} did something on Yolo-X`;
  }
}
function activityFor(me) {
  if (!me) return { feed: [], unreadCount: 0, lastSeenActivity: null };
  const lastSeq = +me.lastSeenActivitySeq || 0;
  const lastAt = +me.lastSeenActivity || 0;
  const visible = (db.activity || []).filter(e => {
    if (!(e.audienceIds || []).includes(me.id)) return false;
    // Room events stay scoped to rooms the viewer is still in, unless the
    // event is about the viewer themselves.
    const roomIds = e.roomIds && e.roomIds.length ? e.roomIds : (e.roomId ? [e.roomId] : []);
    if (roomIds.length && e.targetId !== me.id &&
        !roomIds.some(id => { const r = roomOf(id); return r && r.memberIds.includes(me.id); }))
      return false;
    return true;
  }).sort((a, b) => (b.seq || 0) - (a.seq || 0) || b.at - a.at);
  const isUnread = e => e.actorId !== me.id &&
    ((+e.seq || 0) > lastSeq || (!e.seq && e.at > lastAt));
  return {
    unreadCount: visible.filter(isUnread).length,
    lastSeenActivity: me.lastSeenActivity || null,
    feed: visible.slice(0, 50).map(e => ({
      id: e.id, type: e.type, at: e.at, unread: isUnread(e),
      actorId: e.actorId, actorName: e.actorId ? playerName(e.actorId) : null,
      targetId: e.targetId, targetName: e.targetId ? playerName(e.targetId) : null,
      roomId: (e.roomIds || []).find(id => { const r = roomOf(id); return r && r.memberIds.includes(me.id); }) || e.roomId || null,
      roomName: e.roomName || null,
      expId: e.expId || null, title: e.title || null,
      titles: e.titles || [], count: e.count || 1, badge: e.badge || null,
      points: e.points || null, rewardKind: e.rewardKind || null,
      text: activityText(e, me),
    })),
  };
}
function roomView(room, me) {
  const members = room.memberIds.map(id => db.players.find(p => p.id === id)).filter(Boolean);
  const leaderboard = members.map(p => {
    const comp = room.claims.filter(c => c.playerId === p.id).reduce((s, c) => s + claimPoints(c), 0);
    return { ...publicPlayer(p), competitionPoints: comp };
  }).sort((a, b) => b.competitionPoints - a.competitionPoints || b.points - a.points || a.name.localeCompare(b.name)); // highest points on top
  return {
    id: room.id, code: room.code, name: room.name, ownerId: room.ownerId,
    members: members.map(publicPlayer), leaderboard,
    claims: room.claims.map(c => { const claimer = db.players.find(p => p.id === c.playerId);
      return { ...c, title: c.title || (expById(c.expId) || {}).title, points: claimPoints(c),
        playerName: claimer ? claimer.name : undefined,
        playerBadges: claimer ? badgesFor(claimer).badges : [] }; }),
    invites: room.invites.map(i => ({ ...i, title: i.title || (expById(i.expId) || {}).title,
      fromName: (db.players.find(p => p.id === i.fromId) || {}).name,
      toName: (db.players.find(p => p.id === i.toId) || {}).name })),
  };
}
// Dashboard aggregates: real player activity only, counts/titles only (no
// names, room names or codes). Ticks count once per player — room claims and
// completed shared plans also tick the experience, so player.done is the
// single source. Invites count every invite ever created across all rooms,
// with accepted/completed broken out. Retired experiences are excluded from
// the dashboard (owner curation still sees them in commonRanking).
function dashboardFor(doneCounts) {
  const playerCount = db.players.length;
  const pct = n => playerCount ? Math.round(1000 * n / playerCount) / 10 : 0;
  const inviteCounts = {};
  let totalInvites = 0;
  const allInvites = [...db.rooms.flatMap(r => r.invites || []), ...(db.directInvites || [])];
  for (const inv of allInvites) {
    if (!inv.expId) continue;
    const c = inviteCounts[inv.expId] || (inviteCounts[inv.expId] =
      { total: 0, pending: 0, accepted: 0, completed: 0, declined: 0 });
    c.total += 1; totalInvites += 1;
    if (inv.status === 'completed') { c.completed += 1; c.accepted += 1; }
    else if (inv.status === 'accepted') c.accepted += 1;
    else if (inv.status === 'declined') c.declined += 1;
    else c.pending += 1;
  }
  const entries = activeCatalog().map(e => {
    const doneBy = doneCounts[e.id] || 0;
    const inv = inviteCounts[e.id] || { total: 0, pending: 0, accepted: 0, completed: 0, declined: 0 };
    return { id: e.id, title: e.title, category: e.category, place: e.place,
      hint: e.hint || null, link: e.link || null, // how-to hint + booking/info link
      points: e.points, seedPct: e.seedPct, doneBy, pctDoneReal: pct(doneBy),
      invites: inv.total, invitesPending: inv.pending,
      invitesAccepted: inv.accepted, invitesCompleted: inv.completed,
      invitesDeclined: inv.declined };
  });
  const byTitle = (a, b) => a.title.localeCompare(b.title);
  const top = (list, cmp) => list.slice().sort(cmp).slice(0, 10);
  return {
    playerCount,
    roomCount: db.rooms.length,
    totalTicks: entries.reduce((s, e) => s + e.doneBy, 0),
    totalInvites,
    retiredExcluded: catalogAll().filter(e => db.retired[e.id]).length,
    // Seed rarity estimates are shown alongside real counts until the
    // player base is big enough for real percentages to mean much.
    earlyDays: playerCount < 5,
    mostCommon: top(entries.filter(e => e.doneBy > 0),
      (a, b) => b.doneBy - a.doneBy || a.points - b.points || byTitle(a, b)),
    // Rarest two ways, labelled in the UI: catalog rarity (points/seed %)
    // and least-ticked by actual Yolo-X players so far.
    rarestByCatalog: top(entries,
      (a, b) => b.points - a.points || a.seedPct - b.seedPct || a.doneBy - b.doneBy || byTitle(a, b)),
    leastTicked: top(entries,
      (a, b) => a.doneBy - b.doneBy || b.points - a.points || a.seedPct - b.seedPct || byTitle(a, b)),
    mostInvited: top(entries.filter(e => e.invites > 0),
      (a, b) => b.invites - a.invites || b.invitesCompleted - a.invitesCompleted ||
        b.invitesAccepted - a.invitesAccepted || byTitle(a, b)),
  };
}
function stateFor(me, owner) {
  // Name privacy: real names only for self, current/former roommates, and
  // the owner. Everyone else is "A player" with an opaque id — their real
  // name and id are not in the payload at all (points/badges stay, so
  // dashboard aggregates and world standing still work).
  const known = knownIdsFor(me);
  const players = db.players.map((p, i) => {
    const pub = publicPlayer(p);
    if (owner || known.has(p.id)) return { ...pub, nameVisible: true };
    return { ...pub, id: `hidden-${i}`, name: 'A player', nameVisible: false };
  }).sort((a, b) => b.points - a.points || b.doneCount - a.doneCount || a.name.localeCompare(b.name)); // highest on top
  const doneCounts = {};
  for (const p of db.players) for (const id of Object.keys(p.done || {})) doneCounts[id] = (doneCounts[id] || 0) + 1;
  const catalog = activeCatalog().map(e => ({
    ...e,
    hint: e.hint || `Start least expensive: check the free/community option near ${e.place || 'you'} first (community venue, public session or off-peak slot), then compare paid operators and book the cheapest reputable one 1–2 weeks ahead. Pick the season/time of day that suits it best, take 2–6 friends, check age/health/permit and dress rules before paying, and bring what the venue lists plus a backup day for weather. It counts when you do the real thing, not just watch — proof is a photo of you mid-experience with the venue or landmark in frame.`,
    link: e.link && e.link.url ? e.link : { label: 'Search/book options',
      url: 'https://www.google.com/search?q=' + encodeURIComponent(`${e.title} ${e.place || ''} booking tickets official`) },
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
    // Unique users for the first-page counter: one record per registered
    // player (name+PIN sign-in reuses the same record), aggregate only.
    uniqueUserCount: db.players.length,
    dashboard: dashboardFor(doneCounts),
    history: db.history,
    me: me ? { ...publicPlayer(me), missingCategories: badgesFor(me).missingCategories, done: me.done || {},
      openToInvites: openPrefsOf(me), blockedIds: me.blockedIds || [] } : null,
    // Like-minded matching: only opted-in players are discoverable, and
    // only to other opted-in players; only shared interests are shown.
    likeMinded: likeMindedFor(me),
    directInvites: directInvitesFor(me),
    // Activity feed + alerts: scoped to the viewer's rooms / events about
    // them, with unread count since lastSeenActivity. Owner gets their own
    // feed only — there is no global owner feed.
    activity: activityFor(me),
    myRooms: me ? db.rooms.filter(r => r.memberIds.includes(me.id)).map(r => roomView(r, me)) : [],
    mySubmissions: me ? db.submissions.filter(s => s.playerId === me.id) : [],
    suggestionRewards: { approved: REWARD_APPROVED, promoted: REWARD_PROMOTED }, // +10 / +25 total
  };
  if (owner) {
    // Owner-only "All rooms" + who-can-view-what. This is the ONLY place
    // other rooms' names/codes/member lists leave the server: it is added
    // solely when the request carries the correct OWNER_KEY. Regular state
    // and the dashboard contain aggregates and the viewer's own rooms only.
    const playerById = id => db.players.find(p => p.id === id);
    out.allRooms = db.rooms.map(room => {
      const members = (room.memberIds || []).map(playerById).filter(Boolean)
        .map(p => ({ id: p.id, name: p.name, isOwner: p.id === room.ownerId }))
        .sort((a, b) => (b.isOwner - a.isOwner) || a.name.localeCompare(b.name));
      const claims = room.claims || [], invites = room.invites || [];
      return {
        id: room.id, name: room.name, code: room.code,
        ownerId: room.ownerId,
        ownerName: (playerById(room.ownerId) || {}).name || '(unknown)',
        members, memberCount: members.length,
        claimsCount: claims.length,
        pendingClaims: claims.filter(c => c.verdict !== 'verified' && c.verdict !== 'challenged').length,
        challengedClaims: claims.filter(c => c.verdict === 'challenged').length,
        invitesCount: invites.length,
        pendingInvites: invites.filter(i => !i.status || i.status === 'pending').length,
        createdAt: room.createdAt || null,
        invitePath: '/?room=' + encodeURIComponent(room.code),
      };
    }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.name.localeCompare(b.name)); // newest first
    out.roomAccessSummary = {
      rooms: db.rooms.length,
      players: db.players.length,
      memberships: out.allRooms.reduce((s, r) => s + r.memberCount, 0),
      pendingClaims: out.allRooms.reduce((s, r) => s + r.pendingClaims, 0),
    };
    // Per-player view: which rooms each player can view (is a member of).
    out.playerRoomAccess = db.players.map(p => {
      const rooms = db.rooms.filter(r => (r.memberIds || []).includes(p.id))
        .map(r => ({ id: r.id, name: r.name, code: r.code, isOwner: r.ownerId === p.id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { id: p.id, name: p.name, roomCount: rooms.length, rooms };
    }).sort((a, b) => b.roomCount - a.roomCount || a.name.localeCompare(b.name));
    // Approved items stay in the queue so the owner can still promote them
    // later (promotion then pays only the reward top-up).
    out.reviewQueue = db.submissions.filter(s => ['pending', 'held', 'approved'].includes(s.status))
      .map(s => ({ ...s, playerName: (db.players.find(p => p.id === s.playerId) || {}).name,
        rewardGranted: Math.max(0, +s.rewardGranted || 0),
        approveReward: REWARD_APPROVED, promoteRewardTotal: REWARD_PROMOTED }));
    // Feedback & reviews: owner-only. This is the ONLY place feedback text
    // leaves the server — regular state never contains it.
    const feedback = (Array.isArray(db.feedback) ? db.feedback : []).slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const rated = feedback.filter(f => Number.isFinite(f.rating));
    out.feedback = feedback.map(f => ({ id: f.id, playerId: f.playerId,
      name: f.name || (db.players.find(p => p.id === f.playerId) || {}).name || '(unknown)',
      rating: Number.isFinite(f.rating) ? f.rating : null, text: f.text,
      held: !!f.held, read: !!f.read, createdAt: f.createdAt || null }));
    out.feedbackSummary = { total: feedback.length,
      unread: feedback.filter(f => !f.read).length,
      averageRating: rated.length ? Math.round(10 * rated.reduce((sum, f) => sum + f.rating, 0) / rated.length) / 10 : null,
      ratedCount: rated.length };
    out.commonRanking = catalogAll().map(e => ({ id: e.id, title: e.title, category: e.category, points: e.points,
      doneBy: doneCounts[e.id] || 0, retired: !!db.retired[e.id] }))
      .sort((a, b) => b.doneBy - a.doneBy || b.points - a.points || a.title.localeCompare(b.title));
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
      // Never let phones heuristically cache HTML/JS/CSS: mixed-version
      // assets (new index.html + stale styles.css) once left the Quick 5
      // overlay unstyled at the page bottom, so tapping it looked dead.
      const ext = path.extname(fp);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (['.html', '.js', '.css'].includes(ext)) headers['Cache-Control'] = 'no-cache, must-revalidate';
      res.writeHead(200, headers);
      return fs.createReadStream(fp).pipe(res);
    }
    if (p === '/api/health') return send(res, storageReady ? 200 : 503, {
      ok: storageReady, storage: STORAGE_MODE, ready: storageReady,
      revision: rev, lastSavedRevision: lastSavedRev, pendingSave: !!pendingSave || lastSavedRev < rev,
      lastSavedAt, lastSaveError, storageError,
      players: storageReady ? db.players.length : null,
      rooms: storageReady ? db.rooms.length : null,
    });
    if (!storageReady) return send(res, 503, { error: `Yolo-X storage is not ready: ${storageError || 'still loading data.'} Please try again in a moment.` });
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
        const existingIds = db.players.map(x => x.id);
        player = { id: uid(), name, pinHash: hash(pin), done: {}, rewardPoints: 0, createdAt: Date.now(),
          openToInvites: { open: false, categories: [], expIds: [] }, blockedIds: [],
          lastSeenActivity: Date.now(), lastSeenActivitySeq: db.activitySeq || 0 };
        db.players.push(player);
        // Aggregate-safe: existing players hear someone joined and the new
        // unique-player count — no name is broadcast in the event copy.
        if (existingIds.length) emitActivity({ type: 'player_joined', actorId: null,
          playerCount: db.players.length, audienceIds: existingIds });
      }
      player.token = uid() + uid(); await save();
      return send(res, 200, { token: player.token, me: publicPlayer(player) });
    }
    if (p === '/api/rooms/delete') {
      // Room deletion is deliberately narrow: the app owner (correct
      // OWNER_KEY) may delete any room, and a room's creator may delete
      // their own room. Ordinary members and other players cannot. The
      // exact room name must be echoed back as a server-side guard against
      // accidental deletion, in addition to the UI's typed confirmation.
      // Semantics: the room record is removed whole — memberships, claims
      // (with votes/verdicts/photos), invites/shared plans, group moments,
      // leaderboard and competition points all go with it, and its invite
      // link/code stops working. Players themselves are untouched: solo
      // ticks in player.done (including ticks first earned through a claim
      // or completed shared plan in the deleted room), total points and
      // badges are kept, because they did the experience.
      const room = roomOf(body.roomId);
      if (!room) return send(res, 404, { error: 'That room no longer exists — it may already have been deleted.' });
      const isRoomCreator = !!me && room.ownerId === me.id;
      if (!owner && !isRoomCreator)
        return send(res, 403, { error: 'Only the Yolo-X owner or the person who created this room can delete it.' });
      if (String(body.confirmName || '').trim() !== room.name)
        return send(res, 400, { error: `Type the room name exactly ("${room.name}") to delete it. Nothing was deleted.` });
      const deletedName = room.name;
      db.rooms = db.rooms.filter(r => r.id !== room.id);
      await save();
      return send(res, 200, { ...stateFor(me, owner),
        notice: `Deleted room "${deletedName}". Its claims, invites, group moments and competition points are gone; everyone's solo ticks, total points and badges were kept.` });
    }
    if (needMe()) return;

    if (p === '/api/activity/seen') {
      me.lastSeenActivity = Date.now();
      me.lastSeenActivitySeq = db.activitySeq || 0;
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/toggle-done') {
      const e = expById(body.expId); if (!e || (db.retired[e.id] && body.done)) return send(res, 404, { error: 'Experience not in catalog.' });
      me.done = me.done || {};
      if (!body.done) {
        // Unselect the solo tick: removes the tick, its total points, and
        // every room claim for it (auto-picked-up and manual, with votes/
        // verdicts and competition points), plus any per-room opt-outs so
        // re-ticking later picks up fresh. Completed shared-plan invites
        // stay as group-moment history.
        if (!hasDone(me, e.id) && !hasClaimed(me.id, e.id))
          return send(res, 409, { error: `"${e.title}" is not ticked, so there is nothing to unselect.` });
        const ranksBefore = snapshotRoomRanks(roomsOfPlayer(me.id));
        delete me.done[e.id];
        for (const r of db.rooms) {
          r.claims = r.claims.filter(c => !(c.playerId === me.id && c.expId === e.id));
          r.claimOptOuts = (r.claimOptOuts || []).filter(o => !(o.playerId === me.id && o.expId === e.id));
        }
        emitOvertakes(ranksBefore); // someone may move ahead as comp drops
        await save(); return send(res, 200, { ...stateFor(me, owner),
          notice: `Unselected "${e.title}" — its total points and room competition points are removed. You can select it again later.` });
      }
      if (hasDone(me, e.id))
        return send(res, 409, { error: `You have already ticked "${e.title}" — unselect it first if you want to pick it again.` });
      const roomIds = roomsOfPlayer(me.id);
      const ranksBefore = snapshotRoomRanks(roomIds);
      const badgesBefore = snapshotBadges([me.id]);
      me.done[e.id] = true;
      // The new solo pick is picked up automatically (pending, 75% comp)
      // in every room the player is in, unless already claimed/opted out.
      ensureAutoClaimsEverywhere(me);
      emitActivity({ type: 'claim_created', actorId: me.id, roomIds,
        expId: e.id, title: e.title, titles: [e.title], count: 1,
        audienceIds: roomAudience(roomIds, [me.id]) });
      emitBadgeChanges(badgesBefore);
      emitOvertakes(ranksBefore);
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/toggle-done-many') {
      // Tick many experiences at once (Solo "tick all" / per-category).
      // Up to the whole catalog in one go. All-or-nothing validation;
      // already-ticked ids are skipped (never double-counted), duplicate
      // ids in the request are rejected.
      const rawIds = Array.isArray(body.expIds) ? body.expIds.map(x => String(x)) : [];
      if (!rawIds.length) return send(res, 400, { error: 'Nothing selected to tick.' });
      if (rawIds.length > catalogAll().length)
        return send(res, 400, { error: `Tick up to all ${catalogAll().length} experiences at a time — you selected ${rawIds.length}.` });
      if (new Set(rawIds).size !== rawIds.length)
        return send(res, 409, { error: 'That selection lists an experience twice — nothing was ticked.' });
      const exps = [];
      for (const id of rawIds) {
        const e = expById(id);
        if (!e || db.retired[id])
          return send(res, 404, { error: `"${e ? e.title : id}" is not in the catalog (or has retired) — nothing was ticked. Refresh and pick again.` });
        exps.push(e);
      }
      me.done = me.done || {};
      const fresh = exps.filter(e => !hasDone(me, e.id));
      const roomIds = roomsOfPlayer(me.id);
      const ranksBefore = snapshotRoomRanks(roomIds);
      const badgesBefore = snapshotBadges([me.id]);
      for (const e of fresh) me.done[e.id] = true;
      ensureAutoClaimsEverywhere(me); // solo picks count in every room (75% unverified)
      if (fresh.length) emitActivity({ type: 'claim_created', actorId: me.id, roomIds,
        title: fresh.length === 1 ? fresh[0].title : null,
        titles: fresh.slice(0, 5).map(e => e.title), count: fresh.length,
        audienceIds: roomAudience(roomIds, [me.id]) });
      emitBadgeChanges(badgesBefore);
      emitOvertakes(ranksBefore);
      await save();
      const pts = fresh.reduce((sum, e) => sum + e.points, 0);
      return send(res, 200, { ...stateFor(me, owner),
        notice: fresh.length
          ? `Ticked ${fresh.length} experience${fresh.length === 1 ? '' : 's'} (+${pts} pts) — they count automatically in every room you are in (75% competition points until friends believe them).`
          : 'All of those were already ticked — nothing changed.' });
    }
    if (p === '/api/rooms/create') {
      const name = String(body.name || 'Our room').trim().slice(0, 60) || 'Our room';
      if (moderate(name).verdict !== 'ok') return send(res, 400, { error: 'That room name does not fit Yolo-X guidelines.' });
      let code; do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (db.rooms.some(r => r.code === code));
      const room = { id: uid(), code, name, ownerId: me.id, memberIds: [me.id], claims: [], invites: [], claimOptOuts: [], createdAt: Date.now() };
      db.rooms.push(room);
      recordRoomCoMembers(room);
      ensureAutoClaims(me, room); // creator's solo picks count here straight away
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/join') {
      // Manual code entry and shareable invite links (/?room=CODE) both land
      // here. Case-insensitive; joining a room you are already in is a
      // graceful no-op that just opens the room.
      const code = String(body.code || '').trim().toUpperCase();
      const room = db.rooms.find(r => r.code === code);
      if (!room) return send(res, 404, { error: `That room doesn't exist (code "${code || '(blank)'}") — it may have been deleted. Check the invite link with your friend, or ask them for a new one.` });
      const already = room.memberIds.includes(me.id);
      const ranksBefore = snapshotRoomRanks([room.id]);
      if (!already) room.memberIds.push(me.id);
      recordRoomCoMembers(room); // ever-shared: names stay visible to each other even if room later deleted
      ensureAutoClaims(me, room); // joiner's solo picks count here straight away
      if (!already) {
        emitActivity({ type: 'room_joined', actorId: me.id, roomIds: [room.id],
          audienceIds: roomAudience([room.id], [me.id]) });
        emitOvertakes(ranksBefore); // joiner's solo picks may put them ahead
      }
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: already ? `You're already in "${room.name}" — welcome back!`
          : `Welcome to "${room.name}"! 🎉 You're in.` });
    }
    if (p === '/api/open-to-invites') {
      // Opt-in to like-minded invites: choose categories and/or specific
      // not-yet-ticked experiences you want to do. Opting in is consent to
      // be discoverable (name + shared interests only) by other opted-in
      // players; opting out removes you from discovery immediately.
      const categories = [...new Set((Array.isArray(body.categories) ? body.categories : []).map(String))]
        .filter(c => activeCatalog().some(e => e.category === c));
      const expIds = [...new Set((Array.isArray(body.expIds) ? body.expIds : []).map(String))]
        .filter(id => expById(id) && !db.retired[id]).slice(0, 30);
      me.openToInvites = { open: !!body.open, categories, expIds };
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: me.openToInvites.open
          ? '🤝 You are open to invites from like-minded people — see who matches in Together.'
          : 'You are no longer discoverable for like-minded invites.' });
    }
    if (p === '/api/like-minded/block') {
      const other = playerById(body.playerId);
      if (!other || other.id === me.id) return send(res, 400, { error: 'Pick a player to block.' });
      me.blockedIds = [...new Set([...(me.blockedIds || []), other.id])];
      // Cancel any pending direct invites between you.
      for (const inv of db.directInvites || [])
        if (inv.status === 'pending' &&
            ((inv.fromId === me.id && inv.toId === other.id) || (inv.fromId === other.id && inv.toId === me.id)))
          inv.status = 'declined';
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: `Blocked ${other.name} — they will no longer see you in like-minded matching or invite you.` });
    }
    if (p === '/api/like-minded/invite') {
      // Direct invite outside rooms. Both must be opted in, neither blocked,
      // and the experience must be a shared expressed interest neither has
      // ticked. Rate-limited; a decline blocks re-inviting that person for
      // the same experience.
      const to = playerById(body.toId);
      if (!to || to.id === me.id) return send(res, 400, { error: 'Pick a like-minded person to invite.' });
      if (!openPrefsOf(me).open) return send(res, 403, { error: 'Turn on "Open to invites" in Solo first.' });
      if (!openPrefsOf(to).open) return send(res, 403, { error: `${to.name} is not open to like-minded invites.` });
      if ((me.blockedIds || []).includes(to.id) || (to.blockedIds || []).includes(me.id))
        return send(res, 403, { error: 'That invite cannot be sent.' });
      const exp = expById(body.expId);
      if (!exp || db.retired[exp.id]) return send(res, 404, { error: 'Pick an experience.' });
      if (!interestExpIds(me).has(exp.id) || !interestExpIds(to).has(exp.id))
        return send(res, 409, { error: `"${exp.title}" is not a shared interest for you both — pick one from your shared interests.` });
      if (hasDone(me, exp.id)) return send(res, 409, { error: `You have already ticked "${exp.title}".` });
      if (hasDone(to, exp.id)) return send(res, 409, { error: `${to.name} has already ticked "${exp.title}" — pick another shared interest.` });
      const mine = (db.directInvites || []).filter(i => i.fromId === me.id);
      const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
      if (mine.filter(i => (i.createdAt || 0) > dayAgo).length >= 5)
        return send(res, 429, { error: 'Invite limit reached — max 5 like-minded invites a day. Try again tomorrow.' });
      if ((db.directInvites || []).some(i => i.expId === exp.id &&
          ((i.fromId === me.id && i.toId === to.id) || (i.fromId === to.id && i.toId === me.id)) &&
          (i.status === 'pending' || i.status === 'accepted')))
        return send(res, 409, { error: `You already have a live invite with ${to.name} for "${exp.title}".` });
      if ((db.directInvites || []).some(i => i.expId === exp.id && i.fromId === me.id && i.toId === to.id && i.status === 'declined'))
        return send(res, 409, { error: `${to.name} declined "${exp.title}" before — pick a different experience or person.` });
      const inv = { id: uid(), fromId: me.id, toId: to.id, expId: exp.id, status: 'pending', createdAt: Date.now() };
      db.directInvites.unshift(inv);
      emitActivity({ type: 'invite_sent', actorId: me.id, targetId: to.id,
        expId: exp.id, title: exp.title, audienceIds: [me.id, to.id] });
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: `💌 Invited ${to.name} to do "${exp.title}" together.` });
    }
    if (p === '/api/direct-invites/respond') {
      const inv = (db.directInvites || []).find(i => i.id === body.inviteId);
      if (!inv) return send(res, 404, { error: 'Invite not found.' });
      if (inv.toId !== me.id && inv.fromId !== me.id) return send(res, 403, { error: 'Not your invite.' });
      const exp = expById(inv.expId), title = exp ? exp.title : 'an experience';
      const badgesBefore = snapshotBadges([inv.fromId, inv.toId]);
      if (body.action === 'accept' && inv.toId === me.id && inv.status === 'pending') {
        if (hasDone(me, inv.expId)) { inv.status = 'declined'; await save();
          return send(res, 409, { error: 'You have already ticked that experience, so this invite has been closed.' }); }
        inv.status = 'accepted'; // shared plan, no room needed
        recordEverShared(inv.fromId, inv.toId);
        emitActivity({ type: 'invite_accepted', actorId: me.id, targetId: inv.fromId,
          expId: inv.expId, title, audienceIds: [inv.fromId, inv.toId] });
      } else if (body.action === 'decline' && inv.toId === me.id && inv.status === 'pending') {
        inv.status = 'declined';
      } else if (body.action === 'complete' && inv.status === 'accepted') {
        inv.status = 'completed';
        for (const pid of [inv.fromId, inv.toId]) {
          const pl = playerById(pid);
          if (!pl || hasDone(pl, inv.expId)) continue;
          pl.done = pl.done || {}; pl.done[inv.expId] = true; // total points once
          ensureAutoClaimsEverywhere(pl); // picks up in any rooms they are in
        }
        emitActivity({ type: 'invite_completed', actorId: me.id,
          targetId: inv.fromId === me.id ? inv.toId : inv.fromId,
          expId: inv.expId, title, audienceIds: [inv.fromId, inv.toId] });
        emitBadgeChanges(badgesBefore);
      } else return send(res, 400, { error: 'That action is not available for this invite.' });
      await save(); return send(res, 200, stateFor(me, owner));
    }
    // Room-scoped actions
    const room = roomOf(body.roomId);
    const needRoom = () => { if (!room || !room.memberIds.includes(me.id)) { send(res, 403, { error: 'Join the room first.' }); return true; } return false; };

    if (p === '/api/rooms/claim') {
      // Manual claim, single or batch: body.expIds (array, multi-select
      // checklist) and/or legacy body.expId, plus optional body.customTitle
      // written-in experience in the same batch. One optional photo proof
      // attaches to every claim in the batch. Solo ticks need no manual
      // claim — they are auto-picked-up as pending claims in this room —
      // so manual claiming is for not-yet-ticked experiences, for adding
      // photo proof to an auto-picked-up solo pick (upgrades that claim in
      // place, verdicts kept, never a duplicate), and for re-claiming a
      // solo pick previously withdrawn from this room (clears the opt-out).
      // A duplicate active claim in THIS room is rejected; the same
      // experience counting in another room is fine (comp is per room).
      // All-or-nothing: everything is validated before anything changes.
      if (needRoom()) return;
      // Up to ALL catalog experiences in one batch (+1 written-in custom).
      const MAX_BATCH = catalogAll().length + 1;
      const rawIds = Array.isArray(body.expIds) ? body.expIds
        : (body.expId ? [body.expId] : []);
      const expIds = rawIds.map(x => String(x));
      const items = []; // {expId,title,points,upgrade,fromSolo} title/points set for custom
      if (new Set(expIds).size !== expIds.length) {
        const dup = expIds.find((id, i) => expIds.indexOf(id) !== i);
        const dupExp = expById(dup);
        return send(res, 409, { error: `"${dupExp ? dupExp.title : dup}" appears twice in your selection — each experience can only be claimed once. Nothing was claimed.` });
      }
      for (const expId of expIds) {
        const exp = expById(expId);
        if (!exp || db.retired[expId])
          return send(res, 404, { error: `"${exp ? exp.title : expId}" is not in the catalog (or has retired) — nothing was claimed. Refresh and pick again.` });
        const existing = claimInRoom(room, me.id, expId);
        if (existing && !existing.autoFromSolo)
          return send(res, 409, { error: `You already have a claim for "${exp.title}" in this room (${existing.verdict}) — withdraw it first if you want to claim it again. Nothing in this batch was claimed.` });
        items.push({ expId, title: null, points: null,
          upgrade: existing || null, fromSolo: hasDone(me, expId) });
      }
      if (body.customTitle) {
        const title = String(body.customTitle).trim().slice(0, 90);
        if (title) {
          const m = moderate(title);
          if (m.verdict === 'blocked') return send(res, 400, { error: m.selfHarm
            ? 'We are really glad you are here. If things feel heavy, please talk to someone you trust or a local helpline — you matter more than any score.'
            : 'That experience cannot be added to Yolo-X. Nothing in this batch was claimed.' });
          if (m.verdict === 'held') return send(res, 400, { error: 'That wording needs owner review before it can be used. Try rephrasing. Nothing in this batch was claimed.' });
          const norm = s2 => String(s2 || '').trim().toLowerCase().replace(/\s+/g, ' ');
          if (room.claims.some(c => c.playerId === me.id && !c.expId && norm(c.title) === norm(title)))
            return send(res, 409, { error: 'You already have an active claim for that experience in this room — withdraw it first if you want to claim it again. Nothing in this batch was claimed.' });
          // A written-in copy of a catalog experience must go through the
          // checklist (solo ticks already count here automatically), so it
          // cannot duplicate an item in this room or this batch.
          const catalogMatch = catalogAll().find(e => norm(e.title) === norm(title));
          if (catalogMatch) return send(res, 409, { error: (claimInRoom(room, me.id, catalogMatch.id) || expIds.includes(catalogMatch.id))
            ? `"${catalogMatch.title}" already counts in this room — no need to write it in. Nothing in this batch was claimed.`
            : `"${catalogMatch.title}" is in the checklist — select it there instead of writing it in. Nothing in this batch was claimed.` });
          items.push({ expId: null, title, points: 10 });
        }
      }
      if (!items.length)
        return send(res, 400, { error: 'Tick at least one experience in the room checklist — or write your own. (Solo ticks already count here automatically.)' });
      if (items.length > MAX_BATCH)
        return send(res, 400, { error: `Claim up to all ${catalogAll().length} catalog experiences at a time — you selected ${items.length}. Nothing was claimed.` });
      const photo = typeof body.photo === 'string' && body.photo.startsWith('data:image/') ? body.photo : null;
      if (photo && photo.length > 2_500_000) return send(res, 400, { error: 'Photo too large — please use a smaller image. Nothing was claimed.' });
      // All validation passed. New claims are created pending (newest batch
      // on top) and tick the experience exactly once — total points are
      // never double-counted for an already-ticked solo pick. Auto claims
      // in the batch are upgraded in place with the photo (verdicts kept).
      const roomIds = roomsOfPlayer(me.id);
      const ranksBefore = snapshotRoomRanks(roomIds);
      const badgesBefore = snapshotBadges([me.id]);
      const now = Date.now();
      const newClaims = [];
      let upgraded = 0;
      me.done = me.done || {};
      for (const it of items) {
        if (it.upgrade) {
          if (photo) it.upgrade.photo = photo;
          it.upgrade.autoFromSolo = false;
          it.upgrade.fromSoloTick = true;
          upgraded += 1;
        } else {
          newClaims.push({ id: uid(), playerId: me.id, expId: it.expId, title: it.title,
            points: it.points, photo, verdict: 'pending', votes: {}, verdicts: {},
            fromSoloTick: !!it.fromSolo, createdAt: now });
        }
        if (it.expId) {
          me.done[it.expId] = true;
          room.claimOptOuts = (room.claimOptOuts || [])
            .filter(o => !(o.playerId === me.id && o.expId === it.expId));
        }
      }
      room.claims = newClaims.concat(room.claims);
      // A manual claim also ticks the experience solo, so it picks up
      // automatically in the player's other rooms too.
      ensureAutoClaimsEverywhere(me);
      if (newClaims.length) {
        const titles = newClaims.map(c => c.title || (expById(c.expId) || {}).title).filter(Boolean);
        emitActivity({ type: 'claim_created', actorId: me.id, roomIds,
          expId: newClaims.length === 1 ? newClaims[0].expId : null,
          title: newClaims.length === 1 ? titles[0] : null,
          titles: titles.slice(0, 5), count: newClaims.length,
          audienceIds: roomAudience(roomIds, [me.id]) });
      }
      emitBadgeChanges(badgesBefore);
      emitOvertakes(ranksBefore);
      const pendingPts = newClaims.reduce((sum, c) => sum + claimPoints(c), 0);
      await save();
      const parts = [];
      if (newClaims.length) parts.push(newClaims.length === 1
        ? `Claimed "${newClaims[0].title || expById(newClaims[0].expId).title}" — pending friends' believe/challenge (+${pendingPts} comp pts for now).`
        : `Claimed ${newClaims.length} experiences — pending friends' believe/challenge (+${pendingPts} comp pts for now).`);
      if (upgraded) parts.push(`Photo proof added to ${upgraded} solo pick${upgraded === 1 ? '' : 's'} already counting here.`);
      return send(res, 200, { ...stateFor(me, owner), notice: parts.join(' ') });
    }
    if (p === '/api/rooms/unclaim') {
      // Withdraw own claim from THIS room (challenged, mistaken, or any
      // state): removes the claim with its votes/verdicts/photo and its
      // competition points here — full if verified, quarter if challenged,
      // pending share if pending. The solo tick and total points stay, and
      // an opt-out stops the solo pick being auto-picked-up again in this
      // room (manually claiming it again clears the opt-out and goes
      // through believe/challenge fresh). To remove the experience
      // entirely, unselect it in Solo — that also removes room claims.
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId) ||
        room.claims.find(c => c.playerId === me.id && body.expId && c.expId === body.expId);
      if (!claim) return send(res, 404, { error: 'Claim not found in this room.' });
      if (claim.playerId !== me.id) return send(res, 403, { error: 'Only the claimer can withdraw their claim.' });
      const title = claim.title || (expById(claim.expId) || {}).title || 'that experience';
      const ranksBefore = snapshotRoomRanks([room.id]);
      room.claims = room.claims.filter(c => c.id !== claim.id);
      if (claim.expId) {
        room.claimOptOuts = room.claimOptOuts || [];
        if (!optedOut(room, me.id, claim.expId))
          room.claimOptOuts.push({ playerId: me.id, expId: claim.expId });
      }
      emitOvertakes(ranksBefore);
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: claim.expId
          ? `Withdrew "${title}" from this room — its competition points here are removed. Your solo tick and total points stay; claim it again here any time.`
          : `Withdrew "${title}" — claim and its competition points removed.` });
    }
    if (p === '/api/rooms/claim-photo') {
      // Add/replace photo proof on your own claim — e.g. an auto-picked-up
      // solo pick, which counts unverified (75%) with no photo until
      // friends believe it. Verdict and votes are untouched.
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId);
      if (!claim) return send(res, 404, { error: 'Claim not found in this room.' });
      if (claim.playerId !== me.id) return send(res, 403, { error: 'Only the claimer can add photo proof to their claim.' });
      const photo = typeof body.photo === 'string' && body.photo.startsWith('data:image/') ? body.photo : null;
      if (!photo) return send(res, 400, { error: 'Choose a photo first.' });
      if (photo.length > 2_500_000) return send(res, 400, { error: 'Photo too large — please use a smaller image.' });
      claim.photo = photo;
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: `Photo proof added to "${claim.title || (expById(claim.expId) || {}).title}" — friends can believe or challenge it.` });
    }
    if (p === '/api/rooms/vote') { // yes/no: have you done it too / believe the claim context
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId); if (!claim) return send(res, 404, { error: 'Claim not found.' });
      claim.votes[me.id] = body.yes ? 'yes' : 'no';
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/verdict') { // believe / challenge photo proof
      if (needRoom()) return;
      const claim = room.claims.find(c => c.id === body.claimId); if (!claim) return send(res, 404, { error: 'Claim not found.' });
      if (claim.playerId === me.id) return send(res, 400, { error: 'Friends judge your proof — you cannot verify your own.' });
      const ranksBefore = snapshotRoomRanks([room.id]);
      const verdictBefore = claim.verdict;
      const myVerdictBefore = claim.verdicts[me.id];
      claim.verdicts[me.id] = body.believe ? 'believe' : 'challenge';
      const vals = Object.values(claim.verdicts);
      const believes = vals.filter(v => v === 'believe').length, challenges = vals.filter(v => v === 'challenge').length;
      claim.verdict = challenges > believes ? 'challenged' : (believes > 0 ? 'verified' : 'pending');
      // Alert on a real judgement change, not repeat taps on a settled claim.
      if (claim.verdict !== verdictBefore || myVerdictBefore !== claim.verdicts[me.id]) {
        if (claim.verdict === 'verified' || claim.verdict === 'challenged')
          emitActivity({ type: claim.verdict === 'verified' ? 'claim_believed' : 'claim_challenged',
            actorId: me.id, targetId: claim.playerId, roomIds: [room.id],
            expId: claim.expId, title: claim.title || (expById(claim.expId) || {}).title,
            audienceIds: roomAudience([room.id], [me.id, claim.playerId]) });
      }
      emitOvertakes(ranksBefore);
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/verdict-all') {
      // Believe all of a friend's pending auto-picked-up solo picks in this
      // room at once (they can arrive dozens at a time). Manual claims and
      // already-judged entries are untouched; challenge stays per-claim.
      if (needRoom()) return;
      const target = db.players.find(x => x.id === body.playerId);
      if (!target || !room.memberIds.includes(target.id)) return send(res, 400, { error: 'Pick a friend in this room.' });
      if (target.id === me.id) return send(res, 400, { error: 'Friends judge your solo picks — you cannot verify your own.' });
      const ranksBefore = snapshotRoomRanks([room.id]);
      let believed = 0, verifiedCount = 0; const believedTitles = [];
      for (const claim of room.claims) {
        if (claim.playerId !== target.id || !claim.autoFromSolo || claim.verdict !== 'pending') continue;
        claim.verdicts[me.id] = 'believe';
        const vals = Object.values(claim.verdicts);
        const believes = vals.filter(v => v === 'believe').length;
        const challenges = vals.filter(v => v === 'challenge').length;
        claim.verdict = challenges > believes ? 'challenged' : 'verified';
        if (claim.verdict === 'verified') { verifiedCount += 1;
          believedTitles.push(claim.title || (expById(claim.expId) || {}).title); }
        believed += 1;
      }
      if (!believed) return send(res, 400, { error: `${target.name} has no unverified solo picks waiting in this room.` });
      if (verifiedCount) emitActivity({ type: 'claim_believed', actorId: me.id,
        targetId: target.id, roomIds: [room.id], count: verifiedCount,
        title: verifiedCount === 1 ? believedTitles[0] : null,
        titles: believedTitles.slice(0, 5),
        audienceIds: roomAudience([room.id], [me.id, target.id]) });
      emitOvertakes(ranksBefore);
      await save(); return send(res, 200, { ...stateFor(me, owner),
        notice: `Believed ${believed} of ${target.name}'s solo picks — full competition points for those. ✓` });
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
      emitActivity({ type: 'invite_sent', actorId: me.id, targetId: to.id,
        roomIds: [room.id], expId: exp.id, title: exp.title,
        audienceIds: roomAudience([room.id], [me.id, to.id]) });
      await save(); return send(res, 200, stateFor(me, owner));
    }
    if (p === '/api/rooms/invite-respond') {
      if (needRoom()) return;
      const inv = room.invites.find(i => i.id === body.inviteId); if (!inv) return send(res, 404, { error: 'Invite not found.' });
      if (inv.toId !== me.id && inv.fromId !== me.id) return send(res, 403, { error: 'Not your invite.' });
      const inviteExp = expById(inv.expId);
      const inviteTitle = inviteExp ? inviteExp.title : 'an experience';
      const ranksBefore = snapshotRoomRanks([...new Set([room.id,
        ...roomsOfPlayer(inv.fromId), ...roomsOfPlayer(inv.toId)])]);
      const badgesBefore = snapshotBadges([inv.fromId, inv.toId]);
      if (body.action === 'accept' && inv.toId === me.id) {
        // Selected it since the invite arrived? No double selection.
        if (hasDone(me, inv.expId) || hasClaimed(me.id, inv.expId)) {
          inv.status = 'declined'; await save();
          return send(res, 409, { error: 'You have already selected that experience, so this invite has been closed — unselect it first if you want to do it together.' });
        }
        inv.status = 'accepted'; // becomes a shared plan
        emitActivity({ type: 'invite_accepted', actorId: me.id, targetId: inv.fromId,
          roomIds: [room.id], expId: inv.expId, title: inviteTitle,
          audienceIds: roomAudience([room.id], [me.id, inv.fromId]) });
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
          room.claimOptOuts = (room.claimOptOuts || [])
            .filter(o => !(o.playerId === pid && o.expId === inv.expId));
        }
        // The completed experience is now a solo tick too, so it picks up
        // automatically in both players' other rooms.
        for (const pid of [inv.fromId, inv.toId]) {
          const pl = db.players.find(x => x.id === pid);
          if (pl) ensureAutoClaimsEverywhere(pl);
        }
        emitActivity({ type: 'invite_completed', actorId: me.id,
          targetId: inv.fromId === me.id ? inv.toId : inv.fromId,
          roomIds: [room.id], expId: inv.expId, title: inviteTitle,
          audienceIds: roomAudience([room.id], [inv.fromId, inv.toId]) });
        emitBadgeChanges(badgesBefore);
        emitOvertakes(ranksBefore);
      } else return send(res, 400, { error: 'That action is not available for this invite.' });
      await save(); return send(res, 200, stateFor(me, owner));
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
        status: m.verdict === 'held' ? 'held' : 'pending', rewardGranted: 0, createdAt: Date.now() });
      await save();
      return send(res, 200, { ...stateFor(me, owner), notice: m.verdict === 'held'
        ? 'Held for owner review — the wording tripped our appropriateness screen.'
        : `Thanks — suggested for owner review. Approved = +${REWARD_APPROVED} reward pts, promoted to the catalog = +${REWARD_PROMOTED} in total. Approved experiences live in your profile/rooms; only exceptional ones join the curated catalog.` });
    }
    if (p === '/api/feedback') {
      // General feedback & reviews: signed-in players only (reduces spam),
      // stored server-side and visible ONLY to the owner in the Owner tab.
      // Other players never see it — it is absent from regular state.
      const text = String(body.text || '').trim();
      if (text.length < 3) return send(res, 400, { error: 'Tell us a little more — feedback needs a few words.' });
      if (text.length > 1000) return send(res, 400, { error: 'Feedback is capped at 1000 characters — please shorten it a little.' });
      let rating = null;
      if (body.rating !== undefined && body.rating !== null && body.rating !== '') {
        rating = Math.round(+body.rating);
        if (!Number.isFinite(rating) || rating < 1 || rating > 5)
          return send(res, 400, { error: 'Rating must be 1–5 stars, or leave it blank.' });
      }
      const m = moderate(text);
      if (m.verdict === 'blocked') return send(res, 400, { error: m.selfHarm
        ? 'We are really glad you are here. If things feel heavy, please talk to someone you trust or a local helpline — you matter more than any score.'
        : 'That feedback cannot be sent to Yolo-X. Please rephrase it.' });
      if (!Array.isArray(db.feedback)) db.feedback = [];
      const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
      if (db.feedback.filter(f => f.playerId === me.id && (f.createdAt || 0) > dayAgo).length >= FEEDBACK_MAX_PER_DAY)
        return send(res, 429, { error: `Thanks for all the feedback! Limit is ${FEEDBACK_MAX_PER_DAY} per day — please try again tomorrow.` });
      // Screened (held) wording is still stored, flagged for the owner —
      // feedback is private, and blunt words about the app are still useful.
      db.feedback.unshift({ id: uid(), playerId: me.id, name: me.name, rating, text,
        held: m.verdict === 'held', read: false, createdAt: Date.now() });
      db.feedback = db.feedback.slice(0, FEEDBACK_CAP);
      await save();
      return send(res, 200, { ...stateFor(me, owner),
        notice: 'Thanks for the feedback! 💬 Only the Yolo-X owner can see it.' });
    }
    // Owner-only curation
    if (p.startsWith('/api/admin/')) {
      if (!owner) return send(res, 403, { error: 'Owner key required.' });
      if (p === '/api/admin/review') {
        const s = db.submissions.find(x => x.id === body.submissionId); if (!s) return send(res, 404, { error: 'Suggestion not found.' });
        const suggesterName = (db.players.find(x => x.id === s.playerId) || {}).name || 'the suggester';
        let notice;
        if (body.action === 'reject') {
          if (s.status === 'promoted')
            return send(res, 400, { error: `"${s.title}" is already in the catalog — retire it from Most common instead of rejecting. Nothing changed.` });
          const hadReward = Math.max(0, +s.rewardGranted || 0);
          s.status = 'rejected';
          notice = hadReward
            ? `Rejected "${s.title}". The +${hadReward} reward pts already granted to ${suggesterName} are kept (rewards are never clawed back).`
            : `Rejected "${s.title}" — no reward granted.`;
        } else if (body.action === 'approve') {
          if (s.status === 'promoted') {
            notice = `"${s.title}" is already promoted — reward already paid, nothing changed.`;
          } else {
            s.status = 'approved';
            const granted = grantSuggestionReward(s, REWARD_APPROVED, 'approved');
            notice = granted
              ? `Approved "${s.title}" 🎉 ${suggesterName} earned +${granted} reward pts.`
              : `Approved "${s.title}" — reward already paid earlier, no double payment.`;
          }
        } else if (body.action === 'promote') {
          if (s.status === 'promoted') {
            notice = `"${s.title}" is already in the catalog — no duplicate added, reward already paid.`;
          } else {
            if (activeCatalog().length >= CAP) return send(res, 400, { error: `Catalog is at the ${CAP} cap — retire a common one first.` });
            const id = s.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + uid().slice(0, 4);
            db.promoted.push({ id, title: s.title, category: s.category, place: s.place || 'Wherever it happens', points: Math.min(18, Math.max(4, +body.points || 12)), seedPct: 2.0 });
            s.status = 'promoted'; s.promotedExpId = id;
            const granted = grantSuggestionReward(s, REWARD_PROMOTED, 'promoted');
            db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${s.title}" promoted into the curated catalog (${activeCatalog().length} experiences).` });
            notice = granted
              ? `Promoted "${s.title}" to the catalog 🎉 ${suggesterName} earned +${granted} reward pts (${REWARD_PROMOTED} in total for this suggestion).`
              : `Promoted "${s.title}" to the catalog — reward already paid earlier.`;
          }
        } else return send(res, 400, { error: 'Unknown action.' });
        await save(); return send(res, 200, { ...stateFor(me, owner), notice });
      }
      if (p === '/api/admin/feedback-read') {
        if (!Array.isArray(db.feedback)) db.feedback = [];
        if (body.all) {
          let n = 0;
          for (const f of db.feedback) if (!f.read) { f.read = true; n += 1; }
          await save(); return send(res, 200, { ...stateFor(me, owner),
            notice: n ? `Marked ${n} feedback item${n === 1 ? '' : 's'} read.` : 'All feedback already read.' });
        }
        const f = db.feedback.find(x => x.id === body.feedbackId);
        if (!f) return send(res, 404, { error: 'Feedback not found — it may already have been deleted.' });
        f.read = true;
        await save(); return send(res, 200, stateFor(me, owner));
      }
      if (p === '/api/admin/feedback-delete') {
        if (!Array.isArray(db.feedback)) db.feedback = [];
        const before = db.feedback.length;
        db.feedback = db.feedback.filter(x => x.id !== body.feedbackId);
        if (db.feedback.length === before) return send(res, 404, { error: 'Feedback not found — it may already have been deleted.' });
        await save(); return send(res, 200, { ...stateFor(me, owner), notice: 'Feedback deleted.' });
      }
      if (p === '/api/admin/retire') {
        const e = expById(body.expId); if (!e) return send(res, 404, { error: 'Experience not found.' });
        if (body.retire) { db.retired[e.id] = true; db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${e.title}" retired — too common now. Earned points kept. Catalog: ${activeCatalog().length}.` }); }
        else { delete db.retired[e.id]; db.history.push({ at: new Date().toISOString().slice(0, 10), text: `"${e.title}" restored to the catalog (${activeCatalog().length} experiences).` }); syncAllAutoClaims(); }
        await save(); return send(res, 200, stateFor(me, owner));
      }
    }
    return send(res, 404, { error: 'Unknown endpoint.' });
  } catch (err) {
    return send(res, err.status || 500, { error: String(err.message || err) });
  }
});
server.listen(PORT, () => console.log(`Yolo-X running on http://localhost:${PORT} (storage: ${STORAGE_MODE})`));
initStorage();
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    console.log(`[storage] ${signal} received — flushing pending save before exit.`);
    const deadline = Date.now() + 4000;
    while ((pendingSave || flushing) && Date.now() < deadline) { flushSaves(); await sleep(100); }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
