# Changelog

## 1.14.9 (2026-12-30)
- View bar: stays open while you try Fit, Width, Height and 100%; a click elsewhere (or on View) closes it. Rotate and Full screen are gone from it on computers and iPads, as they are on the toolbar; on small screens (600 px or less) they stay, and Full screen is now called Maximise everywhere.

## 1.14.8 (2026-12-30)
- Clean-up, nothing new to see: code for old versions, unused code and double code removed. The phone and the computer now prepare pictures with the same code (on the phone too, transparent pictures get a white background).
- Grid view checks for changes without reading every mark. Adding many pictures on the computer gives memory back sooner.

## 1.14.7 (2026-12-30)
- Connections that died without notice (changing Wi-Fi, laptop asleep) are found within about 10 seconds after the page is shown again or the network is back, and within about 35 seconds otherwise. Then the screen, the class viewer or the phone reconnects. Before, it could look connected while nothing arrived.
- A photo or PDF part that hangs while sending gets a time limit and is sent again. When the phone is back online, a hanging photo goes out at once.
- Save (pictures and lessons) needs much less memory: files are added one at a time instead of all at once.
- Drawing: marks are written to the browser's storage together, at most every 0.3 s and always when the page is hidden or closed, not all of them after every stroke.
- Updates: the files of the version before stay available, so a page loaded during an update still finds them.

## 1.14.6 (2026-12-30)
- Grid view: after Select, a plain tap selects a tile. Before, it opened the slide, so an iPad could not select several.
- Remove (Devices) now holds for the whole session. A remembered phone used to come back by itself after 5 seconds. It can ask to join again with the code, and still joins your next session unless you forget it.
- Phone: "Preparing 3 of 10…" shows while picked photos are being read. Annotate waits for them; before, photos not ready yet were lost.
- An unticked Remember stays unticked when something else happens while the request is open.
- Sign-in lasts 6 hours after you last used Cast, as intended, not 6 hours after signing in. A computer signed in with a phone still stops after 12 hours.
- Several people can send photos at the same moment: the limit of one picture per 0.3 s now counts per device, not for the whole class.
- After a refresh, the slide on screen loads first; other pictures follow a few at a time.
- The thumbnails no longer jump back to the current slide while you scroll them.
- Thumbnails that could not be loaded are tried again when the connection is back. An image added on the computer is retried after a network error, like PDF pages.
- The teacher's screen stays awake during a session.
- Presentation clickers work: Page Up and Page Down change the slide.
- Guide: two outdated lines corrected.

## 1.14.5 (2026-12-26)
- New in Settings: Keep tool when changing slides (off by default). On: the pen, or whichever tool you picked, stays until you change it, also after Grid view. A pen that came on by itself on a board still goes back to Hand on a photo.
- Pen size: the button shows a line as thick as the pen draws, instead of S, M or L. It is greyed out for the highlighter, text and laser, which have no size here.
- The Add image button's tooltip says that a screenshot can be pasted.

## 1.14.4 (2026-12-26)
- Lighter on small laptops (a MacBook Air was reported to hang). Thumbnails, grid, inbox and minimap use small copies instead of full pictures; layers without drawings take no memory; Grid view gives its memory back when closed.
- Drawing only redraws what changed, once per frame. The laser's glow is cheaper, and a resting laser no longer redraws all the time.
- Panels no longer blur what is behind them (they are 95% solid, so it hardly showed).
- New: `qa/run.sh <url> perf` measures memory and processor use.

## 1.14.3 (2026-12-25)
- Undo, Redo and Hide marks now match the slide on screen. After changing slides or reloading they showed the state of the slide before.
- Refreshing keeps the slide you were on, on the main screen and on a pen screen. Before, it jumped to the last slide.

## 1.14.2 (2026-12-25)
- Undo only takes back your own changes. It no longer removes marks that came with an opened lesson or were drawn on another screen. Your own strokes can still be undone after a reload.

## 1.14.1 (2026-12-25)
- More has every action in both modes, in two short columns. Settings only has preferences and fits without scrolling.
- Advanced mode: More replaces the gear on the toolbar.
- Phones held upright: one row of buttons, and a pen bar across the top with nothing cut off.

