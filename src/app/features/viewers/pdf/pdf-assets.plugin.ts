import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { type Plugin } from 'vite';

/** What reads the pictures of scanned documents where WebAssembly cannot be built. */
const FILES = ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js'];

const place = join(
	dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')),
	'wasm',
);

/**
 * Puts beside the app, at `/pdf/`, the two files the reader of PDFs asks for by name
 * when a document has pictures of a scanner.
 *
 * @returns the plugin
 */
export const pdfAssets = (): Plugin => ({
	name: 'vektora:pdf-assets',
	async generateBundle() {
		for (const name of FILES)
			this.emitFile({
				fileName: `pdf/${name}`,
				source: await readFile(join(place, name)),
				type: 'asset',
			});
	},
	configureServer: ({ middlewares }) => {
		middlewares.use('/pdf/', (request, response, next) => {
			const name = FILES.find((file) =>
				request.url?.split('?')[0].endsWith(file),
			);

			if (!name) return next();

			void readFile(join(place, name)).then((held) =>
				response.setHeader('content-type', 'text/javascript').end(held),
			);
		});
	},
});
