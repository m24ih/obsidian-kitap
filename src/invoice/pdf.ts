import { loadPdfJs } from 'obsidian';
import { parseInvoicePages } from './parser';

type PdfTextItem = { str: string; transform: number[]; width: number; height: number };
type PdfLoadingTask = {
  promise: Promise<{
    numPages: number;
    getPage(page: number): Promise<{
      getTextContent(): Promise<{ items: (PdfTextItem | { type: string })[] }>;
    }>;
  }>;
  destroy(): Promise<void>;
};
type PdfJs = {
  getDocument(options: {
    data: Uint8Array;
    verbosity: number;
    isEvalSupported: boolean;
    useWorkerFetch: boolean;
  }): PdfLoadingTask;
};

type PdfErrorCode = 'invalid' | 'password' | 'scanned' | 'no-books' | 'unavailable';

export class InvoicePdfError extends Error {
  constructor(readonly code: PdfErrorCode) {
    super(code);
  }
}

function readPageLines(items: PdfTextItem[]): string {
  const rows: { y: number; items: PdfTextItem[] }[] = [];
  const ordered = items.filter((item) => item.str.trim()).sort((a, b) => b.transform[5] - a.transform[5]);
  for (const item of ordered) {
    const y = item.transform[5];
    const row = rows[rows.length - 1];
    if (row && row.y - y <= 2) row.items.push(item);
    else rows.push({ y, items: [item] });
  }

  return rows.map((row) => {
    const cells = row.items.sort((a, b) => a.transform[4] - b.transform[4]);
    let line = cells[0].str;
    for (let i = 1; i < cells.length; i++) {
      const previous = cells[i - 1];
      const cell = cells[i];
      const gap = cell.transform[4] - (previous.transform[4] + previous.width);
      const height = Math.max(1, cell.height, previous.height);
      const separator = gap >= height * 0.8 ? '\t' : gap >= height * 0.12 ? ' ' : '';
      line += separator + cell.str;
    }
    return line;
  }).join('\n');
}

export async function readInvoicePdf(file: File, signal: AbortSignal): Promise<ReturnType<typeof parseInvoicePages>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const header = new TextDecoder().decode(bytes.subarray(0, 1024));
  if (!/%PDF-\d\.\d/.test(header)) throw new InvoicePdfError('invalid');

  let pdfJs: PdfJs;
  try {
    pdfJs = await loadPdfJs() as PdfJs;
    if (typeof pdfJs?.getDocument !== 'function') throw new Error();
  } catch {
    throw new InvoicePdfError('unavailable');
  }
  signal.throwIfAborted();

  let task: PdfLoadingTask | undefined;
  let cleanup: Promise<void> | undefined;
  const destroy = (): void => {
    if (task) cleanup ??= task.destroy().catch(() => undefined);
  };
  const pages: string[] = [];
  try {
    task = pdfJs.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false, useWorkerFetch: false });
    signal.addEventListener('abort', destroy, { once: true });
    const document = await task.promise;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      signal.throwIfAborted();
      const page = await document.getPage(pageNumber);
      const { items } = await page.getTextContent();
      pages.push(readPageLines(items.filter((item): item is PdfTextItem => 'str' in item)));
    }
  } catch (error) {
    signal.throwIfAborted();
    const password = error instanceof Error && error.name === 'PasswordException';
    throw new InvoicePdfError(password ? 'password' : 'invalid');
  } finally {
    signal.removeEventListener('abort', destroy);
    destroy();
    await cleanup;
  }

  signal.throwIfAborted();
  if (!pages.some((page) => /[\p{L}\p{N}]/u.test(page))) throw new InvoicePdfError('scanned');
  const invoice = parseInvoicePages(pages);
  if (!invoice.books.length) throw new InvoicePdfError('no-books');
  return invoice;
}