## 1.14.0 (2026-12-25)
- Pen screen: write on your iPad or phone and see it on the main screen. Join with the QR code, get approved as My phone or iPad, then switch from Upload to Annotate at the top. No sign-in needed. Signing in on a second device works too.
- Slides, boards, drawings, text notes, order, rotation and hidden states are now the same on all your screens. What you draw offline arrives when the device is back.
- Show puts the pen screen's slide on the main screen. Hidden notes look faint on the pen screen and stay hidden on the main one.
- One screen is the main screen: it saves lessons and runs class viewing. Tap Pen screen at the top to switch (when signed in).
- Phones held upright: the toolbar uses two rows, so no button is cut off. The Shapes icon was blank on phones and in full screen; fixed.
- Privacy: a device approved as your own (also a remembered one) can now see all slides and hidden notes. Before, it could only send. Students never can.

## 1.13.0 (2026-12-25)
- Lessons: prepare slides, drawings and notes ahead of time, save them as one lesson file and open it again in a later session. Everything stays editable, and hidden notes stay hidden until you reveal them.
- Save (S) now asks: Lesson, to open again in Cast, or Pictures, the ZIP to share or print.
- Open lesson is in More and in Settings; you can also drop the file on Cast. Its slides go after the ones already there.
- "Not saved" at the top shows when a lesson has changes you have not saved. End session warns about them too.
- A lesson file never contains the names of students or devices. It does contain your hidden notes, so don't share it with students.

## 1.12.0 (2026-12-25, released with 1.13.0)
- Text notes: a Text button in the pen bar, in Simple and Advanced mode. Click and type; the box grows and wraps by itself, and a handle on its side sets the width. Click outside or press Esc to finish.
- Notes can be edited later: with Text on, tap to select, tap again to edit, drag to move (while typing, drag the dashed border). A small bar changes the text size and the background (card, yellow, none), picks the dot colour, hides or deletes the note.
- With Hand, tap a note to close it to a coloured dot, and tap the dot to open it, for example to reveal an answer. Students watching on their own device only get the dot.
- Hide marks / Show marks on the toolbar hides everything drawn or written on the page. Hidden marks are left out of the ZIP's annotated pictures.
- The Shapes button now holds only shapes. S / M / L sets the pen width only.
- Changed: Enter makes a new line in text, and Esc keeps the text (it used to discard it).

## 1.11.2 (2026-12-24)
- PDF from the phone with Cast open on several screens: a computer converts it, the one used last first. iPads and phones wait 5 seconds and only step in if no computer does.
- The other screens say "PDF is being added on another screen".
- A note says that complex PDFs (such as Adobe Illustrator designs) may be slow or fail on an iPad or phone: on the teacher's phone near Choose PDF, and on an iPad or phone that is adding a PDF. Once per session; OK hides it.

## 1.11.1 (2026-12-24)
- Compare: the thumbnails appear while you pick the second photo, also in full screen or when thumbnails are hidden. They hide again afterwards.

## 1.11.0 (2026-12-24)
- Maximise button at the end of the toolbar: full screen in one tap, with the slim toolbar. The same button becomes Minimise. F, Esc and View → Full screen work as before.

## 1.10.3 (2026-12-24)
- A Cast page left open from before an update no longer takes the phone's PDF when an up-to-date page is open (an old page took 60 s for a PDF the current one does in 3 s).
- The computer says "Cast was updated" with a Reload button when its page is out of date. The phone says so too after sending a PDF.

## 1.10.2 (2026-12-23)
- Design PDFs (Illustrator, many gradients or transparency) are drawn with the graphics card: about 2.5 s instead of 30 s per page. Ordinary PDFs are unchanged.

## 1.10.1 (2026-12-23)
- PDFs: drawing no longer stalls when the Cast window is covered or in the background.
- PDFs are added faster: the next page is drawn while the last one uploads, and a page added on this computer is no longer downloaded again before it is shown. The message at the end says how long it took.
- Phone: only shows the PDF being sent, then "PDF sent". Everything after that is on the computer's screen.

