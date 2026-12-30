# Cast: Snap. Show. Teach.

*Vibe coded by an educator with Claude Code, and used in real lessons.*

Cast puts student work on the classroom screen. Take a photo with your phone, and it appears on the laptop or iPad connected to the projector. Then zoom, draw on it, or compare two pieces side by side.

- Nothing to install: it is a website on every device.
- Only the teacher signs in (Google). Phones and students join with a QR code or 6-digit code, and the teacher approves them.
- Photos are temporary. Everything in a session is deleted when it ends, after 4 hours by default (12 at most).
- It is designed to run on Cloudflare's free plan.

**[Download the latest release](https://github.com/lapiscake/classroom-cast/releases/latest)** · [What changed in each version](CHANGELOG.md)

## What it does

| | |
|---|---|
| **Teacher's phone** | Choose up to 10 photos at a time, or a PDF up to 5 MB. They go straight to the big screen. |
| **Your iPad or phone as a pen screen** | Switch from Upload to Annotate: write on it and see it on the big screen. No sign-in needed; you approve it once with the QR code. |
| **Student devices** | Their photos wait in an Inbox until the teacher shows them. |
| **Big screen** | Zoom, rotate, full screen, pen, highlighter, shapes, laser pointer, blank boards, compare, grid view, blank screen. |
| **Text notes** | Type on a slide, then hide a note behind a coloured dot and tap to reveal it, for example an answer. |
| **Lessons** | Prepare slides, drawings and notes ahead of time, save them as one file, and open it in a later session. |
| **Let class watch** | Students follow the big screen on their own devices, read-only, with a separate code. |
| **Finish** | Save a lesson to open again, or a ZIP of pictures with the drawings, then end the session. |

Simple mode (default) shows only a few buttons. Advanced mode shows them all. Press `?` in the app for the guide and keyboard shortcuts.

## How it is designed

```
 Phone / student (/j, /c) ──photos──►┌──────────────────────────┐
                                     │ Cloudflare Worker        │
 Big screen (/)  ◄───WebSocket──────►│  static pages, sign-in,  │
                                     │  API                     │
 Class viewer (/v) ◄──WebSocket──────│  └─ Durable Objects      │
                                     └──────────────────────────┘
```

One Cloudflare Worker serves everything: pages, sign-in, API and live updates. There is no separate database, file storage or other server. Data lives in four kinds of Durable Object (small stateful servers with their own storage):

| Object | One per | Holds |
|---|---|---|
| `Session` | lesson | Photos, devices and live connections. An alarm wipes it when it expires. |
| `Owner` | teacher | Their current session and remembered phones. |
| `Codes` | app | Join codes, watch codes and QR sign-in requests, with rate limits. |
| `Audit` | app | Activity log: sign-ins and session counts, kept 90 days. No student names or photos. |

The front end is plain JavaScript with no framework, bundled by esbuild. Heavy work happens in the browser: phones shrink photos before sending, and the big screen converts PDFs with pdf.js.

If Cast is open on several screens, one of them converts a PDF sent from the phone and all of them get the pages. Computers go first; an iPad or phone steps in after 5 seconds. Complex PDFs, such as Adobe Illustrator designs, may be slow or fail on an iPad or phone, so use a computer for those.

Drawings, notes and boards are stored in the teacher's browsers, not on the server. The teacher's screens keep each other up to date: every screen has a full copy, the server passes changes on without saving them, and the newest change wins. What you draw offline arrives when the device reconnects. If class viewing is on, visible drawings are passed on to viewers the same way.

One screen is the main screen (the one on the projector); it saves lessons and runs class viewing. The teacher's other devices are pen screens. A device approved as the teacher's own can see all slides and hidden notes, so only approve devices you control. Student devices never can.

A lesson file (`.castlesson`) is a ZIP with the slides and a `lesson.json`. It has no student or device names in its data, but it does contain hidden notes.

### Folders

```
app/       front end: index.html (big screen), c.html (phone), v.html (class viewer), l.html (QR sign-in)
server/    the Worker: src/*.js and wrangler.jsonc (settings)
qa/        automated tests (Node + Google Chrome)
build.sh   bundles app/ into dist/ and server/public/
deploy.sh  builds, then deploys
VERSION    app version; part of the asset file names
```

### Security

- Sign-in uses Google OpenID Connect. Only the domains or emails you list are allowed. The session cookie is signed and HttpOnly.
- Session ids and keys are long random values. The server stores the host key hashed in the session.
- A 6-digit code only lets a device ask to join; the teacher still approves it. Lookups are rate-limited.
- Pages use a strict Content-Security-Policy, and the camera permission is switched off (photos come from the phone's camera app).

## Try it on your computer

You need macOS or Linux (on Windows, use WSL) and Node.js 22.19 or newer.

```sh
./build.sh
cd server
npm install
cp .dev.vars.example .dev.vars     # then replace both 32-character values with random text
npx wrangler dev --port 8787
```

`openssl rand -hex 16` makes a suitable random value. Open http://127.0.0.1:8787.

To get in without setting up Google, open the browser console on that page and run this with your own `QA_TOKEN`:

```js
await fetch('/auth/qa', { method: 'POST', headers: { 'x-qa-token': 'YOUR_QA_TOKEN' } }); location.reload();
```

A real phone can't reach `127.0.0.1` on your computer. Open the join link in a second browser window, or deploy first.

## Deploy your own

You need a free Cloudflare account and a Google account.

**1. Deploy once to get your address**

```sh
./build.sh
cd server
npm install
npx wrangler login
npx wrangler deploy
```

Wrangler prints an address like `https://cast.<your-name>.workers.dev`. Sign-in won't work yet.

**2. Create a Google sign-in client**

In [Google Cloud Console](https://console.cloud.google.com/), create a project, set up the OAuth consent screen, then create an OAuth client ID of type **Web application**. Add this authorised redirect URI, using your address:

```
https://cast.<your-name>.workers.dev/auth/callback
```

If you add your own domain later, add its `/auth/callback` too.

**3. Fill in your settings** in `server/wrangler.jsonc`

| Setting | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | From step 2 |
| `ALLOWED_EMAILS` | Accounts that may sign in, comma-separated |
| `ALLOWED_DOMAINS` | Google Workspace domains that may sign in. Leave empty if you only use emails. |

**4. Set the two secrets.** Run these in `server/` and paste each value when asked. Never put them in a file you share.

```sh
npx wrangler secret put GOOGLE_CLIENT_SECRET   # from step 2
npx wrangler secret put SESSION_SECRET         # any long random text, e.g. from: openssl rand -hex 32
```

**5. Deploy again** from the main folder

```sh
./deploy.sh
```

### Optional

- **Your own domain:** in the Cloudflare dashboard, open the Worker's settings and add a custom domain.
- **Link previews:** replace `cast.example.com` in `app/index.html` with your address. `qa/api.mjs` checks for the same address.
- **Activity log:** add a variable `SUPERUSERS` (comma-separated emails) to the Worker in the dashboard. Those people see Activity in their account menu.

## Making changes

1. Edit files in `app/` or `server/src/`. `dist/`, `server/public/` and `server/src/version.js` are generated. `deploy.sh` keeps the page files of the last two versions in `.deployed/`, so pages opened before an update keep working.
2. Raise the number in `VERSION`. Browsers keep assets for a year by file name, so the same version would show old files.
3. Add a matching `## <version> (<date>)` heading to `CHANGELOG.md`. `deploy.sh` checks for it.
4. Test, then run `./deploy.sh`, outside lesson time. For about a minute after a deploy, a page may load unstyled; reload it.

**Tests:** with `npx wrangler dev` running, use `./qa/run.sh`, or name some: `./qa/run.sh "" api ws`. They need Google Chrome. If it isn't in the standard macOS location, set `CHROME=/path/to/chrome`. The `expiry` test needs the short `QA_TTL_MS` and `QA_MAX_MS` values from `.dev.vars.example`; remove them again for the other tests.

Don't set `QA_TOKEN` on a deployed site: it switches on the test sign-in.

## HTTP API

| Route | Who | What |
|---|---|---|
| `/auth/login`, `/callback`, `/me`, `/touch`, `/logout` | teacher | Google sign-in |
| `/auth/link/*` | teacher | Sign in on a computer by scanning a QR code with a signed-in phone |
| `POST /api/sessions` | teacher | Start a session, or return the current one |
| `GET /api/my/session`, `/api/my/devices` | teacher | Current session, remembered phones |
| `GET /api/join/<code>`, `/api/watch/<code>` | anyone | Turn a code into a session |
| `POST /api/phone` | remembered phone | Find the teacher's current session |
| `/api/sessions/<id>/…` | depends | `join`, `photos`, `settings`, `extend`, `watch`, `ws` (WebSocket) and more; see `server/src/session.js` |
| `GET /api/admin/activity` | superusers | Activity log |

Main limits: 120 photos per session, 1.5 MB per photo after shrinking, 80 devices, 100 class viewers.

## Built with

[esbuild](https://esbuild.github.io), [Wrangler](https://developers.cloudflare.com/workers/wrangler/), [pdf.js](https://mozilla.github.io/pdf.js/), [fflate](https://github.com/101arrowz/fflate) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator). They are downloaded by npm and keep their own licences.

## Licence

Copyright (c) 2026 Stalford Education Group. MIT licence, see [LICENSE](LICENSE). You may use, change and share it freely, as long as you keep the licence notice.
