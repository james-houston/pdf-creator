import { db } from './db.js';
import { makeThumbnail } from './imaging.js';
import { openEditor } from './editor.js';
import { generatePdf } from './pdf.js';

const $ = (id) => document.getElementById(id);

const el = {
  headerBtn: $('header-btn'),
  generateBtn: $('generate-btn'),
  reorderDone: $('reorder-done'),
  headerSection: $('header-section'),
  headerPreview: $('header-preview'),
  headerChange: $('header-change'),
  headerRemove: $('header-remove'),
  emptyState: $('empty-state'),
  uploadBtn: $('upload-btn'),
  list: $('image-list'),
  listFooter: $('list-footer'),
  addMoreBtn: $('add-more-btn'),
  startOverBtn: $('start-over-btn'),
  imagesInput: $('images-input'),
  headerInput: $('header-input'),
  cardTemplate: $('card-template'),
  captionDialog: $('caption-dialog'),
  captionTitle: $('caption-title'),
  captionInput: $('caption-input'),
  confirmDialog: $('confirm-dialog'),
  confirmMessage: $('confirm-message'),
  confirmOk: $('confirm-ok'),
  resultDialog: $('result-dialog'),
  resultShare: $('result-share'),
  resultDownload: $('result-download'),
  busy: $('busy'),
  busyText: $('busy-text'),
  toast: $('toast'),
};

// ---- State ----------------------------------------------------------------
// item: { id, blob, name, caption, crop, rotation, thumbUrl }
const state = {
  items: [],
  header: null, // { blob, thumbUrl }
  reordering: false,
};

const cards = new Map(); // item id -> <li>

const newId = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// ---- Persistence ----------------------------------------------------------
let warnedSaveFailure = false;
function saveFailed(err) {
  console.error(err);
  if (warnedSaveFailure) return;
  warnedSaveFailure = true;
  toast("Couldn't save to this device. Keep this tab open until your PDF is done.", 6000);
}

const persistItem = (item) =>
  db
    .putItem({
      id: item.id,
      blob: item.blob,
      name: item.name,
      caption: item.caption,
      crop: item.crop,
      rotation: item.rotation,
    })
    .catch(saveFailed);

const persistOrder = () => db.setMeta('order', state.items.map((i) => i.id)).catch(saveFailed);

let askedPersist = false;
function requestPersistentStorage() {
  if (askedPersist) return;
  askedPersist = true;
  navigator.storage?.persist?.().catch(() => {});
}

// ---- UI helpers -----------------------------------------------------------
let toastTimer = null;
function toast(message, ms = 3500) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), ms);
}

function setBusy(text) {
  if (text) {
    el.busyText.textContent = text;
    el.busy.hidden = false;
  } else {
    el.busy.hidden = true;
  }
}

function confirmAction(message, okLabel = 'OK') {
  return new Promise((resolve) => {
    el.confirmMessage.textContent = message;
    el.confirmOk.textContent = okLabel;
    el.confirmDialog.returnValue = '';
    el.confirmDialog.addEventListener('close', () => resolve(el.confirmDialog.returnValue === 'ok'), { once: true });
    el.confirmDialog.showModal();
  });
}

function pickFiles(input) {
  input.value = '';
  input.click();
}

// ---- Rendering ------------------------------------------------------------
function render() {
  const hasItems = state.items.length > 0;
  el.emptyState.hidden = hasItems;
  el.listFooter.hidden = !hasItems;
  el.generateBtn.disabled = !hasItems;

  if (!hasItems && state.reordering) state.reordering = false;
  document.body.classList.toggle('reordering', state.reordering);

  el.headerBtn.textContent = state.header ? 'Change header' : 'Add header';
  el.headerSection.hidden = !state.header;
  if (state.header) el.headerPreview.src = state.header.thumbUrl;

  // Keyed reconciliation so existing <img>s are not reloaded.
  const ids = new Set(state.items.map((i) => i.id));
  for (const [id, li] of cards) {
    if (!ids.has(id)) {
      li.remove();
      cards.delete(id);
    }
  }
  state.items.forEach((item, index) => {
    let li = cards.get(item.id);
    if (!li) {
      li = el.cardTemplate.content.firstElementChild.cloneNode(true);
      li.dataset.id = item.id;
      cards.set(item.id, li);
    }
    updateCard(li, item, index);
    if (el.list.children[index] !== li) el.list.insertBefore(li, el.list.children[index] || null);
  });
}

