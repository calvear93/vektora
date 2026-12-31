/*
 * What a line can go on with: what is known of the program and what was looked up,
 * filtered by what is written, the likeliest first.
 */
import { type ShellKind } from '../../drop/drop.model.ts';
import { type CompletionOffer } from '../../../ipc/ipc.model.ts';
import { keysFor, quoted, type Written } from './line.model.ts';
import { sourcesOf } from './sources.model.ts';
import { type Spec, type Spot, walk } from './spec.model.ts';
import { VALUES } from './small.ts';

export type SuggestionKind =
	| 'branch'
	| 'command'
	| 'commit'
	| 'container'
	| 'file'
	| 'folder'
	| 'module'
	| 'option'
	| 'past'
	| 'program'
	| 'remote'
	| 'script'
	| 'server'
	| 'stash'
	| 'tag'
	| 'value'
	| 'variable';

/** Something the line can go on with. */
export interface Suggestion {
	kind: SuggestionKind;
	/** What is shown, and what is written in the place of the word. */
	value: string;
	/** What it is for, as its data says it. */
	note?: string;
	/** What it is in its source: `remote`, `modified`. */
	state?: string;
	/** When it was used or changed, in milliseconds since 1970. */
	at?: number;
	/** Where what it is for is told in the language of the person: `git switch`. */
	about?: string;
	/** Its value goes right after it: no space. */
	isOpen?: boolean;
}

/** What is known of the place a word is being written in. */
export interface Place {
	program: string;
	spot: Spot;
	sources: readonly string[];
	/** The first words, as they are looked for in the texts: `git remote`. */
	path: string;
}

/** The kind of what each source gives. */
const KINDS: Readonly<Record<string, SuggestionKind>> = {
	'cloud:groups': 'value',
	'cloud:issues': 'value',
	'cloud:pulls': 'branch',
	'cloud:subscriptions': 'value',
	'basic:files': 'file',
	'basic:folders': 'folder',
	'basic:programs': 'program',
	'basic:variables': 'variable',
	'git:branches': 'branch',
	'git:changed': 'file',
	'git:commits': 'commit',
	'git:local': 'branch',
	'git:remotes': 'remote',
	'git:staged': 'file',
	'git:stashes': 'stash',
	'git:tags': 'tag',
	'machine:distros': 'server',
	'native:projects': 'file',
	'packages:bins': 'program',
	'packages:scripts': 'script',
	'python:requirements': 'file',
	'runtimes:deno': 'script',
	'ssh:hosts': 'server',
	'tasks:just': 'script',
	'tasks:make': 'script',
	'tasks:services': 'container',
};

const kindOf = (source: string): SuggestionKind =>
	KINDS[source] ?? (source.startsWith('docker:') ? 'container' : 'module');

const timeOf = (at: string | undefined) => {
	if (!at) return undefined;

	const time = /^\d+$/u.test(at) ? Number(at) : Date.parse(at);

	return Number.isNaN(time) ? undefined : time;
};

/**
 * What was looked up, as suggestions.
 *
 * @param source - where it was
 * @param offers - what there is
 *
 * @returns the suggestions
 */
export const fromSource = (
	source: string,
	offers: readonly CompletionOffer[],
): Suggestion[] =>
	offers.map(({ at, kind, note, value }) => ({
		at: timeOf(at),
		kind: kind === 'folder' ? 'folder' : kindOf(source),
		note,
		state: kind,
		value,
	}));

/**
 * The place of a program a command is at. A command that runs another one (`uv run
 * python`) leads to that one.
 *
 * @param program - the program
 * @param spec - what is known of it
 * @param words - the words after its name
 *
 * @returns the place; or the words of the command inside it
 */
export const placeOf = (
	program: string,
	spec: Spec,
	words: readonly string[],
): string[] | Place => {
	const spot = walk(spec, words);

	return (
		spot.inner ?? {
			path: [program, spot.path].filter(Boolean).join(' '),
			program,
			sources: sourcesOf(program, spot),
			spot,
		}
	);
};

/**
 * What is known of a place with nothing looked up: its subcommands, its options and the
 * values it takes.
 *
 * @param place - the place
 * @param word - the word being written
 *
 * @returns the suggestions, in the order they are offered
 */
export const fromSpec = (
	{ path, program, spot }: Place,
	word: string,
): Suggestion[] => {
	const { arg, given, node, option, options, takesCommand } = spot;
	const values = [
		...(arg?.v ?? []),
		...(VALUES.find(
			([programs, args]) =>
				programs.test(program) && args.test(arg?.n ?? ''),
		)?.[2] ?? []),
	].map((value): Suggestion => ({
		about: `${path} ${value}`,
		kind: 'value',
		value,
	}));

	if (option) return values;

	const commands = takesCommand
		? (node.s ?? []).map(({ d, n }): Suggestion => ({
				about: `${path} ${n[0]}`,
				kind: 'command',
				note: d,
				value: n[0],
			}))
		: [];

	return [
		...commands,
		...values,
		...options
			.filter(({ n }) => !n.some((name) => given.has(name)))
			.map(({ d, e, n }): Suggestion => {
				// the name that goes on with what is written; the long one says more
				const names = n.filter((name) => name.startsWith(word));
				const value =
					names.findLast((name) => name.startsWith('--')) ??
					names[0] ??
					n[0];

				return {
					about: `${path} ${value}`,
					isOpen: e,
					kind: 'option',
					note: d,
					value,
				};
			}),
	];
};

