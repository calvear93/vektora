/*
 * What follows the line of a terminal and says what it can go on with. It lives with its
 * terminal, outside React: it is told what is written and the keys, and tells what to
 * show.
 */
import {
	type CompletionConfig,
	type CompletionOffer,
} from '../../../ipc/ipc.model.ts';
import { type ShellKind } from '../../drop/drop.model.ts';
import {
	KNOWN,
	type OwnPrograms,
	programOf,
	readOwnPrograms,
	readSpec,
	specNow,
} from './catalog.ts';
import { isWritable, keysFor, quoted, readLine, type Written } from './line.model.ts';
import { isModuleOn } from './modules.model.ts';
import { type PromptLine } from './prompt.reader.ts';
import { BUILT_IN } from './small.ts';
import { type Spec } from './spec.model.ts';
import {
	fromPast,
	fromSource,
	fromSpec,
	keysOf,
	pick,
	type Place,
	placeOf,
	type Suggestion,
	usesOf,
	variableIn,
} from './suggest.model.ts';

/** What is suggested in a terminal now. */
export interface Completion {
	suggestions: readonly Suggestion[];
	/** The one that would be taken. */
	at: number;
	/** Whether the person went into the list: the arrows are of it. */
	isIn: boolean;
	/** Whether the list is on show; otherwise, only the text in grey. */
	hasList: boolean;
	/** The folder that is being gone through with Tab, as it is written. */
	folder?: string;
	/** How the line goes on, in grey; empty for nothing. */
	ghost: string;
	/** What is written of the word, to tell it in each one. */
	word: string;
	/** Where the word begins and the cursor is on the screen, in cells. */
	from: number;
	x: number;
	y: number;
}

export interface CompleterOptions {
	config: () => CompletionConfig | undefined;
	/** Looks things up (`complete.rs`). */
	ask: (
		sources: string[],
		word: string,
	) => Promise<Record<string, CompletionOffer[]>>;
	isOpenKey: (event: KeyboardEvent) => boolean;
	/** Writes in the terminal. */
	send: (keys: string) => void;
	shell: ShellKind;
	tell: (completion: Completion | undefined) => void;
	own?: () => Promise<OwnPrograms>;
}

export interface Completer {
	/** What is written now; nothing while no prompt waits. */
	follow: (line: PromptLine | undefined, turn: number) => void;
	/** Something was typed: what comes next on the screen is of the person, or not. */
	typed: (data: string) => void;
	/** Takes a key, when it is for what is on show. */
	key: (event: KeyboardEvent) => boolean;
	/** Takes a suggestion. */
	take: (at: number) => void;
	/** Puts another one under the keys. */
	point: (at: number) => void;
	/** Shows nothing until the next line. */
	close: () => void;
}

/** The most lines that were run before that go in the list, among the rest. */
const PAST = 2;

/** What a person writes, one key at a time, or erases. */
const isWriting = (data: string) =>
	data === '\u007F' ||
	data === '\b' ||
	// what a key that writes nothing sends begins with a control character
	(data >= ' ' && [...data].length === 1);

/**
 * What the terminal answers by itself, which goes the way the keys do: where the cursor is
 * (a shell asks after its window changes size), what it is, its colours, and its focus.
 */
