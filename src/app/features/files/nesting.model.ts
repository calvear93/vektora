/** A file of a folder, as far as nesting goes: its name, and where it is. */
interface Named {
	kind: 'dir' | 'file';
	name: string;
	path: string;
}

/**
 * The files that go under another where the project says nothing: the ones a person
 * expects beside the file they were made from.
 */
export const USUAL_PATTERNS: Readonly<Record<string, string>> = {
	'*.cls': '${capture}.inc',
	'*.css': '${capture}.css.map, ${capture}.min.css',
	'*.js': '${capture}.js.map, ${capture}.min.js, ${capture}.d.ts, ${capture}.spec.js, ${capture}.test.js',
	'*.jsx':
		'${capture}.spec.jsx, ${capture}.test.jsx, ${capture}.module.css, ${capture}.stories.jsx',
	'*.ts': '${capture}.js, ${capture}.d.ts, ${capture}.js.map, ${capture}.spec.ts, ${capture}.test.ts',
	'*.tsx':
		'${capture}.spec.tsx, ${capture}.test.tsx, ${capture}.module.css, ${capture}.stories.tsx',
	'.env': '.env.*',
	'Cargo.toml': 'Cargo.lock',
	'package.json':
		'package-lock.json, bun.lock, bun.lockb, yarn.lock, pnpm-lock.yaml, .npmrc, .nvmrc',
	'tsconfig.json': 'tsconfig.*.json',
};

const escaped = (text: string) =>
	text.replaceAll(/[$()+.[\\\]^{|}]/gu, String.raw`\$&`);

// a pattern of names as a rule: `*` is any run of characters, and the first one is kept
const ruleOf = (pattern: string) =>
	new RegExp(
		`^${pattern
			.split('*')
			.map((part) => escaped(part).replaceAll('?', '.'))
			.join('(.*)')}$`,
		'iu',
	);

// what a child pattern stands for, once the parent that asks for it is known
const filled = (pattern: string, name: string, capture: string) => {
	const dot = name.lastIndexOf('.');
	const base = dot > 0 ? name.slice(0, dot) : name;

	return pattern
		.replaceAll('${capture}', capture)
		.replaceAll('${basename}', base)
		.replaceAll('${extname}', dot > 0 ? name.slice(dot + 1) : '')
		.replaceAll('${dirname}', '');
};

/**
 * The files of a folder that go under another of the same folder, as the patterns say
 * (the ones of `explorer.fileNesting.patterns` of VS Code): `a.spec.ts` under `a.ts`. A
 * file is under one other at most, the first that asks for it, and one that is under
 * another has none under it.
 *
 * @param entries - what the folder holds
 * @param patterns - the files that go under each one, by its pattern
 *
 * @returns for each file with others under it, by its path, those others
 */
export const nestOf = <T extends Named>(
	entries: readonly T[],
	patterns: Readonly<Record<string, string>>,
): Map<string, T[]> => {
	const files = entries.filter(({ kind }) => kind === 'file');
	const rules = Object.entries(patterns).map(([parent, children]) => ({
		children: children
			.split(',')
			.map((child) => child.trim())
			.filter((child) => child !== ''),
		parent: ruleOf(parent),
	}));
	// most of what is asked for is a name: it is looked for once, and not in each file
	const places = new Map<string, number[]>();

	for (const [at, { name }] of files.entries()) {
		const known = places.get(name.toLowerCase());

		if (known) known.push(at);
		else places.set(name.toLowerCase(), [at]);
	}

	const placesOf = (pattern: string) => {
		if (!/[*?]/u.test(pattern))
			return places.get(pattern.toLowerCase()) ?? [];

		const rule = ruleOf(pattern);

		return files.flatMap(({ name }, at) => (rule.test(name) ? [at] : []));
	};
	const nested = new Map<string, T[]>();
	const taken = new Set<string>();

	if (rules.length === 0 || files.length < 2) return nested;

	for (const file of files) {
		if (taken.has(file.path)) continue;

		const asked = rules.flatMap(({ children, parent }) => {
			const match = parent.exec(file.name);

			return match
				? children.map((child) =>
						filled(child, file.name, match[1] ?? ''),
					)
				: [];
		});

		if (asked.length === 0) continue;

		const under = [...new Set(asked.flatMap(placesOf))]
			.toSorted((a, b) => a - b)
			.flatMap((at) => files[at] ?? [])
			.filter(
				(other) =>
					other.path !== file.path &&
					!taken.has(other.path) &&
					!nested.has(other.path),
			);

		if (under.length === 0) continue;

		nested.set(file.path, under);
		for (const other of under) taken.add(other.path);
	}

	return nested;
};

