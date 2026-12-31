import {
	type HeaderChange,
	setBody,
	setHeader,
	setScript,
} from './http-edit.model.ts';
import { oneLine } from './http.model.ts';

/** Everything a new request may have. */
export interface NewRequest {
	method: string;
	title: string;
	url: string;
	after?: string;
	before?: string;
	body?: string | null;
	headers?: readonly HeaderChange[];
	/** The parameters that are off, as `name=value`. */
	offParams?: readonly string[];
}

const plain = (text: string) => oneLine(text).trim();

/**
 * The text of a request, from its `###`.
 *
 * @param request - the request
 *
 * @returns its text
 */
export const writeRequest = ({
	after = '',
	before = '',
	body = null,
	headers = [],
	method,
	offParams = [],
	title,
	url,
}: NewRequest) => {
	let text = [
		`### ${plain(title)}`.trimEnd(),
		`${method.toUpperCase()} ${plain(url)}`.trimEnd(),
		...offParams.map((param) => `# ?${plain(param)}`),
	].join('\n');

	for (const [at, header] of headers.entries())
		text = setHeader(text, 0, at, header);

	text = setBody(text, 0, body);
	text = setScript(text, 0, 'after', after);

	return setScript(text, 0, 'before', before);
};