const isAnswer = (data: string) =>
	data.startsWith('\u001B') &&
	/^(?:\[[\d;>?]*[Rcny]|\[[IO]|[P\]])/u.test(data.slice(1));

/** The first word of the line, where what is written is a program. */
const isPathLike = (word: string) => /^[.~]|[/\\]/u.test(word);

/** What only takes a folder. */
const TAKES_FOLDER = /^(?:cd|chdir|pushd|rd|rmdir|set-location|sl)$/iu;

/** The part of a path that is already a folder, with what ends it. */
const folderIn = (path: string) =>
	path.slice(
		0,
		Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1,
	);

/**
 * The folder over the one a path is written in.
 *
 * @param path - what is written: a folder, or a folder and the start of a name
 *
 * @returns the path to go up to; the same when there is nothing over it
 */
export const upFrom = (path: string) => {
	const folder = folderIn(path);

	// what was being written in it goes first
	if (folder !== path) return folder;
	if (/^(?:~|[a-z]:|\/[a-z]?)?[/\\]$/iu.test(folder)) return folder;

	const sign = folder.includes('\\') ? '\\' : '/';

	if (folder === '' || /(?:^|[/\\])\.{1,2}[/\\]$/u.test(folder))
		return folder === `.${sign}` ? `..${sign}` : `${folder}..${sign}`;

	return folderIn(folder.slice(0, -1));
};

const kindOfShell = (shell: ShellKind) =>
	shell === 'cmd' || shell === 'powershell' ? shell : 'posix';

/** Docker is known of with the tasks of a project on, but only what they are run with. */
const onlyOf = (
	spec: Spec | undefined,
	id: string,
	config: CompletionConfig | undefined,
) =>
	spec && id === 'docker' && config && !isModuleOn(config, 'docker')
		? { ...spec, s: spec.s?.filter(({ n }) => n[0] === 'compose') }
		: spec;

/**
 * Makes what suggests in a terminal.
 *
 * @param options - what it reads, and what it is told through
 *
 * @returns the completer
 */
export const createCompleter = ({
	ask,
	config,
	isOpenKey,
	own = readOwnPrograms,
	send,
	shell,
	tell,
}: CompleterOptions): Completer => {
	let line: PromptLine | undefined;
	let turn = -1;
	let hasTyped = false;
	/** The person asked for the list with its key. */
	let isAsked = false;
	let isClosed = false;
	/** The words before the path that is being gone through with Tab; nothing with none. */
	let walked: number | undefined;
	/** Tab was pressed and what there is was not known yet: it may be for the shell. */
	let isTabHeld = false;
	/** Until when a shell may still be writing what it was sent. */
	let writesUntil = 0;
	let shown: Completion | undefined;
	let written: Written = { raw: '', word: '', words: [] };
	/** What was looked up at this prompt, by its source and what it depends on. */
	let found = new Map<string, CompletionOffer[]>();
	let asking = new Set<string>();
	/** Which look is the last one: what a slower one brings is not shown. */
	let look = 0;

	/** Looks again at what there is: what is brought later has it done too. */
	let refresh: () => void = () => undefined;

	const show = (next: Completion | undefined) => {
		if (!next && !shown) return;

		shown = next;
		tell(next);
	};

	const keyOf = (source: string) => {
		const { word } = written;

		if (source === 'basic:programs') return `${source} ${word[0] ?? ''}`;
		if (source !== 'basic:files' && source !== 'basic:folders')
			return source;

		const cut = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1;

		return `${source} ${word.slice(0, cut)} ${word[cut] === '.' ? '.' : ''}`;
	};

	/** What is held of some sources, looking for what is not. */
	const heldOf = (sources: readonly string[]) => {
		const missing = sources.filter(
			(source) => !found.has(keyOf(source)) && !asking.has(keyOf(source)),
		);

		if (missing.length > 0) {
			const at = turn;
			const keys = missing.map((source) => keyOf(source));
			const done = asking;

			for (const key of keys) done.add(key);
			void ask(missing, written.word)
				.catch(() => ({}) as Record<string, CompletionOffer[]>)
				.then((brought) => {
					for (const [index, source] of missing.entries()) {
						done.delete(keys[index]);
						if (turn === at)
							found.set(keys[index], brought[source] ?? []);
					}
					if (turn === at) refresh();
				});
		}

		return (source: string) => found.get(keyOf(source)) ?? [];
	};

	/** The place of the program that is being written, through the ones that run others. */
	const placeNow = async (
		words: readonly string[],
		specs: ReadonlyMap<string, Spec>,
	): Promise<Place | undefined> => {
		let left = words;

		for (let deep = 0; deep < 4 && left.length > 0; deep++) {
			const [name, ...rest] = left;
			const mine = specs.get(name.toLowerCase());
			const program = programOf(name);
			const now = config();

			if (
				!mine &&
				program &&
				!program.modules.some((id) => now && isModuleOn(now, id))
			)
				return undefined;

			const spec =
				mine ??
				(program &&
					onlyOf(
						specNow(program.id) ?? (await readSpec(program.id)),
						program.id,
						now,
					));

			// of a program that is not known, files are what there is to say
			if (!spec)
				return {
					path: name,
					program: name,
					sources: ['basic:files'],
					spot: {
						given: new Set(),
						node: { n: [name] },
						options: [],
						path: '',
						takesCommand: false,
					},
				};

			const place = placeOf(mine ? name : program!.id, spec, rest);

			if (!Array.isArray(place)) return place;

			left = place;
		}

		return undefined;
	};

	/** How the line goes on: with what is chosen, or with what was run here before. */
	const ghostOf = ({ at, isIn, suggestions }: Completion) => {
		if (!line) return '';

		const best =
			(isIn
				? undefined
				: suggestions.find(
						({ kind }) => kind === 'past' && line!.text.length > 1,
					)) ?? suggestions[at];
		const keys = keysOf(best, line.text, written, shell);

		// what would be written some other way cannot go on from the cursor
		return !keys || keys.startsWith('\u007F') ? '' : keys.trimEnd();
	};

	/** Shows a list with the grey text that goes with what is chosen in it. */
	const present = (next: Completion) => {
		const now = config();
		const ghost =
			now?.ghost && line && !line.isForetold && next.folder === undefined
				? ghostOf(next)
				: '';

		show(next.hasList || ghost ? { ...next, ghost } : undefined);
	};

	/** Has the shell write something, which it does in its own time. */
	const write = (keys: string) => {
		writesUntil = Date.now() + 400;
		send(keys);
	};
	const stopWalk = () => {
		walked = undefined;
		isTabHeld = false;
	};

	/** What there is in the folder that is written, to go through it. */
	const computeWalk = (here: PromptLine) => {
		look++;
		written = readLine(here.text, shell);

		const { raw, word, words } = written;

		// another word was begun: the path is done
		if (words.length !== walked) {
			stopWalk();

			return refresh();
		}

		const source = TAKES_FOLDER.test(words[0] ?? '')
			? 'basic:folders'
			: 'basic:files';
		const held = heldOf([source]);

		// what is brought looks again
		if (!found.has(keyOf(source))) return;

		const suggestions = pick(
			fromSource(source, held(source)).filter(
				({ value }) =>
					isWritable(value, shell) &&
					// a name with no way to go in it adds nothing
					value !== folderIn(word),
			),
			word,
		);

		if (suggestions.length === 0) {
			const isForShell = isTabHeld;

			isTabHeld = false;
			show(undefined);
			if (isForShell) {
				stopWalk();
				send('\t');
			}

			return;
		}

		isTabHeld = false;
		present({
			at: 0,
			folder: folderIn(word) || './',
			from: Math.max(here.x - [...raw].length, 0),
			ghost: '',
			hasList: true,
			isIn: false,
			suggestions,
			word,
			x: here.x,
			y: here.y,
		});
	};

	const compute = async () => {
		const mine = ++look;
		const now = config();
		const here = line;

		if (!now?.enabled || !here) return show(undefined);

		written = readLine(here.text, shell);

		const { raw, word, words } = written;
		const before = here.text.slice(0, here.text.length - raw.length);
		const isOn = (source: string) => isModuleOn(now, source.split(':')[0]);
		const variable = variableIn(raw, shell);
		const pastFrom = now.remember && isOn('basic:past') ? ['basic:past'] : [];
		let all: Suggestion[] = [];
		let wanted = word;

		if (variable !== undefined) {
			const sources = ['basic:variables'].filter(isOn);
			const held = heldOf(sources);

			wanted = variable;
			all = sources.flatMap((one) => fromSource(one, held(one)));
		} else if (words.length === 0) {
			const isPath = isPathLike(word);
			const sources = [isPath ? 'basic:files' : 'basic:programs'].filter(
				(source) => word !== '' && isOn(source),
			);
			const held = heldOf([...pastFrom, ...sources]);
			const specs = isModuleOn(now, 'own')
				? (await own()).specs
				: new Map<string, Spec>();
			const offers = sources.flatMap((one) => fromSource(one, held(one)));

			all = isPath
				? offers
				: [
						...[...specs].map(([value, { d }]): Suggestion => ({
							kind: 'program',
							note: d,
							value,
						})),
						...offers
							.filter(({ value }) => KNOWN.has(value))
							.map((one) => ({ ...one, about: one.value })),
						...(word !== '' && isOn('basic:x')
							? BUILT_IN[kindOfShell(shell)]
									.split(' ')
									.map((value): Suggestion => ({
										about: value,
										kind: 'program',
										value,
									}))
							: []),
						...offers.filter(({ value }) => !KNOWN.has(value)),
					];
		} else {
			const place = await placeNow(
				words,
				isModuleOn(now, 'own') ? (await own()).specs : new Map(),
			);

			if (mine !== look) return;

			const sources = place
				? place.sources.filter(
						(source) =>
							isOn(source) &&
							// an option is being written
							(!word.startsWith('-') || place.spot.option),
					)
				: [];
			const held = heldOf([...pastFrom, ...sources]);
			const looked = sources.flatMap((one) => fromSource(one, held(one)));
			const known = place ? fromSpec(place, word) : [];
			const isValue = ({ kind }: Suggestion) => kind === 'value';

			all = [
				...known.filter(({ kind }) => kind === 'command'),
				...looked,
				...known.filter(isValue),
				...known.filter(({ kind }) => kind === 'option'),
			];
		}

		if (mine !== look || line !== here) return;

		const past = found.get('basic:past') ?? [];
		const main = pick(
			all.filter(
				({ kind, value }) =>
					kind === 'variable' || isWritable(value, shell),
			),
			wanted, usesOf(past, before));
		const lines = fromPast(past, here.text, 20, isAsked);
		const whole = new Set(main.map(({ value }) => `${before}${value}`));
		const suggestions = [
			...main,
			...lines
				.filter(({ value }) => !whole.has(value.trimEnd()))
				.slice(0, main.length > 0 ? PAST : 8),
		];

		if (suggestions.length === 0) return show(undefined);

		const isSame =
			shown?.isIn &&
			shown.word === word &&
			shown.x === here.x &&
			shown.y === here.y;
		// what is looked up later comes into a list one is already in: the same stays chosen
		const kept = isSame
			? suggestions.findIndex(
					({ value }) => value === shown!.suggestions[shown!.at].value,
				)
			: -1;

		present({
			at: Math.max(kept, 0),
			ghost: '',
			hasList: now.list || isAsked,
			isIn: kept !== -1,
			from: Math.max(here.x - [...raw].length, 0),
			suggestions,
			word: wanted,
			x: here.x,
			y: here.y,
		});
	};

	refresh = () => {
		const now = config();

		if (walked !== undefined) {
			// Git Bash erases a letter at a time, going back over it first
			if (Date.now() < writesUntil && (!line || line.isInside)) return;
			if (now?.paths && line && !line.isInside) return computeWalk(line);
			stopWalk();
		}

		if (
			!now?.enabled ||
			!line ||
			line.isInside ||
			isClosed ||
			!(isAsked || (hasTyped && now.whileTyping)) ||
			(line.text.trim() === '' && !isAsked)
		) {
			look++;

			return show(undefined);
		}

		void compute();
	};

	const take = (at: number) => {
		const one = shown?.suggestions[at];

		if (!one || !line) return;

		const keys = keysOf(one, line.text, written, shell);

		if (keys === undefined) return;

		// what is written with it is of the person: what follows is suggested too
		hasTyped = true;
		look++;
		show(undefined);
		write(keys);
	};

	const move = (at: number, isIn: boolean) => {
		if (shown) present({ ...shown, at, isIn });
	};

	const close = () => {
		isClosed = true;
		isAsked = false;
		stopWalk();
		look++;
		show(undefined);
	};

	/** Goes over the folder that is on show. */
	const goUp = () => {
		const { raw, word } = written;
		const up = upFrom(word);

		if (up === word) return;

		const text = up === '' ? '' : quoted(up, shell);

		if (text !== undefined) write(keysFor(raw, text));
	};

	/** The keys of a list of folders, which was opened on purpose. */
	const walkKey = (key: string, { at, isIn, suggestions }: Completion) => {
		switch (key) {
			case 'ArrowDown':
				move(isIn ? (at + 1) % suggestions.length : 0, true);

				return true;
			case 'ArrowLeft':
				goUp();

				return true;
			case 'ArrowRight':
			case 'Tab':
				// a file ends the path; a folder goes on in it
				if (suggestions[at].kind !== 'folder') stopWalk();
				take(at);

				return true;
			case 'ArrowUp':
				if (isIn) move(Math.max(at - 1, 0), true);

				return true;
			case 'Enter': {
				const isChosen = isIn || folderIn(written.word) !== written.word;

				// it writes the path, and never runs the line
				stopWalk();
				if (isChosen) take(at);
				hasTyped = false;
				isAsked = false;
				look++;
				show(undefined);

				return true;
			}
			case 'Escape':
				close();

				return true;
			default:
				return false;
		}
	};

	/** The one the keys take: what the grey text shows, when there is no list. */
	const chosen = () => {
		if (!shown) return 0;
		if (shown.hasList || shown.isIn) return shown.at;

		const past = shown.suggestions.findIndex(({ kind }) => kind === 'past');

		return past === -1 || (line?.text.length ?? 0) < 2 ? shown.at : past;
	};

	return {
		close,
		follow: (next, at) => {
			const isNew = at !== turn;
			const isSame =
				!isNew &&
				next?.text === line?.text &&
				next?.x === line?.x &&
				next?.y === line?.y &&
				next?.isInside === line?.isInside &&
				next?.isForetold === line?.isForetold;

			if (isSame) return;
			if (isNew) {
				turn = at;
				found = new Map();
				asking = new Set();
				isClosed = false;
				isAsked = false;
				hasTyped = false;
				stopWalk();
			}
			line = next;
			refresh();
		},
		key: (event) => {
			const now = config();

			if (event.isComposing || !now || !line) return false;

			const isPlain = !(
				event.ctrlKey ||
				event.altKey ||
				event.metaKey ||
				event.shiftKey
			);

			if (shown?.folder !== undefined && isPlain)
				return walkKey(event.key, shown);
			if (
				event.key === 'Tab' &&
				isPlain &&
				now.paths &&
				!line.isInside &&
				line.text.trim() !== ''
			) {
				const isTaken = shown && now.acceptTab;

				if (!isTaken || shown?.suggestions[chosen()].kind === 'folder') {
					walked = readLine(line.text, shell).words.length;
					isClosed = false;
					if (isTaken) take(chosen());
					else {
						isTabHeld = true;
						refresh();
					}

					return true;
				}
			}
			if (!now.enabled) return false;
			if (isOpenKey(event)) {
				isClosed = false;
				isAsked = true;
				refresh();

				return true;
			}
			if (!shown || !isPlain) return false;

			const { at, hasList, isIn, suggestions } = shown;

			switch (event.key) {
				case 'ArrowDown':
					if (!hasList) return false;
					move(isIn ? (at + 1) % suggestions.length : 0, true);

					return true;
				case 'ArrowRight':
					// where the shell foretells something, the key is its own
					if (!now.acceptRight || (line.isForetold && !isIn))
						return false;
					take(chosen());

					return true;
				case 'ArrowUp':
					if (!isIn) return false;
					move(Math.max(at - 1, 0), at > 0);

					return true;
				case 'Escape':
					close();

					return true;
				case 'Tab':
					if (!now.acceptTab) return false;
					take(chosen());

					return true;
				default:
					return false;
			}
		},
		point: (at) => move(at, true),
		take,
		typed: (data) => {
			if (isAnswer(data)) return;
			hasTyped = isWriting(data);
			// a key that goes along the line, or through its history, asks for nothing
			if (!hasTyped) isAsked = false;
		},
	};
};

