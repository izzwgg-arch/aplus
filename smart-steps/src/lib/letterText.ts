/**
 * Text out of an insurance authorization letter, server-side only.
 *
 * - A PDF with real text (a letter downloaded from a portal, an email printed
 *   to PDF) is read directly with unpdf.
 * - A scanned PDF, or one whose text is drawn as shapes (some "print to PDF"
 *   output has no text layer at all), is rendered page by page with
 *   @napi-rs/canvas (prebuilt, no system libraries) and read by OCR; a photo
 *   is OCR'd as is. OCR is tesseract.js, using the English model shipped in node_modules
 *   (@tesseract.js-data/eng) — nothing is downloaded and the file never leaves
 *   this server. Nothing is written to disk either.
 *
 * Plain npm packages on purpose: no system tools (poppler, tesseract) are
 * needed on the server. They are in next.config's serverExternalPackages
 * (native module / worker threads must not be bundled).
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { definePDFJSModule, extractText, getDocumentProxy, renderPageAsImage } from "unpdf";
import { createWorker } from "tesseract.js";

// unpdf's own bundled PDF.js uses the global `Iterator` (Node 22+); the
// server runs Node 20. The official legacy build of pdfjs-dist supports it.
// pdfjs-dist is pinned to 5.6.205: 5.7 requires Node 22.13+.
definePDFJSModule(() => import("pdfjs-dist/legacy/build/pdf.mjs"));

export const MAX_LETTER_BYTES = 15 * 1024 * 1024;
/** A scanned letter is OCR'd up to this many pages (approval details are on the first few). */
export const MAX_OCR_PAGES = 6;
/** Fewer letters than this per page means the PDF is a scan. */
const MIN_LETTERS_PER_PAGE = 40;
/** Page render scale for OCR: 3 = 216 dpi, enough for letter-sized print. */
const RENDER_SCALE = 3;

export type LetterKind = "pdf" | "png" | "jpeg";

export type LetterText = {
  text: string;
  method: "text" | "ocr";
  pages: number;
  /** Pages actually OCR'd (0 for a text PDF). */
  ocrPages: number;
};

/** File type from its first bytes — the name and the browser's type are not trusted. */
export function sniffLetterKind(buf: Uint8Array): LetterKind | null {
  if (buf.length < 8) return null;
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return "pdf"; // %PDF
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  return null;
}

function langPath(): string {
  const dir = path.join(process.cwd(), "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int");
  if (!existsSync(path.join(dir, "eng.traineddata.gz"))) {
    throw new Error("The text-recognition model is missing on the server (@tesseract.js-data/eng).");
  }
  return dir;
}

const letters = (s: string) => (s.match(/[A-Za-z]/g) ?? []).length;

/**
 * OCR a list of images one by one. `enough(textSoFar)` lets the caller stop
 * early once the details it needs have been read.
 */
async function ocrImages(images: Uint8Array[], enough?: (text: string) => boolean): Promise<{ text: string; count: number }> {
  const worker = await createWorker("eng", 1, { langPath: langPath(), cacheMethod: "none", gzip: true });
  const parts: string[] = [];
  try {
    for (const img of images) {
      const { data } = await worker.recognize(Buffer.from(img));
      parts.push(data.text);
      if (enough?.(parts.join("\n"))) break;
    }
  } finally {
    await worker.terminate();
  }
  return { text: parts.join("\n"), count: parts.length };
}

/**
 * Reads the letter's text. `enough` (optional) is asked after each OCR'd page
 * whether the text read so far already holds everything needed.
 */
export async function readLetterText(buf: Uint8Array, enough?: (text: string) => boolean): Promise<LetterText> {
  const kind = sniffLetterKind(buf);
  if (!kind) throw new Error("This file is not a PDF, PNG or JPEG.");

  if (kind !== "pdf") {
    const { text } = await ocrImages([buf]);
    return { text, method: "ocr", pages: 1, ocrPages: 1 };
  }

  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const joined = text.join("\n");
  if (letters(joined) >= MIN_LETTERS_PER_PAGE * Math.max(1, Math.min(totalPages, 3))) {
    return { text: joined, method: "text", pages: totalPages, ocrPages: 0 };
  }

  // A scan, or a PDF whose text is drawn as shapes: render each page to a
  // picture and OCR it, stopping as soon as the caller has what it needs.
  const pageTexts: string[] = [];
  let ocrPages = 0;
  for (let p = 1; p <= Math.min(totalPages, MAX_OCR_PAGES); p++) {
    const png = await renderPageAsImage(pdf, p, { canvasImport: () => import("@napi-rs/canvas"), scale: RENDER_SCALE });
    const { text: pageText } = await ocrImages([png]);
    pageTexts.push(pageText);
    ocrPages++;
    if (enough?.(pageTexts.join("\n"))) break;
  }
  if (ocrPages === 0) throw new Error("This PDF has no pages to read.");
  return { text: pageTexts.join("\n"), method: "ocr", pages: totalPages, ocrPages };
}
