/*
 * What is known of a program, and where in it a command is: its subcommand, the option
 * whose value is being written, what may come next.
 */

/** What a program or an option is given. The names are short: there are thousands. */
export interface SpecArg {
	/** Its name. */
	n?: string;
	t?: 'files' | 'folders';
	/** The values it takes. */
	v?: string[];
	/** Another command, with its own words. */
	c?: boolean;
	/** Fig looks for it by running something: `sources.model.ts` says what is done here. */
	g?: boolean;
	/** It may be left out. */
	q?: boolean;
	/** It is given as many times as one wants. */
	r?: boolean;
}

export interface SpecOption {
	n: string[];
	/** What it is for. */
	d?: string;
	a?: SpecArg[];
	/** The subcommands take it too. */
	p?: boolean;
	/** Its value goes after an `=`. */
	e?: boolean;
}

export interface Spec {
	n: string[];
	d?: string;
	s?: Spec[];
	o?: SpecOption[];
	a?: SpecArg[];
}

/** Where a command is. */
export interface Spot {
	/** The subcommand it is in. */
	node: Spec;
	/** Its name from the program: `remote add`; empty in the program itself. */
	path: string;
	/** Every option that can be given there. */
	options: SpecOption[];
	/** The ones that already were. */
	given: ReadonlySet<string>;
	/** The option whose value is being written. */
	option?: SpecOption;
	/** What is being written, when it is known. */
	arg?: SpecArg;
	/** Whether a subcommand may come here. */
	takesCommand: boolean;
	/** The words of a command of its own that begins here: `uv run python`. */
	inner?: string[];
}

const needsValue = (option: SpecOption | undefined) =>
	Boolean(option?.a?.[0]) && !option?.a?.[0].q && !option?.e;

const argAt = ({ a = [] }: Spec, place: number) => {
	const last = a.at(-1);

	return a[place] ?? (last?.r ? last : undefined);
};

/**
 * Goes through the words of a command.
 *
 * @param spec - what is known of the program
 * @param words - the words after its name, without the one being written
 *
 * @returns where the next word is
 */
export const walk = (spec: Spec, words: readonly string[]): Spot => {
	const path: string[] = [];
	const given = new Set<string>();
	let node = spec;
	let kept: SpecOption[] = [];
	let place = 0;
	let waiting: SpecOption | undefined;
	let isRest = false;

	const optionOf = (name: string) =>
		[...(node.o ?? []), ...kept].find(({ n }) => n.includes(name));

	for (const [at, word] of words.entries()) {
		if (waiting) {
			waiting = undefined;
			continue;
		}
		if (word === '--') {
			isRest = true;
			continue;
		}
		if (word.startsWith('-') && word.length > 1 && !isRest) {
			const [name] = word.split('=');
			const option = optionOf(name);

			for (const one of option?.n ?? [name]) given.add(one);
			if (!word.includes('=') && needsValue(option)) waiting = option;
			continue;
		}

		const next =
			place === 0 && !isRest
				? node.s?.find(({ n }) => n.includes(word))
				: undefined;

		if (next) {
			kept = [...kept, ...(node.o ?? []).filter(({ p }) => p)];
			path.push(next.n[0]);
			node = next;
			continue;
		}
		if (argAt(node, place)?.c)
			return {
				given,
				inner: words.slice(at),
				node,
				options: [],
				path: path.join(' '),
				takesCommand: false,
			};

		place++;
	}

	return {
		arg: waiting ? waiting.a?.[0] : argAt(node, place),
		given,
		node,
		option: waiting,
		options: isRest ? [] : [...(node.o ?? []), ...kept],
		path: path.join(' '),
		takesCommand: !waiting && place === 0 && !isRest,
	};
};

/** What a person writes of a program of theirs, in a file of its own. */
interface OwnSpec {
	name?: unknown;
	description?: unknown;
	subcommands?: unknown;
	options?: unknown;
	args?: unknown;
}

const textOf = (value: unknown) =>
	typeof value === 'string' && value !== '' ? value : undefined;

const listOf = (value: unknown): unknown[] =>
	Array.isArray(value) ? value : [];

const namesOf = (value: unknown) =>
	(Array.isArray(value) ? value : [value]).filter(
		(one): one is string =>
			typeof one === 'string' && /^\S+$/u.test(one),
	);

const ownArg = (value: unknown): SpecArg => {
	const { files, folders, name, values } = (value ?? {}) as Record<
		string,
		unknown
	>;

	return {
		n: textOf(name),
		r: true,
		t: folders === true ? 'folders' : files === true ? 'files' : undefined,
		v: listOf(values).filter((one) => typeof one === 'string'),
	};
};

/**
 * What a file of the person says of a program of theirs. What is not understood of it is
 * left out: the rest is still of use.
 *
 * @param name - the program, as its file is named
 * @param value - what the file holds
 * @param depth - how far down it is
 *
 * @returns what is known of the program
 */
export const readOwn = (name: string, value: unknown, depth = 0): Spec => {
	const { args, description, options, subcommands } = (value ??
		{}) as OwnSpec;

	return {
		a: listOf(args).map(ownArg),
		d: textOf(description),
		n: [name],
		o: listOf(options).flatMap((one) => {
			const held = (one ?? {}) as Record<string, unknown>;
			const n = namesOf(typeof one === 'string' ? one : held.name);
			const takes =
				Array.isArray(held.values) || held.files || held.folders;

			return n.length > 0
				? [
						{
							a: takes ? [ownArg({ ...held, name: '' })] : [],
							d: textOf(held.description),
							n,
						},
					]
				: [];
		}),
		s:
			depth > 5
				? []
				: listOf(subcommands).flatMap((one) => {
						const [own] = namesOf(
							typeof one === 'string'
								? one
								: (one as null | OwnSpec)?.name,
						);

						return own ? [readOwn(own, one, depth + 1)] : [];
					}),
	};
};
