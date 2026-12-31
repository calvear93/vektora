import { withInherited } from '../auth/whole.model.ts';
import {
	type HttpEntry,
	linesOf,
	parseHttpFile,
} from '../../viewers/http/http.model.ts';

/** A file to export, or some of its requests. */
export interface ExportSource {
	/** Its name, as it is shown: the folder of its requests when there are several. */
	name: string;
	text: string;
	/** The places of the requests, from zero; all of them when it is not said. */
	indexes?: readonly number[];
}

/** Why something of what is exported is not in it. The interface says it in words. */
export type LossReason =
	/** Who a request says it is, in a way the other program does not know. */
	| 'auth'
	/** A value of the answer of another request (`{{login.response…}}`). */
	| 'answer'
	/** A body that the other program does not take, or that is no JSON. */
	| 'body'
	/** The requests that run before one. */
	| 'depends'
	/** A request that stays open: gRPC, WebSocket and the like. */
	| 'protocol'
	/** A variable that is called another way, for two files had it. */
	| 'renamed'
	/** Another request with the same method and path. */
	| 'repeated'
	/** What is kept of an answer. */
	| 'saves'
	| 'script'
	/** The address says no server that is known. */
	| 'server'
	| 'timeout';

/** Something that is not in what was exported. It never has a value. */
export interface Lost {
	reason: LossReason;
	/** The request, or the names, it is about. */
	what: string;
}

export interface Exported {
	lost: Lost[];
	/** The names of the secrets that are named in it: none has its value. */
	secrets: string[];
	text: string;
}

/** A request with its text, whose names are of no other request of what is exported. */
export interface MergedRequest {
	entry: HttpEntry;
	/** The file it is of; empty when there is only one. */
	folder: string;
	text: string;
}

export interface Merged {
	lost: Lost[];
	requests: MergedRequest[];
	secrets: string[];
	variables: Record<string, string>;
}

const NAMED = /\{\{(?<name>[^{}]*)\}\}/gu;
/** The request whose answer is read: `login` of `{{login.response.body.$.x}}`. */
const ANSWER = /^\s*(?<id>[^\s.{}]+)(?=\.response\.)/u;

/**
 * The names of the secrets of a text.
 *
 * @param text - the text
 *
 * @returns each once
 */
export const secretNames = (text: string) => [
	...new Set(
		[...text.matchAll(/\{\{\s*secret:(?<name>\w+)\s*\}\}/gu)].map(
			(match) => match.groups?.name ?? '',
		),
	),
];

/** The requests a request needs to be run: the ones before it, and whose answer it reads. */
const neededBy = ({ after, before, body, depends, headers, url }: HttpEntry) =>
	[
		...depends,
		...[after, before, body ?? '', url, ...headers.map((one) => one.value)]
			.flatMap((text) => [...text.matchAll(NAMED)])
			.map((match) => ANSWER.exec(match.groups?.name ?? '')?.groups?.id),
	].filter((id) => id !== undefined);

/** The places asked for, with the ones they need to run, in the order of the file. */
const placesOf = (
	requests: readonly HttpEntry[],
	indexes: readonly number[] | undefined,
) => {
	if (!indexes) return [...requests.keys()];

	const places = new Set<number>();
	const left = [...indexes];

	for (let next = left.pop(); next !== undefined; next = left.pop()) {
		const entry = requests[next];

		if (!entry || places.has(next)) continue;

		places.add(next);
		for (const id of neededBy(entry))
			left.push(requests.findIndex((one) => one.id === id));
	}

	return [...places].toSorted((a, b) => a - b);
};

/** A name that is not taken. */
const freeName = (name: string, isTaken: (name: string) => boolean) => {
	let next = name;

	for (let count = 2; isTaken(next); count += 1) next = `${name}-${count}`;

	return next;
};

type Names = ReadonlyMap<string, string>;

const NONE: Names = new Map();

/** Gives the names of a text the ones they have now. */
const rename = (text: string, variables: Names, ids: Names) =>
	text.replaceAll(NAMED, (whole: string, name: string) => {
		const id = ANSWER.exec(name)?.groups?.id;

		if (id !== undefined) return whole.replace(id, () => ids.get(id) ?? id);

		const next = variables.get(name.trim());

		return next === undefined ? whole : `{{${next}}}`;
	});

/** Gives the lines `# @name` and `# @depends` of a request the names they have now. */
const renameIds = (text: string, ids: Names) => {
	const lines = linesOf(text);
	const [entry] = parseHttpFile(text).requests;

	for (const { line, word } of entry?.place.directives ?? [])
		if (word === 'name' || word === 'depends') {
			const said = lines[line] ?? '';
			const from = said.indexOf(`@${word}`) + word.length + 1;

			lines[line] =
				said.slice(0, from) +
				said
					.slice(from)
					.split(/(?<gap>[\s,]+)/u)
					.map((part) => ids.get(part) ?? part)
					.join('');
		}

	return lines.join('\n');
};

/** The text of a request with no `@name = value`: those are of all the requests. */
const ownText = (lines: readonly string[], { line, place, title }: HttpEntry) =>
	[
		`### ${title}`.trimEnd(),
		...lines
			.slice(place.start, place.to)
			.filter(
				(own, at) =>
					place.start + at >= line - 1 || !own.trim().startsWith('@'),
			),
	]
		.join('\n')
		.trimEnd()
		.concat('\n');

