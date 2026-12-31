import { toast } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { nameOf, parentOf } from '../../files/files.model.ts';
import { loadApiFileAtom } from '../client/api-files.store.ts';
import { useSaveText } from '../save-text.hook.ts';
import { type Exported } from './merge.model.ts';

/** What a collection may be written as. */
export const EXPORTS = ['postman', 'openapi', 'http'] as const;

export type ExportFormat = (typeof EXPORTS)[number];

/** The files of a collection, by their path from its folder. */
export type ExportedFiles = ReadonlyArray<{ name: string; path: string }>;

/**
 * Writes files of requests as one of another program. The secrets go by their names, and
 * what the other program has no place for is told.
 *
 * @returns what exports some files
 */
export const useExport = () => {
	const texts = useAppTexts().api.export;
	const load = useSetAtom(loadApiFileAtom);
	const saveText = useSaveText();

	return async (
		title: string,
		files: ExportedFiles,
		format: ExportFormat,
	) => {
		const sources = await Promise.all(
			files.map(async ({ name, path }) => ({
				name,
				text: (await load(path)).text,
			})),
		);
		const plain = nameOf(title).replace(/\.http$/u, '');
		const write: Record<ExportFormat, () => Promise<Exported>> = {
			http: async () =>
				(await import('./merge.model.ts')).toHttpFile(sources),
			openapi: async () =>
				(await import('./openapi-export.model.ts')).toOpenApi(
					plain,
					sources,
					{ yaml: true },
				),
			postman: async () =>
				(await import('./postman-export.model.ts')).toPostman(
					plain,
					sources,
				),
		};
		const made = await write[format]();
		const isSaved = await saveText({
			folder: parentOf(files[0]?.path ?? ''),
			text: made.text,
			title: texts.title(texts.formats[format]),
			name: {
				http: `${plain}-export.http`,
				openapi: `${plain}.openapi.yaml`,
				postman: `${plain}.postman_collection.json`,
			}[format],
		});

		if (!isSaved || made.lost.length === 0) return;

		// each thing once, however many requests it is about
		const reasons = [...new Set(made.lost.map(({ reason }) => reason))];

		toast(
			texts.lost(
				reasons.map((reason) => texts.reasons[reason]).join(', '),
			),
			{ tone: 'warning' },
		);
	};
};
