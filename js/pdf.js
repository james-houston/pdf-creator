// Builds the PDF. Layout units are PDF points (72 per inch).
import { loadImage, renderToCanvas, canvasToBlob, releaseCanvas, croppedSize } from './imaging.js';

export const LAYOUT = {
  pageWidth: 612, // US Letter, portrait
  pageHeight: 792,
  headerMargin: 18, // header sits 0.25in from the top and sides ("roughly edge to edge")
  headerMaxHeight: 90, // 1.25in
  headerGap: 18, // space between header and first photo
  margin: 36, // 0.5in side and bottom margins (and top margin when there is no header)
  itemGap: 18, // space between one photo block and the next
  captionGap: 6, // space between a photo and its caption
  captionReserveLines: 3, // caption room reserved when sizing photos (2 per page)
  font: 'times',
  fontSize: 12,
  lineHeight: 12 * 1.2,
  imageDpi: 200, // resolution photos are resampled to at their printed size
  headerDpi: 300,
  jpegQuality: 0.85,
};

// Decode once, size the image to fit maxW x maxH points, and return the
// placed size plus JPEG bytes resampled to the given DPI.
async function prepareImage(blob, crop, rotation, maxW, maxH, dpi, quality) {
  const { img, release } = await loadImage(blob);
  try {
    const size = croppedSize(img, crop, rotation);
    const box = fit(size.w, size.h, maxW, maxH);
    const canvas = renderToCanvas(img, crop, rotation, (box.w / 72) * dpi, (box.h / 72) * dpi);
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', quality);
    releaseCanvas(canvas);
    return { box, data: new Uint8Array(await jpeg.arrayBuffer()) };
  } finally {
    release();
  }
}

function fit(w, h, maxW, maxH) {
  const s = Math.min(maxW / w, maxH / h);
  return { w: w * s, h: h * s };
}

// items: [{ blob, crop, rotation, caption }], header: Blob | null
// onProgress(done, total) is called as each photo is processed.
export async function generatePdf({ items, header }, onProgress = () => {}) {
  const L = LAYOUT;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait', compress: true });
  doc.setFont(L.font, 'normal');
  doc.setFontSize(L.fontSize);

  const contentW = L.pageWidth - 2 * L.margin;
  const bottomY = L.pageHeight - L.margin;

  // Header: scale to fit the max box (whichever of width/height it hits first).
  let headerBox = null;
  let headerData = null;
  if (header) {
    const maxW = L.pageWidth - 2 * L.headerMargin;
    const { box, data } = await prepareImage(header, null, 0, maxW, L.headerMaxHeight, L.headerDpi, 0.92);
    headerBox = { x: (L.pageWidth - box.w) / 2, y: L.headerMargin, w: box.w, h: box.h };
    headerData = data;
  }
  const topY = headerBox ? headerBox.y + headerBox.h + L.headerGap : L.margin;

  const drawHeader = () => {
    if (!headerBox) return;
    // The alias makes jsPDF embed the header image once and reuse it on every page.
    doc.addImage(headerData, 'JPEG', headerBox.x, headerBox.y, headerBox.w, headerBox.h, 'page-header', 'NONE');
  };

  // Size photos so two photo+caption blocks fit on a page.
  const slotH = (bottomY - topY - L.itemGap) / 2;
  const maxImgH = slotH - (L.captionGap + L.captionReserveLines * L.lineHeight);

  drawHeader();
  let y = topY;
  const newPage = () => {
    doc.addPage('letter', 'portrait');
    drawHeader();
    y = topY;
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const { box, data } = await prepareImage(
      item.blob, item.crop, item.rotation, contentW, maxImgH, L.imageDpi, L.jpegQuality
    );
    const caption = (item.caption || '').trim();
    const lines = caption ? doc.splitTextToSize(caption, contentW) : [];
    const captionH = lines.length ? L.captionGap + lines.length * L.lineHeight : 0;

    if (y > topY && y + box.h + captionH > bottomY) newPage();

    doc.addImage(data, 'JPEG', L.margin + (contentW - box.w) / 2, y, box.w, box.h, undefined, 'NONE');
    y += box.h;

    if (lines.length) {
      y += L.captionGap;
      for (const line of lines) {
        // Very long captions continue on the next page.
        if (y + L.lineHeight > bottomY) newPage();
        doc.text(line, L.pageWidth / 2, y, { align: 'center', baseline: 'top' });
        y += L.lineHeight;
      }
    }
    y += L.itemGap;
    onProgress(i + 1, items.length);
  }

  return doc.output('blob');
}