function updateCard(li, item, index) {
  const img = li.querySelector('img');
  if (item.thumbUrl && img.getAttribute('src') !== item.thumbUrl) img.src = item.thumbUrl;
  img.alt = item.caption || `Photo ${index + 1}`;
  li.classList.toggle('loading', !item.thumbUrl);

  const cap = li.querySelector('.card-caption');
  cap.textContent = item.caption;
  cap.hidden = !item.caption;

  li.querySelector('[data-action="caption"]').textContent = item.caption ? 'Edit caption' : 'Add caption';
  li.querySelector('.card-pos').textContent = index + 1;
  li.querySelector('[data-action="up"]').disabled = index === 0;
  li.querySelector('[data-action="down"]').disabled = index === state.items.length - 1;
}

// ---- Adding photos --------------------------------------------------------
async function addFiles(files) {
  if (!files.length) return;
  requestPersistentStorage();
  const failed = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    setBusy(files.length > 1 ? `Adding photos ${i + 1} of ${files.length}` : 'Adding photo');
    try {
      const thumbUrl = await makeThumbnail(file, null, 0);
      const item = { id: newId(), blob: file, name: file.name, caption: '', crop: null, rotation: 0, thumbUrl };
      state.items.push(item);
      render();
      await persistItem(item);
    } catch (err) {
      console.error(err);
      failed.push(file.name || 'unnamed file');
    }
  }
  await persistOrder();
  setBusy(null);
  if (failed.length) {
    toast(`Couldn't read ${failed.length === 1 ? failed[0] : `${failed.length} files`}. Try a JPEG or PNG.`, 6000);
  }
}

el.uploadBtn.addEventListener('click', () => pickFiles(el.imagesInput));
el.addMoreBtn.addEventListener('click', () => pickFiles(el.imagesInput));
el.imagesInput.addEventListener('change', () => addFiles(Array.from(el.imagesInput.files)));

// ---- Header ---------------------------------------------------------------
async function setHeader(file) {
  setBusy('Adding header');
  try {
    const thumbUrl = await makeThumbnail(file, null, 0, 1600);
    if (state.header) URL.revokeObjectURL(state.header.thumbUrl);
    state.header = { blob: file, thumbUrl };
    render();
    requestPersistentStorage();
    await db.setMeta('header', file).catch(saveFailed);
  } catch (err) {
    console.error(err);
    toast(`Couldn't read ${file.name || 'that file'}. Try a JPEG or PNG.`, 6000);
  } finally {
    setBusy(null);
  }
}

el.headerBtn.addEventListener('click', () => pickFiles(el.headerInput));
el.headerChange.addEventListener('click', () => pickFiles(el.headerInput));
el.headerInput.addEventListener('change', () => {
  const file = el.headerInput.files[0];
  if (file) setHeader(file);
});
el.headerRemove.addEventListener('click', async () => {
  if (!(await confirmAction('Remove the header from every page?', 'Remove'))) return;
  URL.revokeObjectURL(state.header.thumbUrl);
  state.header = null;
  render();
  db.deleteMeta('header').catch(saveFailed);
});

// ---- Card actions ---------------------------------------------------------
el.list.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const li = btn.closest('li');
  const item = state.items.find((i) => i.id === li.dataset.id);
  if (!item) return;
  switch (btn.dataset.action) {
    case 'caption':
      openCaption(item);
      break;
    case 'order':
      startReorder(li);
      break;
    case 'edit':
      editPhoto(item);
      break;
    case 'up':
      move(item, -1, btn);
      break;
    case 'down':
      move(item, 1, btn);
      break;
  }
});

// Captions
let captionItem = null;
function openCaption(item) {
  captionItem = item;
  el.captionTitle.textContent = item.caption ? 'Edit caption' : 'Add caption';
  el.captionInput.value = item.caption;
  el.captionDialog.returnValue = '';
  el.captionDialog.showModal();
  el.captionInput.focus();
}

// Handle the choice on submit (synchronous) rather than on the dialog's
// close event, which fires later and could race a quick reopen.
el.captionDialog.querySelector('form').addEventListener('submit', (e) => {
  const item = captionItem;
  captionItem = null;
  if (!item || !e.submitter || e.submitter.value !== 'save') return;
  item.caption = el.captionInput.value.trim();
  render();
  persistItem(item);
});
el.captionDialog.addEventListener('cancel', () => (captionItem = null));

// Reordering
function startReorder(li) {
  state.reordering = true;
  render();
  // The cards shrink in reorder mode; keep the tapped one on screen.
  requestAnimationFrame(() => li.scrollIntoView({ block: 'center' }));
}

el.reorderDone.addEventListener('click', () => {
  state.reordering = false;
  render();
});