/** Puts the variables of a file with the others, and says which are called another way. */
const mergeVariables = (
	merged: Merged,
	folder: string,
	variables: Readonly<Record<string, string>>,
) => {
	const names = new Map<string, string>();
	const entries = Object.entries(variables);
	const isOther = (name: string, value: string) =>
		Object.hasOwn(merged.variables, name) &&
		merged.variables[name] !== value;

	// one that is made with another that changed its name says something else too, and so
	// on until there is none
	for (let isDone = false; !isDone;) {
		isDone = true;

		for (const [name, value] of entries) {
			if (names.has(name) || !isOther(name, rename(value, names, NONE)))
				continue;

			const next = freeName(
				name,
				(one) =>
					Object.hasOwn(variables, one) ||
					[...names.values()].includes(one) ||
					(value.includes('{{')
						? Object.hasOwn(merged.variables, one)
						: isOther(one, value)),
			);

			isDone = false;
			names.set(name, next);
			merged.lost.push({
				reason: 'renamed',
				what: `${folder}: ${name} → ${next}`,
			});
		}
	}
	for (const [name, value] of entries)
		merged.variables[names.get(name) ?? name] = rename(value, names, NONE);

	return names;
};

/**
 * Puts the requests of several files together. A variable or a name that two of them have
 * is called another way in the second one, unless it has the same value.
 *
 * @param sources - the files, and which of their requests
 *
 * @returns the requests, their variables, and the names that had to change
 */
export const mergeSources = (sources: readonly ExportSource[]): Merged => {
	const merged: Merged = {
		lost: [],
		requests: [],
		secrets: [],
		variables: Object.create(null) as Record<string, string>,
	};
	const taken = new Set<string>();

	for (const { indexes, name: folder, text } of sources) {
		const file = parseHttpFile(text);
		const { requests, variables } = file;
		const lines = linesOf(text);
		const names = mergeVariables(merged, folder, variables);
		const places = placesOf(requests, indexes);
		const ids = new Map<string, string>();

		for (const id of new Set(places.map((at) => requests[at]?.id ?? ''))) {
			if (id === '') continue;

			const next = freeName(id, (one) => taken.has(one));

			taken.add(next);
			ids.set(id, next);
		}

		for (const read of places.flatMap((at) => requests[at] ?? [])) {
			const own = rename(
				withInherited(renameIds(ownText(lines, read), ids), file, read),
				names,
				ids,
			);
			const [entry] = parseHttpFile(own).requests;

			if (entry)
				merged.requests.push({
					entry,
					folder: sources.length > 1 ? folder : '',
					text: own,
				});
		}
	}

	merged.secrets = secretNames(
		[
			...Object.values(merged.variables),
			...merged.requests.map(({ text }) => text),
		].join('\n'),
	);

	return merged;
};

/**
 * The folders a request is in, and what it is called: the ones of its title (`A / B`),
 * inside the one of its file.
 *
 * @param request - the request
 *
 * @returns its folders, from the outside, and its title
 */
export const pathOf = ({ entry, folder }: MergedRequest) => {
	const folders = (entry.title || entry.name).split(' / ');
	const title = folders.pop() ?? '';

	return { folders: folder === '' ? folders : [folder, ...folders], title };
};

/**
 * What a request does here that no other program is told.
 *
 * @param request - the request
 *
 * @returns what is lost of it
 */
export const lossesOf = ({ entry }: MergedRequest): Lost[] => {
	const what = entry.title || entry.name;
	const readsAnswer = neededBy({ ...entry, depends: [] }).length > 0;

	return [
		...(entry.depends.length > 0 ? ['depends' as const] : []),
		...(entry.saves.length > 0 ? ['saves' as const] : []),
		...(readsAnswer ? ['answer' as const] : []),
		...(entry.timeoutMs === null ? [] : ['timeout' as const]),
	].map((reason) => ({ reason, what }));
};

/** The variables that some texts name, with the ones those are made with. */
const usedNames = (
	texts: readonly string[],
	variables: Readonly<Record<string, string>>,
) => {
	const used = new Set<string>();
	const left = [...texts];

	for (let text = left.pop(); text !== undefined; text = left.pop())
		for (const match of text.matchAll(NAMED)) {
			const name = (match.groups?.name ?? '').trim();

			if (used.has(name) || !Object.hasOwn(variables, name)) continue;

			used.add(name);
			left.push(variables[name] ?? '');
		}

	return used;
};

/**
 * Writes requests as a `.http` file. One whole file is given as it is; of a part of one,
 * the requests it needs to run come too.
 *
 * @param sources - the files, and which of their requests
 *
 * @returns the file, and the names that had to change
 */
export const toHttpFile = (sources: readonly ExportSource[]): Exported => {
	const [only] = sources;

	if (only && sources.length === 1 && !only.indexes)
		return { lost: [], secrets: secretNames(only.text), text: only.text };

	const { lost, requests, secrets, variables } = mergeSources(sources);
	const named = usedNames(
		requests.map(({ text }) => text),
		variables,
	);
	const used = Object.entries(variables)
		.filter(([name]) => named.has(name))
		.map(([name, value]) => `@${name} = ${value}`.trimEnd());

	return {
		lost,
		secrets,
		text: [
			...(used.length > 0 ? [used.join('\n')] : []),
			...requests.map(({ text }) => text.trimEnd()),
		]
			.join('\n\n')
			.concat('\n'),
	};
};
