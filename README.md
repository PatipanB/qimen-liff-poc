# qimen-liff-poc

Proof-of-concept: LINE subscription entitlement check — **LIFF app → LINE Login → ID token → Google Apps Script backend → Google Sheet lookup → free/pro render**.

Demonstrates feature-gated freemium on a plain-HTML LINE app with zero server infrastructure beyond Google Apps Script + a Google Sheet as the admin interface.

## Architecture

```
[LIFF page (this repo, GitHub Pages)]
      | liff.init() → liff.login() → liff.getIDToken()
      v
[Apps Script Web App (backend/Code.gs)]
      | 1. verify ID token → https://api.line.me/oauth2/v2.1/verify
      | 2. trust ONLY the verified `sub` claim (never a client-sent userId)
      | 3. look up sub in Sheet, tier = expires_at >= today ? pro : free
      v
[Google Sheet]  ← admins edit rows by hand; the Sheet IS the admin UI
```

## Files

| File | What |
|---|---|
| `index.html` | Demo LIFF page. Status banner + two feature cards; the PRO card (past-date lookup) unlocks only when the backend says `pro`. Also displays the user's own verified userId for manual onboarding. |
| `backend/Code.gs` | Entire backend. Deployed manually as an Apps Script Web App container-bound to the Sheet — the copy here is for reference/review, it does not auto-deploy. |
| `backend/appsscript.json` | Manifest: `Asia/Bangkok` timezone (expiry cutoff = Thai midnight), web app access `Anyone`. |

## API contract

POST to the Apps Script `/exec` URL, **`Content-Type: text/plain`** (not JSON — see gotchas), body:

```json
{ "action": "checkEntitlement", "idToken": "<liff.getIDToken()>" }
```
→ `{ "tier": "pro", "expiresAt": "2026-12-31", "userId": "U..." }` | `{ "tier": "free", "userId": "U..." }` | `{ "error": "invalid_token" }`

```json
{ "action": "adminGrant", "secret": "<ADMIN_SECRET>", "lineUserId": "U...", "months": 6, "reason": "paid" }
```
→ `{ "ok": true, "expiresAt": "2027-01-05" }`

Config lives in Script Properties (`CHANNEL_ID`, `ADMIN_SECRET`) — nothing secret in this repo.

## The three gotchas that cost people days

1. **CORS**: Apps Script can't answer preflight `OPTIONS`, so `application/json` POSTs die in the browser. Send `text/plain` (a CORS simple request) and `JSON.parse` the body server-side.
2. **No HTTP status codes**: Apps Script always returns 200. Errors are `{ "error": "..." }` in the body.
3. **Deployments**: editor saves do NOT go live — Deploy → Manage deployments → ✏️ → **New version**. And "New deployment" mints a *different* URL, breaking existing clients.

Bonus: LINE userIds are **provider-scoped** — the same person has a different userId under each LINE Developers provider. Collect userIds on the channel you'll actually run in production.