function move(item, delta, btn) {
  const from = state.items.indexOf(item);
  const to = from + delta;
  if (to < 0 || to >= state.items.length) return;
  state.items.splice(from, 1);
  state.items.splice(to, 0, item);
  render();
  persistOrder();
  const li = cards.get(item.id);
  li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  // Keep keyboard focus on the moved card.
  const target = btn.disabled ? li.querySelector(`[data-action="${delta < 0 ? 'down' : 'up'}"]`) : btn;
  target.focus({ preventScroll: true });
}

// Editing
async function editPhoto(item) {
  try {
    await openEditor(item, {
      onDone: async ({ crop, rotation }) => {
        item.crop = crop;
        item.rotation = rotation;
        persistItem(item);
        const old = item.thumbUrl;
        try {
          item.thumbUrl = await makeThumbnail(item.blob, crop, rotation);
          if (old) URL.revokeObjectURL(old);
        } catch (err) {
          console.error(err);
        }
        render();
      },
      onRemove: async (closeEditor) => {
        if (!(await confirmAction('Remove this photo?', 'Remove'))) return;
        closeEditor();
        removeItem(item);
      },
    });
  } catch (err) {
    console.error(err);
    toast("Couldn't open this photo.");
  }
}

function removeItem(item) {
  const index = state.items.indexOf(item);
  if (index === -1) return;
  state.items.splice(index, 1);
  if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  render();
  db.deleteItem(item.id).catch(saveFailed);
  persistOrder();
}

// ---- Start over -----------------------------------------------------------
el.startOverBtn.addEventListener('click', async () => {
  if (!(await confirmAction('Remove all photos, captions and the header?', 'Start over'))) return;
  for (const item of state.items) if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  if (state.header) URL.revokeObjectURL(state.header.thumbUrl);
  state.items = [];
  state.header = null;
  state.reordering = false;
  render();
  db.clear().catch(saveFailed);
  window.scrollTo({ top: 0 });
});

// ---- Generate -------------------------------------------------------------
let pdfFile = null;
let pdfUrl = null;

function pdfFileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `photos-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.pdf`;
}

el.generateBtn.addEventListener('click', async () => {
  if (!state.items.length) return;
  if (!window.jspdf) {
    toast('The PDF library has not loaded yet. Try again in a moment.');
    return;
  }
  setBusy('Generating PDF');
  try {
    const blob = await generatePdf(
      { items: state.items, header: state.header && state.header.blob },
      (done, total) => setBusy(`Generating PDF: photo ${done} of ${total}`)
    );
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    const name = pdfFileName();
    pdfFile = new File([blob], name, { type: 'application/pdf' });
    pdfUrl = URL.createObjectURL(pdfFile);
    el.resultDownload.href = pdfUrl;
    el.resultDownload.download = name;

    // On phones, the native share sheet is the best way to save or send a
    // file. It must be opened from a fresh tap, hence the separate button.
    const canShare =
      window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [pdfFile] });
    el.resultShare.hidden = !canShare;
    el.resultDownload.classList.toggle('btn-primary', !canShare);
    el.resultDownload.classList.toggle('btn-secondary', !!canShare);
    setBusy(null);
    el.resultDialog.showModal();
  } catch (err) {
    console.error(err);
    setBusy(null);
    toast('Something went wrong while making the PDF. Please try again.', 6000);
  }
});

el.resultShare.addEventListener('click', async () => {
  try {
    await navigator.share({ files: [pdfFile], title: pdfFile.name });
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.error(err);
      toast('Sharing is not available. Use Download PDF instead.');
    }
  }
});

// ---- Startup --------------------------------------------------------------
async function restore() {
  let stored;
  let order;
  let header;
  try {
    [stored, order, header] = await Promise.all([db.getAllItems(), db.getMeta('order'), db.getMeta('header')]);
  } catch (err) {
    console.error(err);
    render();
    return;
  }

  const byId = new Map(stored.map((s) => [s.id, s]));
  const ordered = [];
  for (const id of order || []) {
    if (byId.has(id)) {
      ordered.push(byId.get(id));
      byId.delete(id);
    }
  }
  ordered.push(...byId.values()); // anything missing from the saved order goes last

  state.items = ordered.map((s) => ({
    id: s.id,
    blob: s.blob,
    name: s.name,
    caption: s.caption || '',
    crop: s.crop || null,
    rotation: s.rotation || 0,
    thumbUrl: null,
  }));

  if (header) {
    try {
      state.header = { blob: header, thumbUrl: await makeThumbnail(header, null, 0, 1600) };
    } catch (err) {
      console.error(err);
    }
  }
  render();

  // Build thumbnails one at a time to keep memory low on phones.
  for (const item of state.items) {
    try {
      item.thumbUrl = await makeThumbnail(item.blob, item.crop, item.rotation);
    } catch (err) {
      console.error(err);
    }
    if (state.items.includes(item)) render();
  }
}

restore();