## 1.10.0 (2026-12-23)
- PDF from the teacher's phone: the phone now only sends the file (up to 5 MB, in small parts) and the computer turns it into pictures. In 1.9.0 the phone did that and a real Android phone hung on page 1.
- Once the PDF is sent the phone can be locked or used for photos. If Cast isn't open on the computer, the PDF waits and is added when it opens.
- Two open screens never add the same PDF twice; a reload during the import continues without repeating pages.
- The PDF is deleted from the server as soon as its pages are added (or the import stops), and with the session at the latest.

## 1.9.0 (2026-12-23)
- Teacher's phone: Choose PDF sends a PDF, one picture per page, up to 20 pages at a time (longer PDFs ask which pages, and continue where you left off). Progress and Stop on the phone; the big screen stays on page 1. The PDF itself is never uploaded. Student phones do not have it.
- Guide: the Phone section matches the current phone page.

## 1.8.0 (2026-12-23)
- Class viewing follows the teacher's zoom and scroll. Pinch, drag or scroll to look around the page; "Follow teacher" goes back, and so does the next page.
- Class viewing shows the laser pointer.
- The watch dialog says that viewers can see the whole page, also when the teacher is zoomed in.

## 1.7.0 (2026-12-23)
- Let class watch (More, or Settings in Advanced): students scan a QR code or type a 6-digit code at /v and see the teacher's screen on their own device. Shows the current photo, PDF page or board, Compare, rotation, Blank and finished pen marks. No login or name; view only; they can zoom on their own.
- Off by default. A new code each time; Stop disconnects everyone. The number watching shows at the top. Up to 100 viewers.
- New board now closes the "Add a device" screen, which could cover it when no phone was connected.
- Viewers can load only what is on screen at that moment. Pen marks pass through the server and are not stored.

## 1.6.0 (2026-12-23)
- Add a PDF from the computer (Add image or PDF, drag-and-drop or paste): each page becomes a picture. Up to 50 pages at a time; longer PDFs ask which pages. Stays on page 1 while the rest load; Stop button. The PDF itself is never uploaded.
- Adding pictures from the computer now closes the "Add a device" screen.

## 1.5.0 (2026-12-17)
- Sign in on a computer with your phone: the sign-in screen shows a QR code next to "Sign in with Google". Scan it with a phone signed in to Cast, tap the number the computer shows, and the computer signs in. No password typed on the computer.
- A computer signed in by phone signs out after 12 hours at most (still 6 hours without use). A phone signed in this way stays signed in for 30 days.
- Safety: codes last 2 minutes and work once; a wrong number cancels; the phone shows which computer (browser, city) is asking. Recorded in the Activity log.

## 1.4.1 (2026-12-17)
- Presenter: Rotate button on the toolbar (Simple and Advanced), next to View. Still also in View and on R.
- Sign-in screen: title with logo; what Cast does (4 short features) under Sign in.
- Sharing: link preview title, description and a 1200×630 image (og.png).

## 1.4.0 (2026-12-15)
- Phone: the web app no longer opens any camera (the camera app failed on low-memory Android phones). Take photos with the phone's camera app, then tap Choose photos (up to 10 at a time).
- Phone: faster first photo (connection and image tools warm up when the ready screen shows or Choose photos is tapped).
- Phone: ?debug shows warm-up, processing and upload times.

## 1.3.0 (2026-12-15)
- Phone: Take photo opens the phone's own camera app (sharper, proper focus); the in-browser camera, tap to focus and camera permission are gone.
- Phone: Gallery picks up to 10 photos at once; each sends straight away with Undo.

## 1.2.1 (2026-12-15)
- Phone: Done moves to the bottom right (in the shutter column in landscape).
- Phone: continuous autofocus, tap to focus where the browser allows (Android Chrome).
- Phone: sharper photos via a full still capture where supported, with fallback.

## 1.2.0 (2026-12-15)
- Phone: photo status is just Sending, Sent or Failed; no "On screen" status.
- Phone: removed the corner status tile; Undo is a small bar above the shutter.
- Phone: smaller, standard camera-style shutter button.
- Phone: thumbnails stay on one row; nothing sits under Android Chrome's toolbars.

## 1.1.1 (2026-12-15)
- View options are now one compact row of icon buttons (Fit, Width, Height, 1:1, Rotate, Full screen); shortcuts are shown in tooltips.

