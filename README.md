# 🌻 radius

Walk into your gym and the day marks itself. Your phone's location is checked
against the places you've pinned; if you're inside the fence, today gets a
flower. One mark per day, in your own timezone.

```
GT/
├── backend/          Express 5 API  ·  verifies tokens, talks to the `gym` schema
│   ├── db/           the SQL you run once, in order
│   └── src/
└── frontend/         React 19 · Vite 8 · Tailwind v4 · shadcn/ui · supabase-js
```

---

## Auth: Supabase, and only Supabase

There is no users table, no password column and no session of our own anywhere
in this project. `auth.users` is the single source of truth and everything hangs
off it by uuid. Same shape as **jb**:

```
browser                          Supabase Auth        our API              Postgres
  supabase.auth.signUp()   ──────────▶  ✓
  supabase.auth.signInWithPassword() ─▶  ✓  session → localStorage
  onAuthStateChange keeps the token fresh

  fetch(..., Authorization: Bearer <access_token>) ──▶ getUser(token) ─▶ ✓
                                                       │
                                                       └─ same token forwarded
                                                          to PostgREST ────────▶ RLS on auth.uid()
```

* **The browser owns the session.** Sign-up, sign-in, sign-out, token refresh and
  password reset all happen in `supabase.auth`, straight from the page. Our API
  is not in that path and never sees a password.
* **The API only verifies.** `requireAuth` reads the bearer token, asks
  `supabase.auth.getUser(token)` who it is, and caches that answer for 60s -
  otherwise one dashboard load costs four auth round trips. Negative results are
  cached too, so a junk token can't be used to hammer Supabase. If Supabase is
  unreachable it answers **503**, not 401, so a network blip doesn't look like a
  signed-out user and bounce you to the login screen.
* **RLS does the enforcing.** The same token is forwarded to PostgREST, so every
  query runs as that user. There is **no service-role key** in this project. If
  the API has a bug, the database still holds the line.
* **The frontend never queries tables directly** - no `supabase.from(...)`
  anywhere. `supabase-js` in the browser is used for auth only; all data goes
  through the API. (Same rule as jb.)

The profile row is minted by a trigger on `auth.users`, so a browser-side
sign-up needs nothing from our server for the account to be complete.
`display_name` and `timezone` ride along in `options.data` at sign-up and the
trigger reads them out of `raw_user_meta_data`.

---

## 1. Set up the database

