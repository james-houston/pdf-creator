// Full-screen photo editor: crop box with corner handles, rotate, reset.
// Works on a draft; nothing changes until the user taps Done.
import {
  loadImage,
  renderToCanvas,
  releaseCanvas,
  rotateCropClockwise,
  isFullCrop,
  normalizeRotation,
  FULL_CROP,
} from './imaging.js';

const PREVIEW_MAX = 2000; // preview resolution; the original is untouched
const MIN_CROP_PX = 48; // smallest crop box on screen, in CSS pixels

const el = {
  root: document.getElementById('editor'),
  stage: document.getElementById('editor-stage'),
  frame: document.getElementById('editor-frame'),
  box: document.getElementById('crop-box'),
  done: document.getElementById('editor-done'),
  cancel: document.getElementById('editor-cancel'),
  rotate: document.getElementById('editor-rotate'),
  reset: document.getElementById('editor-reset'),
  remove: document.getElementById('editor-remove'),
};

let session = null; // { item, img, release, canvas, crop, rotation, onDone, onRemove }

function renderPreview() {
  if (session.canvas) {
    session.canvas.remove();
    releaseCanvas(session.canvas);
  }
  const canvas = renderToCanvas(session.img, null, session.rotation, PREVIEW_MAX, PREVIEW_MAX);
  canvas.className = 'editor-canvas';
  el.frame.prepend(canvas);
  session.canvas = canvas;
  layout();
}

// Size the frame to the largest box with the image's aspect that fits the stage.
function layout() {
  if (!session || !session.canvas) return;
  const pad = 24;
  const sw = el.stage.clientWidth - pad * 2;
  const sh = el.stage.clientHeight - pad * 2;
  const aspect = session.canvas.width / session.canvas.height;
  let w = sw;
  let h = w / aspect;
  if (h > sh) {
    h = sh;
    w = h * aspect;
  }
  el.frame.style.width = `${Math.max(1, Math.floor(w))}px`;
  el.frame.style.height = `${Math.max(1, Math.floor(h))}px`;
  drawBox();
}

function drawBox() {
  const c = session.crop;
  el.box.style.left = `${c.x * 100}%`;
  el.box.style.top = `${c.y * 100}%`;
  el.box.style.width = `${c.w * 100}%`;
  el.box.style.height = `${c.h * 100}%`;
  el.reset.disabled = isFullCrop(c);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Pointer handling: drag inside the box to move it, drag a corner to resize.
let drag = null;

el.box.addEventListener('pointerdown', (e) => {
  if (!session || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const handle = e.target.dataset.handle || 'move';
  const rect = el.frame.getBoundingClientRect();
  drag = {
    id: e.pointerId,
    handle,
    startX: e.clientX,
    startY: e.clientY,
    start: { ...session.crop },
    fw: rect.width,
    fh: rect.height,
  };
  el.box.setPointerCapture(e.pointerId);
  e.preventDefault();
});

el.box.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = (e.clientX - drag.startX) / drag.fw;
  const dy = (e.clientY - drag.startY) / drag.fh;
  const s = drag.start;
  const minW = Math.min(1, MIN_CROP_PX / drag.fw);
  const minH = Math.min(1, MIN_CROP_PX / drag.fh);
  let { x, y, w, h } = s;

  if (drag.handle === 'move') {
    x = clamp(s.x + dx, 0, 1 - s.w);
    y = clamp(s.y + dy, 0, 1 - s.h);
  } else {
    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;
    if (drag.handle.includes('w')) left = clamp(s.x + dx, 0, right - minW);
    if (drag.handle.includes('e')) right = clamp(s.x + s.w + dx, left + minW, 1);
    if (drag.handle.includes('n')) top = clamp(s.y + dy, 0, bottom - minH);
    if (drag.handle.includes('s')) bottom = clamp(s.y + s.h + dy, top + minH, 1);
    x = left;
    y = top;
    w = right - left;
    h = bottom - top;
  }
  session.crop = { x, y, w, h };
  drawBox();
});

const endDrag = (e) => {
  if (drag && e.pointerId === drag.id) drag = null;
};
el.box.addEventListener('pointerup', endDrag);
el.box.addEventListener('pointercancel', endDrag);

el.rotate.addEventListener('click', () => {
  session.rotation = normalizeRotation(session.rotation + 90);
  session.crop = rotateCropClockwise(session.crop);
  renderPreview();
});

el.reset.addEventListener('click', () => {
  session.crop = { ...FULL_CROP };
  drawBox();
});

el.done.addEventListener('click', () => {
  const { crop, rotation, onDone } = session;
  close();
  onDone({ crop: isFullCrop(crop) ? null : crop, rotation });
});

el.cancel.addEventListener('click', () => close());

el.remove.addEventListener('click', () => {
  const { onRemove } = session;
  onRemove(() => close());
});

window.addEventListener('resize', layout);

// The Android back button (and browser back) closes the editor without saving.
window.addEventListener('popstate', () => {
  if (session) teardown();
});

function close() {
  if (!session) return;
  teardown();
  if (history.state && history.state.editor) history.back();
}

function teardown() {
  if (session.canvas) {
    session.canvas.remove();
    releaseCanvas(session.canvas);
  }
  session.release();
  session = null;
  drag = null;
  el.root.hidden = true;
  document.body.classList.remove('editor-open');
}

export function isEditorOpen() {
  return session !== null;
}

// onDone({crop, rotation}) is called when the user taps Done.
// onRemove(closeEditor) is called when the user taps Remove photo.
export async function openEditor(item, { onDone, onRemove }) {
  const { img, release } = await loadImage(item.blob);
  session = {
    item,
    img,
    release,
    canvas: null,
    crop: { ...(item.crop || FULL_CROP) },
    rotation: item.rotation || 0,
    onDone,
    onRemove,
  };
  el.root.hidden = false;
  document.body.classList.add('editor-open');
  history.pushState({ editor: true }, '');
  renderPreview();
}