## 1.1.0 (2026-12-15)
- Toolbar, thumbnails and header no longer cover the image; thumbnails can be hidden.
- View button in Simple mode.
- Pen bar wraps instead of being cut off when docked.
- New boards start with the current theme's background; later boards use the last pick in this session; a theme change resets it.
- Full screen hides the header and thumbnails; the toolbar shrinks to icons.

## 1.0.1 (2026-12-15)
- Start screen: Guide and Settings icons plus an account button (initials and name) in the top-right corner; the account menu shows name, email, Activity (superusers) and Sign out.

## 1.0.0 (2026-12-15)
- First stable release: v0.6 feature set, now frozen until a real-lesson test.
- Fix: toasts no longer cover the More menu or other popovers (they move to the header while one is open).

## 0.6.0 (2026-12-15)
Feature freeze from this release until a real-lesson test; only polish and fixes.

**Modes**
- Simple mode (default): toolbar Prev/Next, Pen, New board, Blank, More; Add device and Inbox appear only when relevant.
- Advanced mode: full toolbar and pen bar. Switch in More or Settings; remembered.
- All keyboard shortcuts work in both modes.

**Presenter**
- Add images from the computer: drag and drop, paste, or More → Add image… (PNG, JPG, WebP, GIF). Shown straight away, labelled "Laptop".
- Advanced pen bar: line, arrow, rectangle, ellipse, text, laser pointer (K), pen size S/M/L.
- Board ink recolours when the background switches between dark and light.
- Start screen has Settings (theme, mode, phones) and Guide.
- Guide never opens by itself; "Session ended" notice only right after ending.
- Add device panel closes itself after the first phone is approved.
- Esc closes the top panel first; one short toast at a time; 44 px touch targets; respects reduced motion.

**Phone**
- Unsent photos survive a reload or Wi-Fi drop and resend.
- Fewer words; one big Take photo button; name field ready to type.
- Fix: Done button couldn't be tapped in landscape.

**Other**
- Fix: Activity didn't open from Settings on the Start screen.
- CSP allows Cloudflare Web Analytics.

## 0.5.0 (2026-12-15)
- Activity log for superusers: sign-ins and sessions (counts only, no student names or photos), kept 90 days; Activity view and CSV.

## 0.4.0 (2026-12-15)
- Hide names on screen (Student 1, 2…); ZIP keeps real names.
- Zoom chip shows ×2 relative to Fit.
- Calmer toolbar: unusable buttons hidden; Rotate/Fit/Full grouped under View.
- Empty-stage hint; 15-min end warning with Save ZIP and +1 hour (max 12 h).
- Phones can Undo a photo within 10 s.
- Optional sound alerts, badge pulse, tab-title count for join requests and Inbox.

## 0.3.0 (2026-12-14)
- New boards default to the presenter theme, then to the last chosen background.
- Drag to reorder photos and boards (strip and Grid view); ZIP follows order.
- Grid view (slide sorter): reorder, open, multi-select compare/delete.
- Highlighter with 3 colours (yellow, green, pink), drawn under pen ink.
- Guide panel (? key): how-to steps and keyboard shortcuts; opens once on first visit.
- Settings button uses a gear icon.
- Hand tool is the default on photos, so the pen never draws by accident.
- Pan and zoom with mouse or trackpad: pinch to zoom, two-finger scroll to pan, mouse wheel to zoom, Space+drag, double-click, +/- keys. Setting to force wheel = zoom or pan.
- Picture-in-picture minimap whenever part of the image is off-screen; drag it to move; zoom % chip.
- Fit, Fit width and Fit height buttons.
- Clear can be undone; Redo button (Cmd/Ctrl+Shift+Z).
- Pen bar can dock left, right, top or bottom, and collapse to a small pill.
- Join code is 6 digits (number keypad on phones); link includes the code: cast.example.com/j/482913.

## 0.2.0 (2026-12-14)
- No-login devices join via QR or 6-letter code; teacher approves as student or 'my phone' (remembered).
- Student uploads go to an Inbox for teacher approval.
- Second screen: same Google sign-in auto-joins live session; host link removed.
- 4 background themes.

## 0.1.0 (2026-12-14)
- MVP: Google sign-in, session QR, phone capture (camera + gallery), auto-show, zoom/pan/rotate, pen, compare, blank, ZIP export, end/expiry wipe.
