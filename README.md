# Yolo-X (standalone)

**Get together. Do the unforgettable.**

**YOLO** — You Only Live Once. **X** — eXperience extraordinary, together.

Tick off the rarest life experiences, see how many others have done each one, get a
uniqueness rating, and — the soul of it — invite friends to do more of them together,
with photo proof and a leaderboard.

This is the standalone version: a normal web link anyone can open on iPhone/Android.
No Muse account, no app install.

## What's inside

- **Landing / About first page:** first-time visitors land on a vibrant
  kaleidoscope of unique experiences — mirrored, gently rotating
  CSS-gradient discs with orbiting experience chips (inside a volcano,
  touched an iceberg, skydived over the Palm, Antarctica, Burning Man and
  more; pure CSS/emoji, no external images). Right under the Yolo-X
  wordmark, first-time visitors see what the name means — **YOLO** — You
  Only Live Once · **X** — eXperience extraordinary — above the tagline
  and the About blurb
  ("Yolo-X is where friends turn 'we should do that someday' into done…",
  closing "Extraordinary, together."),
  the 👥 unique-players count, and a big **Enter Yolo-X →** button. Entry
  is remembered on that phone/browser (`localStorage`), so returning
  visitors go straight into the app; **✨ About Yolo-X** buttons in the
  header and footer revisit the landing any time. Room invite links
  (`/?room=CODE`) always bypass the landing and go straight to sign-in/the
  room. Kaleidoscope animation is disabled under `prefers-reduced-motion`.
