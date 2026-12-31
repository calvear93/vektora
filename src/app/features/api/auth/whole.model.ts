import {
	setAuth,
	setHeader,
	setWithout,
} from '../../viewers/http/http-edit.model.ts';
import {
	type HttpAuth,
	type HttpEntry,
	type HttpFile,
	parseHttpFile,
	wholeAuth,
	wholeHeaders,
} from '../../viewers/http/http.model.ts';

/** A request as it is sent, with what its file gives it. */
export interface WholeRequest {
	/** Who it says it is, when no header says it: it is worked out as it is sent. */
	auth: HttpAuth | null;
	/** The request, with every header it goes with as its own. */
	entry: HttpEntry;
}

/** The header that says the same as an auth does; nothing for one that is worked out. */
const headerOfAuth = (auth: HttpAuth) => {
	if (auth.kind === 'bearer') return `Bearer ${auth.token}`;

	return auth.kind === 'basic'
		? `Basic ${auth.user} ${auth.password}`.trimEnd()
		: undefined;
};

/**
 * A request as it is sent: with the headers and the credentials of its file, and with
 * those that are a header written as one. What is written for other programs comes from
 * it, for nothing the file says to be missing.
 *
 * @param file - the file it is in
 * @param entry - the request
 *
 * @returns the request, and who it says it is when no header can say it
 */
export const wholeRequest = (
	file: HttpFile,
	entry: HttpEntry,
): WholeRequest => {
	const inherited = wholeHeaders(file, entry)
		.filter(({ isCommon }) => isCommon)
		.map(({ name, value }) => ({ isOff: false, line: -1, name, value }));
	const auth = wholeAuth(file, entry)?.auth ?? null;
	const said = auth && headerOfAuth(auth);

	return {
		auth: said || auth?.kind === 'none' ? null : auth,
		entry: {
			...entry,
			auth: undefined,
			headers: [
				...inherited,
				...entry.headers,
				...(said
					? [
							{
								isOff: false,
								line: -1,
								name: 'Authorization',
								value: said,
							},
						]
					: []),
			],
			without: undefined,
		},
	};
};

/**
 * Writes in a request what its file gives it, for it to go elsewhere without the file.
 *
 * @param own - the text of the request alone
 * @param file - the file it was in
 * @param entry - the request, as it was read from that file
 *
 * @returns the text of the request
 */
export const withInherited = (
	own: string,
	file: HttpFile,
	entry: HttpEntry,
) => {
	let text = own;
	const auth = wholeAuth(file, entry);

	for (const { isCommon, name, value } of wholeHeaders(file, entry))
		if (isCommon)
			text = setHeader(
				text,
				0,
				parseHttpFile(text).requests[0]?.headers.length ?? 0,
				{ isOff: false, name, value },
			);
	if (auth?.isCommon) text = setAuth(text, 0, auth.auth);

	return entry.without ? setWithout(text, 0, []) : text;
};
