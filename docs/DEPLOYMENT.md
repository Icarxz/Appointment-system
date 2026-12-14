# Deploying CCIS Sync (first-time hosting guide)

Plan: **MongoDB Atlas** (database, already used by the app) + **Render** (Express backend) + **Vercel** (React frontend).
The code already supports this: `FRONTEND_URL` is the CORS allow-list, `VITE_API_URL` points the browser at the API, and
`frontend/vercel.json` makes page refreshes work (the app uses `BrowserRouter`, so `/faculty-dashboard` must serve `index.html`).
The schedule PDF reader runs online as its own Vercel project (section "Schedule PDF reader" below), because Render's free plan is too small for it.
Until `OCR_URL` is set on Render, PDF upload says the reader is not available and everything else works.

> Do this at least 3 days before the defense (Nov 16-19) and do not change anything the day before.

## 0. Know these limits before you start (checked against Render's docs on Nov 13, 2026: https://render.com/docs/free)
| Limit on Render free | What it means for this app |
|---|---|
| Sleeps after 15 minutes without traffic; waking takes about a minute | First request after idle is slow. The app's `node-cron` jobs (pending-request expiry, reminders, schedule-import activation) **do not run while it sleeps**. Faculty status needs no job: it is worked out from the schedule and the manual entries on every request. |
| 750 free instance hours per month | One always-on service (about 744 h/month) fits, but only one. |
| **Outbound ports 25, 465 and 587 are blocked** | **Gmail email (SMTP) will not send from Render free** (HTTPS APIs such as Brevo do). In-app notifications still work. |
| Ephemeral filesystem | Nothing is stored on disk by the app (the importer deletes temp files), so this is fine. |
| No Python/Tesseract | The server does not read PDFs itself. It sends them to the reader on Vercel. |

Fixes: (a) keep it awake with a free uptime monitor pinging the backend URL every 5 minutes (UptimeRobot or similar; the root route `/` answers);
(b) for emails use the Brevo HTTPS API (the two `BREVO_*` variables below; 300 emails/day on the free plan), or demo emails from your laptop backend, or set `EMAIL_NOTIFICATIONS=off`.
Run `npm run check-email` locally to see what works on your own machine.