/** The part of a path that is compared: its name, when both are in the same folder. */
const compared = (value: string, word: string) => {
	const cut = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1;

	return cut > 0 && value.slice(0, cut) === word.slice(0, cut)
		? [value.slice(cut), word.slice(cut)]
		: [value, word];
};

/** How well a value goes with a word: the lower the better; nothing when it does not. */
const fit = (value: string, word: string) => {
	const [name, start] = compared(value, word);

	if (start === '') return 0;

	const low = name.toLowerCase();
	const wanted = start.toLowerCase();

	if (low.startsWith(wanted)) return name.startsWith(start) ? 0 : 1;

	const at = low.indexOf(wanted);

	if (at === -1) return undefined;

	return /[\W_]/u.test(low[at - 1]) ? 2 : 3;
};

/** The most that is shown at once: what does not fit is reached by writing more. */
export const SHOWN = 50;

/**
 * The suggestions that go with what is written, the likeliest first: how they begin, then
 * how much they were used here, then the order they came in.
 *
 * @param all - every suggestion
 * @param word - the word being written
 * @param used - how many times each value was used in that place
 *
 * @returns the ones to show
 */
export const pick = (
	all: readonly Suggestion[],
	word: string,
	used: ReadonlyMap<string, number> = new Map(),
) => {
	const told = new Set<string>();

	return all
		.flatMap((one, order) => {
			// options are for who begins one; they come last when nothing is written
			const isLast = one.kind === 'option' && !word.startsWith('-');
			const rank = fit(one.value, word);

			// what is already written adds nothing; a folder does: what is in it
			return rank === undefined ||
				(isLast && word !== '') ||
				(one.value === word && one.kind !== 'folder')
				? []
				: [{ isLast, one, order, rank, times: used.get(one.value) ?? 0 }];
		})
		.toSorted(
			(one, other) =>
				Number(one.isLast) - Number(other.isLast) ||
				one.rank - other.rank ||
				other.times - one.times ||
				one.order - other.order,
		)
		.map(({ one }) => one)
		.filter(({ value }) => !told.has(value) && told.add(value))
		.slice(0, SHOWN);
};

/**
 * How many times each word was written after the same words, in what was run before.
 *
 * @param past - the lines that were run in the folder
 * @param before - what is written before the word
 *
 * @returns the times, by word
 */
export const usesOf = (
	past: readonly CompletionOffer[],
	before: string,
): ReadonlyMap<string, number> => {
	const uses = new Map<string, number>();

	for (const { note, value } of past) {
		if (!value.startsWith(before)) continue;

		const [word] = value.slice(before.length).split(' ');

		if (word) uses.set(word, (uses.get(word) ?? 0) + (Number(note) || 1));
	}

	return uses;
};

/**
 * The lines that were run in the folder and begin as the one being written.
 *
 * @param past - the lines, the last one first
 * @param line - what is written
 * @param most - how many are wanted
 * @param isAsked - whether they are wanted with nothing written too
 *
 * @returns the lines
 */
export const fromPast = (
	past: readonly CompletionOffer[],
	line: string,
	most: number,
	isAsked = false,
): Suggestion[] =>
	line.trim() === '' && !isAsked
		? []
		: past
				.filter(({ value }) => value !== line && value.startsWith(line))
				.slice(0, most)
				.map(({ at, note, value }) => ({
					at: timeOf(at),
					kind: 'past',
					note,
					value,
				}));

/** A variable, as each shell names it. */
const variableOf = (
	kind: SuggestionKind,
	name: string,
	raw: string,
	shell: ShellKind,
) => {
	if (kind !== 'variable') return undefined;
	if (shell === 'cmd') return `%${name}%`;
	if (shell === 'powershell') return `$env:${name}`;

	return raw.startsWith('${') ? `\${${name}}` : `$${name}`;
};

/**
 * What to write to take a suggestion.
 *
 * @param suggestion - the suggestion
 * @param line - what is written, up to the cursor
 * @param written - the same, in words
 * @param shell - the shell that reads it
 *
 * @returns the keys; nothing when it cannot be written safely
 */
export const keysOf = (
	{ isOpen, kind, value }: Suggestion,
	line: string,
	{ raw }: Written,
	shell: ShellKind,
) => {
	if (kind === 'past') return value.slice(line.length);

	const isPath = kind === 'folder' || kind === 'file';
	// a shell of Windows reads both; what the person began with is kept
	const isBack =
		isPath &&
		(shell === 'cmd' || (shell === 'powershell' && raw.includes('\\')));
	const text = isBack ? value.replaceAll('/', '\\') : value;

	const slash = shell !== 'posix' && shell !== 'wsl' && !text.includes('/');
	const whole =
		kind === 'folder'
			? quoted(`${text}${slash ? '\\' : '/'}`, shell)
			: (variableOf(kind, text, raw, shell) ?? quoted(text, shell));

	if (whole === undefined) return undefined;

	return keysFor(
		raw,
		kind === 'folder' ? whole : `${whole}${isOpen ? '=' : ' '}`,
	);
};

/**
 * The word of a variable being written, as it is looked for.
 *
 * @param raw - the word, as it is on the screen
 * @param shell - the shell
 *
 * @returns the start of its name; nothing when it is no variable
 */
export const variableIn = (raw: string, shell: ShellKind) =>
	(shell === 'cmd'
		? /^%(?<name>\w*)$/u
		: shell === 'powershell'
			? /^\$env:(?<name>\w*)$/iu
			: /^\$\{?(?<name>\w*)$/u
	).exec(raw)?.groups?.name;
