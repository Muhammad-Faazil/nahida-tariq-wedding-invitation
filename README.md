# Digital Engagement / Wedding Invitation

An independent, mobile-first digital invitation website with a private RSVP system, public wishes wall, photo & video wishes, couple film player, downloadable `.ics` calendar invite, dynamically generated invitation card PNG, PDF export, and a PIN-protected Admin Dashboard.

## 1. Where to Edit Client Details

Edit **`invitation.config.js`** at the project root. Everything client-editable lives there:
- Couple names, initials, tagline, and film handle (bride listed first)
- Opening Bismillah toggle (`showBismillah: true | false`)
- Event date, local timezone ISO timestamps (`startIso`, `endIso`), and countdown / count-up behavior
- Venue name, address, description, and Google Maps link
- Dress code swatches, guest guidance, and family surprise block
- Dinner section wording and photos
- Bride & Groom family details (parents, siblings, optional hometown & home address)
- Photos, gallery, couple film URL, background music, and downloadable card filename
- RSVP deadline, events, and WhatsApp reply number
- Footer closing message and optional social links

> **Security:** Never put `ADMIN_PIN` or API secrets inside `invitation.config.js`. Leave optional personal fields (such as `homeAddress`) as `""` unless the client wants them displayed publicly.

## 2. Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` (and `http://localhost:3000/admin.html` for the private Admin Dashboard).
- Local data is persisted in `.local-data/db.json` and uploaded media in `.local-data/uploads/`.
- Default local dev Admin PIN (set in `.env`): `2027DEMO` (change before deploying!).

## 3. Running End-to-End Verification

```bash
npm run test:e2e
```

## 4. Vercel Production Setup Steps

1. **Create a new Vercel project** pointing to this repository (or deploy with `vercel` CLI after approval).
2. **Add Storage integrations in the Vercel Dashboard:**
   - **Upstash Redis / Vercel KV** -> provides `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) for persistent RSVPs, wishes, comments, likes, and admin edits.
   - **Vercel Blob** -> provides `BLOB_READ_WRITE_TOKEN` for guest wish photos, video wishes, couple film, background music, and admin photo uploads.
3. **Set Environment Variables in Vercel Project Settings** (copy keys from `.env.example`):
   - `ADMIN_PIN` — strong private passcode for Admin mode and `/admin.html`
   - `ADMIN_SESSION_SECRET` — long random string for signing `HttpOnly` session cookies
   - `KV_REST_API_URL` & `KV_REST_API_TOKEN`
   - `BLOB_READ_WRITE_TOKEN`
4. **Update `invitation.config.js`** with the client's real details and add their Vercel/custom domain to `site.allowedHosts`.
5. **Update `<meta property="og:...">` tags in `index.html`** with the production `og:url` and `og:image` URL for WhatsApp/social link previews.
6. **Deploy** (`vercel --prod` or push to the connected Git branch).
