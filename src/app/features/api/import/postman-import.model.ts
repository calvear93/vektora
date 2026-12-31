import { fromPostman } from '../../viewers/http/postman.model.ts';
import { type Collected, collected, draftOf } from './draft.model.ts';
import {
	isObject,
	listOf,
	objectOf,
	type Plain,
	textOf,
} from './plain.model.ts';

/** The ways to say who asks that the reader of Postman writes. */
const KNOWN = new Set(['', 'apikey', 'basic', 'bearer', 'noauth']);

const rootOf = (value: unknown) => {
	const read = objectOf(value);

	// what is downloaded with the API comes inside another object
	return objectOf(read.collection ?? read);
};

/**
 * Whether what was read is a collection of Postman.
 *
 * @param value - what was read
 *
 * @returns whether it is
 */
export const isPostman = (value: unknown) => {
	const root = rootOf(value);

	return Array.isArray(root.item) && isObject(root.info);
};

/** Tells what the reader of Postman passes over. */
const tellSkipped = (
	items: readonly Plain[],
	read: Collected,
	auth: unknown,
) => {
	for (const item of items) {
		const request = objectOf(item.request);
		const own = request.auth ?? item.auth ?? auth;

		if (Array.isArray(item.item)) {
			tellSkipped(listOf(item.item), read, own);

			continue;
		}

		const kind = textOf(objectOf(own).type);
		const inQuery =
			kind === 'apikey' && JSON.stringify(own).includes('"query"');

		if (!KNOWN.has(kind) || inQuery)
			read.skipped.add(
				'authentication',
				inQuery ? 'apikey (query)' : kind,
			);
	}
};

/**
 * Reads a collection of Postman, by the reader there is.
 *
 * @param value - what was read of its file
 *
 * @returns what it has
 */
export const readPostman = (value: unknown): Collected | null => {
	const made = fromPostman(JSON.stringify(value));

	if (!made) return null;

	const read = collected(made.name);
	const root = rootOf(value);

	for (const variable of listOf(root.variable)) {
		const name = textOf(variable.key);

		if (name === '') continue;

		read.variables[name] = textOf(variable.value);
		if (variable.type === 'secret') read.secretNames.add(name);
	}

	tellSkipped(listOf(root.item), read, root.auth);
	for (const folder of made.scripted) read.skipped.add('script', folder);
	for (const { headers, offParams, ...request } of made.requests)
		read.drafts.push(
			draftOf({
				...request,
				headers: [...headers],
				offParams: [...offParams],
			}),
		);

	return read;
};