Everything lives in the **`gym`** schema (`auth` stays Supabase's). Run these in
the Supabase SQL editor, **in order**:

| File | What it does |
|---|---|
| `backend/db/01_schema.sql`    | schema, tables, constraints, indexes, triggers |
| `backend/db/02_functions.sql` | distance maths + the RPCs (`check_in`, `attendance_stats`, …) |
| `backend/db/03_rls.sql`       | GRANTs and Row Level Security policies |

Or paste `backend/db/00_all_in_one.sql` once - it is those three in order, and
it is idempotent, so it doubles as the upgrade path.

> **Already running an older copy?** `00_all_in_one.sql` migrates you in place,
> including the one-mark-per-day → one-mark-per-**place**-per-day change. If you
> would rather apply that one change on its own, run
> `backend/db/06_multi_place_attendance.sql`, then re-run `02_functions.sql` and
> `04_policies_and_grants.sql`. No rows are rewritten and nothing is deleted.
>
> The later files work the same way: `07_breaks_and_weekly_streak.sql` adds
> declared time off and the weekly streak rule, and
> `08_place_stats.sql` adds the per-place counts behind the Places screen,
> `09_year_and_rhythm.sql` adds the year heatmap and the time-of-day histograms,
> `10_account_erasure.sql` adds account deletion, and
> `11_mood_and_gaps.sql` adds the mood breakdown and the runs-and-gaps figures.
> Each one: run the file, then re-run `04_policies_and_grants.sql` so the new
> functions are granted.
>
> `12_smart_nudge.sql` and `13_nudge_kinds.sql` are the exception: they only
> touch functions granted to `service_role` rather than `authenticated`, so 04
> has nothing to say about them. Run the file and you are done - though 13 also
> wants the backend redeployed, because it is the sender that calls the new
> `due_nudges()`.
>
> **`10_account_erasure.sql` is the one to read before running.** It is the only
> place in this project that grants a privilege beyond RLS: a `SECURITY DEFINER`
> function that can delete an `auth.users` row. It takes no arguments and can
> only ever delete `auth.uid()`'s own account, which is what makes it the safer
> alternative to putting a service-role key in the API. Skip the file if you do
> not want it; only the Delete-account button notices.

### ⚠️ Then expose the schema - nothing works until you do

**Dashboard → Project Settings → API → Exposed schemas → add `gym`.**

PostgREST only serves schemas on that list. Until `gym` is on it every query
comes back `PGRST106 - Invalid schema: gym`. Your project currently exposes
`api, public, graphql_public, shield_schema, ajinkyart, portfolio, jobs_board`;
`gym` needs to join them.

> This is a **shared** Supabase project (jb lives in `jobs_board`). That's exactly
> why all of radius sits in its own schema - the blanket `REVOKE`s in
> `03_rls.sql` are scoped to `gym` and cannot touch your other apps' grants.

### Schema

**`gym.profiles`** - 1:1 with `auth.users`, created automatically on sign-up.

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | → `auth.users(id)` `on delete cascade` |
| `display_name` | `text` | 1–60 chars, defaults to the email's local part |
| `avatar_emoji` | `text` | ≤ 8 chars |
| `timezone` | `text` | IANA name - **decides which calendar day a check-in lands on** |
| `weekly_goal` | `smallint` | 1–7 |
| `created_at` / `updated_at` | `timestamptz` | `updated_at` maintained by trigger |

**`gym.gyms`** - a point plus a fence.

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `user_id` | `uuid` | → `auth.users(id)` `on delete cascade` |
| `name` | `text` | 1–80 chars, unique per user |
| `address` | `text` | optional, ≤ 300 |
| `latitude` / `longitude` | `double precision` | range-checked |
| `radius_meters` | `integer` | 1–5000, **default 2** |
| `accent` | `text` | one of six palette names |
| `is_active` | `boolean` | inactive places stop counting without losing history |

**`gym.attendance`** - the log. One row per person **per place** per day.

A day is a *set* of visits, not a single row: the gym at 7am and the badminton
court at 9pm are two places, two real visits, two rows. What stays once-per-day
is returning to the *same* place - walking back in at lunchtime does not mint a
second row.

Two numbers follow from that, and the code is careful to keep them apart:

| | meaning |
|---|---|
| **visit** | one `(user, place, date)` row |
| **day** | a date holding at least one visit |

Streaks count **days**, so a two-place Tuesday is a better Tuesday - not two
days of streak. `attendance_stats()` returns both (`total_days`,
`total_visits`).

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `user_id` | `uuid` | → `auth.users(id)` |
| `gym_id` | `uuid` | → `gym.gyms(id)` `on delete cascade` |
| `attendance_date` | `date` | **`unique (user_id, gym_id, attendance_date)`** - one per place per day |
| `checked_in_at` | `timestamptz` | |
| `latitude` / `longitude` | `double precision` | where you actually were |
| `accuracy_meters` | `double precision` | what the phone claimed |
| `distance_meters` | `double precision` | **computed server-side**, never sent by the client |
| `note` / `mood` | `text` | the only fields you can edit afterwards |

### Permissions

Two independent gates - a request has to pass both:

* **GRANT** - may this role touch the table/column at all?
* **POLICY** - which rows, out of the ones it may touch?

| table | `authenticated` may | policy |
|---|---|---|
| `gym.profiles` | `select, insert, update` | only where `auth.uid() = id` |
| `gym.gyms` | `select, insert, update, delete` | only where `auth.uid() = user_id` |
| `gym.attendance` | `select`, `delete`, `update (note, mood)` | only where `auth.uid() = user_id` |

`anon` keeps `USAGE` on the schema (PostgREST needs it to answer at all) and has
no privilege on any table or function.

The interesting one is `attendance`: **`INSERT` is not granted, and there is no
`INSERT` policy.** Rows can only be born inside `gym.check_in()`, a
`SECURITY DEFINER` function that recomputes the distance from the gym's stored
centre. So a client can't POST `distance_meters: 0` from the sofa, and can't
back-date a visit. The column-level `update (note, mood)` grant is what lets you
add a note later without being able to rewrite the distance.

RLS is **enabled but not forced** - deliberately. `FORCE` would also apply the
policies to the table owner, which is exactly who `check_in()` and the sign-up
trigger run as; forcing it would lock them out of the rows they exist to write.

### Functions

| function | security | purpose |
|---|---|---|
| `gym.haversine_meters(lat1,lon1,lat2,lon2)` | - | great-circle metres, no PostGIS needed |
| `gym.user_local_date()` | definer | your "today", in your own timezone |
| `gym.nearby_gyms(lat,lon)` | invoker | your gyms + live distance + `in_range` + `marked_today` |
| `gym.today_visits()` | invoker | the places today already holds, oldest first |
| `gym.check_in(lat,lon,accuracy,gym_id,note,mood)` | **definer** | the only way an attendance row is written |
| `gym.attendance_stats()` | invoker | streaks in days, totals in days *and* visits |
| `gym.attendance_calendar(year,month)` | invoker | the dots for one month, one row per **day** |
| `gym.place_stats()` | invoker | one row per place - visits, this month, last seen, usual hour |
| `gym.attendance_year(year)` | invoker | every lit-up day of a year, for the heatmap |
| `gym.attendance_rhythm()` | invoker | when you go: by hour and by weekday, in your own timezone |
| `gym.delete_my_account()` | **definer** | erases the caller - see `10_account_erasure.sql` |

`check_in` picks a place by ranking all of yours at once, and the ordering *is*
the decision:

| rank | situation | outcome |
|---|---|---|
| 0 | in range, not yet marked today | **marked** - badminton in the evening outranks the gym you already did, even if the gym is marginally closer |
| 1 | in range, already marked today | `already_checked_in` |
| 2 | out of range, not yet marked | `too_far` - and this is the one worth walking towards |
| 3 | out of range, already marked | `too_far` with `marked_today: true` - everything is done |

It returns a jsonb verdict rather than raising, because "you're too far" is an
ordinary answer, not a fault:

```json
{ "status": "checked_in",         "gym_name": "…", "visits_today": 2, "places_remaining": 0, … }
{ "status": "already_checked_in", "gym_name": "Gym", "visits_today": 1, … }
{ "status": "too_far",            "distance_meters": 100.08, "radius_meters": 2, "marked_today": false }
{ "status": "no_gyms",            "message": "Add a gym location first." }
```

`already_checked_in` means *this place* is done today - **not** the day. Being
done at the gym says nothing about the badminton court, which is why the client
sends `gymId`: the screen has already named a place, and a GPS reading that
drifts between the render and the tap must not quietly mark a different one.

---

## 2. Supabase Auth settings

Sign-up currently requires email confirmation on this project, so new users get
"check your inbox" instead of a session. For local development: **Authentication
→ Sign In / Providers → Email → Confirm email → off.**

---

## 3. Run it

```bash
cd backend && npm install && npm run dev     # http://localhost:5001
```

```bash
cd frontend && npm install && npm run dev    # http://localhost:5173
```

**`backend/.env`**

```
PORT=5001
FRONTEND_URL=http://localhost:5173     # comma-separated list is fine
SUPABASE_URL=…
SUPABASE_ANON_KEY=…
SUPABASE_DB_SCHEMA=gym                 # optional, defaults to gym
```

**`frontend/.env`**

```
VITE_BACKEND_URL=http://localhost:5001
VITE_SUPABASE_URL=…
VITE_SUPABASE_ANON_KEY=…
```

The anon key is in the frontend by design - it grants nothing on its own, and
every table is behind RLS keyed on `auth.uid()`.

### API

Every route requires `Authorization: Bearer <supabase access token>`.
There are no auth endpoints; the browser handles that itself.

```
GET    /api/health                  (open)

GET    /api/profile                 GET    /api/gyms
PATCH  /api/profile                 GET    /api/gyms/nearby?lat=&lng=
                                    GET    /api/gyms/stats   (per-place counts)
                                    POST   /api/gyms
POST   /api/attendance/check-in     PATCH  /api/gyms/:id
GET    /api/attendance?from=&to=&limit=     DELETE /api/gyms/:id
GET    /api/attendance/today        (places already marked today)
GET    /api/attendance/stats
GET    /api/attendance/calendar?year=&month=   (one entry per day)
GET    /api/attendance/year?year=   (the heatmap)
GET    /api/attendance/rhythm       (by hour, by weekday)
PATCH  /api/attendance/:id          (note and mood only)

GET    /api/export                  (everything, as one JSON object)
DELETE /api/profile                 (erase the account - irreversible)
```

---

## 4. About that 2-metre fence

The default `radius_meters` is **2**, as asked. Be aware of what that means in
practice: browser geolocation on a phone is typically accurate to **10–30 m**
outdoors and considerably worse indoors, so a 2 m fence will often refuse you
while you are standing inside the building. Nothing is broken when that happens
- the GPS simply isn't that precise.

The app is honest about this rather than fudging it:

* every check-in screen shows the phone's own `±accuracy`;
* if accuracy is looser than the fence, the Today page says so and offers to
  widen it;
* the fence slider warns you below 5 m.

If you want it to just work day to day, **15–30 m** is the sweet spot: still tight
enough that your sofa won't count, loose enough that the front door will.
It's set per place, so a small studio and a large sports complex can differ.

---

## 5. Design notes

* Light is sun-warmed paper; dark is the same garden at dusk. Nothing turns grey.
* The theme picker offers Daylight / Dusk / Automatic, and **Automatic (system)
  is the default**. A tiny inline script in `index.html` paints the right theme
  before React boots, so there's no white flash.
* Fraunces (display) + Nunito (body), drifting colour blobs, paper grain, and a
  paper-cut horizon.
* The check-in button is a breathing orb whose ring fills as you approach - the
  proximity scale is logarithmic, so the last few metres don't eat the whole range.
* `prefers-reduced-motion` switches all of it off.
