/* Guide panel: short help for teachers. The shortcut table is built from the live key bindings (main.js KEYS). */
import {joinUrlText} from '../shared/proto.js';

const KEEP = 'Photos open with the Hand. Draw on many slides in a row? Turn on ⋯ More → Settings → Keep tool when changing slides.';
const TEXT = [
  'Text: click where the note goes and type. Click outside or press Esc to finish. The box grows with your text.',
  'With Text on, tap a note to select it, tap again to edit, or drag it. While typing, drag its dashed border. The handle on its side sets the width. Its small bar has text size, background (card, yellow, none), dot colour, hide and delete. New notes use your last choices.',
  'With Hand, tap a note to close it to a dot; tap the dot to open it, for example to reveal an answer. The class only gets the dot.',
  'Hide marks on the toolbar hides everything you drew or wrote on this page. Show marks brings it back.',
];

/* adv = Advanced mode: where things are differs (toolbar vs ⋯ More), and Simple hides the extra pen tools */
const SECTIONS = adv => {
  const at = (advPlace, simplePlace) => adv ? advPlace : simplePlace;
  return [
    ['Modes', [
      adv ? 'You are in Advanced mode: every button is on the toolbar and the pen bar has shapes, laser and more.'
          : 'You are in Simple mode: a calm toolbar. Everything else is under ⋯ More.',
      `Switch between Simple and Advanced at the bottom of ⋯ More. Keyboard shortcuts work in both.`,
    ]],
    ['Getting started', [
      'Press Start session. The Add device screen opens.',
      'On your phone, scan the QR code, or type the link shown next to it into the browser.',
      `Or go to ${joinUrlText()} and type the 6-digit code.`,
      'Type a name on the phone. A card appears here: choose My phone or iPad for your own device, or Student for a student device.',
      'Once your phone is approved the Add device screen closes by itself.',
      'Tick Remember on My phone or iPad and that device joins your next session by itself, with no scanning.',
      at('Add device on the toolbar shows the QR code again.', 'Add device shows on the toolbar while no phone is connected; afterwards it is under ⋯ More.'),
    ]],
    ['Phone', [
      'Take photos with the phone’s camera app, then tap Choose photos (up to 10 at a time). They appear here straight away.',
      'Choose PDF (your own phone only) sends a PDF of up to 5 MB to this computer, which turns it into pictures. The phone is done once it says PDF sent; the pages appear here.',
      'With Cast open on several screens, one converts the PDF and all of them get the pages. A computer goes first; an iPad or phone steps in after 5 seconds if no computer does.',
      'Each photo shows its status on the phone: sending, then Sent ✓. Undo on the phone takes it back within 10 seconds.',
      'Leave (on the phone) disconnects it and forgets a remembered phone.',
    ]],
    ['Pen screen: your iPad or phone', [
      'Write on your iPad and see it on this screen. Two ways: join with the QR code, choose My phone or iPad here, then switch from Upload to Annotate at the top of the device. Or open Cast there and sign in with the same account.',
      'The first screen stays the main screen. The other one is a pen screen: it has every slide, and you can turn pages there without changing this screen. Show puts its slide on the main screen.',
      'Strokes, notes and boards appear on both, each as soon as it is finished. Undo takes back what you did on that device.',
      'Hidden notes and hidden marks look faint on the pen screen and stay hidden on the main screen. Tap the dot of a note there to reveal it here.',
      'If the connection drops, keep drawing: it arrives when the device is back online.',
      'Save lessons, class viewing, Blank and the Inbox are on the main screen. Signed in on both? Tap Pen screen at the top to make that one the main screen.',
      'A device you approve as your own can see all slides and hidden notes. Only approve devices you control.',
    ]],
    ['Images from this computer', [
      'Drag image files onto Cast, or paste one with Ctrl/⌘+V (a screenshot works too).',
      at('Add image on the toolbar (or ⋯ More) opens a file picker; you can pick several images or a PDF (up to 50 pages).', '⋯ More → Add image or PDF… opens a file picker; you can pick several images or a PDF (up to 50 pages).'),
      'They are added to the reel as “Laptop” and shown straight away.',
    ]],
    ['Students & Inbox', [
      'Photos from students wait in the Inbox. They never appear on screen by themselves.',
      at('The Inbox button shows a badge with the number waiting.', 'The Inbox button appears when photos are waiting or a student is connected.'),
      'Show now puts a photo on screen. Add to reel keeps it for later. Discard deletes it.',
      `Turn Joining closed (Add device or Devices) to stop new devices from asking to join.`,
      '⋯ More → Devices lists everyone' + ' and lets you remove a device or forget a remembered phone. Remove is for this session only: a remembered phone joins the next one, unless you forget it.',
      '⋯ More → Settings → Hide names on screen shows Student 1, Student 2… instead of names, and Teacher for your phone.',
      '⋯ More → Settings → Sound alerts plays a soft chime when someone asks to join or a photo reaches the Inbox.',
    ]],
    ['Let class watch', [
      '⋯ More → Let class watch' + ' shows a QR code and a 6-digit code. Students see your screen on their own phone, iPad or laptop: no login, no name.',
      `They can also go to ${location.host}/v and type the code.`,
      'They see the page on screen, boards, Compare, rotation and your pen marks (each mark once it is finished) and the laser pointer.',
      'Their screen follows your zoom. If they pinch or scroll they look around the page on their own; Follow teacher takes them back, and so does the next page.',
      'They can always look at the whole page, even when you are zoomed in. To hide something, use Blank or keep it on another page.',
      'Blank hides it for them too. They never see the Inbox, names or other pages, and cannot send anything.',
      'The number watching shows at the top. Tap it to show the code again or to stop. A new code is made each time.',
    ]],
    ['Showing', [
      'The newest photo from your phone appears automatically — unless you are drawing, comparing, in Grid view or blanked.',
      'Blank turns the screen black, and it stays black when new photos arrive.',
      'Zoom: pinch, turn the mouse wheel, or double-click / double-tap. Two-finger scroll or drag (Hand) moves around. If the mouse or trackpad feels wrong, set Settings → Scroll wheel (Advanced mode).',
      'When zoomed, a small map shows where you are — drag its box to move. The ×2 chip goes back to Fit.',
      'View on the toolbar sets the size: Fit, Width, Height or 100%. It stays open until you click elsewhere. On a small screen it also holds Rotate and Maximise.',
      'A presentation clicker changes the slide (Page Up and Page Down). Cast keeps the screen awake during a session.',
      'Maximise (last button, or F) fills the screen and keeps a slim toolbar. Minimise (same place), F or Esc goes back.',
      at('Compare', '⋯ More → Compare') + ': pick two photos to show side by side.',
      at('Grid view', '⋯ More → Grid view') + ' shows everything at once. Click a tile to open it; drag tiles (or thumbnails) to change the order.',
    ]],
    ['Drawing', adv ? [
      'Pen: four colours. Highlighter: yellow, green or pink, drawn under the pen ink.',
      'The wavy line on the pen bar shows how thick the pen is. Tap it for the next size (pen and shapes).',
      KEEP,
      ...TEXT,
      'Shapes: Line, Arrow, Rectangle and Ellipse. Hold Shift for 15° lines, squares and circles.',
      'Laser pointer: a red dot with a short trail. Nothing is saved.',
      'Undo / Redo; the bin clears the item (Undo brings it back). The pen bar can dock to any edge or collapse.',
      'New board adds a blank page. Pick its background in the pen bar; ink colours follow a dark ↔ light switch.',
      'With an Apple Pencil, one finger moves the page while the Pencil draws.',
    ] : [
      'Pen: three colours. Highlighter: yellow, green or pink, drawn under the pen ink.',
      KEEP,
      ...TEXT,
      'Undo takes back the last change. Done closes the pen bar.',
      'New board adds a blank page. Pick its background in the pen bar.',
      'Shapes and the laser pointer are in Advanced mode (their keys work here too).',
      'With an Apple Pencil, one finger moves the page while the Pencil draws.',
    ]],
    ['Finishing', [
      '⋯ More → Save' + ' (or S) offers two things: a lesson or pictures.',
      'Lesson: one file with your slides, drawings, notes and their order. Prepare it at home, then ' + '⋯ More → Open lesson' + ' in class, or drop the file on Cast. Everything stays editable. It also holds your hidden notes, so keep it to yourself.',
      'Pictures: a ZIP of every photo and board, with your drawings, in the reel order. Hidden notes are left out.',
      'Not saved, at the top, means the lesson has changed since you last saved it. Drawings and notes are kept in your browsers, not on the server. Save the lesson on the main screen.',
      at('End session', '⋯ More → End session') + ' deletes all photos on Cast and disconnects the phones. Save first!',
      'Sessions end after 4 hours. 15 minutes before, an amber chip offers Save and +1 hour (up to 12 hours).',
    ]],
  ];
};

export function buildGuide(body, keys, mode = 'simple') {
  body.textContent = '';
  for (const [title, lines] of SECTIONS(mode === 'advanced')) {
    const h = document.createElement('h3'); h.textContent = title;
    const ul = document.createElement('ul');
    for (const l of lines) { const li = document.createElement('li'); li.textContent = l; ul.append(li); }
    body.append(h, ul);
  }
  const h = document.createElement('h3'); h.textContent = 'Keyboard shortcuts';
  const t = document.createElement('table'); t.className = 'keys-table';
  for (const k of keys) {
    const tr = document.createElement('tr'), a = document.createElement('td'), b = document.createElement('td');
    for (const part of k.show.split(' ')) { const kb = document.createElement('kbd'); kb.textContent = part; a.append(kb, ' '); }
    b.textContent = k.what; tr.append(a, b); t.append(tr);
  }
  body.append(h, t);
}
