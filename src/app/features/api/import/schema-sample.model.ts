import { type SkipList } from './draft.model.ts';
import {
	isObject,
	listOf,
	objectOf,
	own,
	type Plain,
	textOf,
} from './plain.model.ts';

/** How deep an example goes, and how many values all the examples of a file have. */
const DEPTH = 12;
const VALUES = 200_000;

/** What each format is written as. */
const FORMATS: Readonly<Partial<Record<string, string>>> = {
	uuid: '00000000-0000-4000-8000-000000000000',
	binary: '',
	byte: '',
	date: '2026-01-31',
	'date-time': '2026-01-31T12:00:00Z',
	email: 'ana@example.com',
	hostname: 'example.com',
	ipv4: '192.0.2.1',
	ipv6: '2001:db8::1',
	time: '12:00:00Z',
	uri: 'https://example.com',
	url: 'https://example.com',
};

/** Follows the `$ref` of a file, and makes the examples its schemas describe. */
export class SchemaReader {
	/**
	 * An object, or the one its `$ref` leads to.
	 *
	 * @param value - what may have a `$ref`
	 * @param path - the references that led to it: one of them is not followed again
	 *
	 * @returns the object, and the references that lead to it
	 */
	follow(
		value: unknown,
		path: readonly string[] = [],
	): { held: Plain; path: readonly string[] } {
		let held = objectOf(value);
		const seen = [...path];

		while (typeof held.$ref === 'string') {
			if (seen.includes(held.$ref) || seen.length > DEPTH * 4)
				return { held: {}, path: seen };

			seen.push(held.$ref);
			held = objectOf(this.#find(held.$ref));
		}

		return { held, path: seen };
	}

	/** The example that a schema, a parameter or a body says; nothing when it says none. */
	said(held: Plain): unknown {
		if (held.example !== undefined) return held.example;
		if (Array.isArray(held.examples)) return held.examples[0];

		const [first] = Object.values(objectOf(held.examples));

		return first === undefined ? undefined : this.follow(first).held.value;
	}

	/** An example of what a schema describes; nothing when it describes nothing. */
	sample(schema: unknown) {
		return this.#sample(schema, [], 0);
	}

	/** What is where a `$ref` says, in this file. Nothing is fetched for one of another. */
	#find(reference: string): unknown {
		if (!reference.startsWith('#')) {
			this.#tell('remoteRef', reference);

			return undefined;
		}

		let held: unknown = this.#root;

		for (const part of reference.slice(1).split('/').slice(1)) {
			let name = part;

			try {
				name = decodeURIComponent(part);
			} catch {
				// it is a name as it is written
			}

			held =
				typeof held === 'object' && held !== null
					? own(
							held as Plain,
							name.replaceAll('~1', '/').replaceAll('~0', '~'),
						)
					: undefined;
		}

		if (held === undefined) this.#tell('missingRef', reference);

		return held;
	}

	#object(held: Plain, path: readonly string[], depth: number) {
		const pairs: Array<[string, unknown]> = [];

		for (const [name, inner] of Object.entries(objectOf(held.properties))) {
			if (this.follow(inner, path).held.readOnly === true) continue;

			const value = this.#sample(inner, path, depth + 1);

			if (value !== undefined) pairs.push([name, value]);
		}

		// `__proto__` is a name as any other here
		return Object.fromEntries(pairs);
	}

	#ofType(held: Plain, path: readonly string[], depth: number): unknown {
		// from 3.1 there may be several, one of them `null`
		const types = Array.isArray(held.type) ? held.type : [held.type];
		const type = textOf(types.find((one) => one !== 'null'));

		if (type === 'object' || isObject(held.properties))
			return this.#object(held, path, depth);
		if (type === 'array' || held.items !== undefined) {
			const item = this.#sample(held.items, path, depth + 1);

			return item === undefined ? [] : [item];
		}
		if (type === 'integer' || type === 'number')
			return typeof held.minimum === 'number' ? held.minimum : 0;
		if (type === 'boolean') return true;
		if (type === 'string') return FORMATS[textOf(held.format)] ?? 'string';

		return undefined;
	}

	/** What a schema gives; nothing for one that is inside itself. */
	#sample(value: unknown, from: readonly string[], depth: number): unknown {
		this.#left -= 1;

		if (depth > DEPTH || this.#left < 0) return undefined;

		const isRef = typeof objectOf(value).$ref === 'string';

		if (isRef && from.includes(textOf(objectOf(value).$ref)))
			return undefined;

		const { held, path } = this.follow(value, from);
		const said = this.said(held);

		if (said !== undefined) return said;
		if (held.const !== undefined) return held.const;
		if (held.default !== undefined) return held.default;
		if (Array.isArray(held.enum)) return held.enum[0];

		if (Array.isArray(held.allOf)) {
			const parts = [...listOf(held.allOf), { ...held, allOf: undefined }]
				.map((part) => this.#sample(part, path, depth + 1))
				.filter((part) => part !== undefined);
			const objects = parts.filter(isObject);

			return objects.length > 0
				? Object.fromEntries(objects.flatMap(Object.entries))
				: parts[0];
		}

		const [choice] = [...listOf(held.oneOf), ...listOf(held.anyOf)];

		if (choice) return this.#sample(choice, path, depth + 1);

		return this.#ofType(held, path, depth);
	}

	#tell(reason: 'missingRef' | 'remoteRef', reference: string) {
		if (this.#told.has(reference)) return;

		this.#told.add(reference);
		this.#skipped.add(reason, reference);
	}

	constructor(root: Plain, skipped: SkipList) {
		this.#root = root;
		this.#skipped = skipped;
	}

	#left = VALUES;

	readonly #root: Plain;

	readonly #skipped: SkipList;

	/** The references that were told to lead nowhere: each once. */
	readonly #told = new Set<string>();
}

const xmlText = (text: string) =>
	text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;');

/**
 * Writes an example as XML.
 *
 * @param name - what its root is called
 * @param value - the example
 * @param indent - how far in it is
 *
 * @returns the XML
 */
export const toXml = (name: string, value: unknown, indent = ''): string => {
	const tag = name.replaceAll(/[^\p{L}\p{N}\-.:_]/gu, '_') || 'root';

	if (Array.isArray(value))
		return value.map((item) => toXml(tag, item, indent)).join('\n');
	if (isObject(value)) {
		const inner = Object.entries(value)
			.map(([key, held]) => toXml(key, held, `${indent}  `))
			.filter(Boolean);

		return [`${indent}<${tag}>`, ...inner, `${indent}</${tag}>`].join('\n');
	}

	return `${indent}<${tag}>${xmlText(textOf(value))}</${tag}>`;
};