/**
 * The file another one is under, in its folder.
 *
 * @param children - what each folder that was read holds
 * @param path - the file
 * @param patterns - the files that go under each one; none when nothing nests
 *
 * @returns the path of that file; nothing when it is under none
 */
export const holderOf = <T extends Named>(
	children: Readonly<Record<string, readonly T[]>>,
	path: string,
	patterns: Readonly<Record<string, string>> | undefined,
): string | undefined => {
	if (!patterns) return undefined;

	const beside = Object.values(children).find((entries) =>
		entries.some((entry) => entry.path === path),
	);

	return [...nestOf(beside ?? [], patterns)].find(([, under]) =>
		under.some((entry) => entry.path === path),
	)?.[0];
};

/** Where the braces that open at a place close; -1 when they do not. */
const closeOf = (pattern: string, from: number) => {
	let depth = 0;

	for (let at = from; at < pattern.length; at += 1) {
		if (pattern[at] === '{') depth += 1;
		if (pattern[at] === '}') depth -= 1;
		if (depth === 0) return at;
	}

	return -1;
};

/** What is between braces, by its commas: the ones of braces inside are of those. */
const choicesOf = (text: string) => {
	const choices = [''];
	let depth = 0;

	for (const letter of text) {
		if (letter === '{') depth += 1;
		if (letter === '}') depth -= 1;
		if (letter === ',' && depth === 0) choices.push('');
		else choices.push(`${choices.pop() ?? ''}${letter}`);
	}

	return choices;
};

const pathBody = (pattern: string): string => {
	const open = pattern.indexOf('{');
	const close = open === -1 ? -1 : closeOf(pattern, open);

	if (close !== -1)
		return [
			pathBody(pattern.slice(0, open)),
			`(?:${choicesOf(pattern.slice(open + 1, close))
				.map(pathBody)
				.join('|')})`,
			pathBody(pattern.slice(close + 1)),
		].join('');

	return [...pattern.matchAll(/\*\*\/|\*\*|[*?]|[^*?]+/gu)]
		.map(([part]) => {
			if (part === '**/') return '(?:.*/)?';
			if (part === '**') return '.*';
			if (part === '*') return '[^/]*';

			return part === '?' ? '[^/]' : escaped(part);
		})
		.join('');
};

// a pattern of paths as a rule: `**` goes through folders, `*` stays in one
const pathRule = (pattern: string) => {
	const plain = pattern.replace(/^\.?\//u, '').replace(/\/$/u, '');

	// what is in a folder that is left out is left out with it
	return new RegExp(`^(?:${pathBody(plain)})(?:/.*)?$`, 'iu');
};

/**
 * What tells whether a path is left out of the list, by the patterns of `files.exclude`
 * of VS Code: each is counted from the folder of the project.
 *
 * @param patterns - the patterns that are on
 * @param folder - the folder of the project
 *
 * @returns what says whether a path is left out
 */
export const excludedBy = (patterns: readonly string[], folder: string) => {
	const rules = patterns.map(pathRule);
	const root = folder.replaceAll('\\', '/').replace(/\/$/u, '');

	return (path: string) => {
		const whole = path.replaceAll('\\', '/');

		if (
			rules.length === 0 ||
			!whole.toLowerCase().startsWith(`${root.toLowerCase()}/`)
		)
			return false;

		const inner = whole.slice(root.length + 1);

		return rules.some((rule) => rule.test(inner));
	};
};
