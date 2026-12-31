import { type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export type PdfDocument = PDFDocumentProxy;
export type PdfPageProxy = PDFPageProxy;

/** Points are 72 to an inch, and the pixels of a page 96: a page at its own size. */
export const OWN_SIZE = 96 / 72;

/** The largest picture a page may hold, in points of any side: a hostile one has no end. */
const LARGEST_IMAGE = 100_000_000;

/** What reads the documents, brought when the first one is opened. */
export const loadPdf = async () => {
	const library = await import('pdfjs-dist');

	library.GlobalWorkerOptions.workerSrc = workerUrl;

	return library;
};

/** The bytes a `data:` address carries in base64. */
const bytesOf = (address: string) => {
	const text = atob(address.slice(address.indexOf(',') + 1));
	const bytes = new Uint8Array(text.length);

	for (let index = 0; index < text.length; index++)
		bytes[index] = text.charCodeAt(index);

	return bytes;
};

/**
 * Opens a document. Nothing in it runs, and it asks for nothing: its scripts are never
 * given to anyone, and what a page needs comes with the app.
 *
 * @param address - the file, as a `data:` address
 * @param onPassword - asked when it is protected: with what answers it, and whether what
 * was answered before was wrong
 *
 * @returns the task that opens it: its promise, and what lets it go
 */
export const openPdf = async (
	address: string,
	onPassword: (answer: (password: string) => void, isWrong: boolean) => void,
) => {
	const { getDocument, PasswordResponses } = await loadPdf();
	const task = getDocument({
		data: bytesOf(address),
		enableXfa: false,
		maxImageSize: LARGEST_IMAGE,
		// the rules of the app do not let WebAssembly be built: the same, in JavaScript
		useWasm: false,
		verbosity: 0,
		wasmUrl: new URL('/pdf/', location.href).href,
	});

	task.onPassword = (answer: (password: string) => void, reason: number) =>
		onPassword(answer, reason === PasswordResponses.INCORRECT_PASSWORD);

	return task;
};
