# Yolo-X (standalone)

**Get together. Do the unforgettable.**

Tick off the rarest life experiences, see how many others have done each one, get a
uniqueness rating, and — the soul of it — invite friends to do more of them together,
with photo proof and a leaderboard.

This is the standalone version: a normal web link anyone can open on iPhone/Android.
No Muse account, no app install.

## What's inside

- **Catalog:** 132 curated experiences across 11 categories (Hosting & Social first,
  Festivals & Carnivals, Sports, Creatives, Local City — Dubai & Abu Dhabi with 25,
  Wild Earth, Ocean & Ice, Heights & Speed, Food & Drink, People & Culture, Body & Mind).
  Capped at the top 150 rarest.
- **Solo:** mix interests and work through a checklist grouped by category —
  tick what you have done. One active tick per user+experience (no repeats or
  double points, enforced in the UI and on the server), but a tick can be
  unselected — e.g. ticked by mistake — which removes its points and frees it
  to be selected again later. Uniqueness score +
  tier (Just Getting Started → Living Legend), where you stand among players.
- **Together:** create a room, share the 6-character code, claim experiences with
  photo proof, friends vote yes/no ("done it too?") and believe/challenge the proof
  (verified = full competition points, challenged = quarter), leaderboard. Rooms
  have the same checklist grouped by category: tick one available experience to
  select it for claiming; anything you already ticked (solo) or claimed in the
  room shows its state (ticked / claimed pending, verified or challenged) and
  cannot be selected again while active. Tapping it unselects it: the claim,
  its votes/verdicts and its competition points (full if verified, quarter if
  challenged, pending share if pending) are removed, and it can be selected
  again later — a reclaim goes through believe/challenge fresh. The server
  rejects any repeat active selection/claim for the same user, including
  written-in copies of catalog experiences. Unselecting a shared-plan
  completion removes your tick/claim/points; the group moment stays in history.
- **Invites:** invite a friend to do an experience together; accepted = shared plan;
  "We did it!" awards both of you and records a group moment. You cannot invite
  (or be invited) to redo an experience either of you has currently selected;
  after unselecting, invites for it are possible again.
- **Level Up:** quick wins and legendary quests ranked by points gained, each tied to
  a real place to do it.
- **Moderation:** suicide/self-harm, assisted murder, killing/homicide, rape/sexual
  violence, guns/weapons are hard-blocked at submission (supportive message for
  self-harm). Sexual/offensive/anti-government wording is held for owner review.
  Nothing user-submitted appears publicly before review; approved items live in the
  submitter's profile/rooms, only exceptional ones are promoted into the catalog.
- **Owner curation:** review queue (approve / promote / reject), most-common ranking
  to retire too-common experiences (earned points kept, restorable), and a
  **History of evolution** timeline at the bottom of the app.
- **Sign-in:** name + PIN (no email). Same name + PIN on any phone signs back in.

## Stack

Node.js (18+) with **zero dependencies and no build step** — `server.js` serves the
API and the mobile-first frontend in `public/`. Data is a JSON file
(`data/db.json`, or `$DATA_DIR/db.json`).

## Run locally

```bash
OWNER_KEY=pick-a-secret node server.js
# open http://localhost:3000
```

## Deploy free — Render (recommended, ~5 minutes)

1. Put this folder in a GitHub repo (private is fine):
   create a repo, upload these files (or `git init && git add . && git commit && git push`).
2. Go to **render.com** → sign up (free) → **New → Web Service** → connect the repo.
3. Settings: Runtime **Node**, Build command *(leave empty)*, Start command `node server.js`, Instance type **Free**.
   (If Render detects `render.yaml`, accept the Blueprint instead — it sets all this up.)
4. In **Environment**, add `OWNER_KEY` = a long secret only you know.
   This unlocks the Owner curation tab in the app. Don't share it.
5. Deploy. Render gives you a link like `https://yolo-x.onrender.com` — that's the
   link to send friends on WhatsApp. They open it, pick name + PIN, join your room
   with its 6-character code.

Alternatives that work the same way (start command `node server.js`, set `OWNER_KEY`):
**Railway** (railway.app), **Fly.io**, any small VPS. Netlify/Vercel static hosting
alone will *not* work — Yolo-X needs the Node server for rooms and data.

## Honest limits (friends-test scale)

- **Free-host storage is ephemeral.** On Render's free tier the filesystem resets on
  redeploy/restart, so `db.json` (players, rooms, photos) can be wiped. Fine for a
  first friends test; before real launch, attach a persistent disk (Render paid disk
  with `DATA_DIR` pointing at it) or move data to a hosted database.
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

- `server.js` — API, moderation, curation, static hosting
- `public/` — mobile-first frontend (`index.html`, `styles.css`, `app.js`)
- `data/catalog.json` — the 132-experience curated catalog
- `render.yaml` — one-click Render blueprint
