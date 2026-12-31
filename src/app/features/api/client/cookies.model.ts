import { type HttpResponse } from '../../../ipc/ipc.model.ts';

/** A cookie an answer sets. */
export interface SetCookie {
	name: string;
	value: string;
	/** `HttpOnly`, `Secure`, `SameSite=…`: what the browser would do with it. */
	flags: string[];
	/** When it ends, as it was written; nothing for one of the session. */
	expires?: string;
	path?: string;
}

/**
 * The cookies an answer sets.
 *
 * @param response - the answer
 *
 * @returns them, in order
 */
export const cookiesOf = ({
	headers,
}: Pick<HttpResponse, 'headers'>): SetCookie[] =>
	headers.flatMap(([header, text]) => {
		if (header.toLowerCase() !== 'set-cookie') return [];

		const [first = '', ...rest] = text
			.split(';')
			.map((part) => part.trim());
		const cut = first.indexOf('=');

		if (cut < 1) return [];

		const cookie: SetCookie = {
			flags: [],
			name: first.slice(0, cut),
			value: first.slice(cut + 1),
		};

		for (const part of rest) {
			const at = part.indexOf('=');
			const name = (at === -1 ? part : part.slice(0, at)).toLowerCase();
			const value = at === -1 ? '' : part.slice(at + 1);

			if (name === 'path') cookie.path = value;
			else if (name === 'expires') cookie.expires ??= value;
			// it goes over the date
			else if (name === 'max-age') cookie.expires = `${value} s`;
			else if (part !== '') cookie.flags.push(part);
		}

		return [cookie];
	});