- **⚡ Quick 5 first step:** punchy onboarding from the first family feedback
  ("show 5 experiences from common to rare to keep a user interested").
  New users (nothing ticked yet) get it once, right after sign-in — and
  after joining via a room invite link, never blocking the join. One big
  card at a time, common → legendary: 🎲 Hosted a games night (+5, Common)
  → 🏜️ Desert safari with Bedouin camp dinner (+8, Uncommon) → 🪂 Skydived
  (+12, Rare) → 🐍 Ate a python (+15, Very rare) → 🐧 Visited Antarctica
  (+18, Legendary), with progress dots (1/5…5/5), escalating rarity labels,
  **Done it ✓ / Not yet →** tap or swipe (right/left), and Skip/exit always
  visible. "Done it" ticks solo instantly (points land immediately and
  auto-pick up in rooms at 75% comp until believed); "Not yet" awards
  nothing. It ends in a score reveal ("You scored X pts — rarer than you
  thought?") with CTAs to rooms/leaderboard, the full checklist, or
  Level Up. Seen state is remembered per player on that phone/browser;
  anyone signed in can replay any time via the **⚡ Quick 5** header button.
  Already-ticked picks are swapped for the nearest unticked experience in
  the same rarity band, keeping the common → rare escalation. (Fix,
  2026-12-30: a phone with a stale cached `styles.css` showed the button
  but rendered the overlay unstyled at the page bottom, so tapping looked
  dead. HTML/JS/CSS are now served `no-cache`, asset URLs are
  version-stamped, and critical Quick 5 overlay styles are inline in
  `index.html` so mixed-version assets can no longer hide it. The overlay
  is anchored to the **top of the viewport** — safe-area-aware top padding,
  card height capped to the visible viewport (`100dvh`), page scrolled to
  the top on open and the previous scroll position restored on close — so
  the card appears immediately at the top on iPhone Safari, never centred
  or off-screen.)
- **Catalog:** 132 curated experiences across 11 categories (Hosting & Social first,
  Festivals & Carnivals, Sports, Creatives, Local City — Dubai & Abu Dhabi with 25,
  Wild Earth, Ocean & Ice, Heights & Speed, Food & Drink, People & Culture, Body & Mind).
  Capped at the top 150 rarest.
- **Solo:** built to avoid endless scrolling and ticking (first user
  feedback): a **search box** finds an experience to tick directly, the
  default view is a **category grid with progress (x/y ticked)** — tap a
  category to see just that one — and **sticky category chips** (with x/y)
  plus All / To do / Done filters narrow the list further. Rows are compact
  (title + points + checkbox, hint collapsed) and **tap-anywhere-on-the-row
  ticks instantly with no confirmation dialog**; tap again to unselect
  (that is the undo). A **sticky summary bar** keeps your ticked count,
  points and "Tick all shown" in reach. Mix interests still works (under
  "Mix interests") and scopes the grid/chips. Tick what you have done. One tick per user+experience (total points counted
  exactly once, enforced in the UI and on the server). Solo picks are
  **picked up automatically in every room you are in** as unverified claims
  worth 75% competition points until friends believe them (full points),
  or quarter points if challenged — no need to claim them again in the room.
  A tick can be unselected — e.g. ticked by mistake — which removes its
  total points and its claims/competition points in every room.
  Uniqueness score +
  tier (Just Getting Started → Living Legend) in the Solo score panel, and
  where you stand among players. The tier label is not shown in the main
  header/first page, room leaderboard or Dashboard badge holders — those show
  name, badges and points only.
- **Badges:** recognition icons shown next to player names (room leaderboard,
  claims, Dashboard badge holders, your own header) with a legend —
  **🧭 All-rounder** for crossing off at least 1 experience from **each** of
  the 11 categories, and **⭐ 10+ club** for crossing off **more than 10**
  experiences in total (11+). Both can be held at once. They are computed
  server-side from catalog experiences currently ticked/claimed (custom
  written-in claims don't count; retired experiences still count for whoever
  earned them), so unselecting can lose a badge again. Solo shows your
  progress: categories covered X/11 with the ones still missing, and how
  many more to join the 10+ club.
- **Together:** create a room and share its **invite link**
  (`https://yolo-x.onrender.com/?room=CODE`, e.g. `/?room=C597FF` — the room
  card's "Copy invite link" button builds it for any domain). Friends who open
  the link go straight into the room: immediately if already signed in, or
  right after picking a name + PIN, with no code to re-enter. Codes are
  case-insensitive, already-members just land in the room, and a broken or
  unknown code shows a clear message. Manual 6-character code entry still
  works too. **Competition points** are per room: **verified claims = full
  points, unverified solo picks & pending claims = 75%, challenged =
  quarter**. Solo picks appear in the room automatically as unverified
  claims (photo proof optional — add it on the claim any time); friends vote
  yes/no ("done it too?") and believe/challenge each one, or believe all of
  a friend's waiting solo picks at once. New solo ticks pick up in all your
  rooms, joining/creating a room picks up your existing solo ticks, and
  solo ticks recorded before this feature pick up on server startup — so
  nobody has to re-claim what they already ticked. Where a claim already
  exists in the room (manual, verified, challenged), that status governs and
  no duplicate is created; total points are never double-counted.
  Leaderboard: highest competition points on top, 🏆/🥇🥈🥉 and 👑 for #1.
  Room cards open with just the room name/code, invite link and leaderboard;
  activities/checklist, invites and claims & proof sit behind expandable
  "Show activities" / invite / claims sections (the claims header badges how
  many are waiting for believe/challenge) so the leaderboard is visible
  straight away on a phone.
  Rooms have the same checklist, with the same anti-scroll tools inside
  "Show activities": **search box, sticky category chips (x/y) filtering
  one category at a time, compact tap-to-select rows**, and a **sticky
  claim bar** (selected summary + Claim button) so there is no scrolling
  to the bottom to confirm. Expanded sections and scroll position survive
  re-renders after ticking/claiming. Each experience shows its state for
  you. Manual claiming is for experiences you have
  not ticked yet: select as many as you like (multi-select, live "N
  selected" summary) and claim them together in one batch — one optional
  photo proof attaches to the whole batch, and a written-in custom
  experience can ride along — up to **all 132 catalog experiences in one
  batch** ("Select all available" in the room checklist, or tick everything
  at once from Solo: "Tick all shown" / per-category "Tick all left"). Batch claims are
  all-or-nothing: a conflict (duplicate active claim in this room, retired)
  rejects the whole batch naming the conflict, with no partial claims.
  Claiming also ticks the experience solo, so it then counts automatically
  in your other rooms too; the same experience counting in another room is
  fine (competition points are per room), but a duplicate claim in the same
  room is rejected, including written-in copies of catalog experiences.
  Tapping a counting item **withdraws it from this room only**: the claim,
  its votes/verdicts/photo and its competition points here are removed, it
  is not auto-picked-up again in this room, and your solo tick and total
  points stay — claim it here again any time to go through
  believe/challenge fresh. Unselecting the solo tick (Solo tab) removes the
  experience entirely, including its claims in every room; a shared-plan
  group moment stays in history.
  **Deleting a room:** the room's creator can delete their own room from its
  Together card, and the app owner can delete any room from the Owner tab
  (below) — nobody else can, enforced on the server. Deletion needs a strong
  confirmation (type the exact room name, then confirm again; the server
  re-checks the name). It permanently removes the room for everyone:
  memberships, claims with votes/verdicts/photos, invites/shared plans,
  group moments, leaderboard and competition points, and the invite
  link/code stops working (opening it shows a friendly "may have been
  deleted" message). Players are otherwise untouched: everyone's solo
  ticks — including ticks first earned through a claim or completed shared
  plan in the deleted room — total points and badges are kept.
- **Invites:** invite a friend to do an experience together; accepted = shared plan;
  "We did it!" awards both of you and records a group moment. You cannot invite
  (or be invited) to redo an experience either of you has currently selected;
  after unselecting, invites for it are possible again.
- **🔔 Activity feed + alerts:** the Together tab opens with an activity feed
  (newest first) and carries an unread-count badge. Events are recorded
  server-side in the same durable database (latest 200 kept): claims created
  (batch claims and solo auto-pickups coalesce into one "ticked N
  experiences" event, no spam), claims believed/challenged, invites
  sent/accepted, shared plans completed, players joining a room,
  leaderboard overtakes ("Shruti overtook you in Puravida 🏆"), badges
  earned, and new players joining Yolo-X (aggregate count only, no name
  broadcast). Copy is friendly and personal ("Nads claimed Skydived —
  believe it?", "Your claim was believed 🎉", "Anil invited you…"), with an
  Open button jumping to the room (claims & proof expanded for verdict
  alerts). Privacy: each event's audience is snapshotted at creation, so
  your feed only shows events from rooms you are in or about you — joining
  a room later does not reveal its past, other rooms never leak, and the
  owner sees their own feed only, not a global one. Unread counts events
  since your last-seen timestamp (your own actions don't count);
  "Mark all read" or opening an alert clears the badge. Existing databases
  migrate automatically (missing activity fields default empty).
- **Dashboard:** what players are actually doing, from real aggregate data —
  **Most common** (ticked/claimed by the most players, with count and % of
  players), **Most invited** (experiences friends most invite each other to
  do together, with accepted/completed counts), **Rarest in the catalog**
  (highest rarity points / lowest seed estimate), and **Least ticked on
  Yolo-X** (fewest players so far). Each player counts once per experience;
  invites count every invite created in any room; retired experiences are
  excluded. Only totals are shown — never who ticked or invited what. With
  few players it says so honestly and labels seed rarity estimates as
  estimates next to the real percentages.
- **Level Up:** quick wins and legendary quests ranked by points gained, each tied to
  a real place to do it.
- **Look & feel:** vibrant sunset-volcano design (deep purple → magenta →
  coral → gold on a rich plum base, replacing the drab navy/orange):
  kaleidoscope landing page, gradient hero header and logo, glowing
  unique-players pill, glass pill tabs, and a
  distinct colour + emoji icon per category (🥂 Hosting & Social, 🎪
  Festivals & Carnivals, 🏅 Sports, 🎨 Creatives, 🌆 Local City, 🌋 Wild
  Earth, 🌊 Ocean & Ice, 🪂 Heights & Speed, 🍜 Food & Drink, 🌍 People &
  Culture, 🧘 Body & Mind) carried through category cards/chips, checklist
  rows, progress/dashboard bars and category pills. Points are rarity
  colour-coded (legendary 15+ gold/purple glow, rare 12–14 pink, uncommon
  9–11 teal, everyday sky), leaderboard/dashboard top-3 get gold/silver/
  bronze ranks, and ticking/selecting pops with a brief ring pulse. All
  animation is disabled under `prefers-reduced-motion`; text colours clear
  4.5:1 contrast on the plum cards and filled sunset buttons take dark text.
- **How-to hints + booking links:** every catalog experience carries a
  specific "💡 How to tick it" hint — least-expensive route first (e.g.
  community/building pool before a paid rooftop or beach club), then pricier
  upgrades with ascending approximate budget bands, a concrete venue
  example, season/timing, lead time, group size, what to book/bring,
  safety/permit notes, what makes it count, and a photo-proof tip — plus an
  external booking/info link, shown in the Solo and room checklists, Level
  Up, and the Dashboard rarest / least-ticked / most-invited lists. Links
  are official operator/venue sites where a stable one exists, otherwise
  clearly labelled "Search/book options" search links. No affiliate codes;
  budget bands are rough approximations, prices and availability are not
  guaranteed — always confirm on the operator's site. Owner-promoted
  experiences without a hint get a structured cheapest-first fallback hint
  (where/when/who/proof) and search link automatically.
- **Suggest a unique experience:** the **Suggest** tab lets players suggest a
  unique experience ("Suggest for review"). Suicide/self-harm, assisted
  murder, killing/homicide, rape/sexual violence, guns/weapons are
  hard-blocked at suggestion time (supportive message for self-harm).
  Sexual/offensive/anti-government wording is held for owner review.
  Nothing user-suggested appears publicly before review; approved items live
  in the suggester's profile/rooms, only exceptional ones are promoted into
  the catalog. **🎁 Suggestion rewards:** an approved suggestion earns the
  suggester **+10 reward points**; promotion into the catalog earns **+25
  in total** (a +15 top-up if it was approved first). Reward points count
  toward total points/tier and the leaderboard total, not room competition
  points, and are shown as 🎁 in the header/Solo breakdown. Payment is
  tracked per suggestion, so reject/re-approve and double-promote never pay
  twice, and rewards are never clawed back. The suggester gets an activity
  alert ("Your suggestion was approved 🎉 +10 reward pts"). Suggestions
  approved/promoted before rewards existed are paid once automatically on
  first load after this update.
- **💬 Feedback & reviews:** under Suggest, signed-in players can send
  general feedback (optional 1–5 stars + text, max 1000 characters, up to
  5 a day; hard-blocked wording is rejected, screened wording is stored
  flagged). Feedback is **visible to the owner only** in the Owner tab
  (newest first, unread highlighting, average rating, mark read / delete) —
  it never appears in regular players' state, so nobody sees anyone else's
  feedback.
- **Owner curation:** review queue (approve / promote / reject, with the
  reward each action grants shown on the button; approved items stay queued
  so they can be promoted later), owner-only feedback list, most-common ranking
  to retire too-common experiences (earned points kept, restorable), and a
  **History of evolution** timeline at the bottom of the app. The Owner tab
  (unlocked with `OWNER_KEY`, enforced on the server) also shows **🏠 All
  rooms** — every room anyone has created, newest first, with code, owner,
  member count and full member list (👑 marks the room owner — i.e. who can
  view that room), claims/invites counts, pending/challenged claim flags,
  created date and invite link — plus **👀 Who can view which rooms**, a
  per-player list of the rooms each player can access. From All rooms the
  owner can also **delete any room** (typed-name confirmation; semantics as
  under Together above — room history and competition points go, players'
  solo ticks/total points/badges stay). No rename. This data is only ever
  sent in the owner-unlocked state:
  regular players' state and the Dashboard contain aggregates and their own
  rooms only, never other rooms' names, codes or members.
- **Sign-in:** name + PIN (no email). Same name + PIN on any phone signs back in.
  The landing page and the app header show **👥 N unique players** to
  everyone (signed in or not) — one count per registered player, aggregate
  only, no names; signing back in does not inflate it. The Dashboard shows
  the same count.

## Stack

Node.js (18+) with **zero dependencies and no build step** — `server.js` serves the
API and the mobile-first frontend in `public/`.

**Durable data:** when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`
are set, all app state (players, rooms, scores, claims, photos, submissions,
curation, history) is stored in a free hosted Upstash Redis database via its
REST API — loaded on startup and saved on every change — so it **survives
Render free-plan redeploys and restarts**. Without those env vars it falls
back to a local JSON file (`data/db.json`, or `$DATA_DIR/db.json`) for local
dev/testing; that file is ephemeral on Render's free tier. If exactly one of
the two env vars is set, the app refuses to serve the API (503 with a clear
message) instead of silently falling back to storage that would be wiped.

## Run locally

```bash
OWNER_KEY=pick-a-secret node server.js
# open http://localhost:3000
# (local JSON file storage; add the two UPSTASH_ env vars to use the hosted DB)
```

## Deploy free — Render + Upstash (durable data, ~10 minutes)

Render's free tier wipes its filesystem on every redeploy/restart, so Yolo-X
keeps its data in a free hosted database instead. Do the database first, then
the app, then connect them with two environment variables.

### 1. Create the free database (Upstash, ~3 minutes, phone-friendly)

1. Go to **console.upstash.com** and sign up (GitHub, Google, or email).
   The free plan needs no credit card.
2. Tap **Create Database**. Name it `yolo-x`, pick the **Free** plan, choose
   a region near you/your Render service (any region works), and create it.
3. Open the database and find the **REST API** section. You will copy two
   values from there in step 3 below:
   - the **HTTPS endpoint** (looks like `https://something.upstash.io`)
   - the **Token** — the standard one, **not** the Read-Only Token
     (Yolo-X needs to write). Treat the token like a password: never put it
     in GitHub, WhatsApp, or a chat with anyone.

### 2. Put the app on Render

1. Put this folder in a GitHub repo (private is fine):
   create a repo, upload these files (or `git init && git add . && git commit && git push`).
2. Go to **render.com** → sign up (free) → **New → Web Service** → connect the repo.
3. Settings: Runtime **Node**, Build command `npm install`,
   Start command `node server.js`, Instance type **Free**.
   (If Render detects `render.yaml`, accept the Blueprint instead — it sets
   this up and prompts for the environment variables below.)

### 3. Connect them (Render environment variables)

In Render, open your Yolo-X service → **Environment** → **Add Environment
Variable**, and add exactly these three (names must match character for
character):

| Name | Value |
| --- | --- |
| `OWNER_KEY` | A long secret only you know — unlocks Owner curation in the app |
| `UPSTASH_REDIS_REST_URL` | The HTTPS endpoint copied from Upstash's REST API section |
| `UPSTASH_REDIS_REST_TOKEN` | The standard Token copied from Upstash's REST API section |

Save — Render redeploys automatically. **Do not send the token to Muse or
anyone else; paste it only into Render.**

### 4. Verify persistence (2 minutes, worth it)

1. Open your `https://yolo-x.onrender.com` link, sign in, create a room,
   tick an experience.
2. Open `https://yolo-x.onrender.com/api/health` — it should say
   `"storage":"upstash","ready":true` with your player/room counts.
3. In Render, tap **Manual Deploy → Deploy latest commit** (this is what
   used to wipe everything). When it is Live again, refresh Yolo-X and sign
   in with the same name + PIN: your room, ticks and scores are still there.
   That is the fix working. (First load after idle can still take
   ~30–60 seconds while the free service wakes — that is Render sleeping,
   not data loss.)

If `/api/health` says `"storage":"file"`, the Upstash env vars are not set
on Render yet. If it says `"storage":"misconfigured"`, exactly one of the
two is set — check the names in the table above. Render's **Logs** tab also
prints a `[storage]` line at startup saying which mode loaded and how many
players/rooms it found.

Alternatives that work the same way (start command `node server.js`, set the
same three env vars): **Railway** (railway.app), **Fly.io**, any small VPS.
Netlify/Vercel static hosting alone will *not* work — Yolo-X needs the Node
server for rooms and data.

## Honest limits (friends-test scale)

- **Data durability depends on the Upstash env vars being set.** With them,
  state lives in Upstash Redis and survives Render redeploys/restarts.
  Without them (local file mode) Render's free filesystem resets on redeploy
  and data is wiped — check `/api/health` shows `"storage":"upstash"`.
  Upstash free tier (at time of writing): 1 database, 250 MB data,
  500K commands/month, 10 GB bandwidth/month — far beyond dozens of friends
  (each change is one save). Free databases may be archived after long
  inactivity (Upstash emails warnings first); open the app now and then.
  The whole state is one JSON document, so extremely photo-heavy use will
  eventually want object storage (S3/Cloudinary) and a real database schema
  before public launch. Saves are serialized with revision checks, sized
  for a single app instance (Render free tier) and dozens of friends.
- **Free tier sleeps.** First visit after idle can take ~30–60 seconds to wake.
- **PIN sign-in is lightweight**, not bank-grade auth. Good for friends; add proper
  accounts (email/OAuth) before public launch. Tell friends not to reuse a banking PIN.
- **Photos** are shrunk in the browser and stored inside the JSON data — fine for
  dozens of friends, not thousands. Move to object storage (S3/Cloudinary) at scale.
- **Rarity %** starts as seed estimates and switches to real player data once 5+
  players have joined.
- Moderation screening is keyword-based plus your owner review — not a substitute for
  a real moderation service at public scale.

## Files

- `server.js` — API, moderation, curation, static hosting, durable storage (Upstash Redis REST + local-file fallback)
- `public/` — mobile-first frontend (`index.html`, `styles.css`, `app.js`)
- `data/catalog.json` — the 132-experience curated catalog
- `render.yaml` — one-click Render blueprint

## Name privacy & like-minded matching (2026-12-30)

- **Dashboard name privacy:** on the Dashboard (badge holders) and other
  global surfaces, other users' names are shown only if you are, or ever
  were, in the same room. Everyone else appears as "A player" — masking is
  server-side, so hidden names/ids are not in the data sent to the phone.
  Ever-shared room pairs are recorded persistently, so deleting a room does
  not re-hide former roommates. The owner view is unaffected. Exceptions by
  consent/involvement: your own rooms, people you have a direct invite with,
  and opted-in like-minded discovery.
- **🤝 Open to invites:** in Solo, opt in and pick categories and/or specific
  experiences you want to do. Opted-in people discover each other in
  Together → "Like-minded people" (name + shared interests only, no room
  names/codes) and can send a direct invite for a shared-interest
  experience — no shared room needed. Accept → shared plan → "We did it!"
  awards both total points. Declining blocks re-inviting that person for
  that experience; max 5 like-minded invites a day; Block hides you from
  each other and cancels pending invites. Opt out any time to disappear.
