import { fromCurl } from '../../viewers/http/curl.model.ts';
import {
	type Collected,
	collected,
	draftOf,
	type ImportOptions,
	type ImportPlan,
	planOf,
} from './draft.model.ts';
import { isHar, readHar } from './har.model.ts';
import { isHoppscotch, readHoppscotch } from './hoppscotch.model.ts';
import { isInsomnia, readInsomnia } from './insomnia.model.ts';
import { isOpenApi, readOpenApi } from './openapi.model.ts';
import { before } from './plain.model.ts';
import { isPostman, readPostman } from './postman-import.model.ts';
import { type ReadProblem, readText } from './read-text.model.ts';

export type ImportFormat =
	'curl' | 'har' | 'hoppscotch' | 'insomnia' | 'openapi' | 'postman';

/**
 * Why nothing can be made: it is a file of no known program (`unknown`), it has no
 * request (`empty`), or it cannot be read.
 */
export type ImportProblem = ReadProblem | 'empty' | 'unknown';

export type ImportResult =
	{ format: ImportFormat; plan: ImportPlan } | { problem: ImportProblem };

const FORMATS: ReadonlyArray<{
	format: ImportFormat;
	is: (value: unknown) => boolean;
	read: (value: unknown) => Collected | null;
}> = [
	{ format: 'openapi', is: isOpenApi, read: readOpenApi },
	{ format: 'insomnia', is: isInsomnia, read: readInsomnia },
	{ format: 'har', is: isHar, read: readHar },
	{ format: 'postman', is: isPostman, read: readPostman },
	{ format: 'hoppscotch', is: isHoppscotch, read: readHoppscotch },
];

const readCurl = (text: string): Collected | null => {
	const request = fromCurl(text);

	if (!request) return null;

	const read = collected('curl');
	const path = before(
		request.url.replace(/^[a-z]+:\/\//iu, ''),
		'?',
		'#',
	).replace(/^[^/@]*@/u, '');

	read.drafts.push(
		draftOf({
			body: request.body,
			method: request.method,
			title: `${request.method} ${path}`,
			url: request.url,
			headers: request.headers.map(([name, value]) => ({
				isOff: false,
				name,
				value,
			})),
		}),
	);

	return read;
};

/**
 * Reads what another program exports (Postman, OpenAPI, Swagger, Insomnia, Hoppscotch,
 * HAR) or a `curl` command, and says what would be made of it: the files with their
 * text, the environments, the secrets and what is left out. Nothing is written, kept nor
 * fetched. No credential is in any text of the plan: only in `value` of its secret, to be
 * handed to the store of the system.
 *
 * @param text - what was read or pasted
 * @param options - how it is made
 *
 * @returns the plan, or what is wrong with the file
 */
export const readImport = async (
	text: string,
	options: ImportOptions = {},
): Promise<ImportResult> => {
	const curl = text.length < 1_000_000 ? readCurl(text) : null;

	if (curl) return { format: 'curl', plan: planOf(curl, options) };

	const result = await readText(text);

	if ('problem' in result) return result;

	const kind = FORMATS.find(({ is }) => is(result.value));
	const read = kind?.read(result.value);

	if (!kind || !read) return { problem: 'unknown' };
	if (read.drafts.length === 0) return { problem: 'empty' };

	return { format: kind.format, plan: planOf(read, options) };
};