## 1. Database (MongoDB Atlas)
1. Use the existing cluster (the server logs "Connected to MongoDB Atlas Cloud"). The free M0 tier has 512 MB.
2. Atlas > Network Access > add `0.0.0.0/0` (Render's IP addresses change). This is why the database password must be strong.
3. Atlas > Database Access: a database user with a long random password. Copy the `mongodb+srv://...` string into `MONGO_URI`.
4. **Use a separate database for the hosted demo** (end the URI with a different name, e.g. `/ccis-sync-demo`), not your development data.
   Never run `backend/seed.js` on real data. Demo data comes from the app's own demo tools.

## 2. Backend on Render (Web Service)
- New > Web Service > connect the GitHub repo `Icarxz/Appointment-system`.
- Root Directory: `backend`   |   Build Command: `npm ci`   |   Start Command: `node server.js`   |   Instance: Free.
- Node: 20 or newer (set env `NODE_VERSION=20` if the build picks an old one).
- Environment variables (names from `backend/.env.example`):

| Name | Value |
|---|---|
| `MONGO_URI` | the Atlas string from step 1 |
| `JWT_SECRET` | a new long random string (do not reuse the local one) |
| `FRONTEND_URL` | your Vercel URL, exactly, with **no trailing slash**, e.g. `https://ccis-sync.vercel.app`. Several URLs: comma-separated |
| `GOOGLE_CLIENT_ID` | same OAuth client ID as the frontend |
| `ALLOWED_EMAIL_DOMAIN` | `antiquespride.edu.ph` |
| `ADMIN_EMAILS` | the admin school address(es) |
| `REQUIRE_PROVISIONED_ACCOUNTS` | `true` to require Admin-provisioned accounts; `false` or unset retains compatibility behavior |
| `NODE_ENV` | `production` |
| `BREVO_API_KEY` | Brevo API key (permission: Transactional email = All only). Needs the Brevo mailer PR (#67) merged |
| `BREVO_SENDER_EMAIL` | an address verified in Brevo (Settings > Senders, domains, IPs). Try the school address and the Gmail one; check spam |
| `EMAIL_NOTIFICATIONS` | `off` only if you do NOT set up Brevo (SMTP is blocked on Render free) |

Render sets `PORT` itself; the server already uses it. After deploy open `https://<your-service>.onrender.com/`: it should answer.

## 3. Frontend on Vercel
- Add New > Project > import the repo. Root Directory: `frontend`. Framework: Vite. Build `npm run build`, output `dist`.
- Environment variables (set them **before** the first build, they are baked in at build time):
  `VITE_API_URL` = the Render URL with no trailing slash, `VITE_GOOGLE_CLIENT_ID` = the OAuth client ID.
- Then copy the Vercel URL into Render's `FRONTEND_URL` and redeploy the backend (CORS).

## 4. Google sign-in
Google Cloud Console > APIs & Services > Credentials > your OAuth Web client:
add the Vercel URL under **Authorized JavaScript origins** (keep `http://localhost:5173` for local work). Without this, sign-in fails with "origin not allowed".

## 5. Smoke test after every deploy (about 15 minutes)
Use real browsers, a phone too. Test with accounts for each role.
1. Landing page loads; refresh on `/faculty-dashboard` does not give a 404.
2. Run `npm run check-email -- <your school address>` locally with the same Brevo values, and check inbox + spam. Then sign in with a school Google account (Student). A non-school email is refused.
3. Student: Faculty list > a faculty > book a slot > the request appears under My Requests.
4. Faculty (second account): the request shows up (alerts bell); approve with a time; the student sees it.
5. Faculty: Master Schedule shows classes; Consultation Log and Analytics open; Print / Save as PDF works.
6. Dean: Reports and Records open; Executive Broadcast is hidden. Admin: Provision Account, Class Schedules, Appointments (read-only).
7. Admin > Class Schedules > choose a faculty member > Add schedule > Import from PDF: a scanned form is read in under a minute ("not available right now" means `OCR_URL` is not set or the reader is down); the draft-JSON fallback loads (Import PDF into this schedule)
   `ocr/fixtures/percy.extracted.json`, Check schedule passes after ticking the name box, Confirm replaces the classes, Show import history > Undo restores them.
8. Wait 20 minutes with no traffic, open the site: first load is slow (cold start) but works. Open Render logs and confirm no crash loop.

## 6. Defense-day tips
- Open the site 10 minutes early to wake the backend, or keep the uptime monitor running.
- Have the laptop backend ready as a fallback (`npm run dev` in `backend` and `frontend`), with the Atlas IP allow-list including your venue network (or `0.0.0.0/0`).
- To read PDFs on the laptop: `pip install -r ocr/requirements.txt` (Tesseract is inside), set `OCR_PYTHON` if Python is not `python3`, and leave `OCR_URL` empty.

## Schedule PDF reader (Vercel, no Docker)

`ocr/api/read.py` is a Vercel Python function. The server checks who is asking, then sends the PDF there with a key. Vercel keeps only the SHA-256 of
the key, so the key itself is in one place: Render. The PDF is not stored.

1. Vercel: a second project from this repository. Root Directory `ocr`, no framework. Environment variable `OCR_KEY_SHA256`.
2. Render: `OCR_URL` = `https://<the project>.vercel.app/api/read` and `OCR_KEY` = the key.
3. Make the key in PowerShell. It goes to the clipboard (paste it in Render) and only its SHA-256 is printed (paste that in Vercel):

       $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $k = [BitConverter]::ToString($b).Replace('-','').ToLower(); Set-Clipboard $k
       [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($k))).Replace('-','').ToLower()

4. Check: opening `https://<the project>.vercel.app/api/read` shows `{"ready": true}`. If an import says the reader is not available, the Render log
   has a line starting with `[ocr]` that says why (401 = the key and its SHA-256 do not match).

Limits: 4.5 MB per PDF (Vercel), about 15 seconds of processor time per sheet, stopped after 2 minutes (`ocr/vercel.json`).
- Never put real secrets in the repo; rotate `JWT_SECRET` and the DB password after the defense if they were shared.

## What I could not verify
I cannot reach your hosting accounts or run `npm run build` from my sandbox, so none of the steps above has been executed. Vercel's current free-plan
limits were not checked; read them on vercel.com/pricing before relying on them.
