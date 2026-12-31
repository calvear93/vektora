import {
	type FormField,
	writeForm,
	writeGraphql,
	writeMultipart,
} from '../../viewers/http/http-body.model.ts';
import {
	authNames,
	type AuthPlace,
	type Collected,
	collected,
	type Draft,
	draftOf,
	sends,
	type SkipList,
	withParams,
} from './draft.model.ts';
import {
	isObject,
	listOf,
	objectOf,
	type Plain,
	textOf,
} from './plain.model.ts';

/** `<<name>>` as it is written here. */
const names = (text: string) =>
	text.replaceAll(/<<(?<name>[^<>]+)>>/gu, '{{$<name>}}');

const said = (value: unknown) => names(textOf(value));

const isCollection = (value: unknown): value is Plain =>
	isObject(value) &&
	Array.isArray(value.requests) &&
	(Array.isArray(value.folders) || 'v' in value);

/**
 * Whether what was read is what Hoppscotch exports: a collection, or a list of them.
 *
 * @param value - what was read
 *
 * @returns whether it is
 */
export const isHoppscotch = (value: unknown) =>
	Array.isArray(value)
		? value.length > 0 && value.every(isCollection)
		: isCollection(value);

/** What says who asks, as a header or a parameter. */
const readAuth = (auth: Plain, skipped: SkipList): AuthPlace => {
	const kind = textOf(auth.authType);

	if (auth.authActive === false || ['', 'inherit', 'none'].includes(kind))
		return {};
	if (kind === 'bearer')
		return { header: ['Authorization', `Bearer ${said(auth.token)}`] };
	if (kind === 'basic')
		return {
			header: [
				'Authorization',
				`Basic ${said(auth.username)}:${said(auth.password)}`,
			],
		};
	if (kind === 'api-key')
		return /query/iu.test(textOf(auth.addTo))
			? { param: `${said(auth.key)}=${said(auth.value)}` }
			: { header: [said(auth.key) || 'X-API-Key', said(auth.value)] };

	// the token it got, when it has it
	const token = said(objectOf(auth.grantTypeInfo).token) || said(auth.token);

	if (kind === 'oauth-2' && token !== '')
		return { header: ['Authorization', `Bearer ${token}`] };

	skipped.add('authentication', kind);

	return {};
};

const readBody = (body: Plain): { text: string | null; type: string } => {
	const type = textOf(body.contentType);

	if (type === 'multipart/form-data') {
		const fields = listOf(body.body)
			.filter(({ active }) => active !== false)
			.map(({ isFile, key, value }): FormField => ({
				isFile: isFile === true,
				name: said(key),
				// what the file was is not in what is exported
				value: isFile === true ? './file' : said(value),
			}));

		return {
			text: writeMultipart(fields),
			type: 'multipart/form-data; boundary=vektora-form',
		};
	}

	const text = said(body.body);

	if (type !== 'application/x-www-form-urlencoded')
		return { text: text === '' ? null : text, type };

	// `name: value` in lines, one with `#` before is off
	const fields = text
		.split('\n')
		.filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
		.map((line) => {
			const cut = line.indexOf(':');

			return {
				name: line.slice(0, cut === -1 ? undefined : cut).trim(),
				value: cut === -1 ? '' : line.slice(cut + 1).trim(),
			};
		});

	return { text: writeForm(fields), type };
};

const readGraphql = (request: Plain) => ({
	type: 'application/json',
	text: writeGraphql({
		query: said(request.query),
		variables: said(request.variables),
	}),
});

/** A script of Hoppscotch speaks to its own program (`pw`, `hopp`): only the rest stays. */
const readScript = (value: unknown, title: string, skipped: SkipList) => {
	const code = textOf(value)
		.split('\n')
		.filter((line) => !/^(?:\/\/|export \{\})/u.test(line.trim()))
		.join('\n')
		.trim();

	if (code === '') return '';
	if (/\b(?:hopp|pw)\./u.test(code)) {
		skipped.add('script', title);

		return '';
	}

	return code;
};

interface Around {
	auth: Plain;
	folders: string[];
	headers: Plain[];
}

const readRequest = (
	request: Plain,
	around: Around,
	skipped: SkipList,
): Draft => {
	const title = textOf(request.name);
	const ownAuth = objectOf(request.auth);
	const isInherited = ['', 'inherit'].includes(textOf(ownAuth.authType));
	const auth = readAuth(isInherited ? around.auth : ownAuth, skipped);
	const headers = [...around.headers, ...listOf(request.headers)]
		.map(({ active, key, value }) => ({
			isOff: active === false,
			name: said(key),
			value: said(value),
		}))
		.filter(({ name }) => name !== '');
	const isGraphql = 'query' in request && !('endpoint' in request);
	const body = isGraphql
		? readGraphql(request)
		: readBody(objectOf(request.body));

	if (auth.header && !sends(headers, auth.header[0].toLowerCase()))
		headers.unshift({
			isOff: false,
			name: auth.header[0],
			value: auth.header[1],
		});
	if (
		body.text !== null &&
		body.type !== '' &&
		!sends(headers, 'content-type')
	)
		headers.push({ isOff: false, name: 'Content-Type', value: body.type });

	let url = said(isGraphql ? request.url : request.endpoint);

	for (const { active, key, value } of listOf(request.requestVariables))
		if (active !== false)
			url = url.replaceAll(`{{${textOf(key)}}}`, () => said(value));

	const params = listOf(request.params).map(({ active, key, value }) => ({
		isOff: active === false,
		text: writeForm([{ name: said(key), value: said(value) }]),
	}));

	return draftOf({
		after: readScript(request.testScript, title, skipped),
		before: readScript(request.preRequestScript, title, skipped),
		body: body.text,
		credentials: authNames(auth),
		folders: around.folders,
		headers,
		method: isGraphql ? 'POST' : textOf(request.method) || 'GET',
		title,
		...withParams(url, [
			...params,
			...(auth.param === undefined
				? []
				: [{ isOff: false, text: auth.param }]),
		]),
	});
};

/**
 * Reads what Hoppscotch exports.
 *
 * @param value - what was read of its file
 *
 * @returns what it has
 */
export const readHoppscotch = (value: unknown): Collected => {
	const all = Array.isArray(value) ? listOf(value) : [objectOf(value)];
	const [first] = all;
	const isOne = all.length === 1;
	const read = collected(isOne ? textOf(first?.name) : 'hoppscotch');

	const visit = (folder: Plain, around: Around) => {
		const own = objectOf(folder.auth);
		const inner: Around = {
			...around,
			headers: [...around.headers, ...listOf(folder.headers)],
			auth: ['', 'inherit'].includes(textOf(own.authType))
				? around.auth
				: own,
		};

		for (const variable of listOf(folder.variables)) {
			const name = textOf(variable.key);

			if (name === '') continue;

			// the one of the outside stays: a file has one of each name
			if (!Object.hasOwn(read.variables, name))
				read.variables[name] =
					said(variable.currentValue) || said(variable.initialValue);
			if (variable.secret === true) read.secretNames.add(name);
		}
		for (const request of listOf(folder.requests))
			read.drafts.push(readRequest(request, inner, read.skipped));
		for (const next of listOf(folder.folders))
			visit(next, {
				...inner,
				folders: [...inner.folders, textOf(next.name)],
			});
	};

	for (const collection of all)
		visit(collection, {
			auth: {},
			folders: isOne ? [] : [textOf(collection.name)],
			headers: [],
		});

	return read;
};
