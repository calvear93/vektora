#!/usr/bin/env node
/**
 * Writes what the terminal knows of each program (its subcommands, its options and what
 * they are for) from the data of Fig (MIT, https://github.com/withfig/autocomplete).
 *
 *   npm pack @withfig/autocomplete   # in a folder of its own, and unpack it
 *   node scripts/completions.mjs <folder of the package>
 *
 * The modules of the package are code of others: they are read by a process of their own
 * that can only read that folder, and what they give is kept as data. What Fig finds out by
 * running commands is left out: `sources.model.ts` says what the app looks for instead.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Each program, and what is left out of it: too much, or too seldom used. */
const PROGRAMS = {
	git: {},
	npm: {},
	pnpm: {},
	yarn: {},
	bun: {},
	npx: {},
	node: {},
	deno: {},
	python: {},
	pip: {},
	uv: {},
	poetry: {},
	cargo: {},
	rustup: {},
	dotnet: {},
	make: {},
	just: {},
	docker: {},
	'docker-compose': {},
	kubectl: {},
	helm: {},
	ssh: {},
	scp: {},
	gh: {},
	fnm: {},
	nvm: {},
};

/** The name each command is told by, when it has a shorter one too. */
const TOLD = [
	'add', 'build', 'create', 'dependency', 'history', 'install', 'list', 'login',
	'remove', 'uninstall',
];

/** What is wanted most of each program, which goes first. */
const FIRST = {
	cargo: 'run build test check add clippy fmt',
	docker: 'ps compose run exec logs images build stop start rm pull',
	'docker compose': 'up down logs ps exec build restart stop',
	dotnet: 'run build test restore add new publish watch',
	gh: 'pr issue repo run auth',
	git: 'status switch add commit push pull checkout branch diff log stash merge fetch rebase restore reset show tag remote',
	kubectl: 'get describe logs apply exec delete config port-forward rollout scale',
	npm: 'run install test start uninstall update ci exec outdated',
	pip: 'install list uninstall freeze show',
	pnpm: 'run install add remove update test dlx exec why outdated',
	poetry: 'run install add remove update',
	uv: 'run add sync pip venv remove',
	yarn: 'run add install remove upgrade',
	bun: 'run install add remove test build',
};

/**
 * What Fig does not have, by where it goes: its names, and what it is for. An option that
 * ends in `=` is given something after it.
 */
const ADDED = {
	'cargo build': { '--release,-r': 'Build optimized' },
	cargo: {
		clippy: 'Check the code for common mistakes',
		fmt: 'Format the code',
	},
	dotnet: { watch: 'Run again when a file changes' },
	'git log': {
		'--all': 'Of every branch',
		'--graph': 'Draw the branches beside the commits',
		'--since=': 'Newer than a date',
		'-n=': 'How many commits',
	},
	node: {
		'--import=': 'Load a module first',
		'--run=': 'Run a script of the package.json',
		'--test': 'Run the tests',
	},
	npm: { exec: 'Run a command of a package' },
	pip: { check: 'Check that the installed packages fit together' },
	'pip install': {
		'--editable,-e': 'Install a project in editable mode',
		'--no-cache-dir': 'Do not use the cache',
		'--pre': 'Take versions that are not final too',
		'--upgrade,-U': 'Take the newest version',
		'--user': 'Install only for this user',
	},
	pnpm: { dlx: 'Run a package without installing it' },
	'pnpm install': {
		'--frozen-lockfile': 'Take exactly what the lockfile says',
		'--offline': 'Take only what is in the store',
		'--prod': 'Leave out what is for development',
	},
};
const OUT = 'src/app/features/terminal/complete/data';

/** Runs in the process of its own: tells a spec as plain data. */
const reader = async (url, name) => {
	const LONGEST = 110;
	const list = (value) =>
		value === undefined || value === null
			? []
			: Array.isArray(value)
				? value
				: [value];
	const brief = (text) => {
		if (typeof text !== 'string') return undefined;

		const line = text.replaceAll(/\s+/gu, ' ').trim();
		const first = /^.*?[.](?= [A-Z])/u.exec(line)?.[0] ?? line;
		const cut =
			first.length > LONGEST
				? `${first.slice(0, LONGEST).replace(/\s+\S*$/u, '')}…`
				: first;

		return cut.replace(/(?<![.])[.]$/u, '') || undefined;
	};
	const clean = (value) =>
		Object.fromEntries(
			Object.entries(value).filter(
				([, held]) =>
					held !== undefined &&
					held !== false &&
					!(Array.isArray(held) && held.length === 0),
			),
		);
	const valueOf = (one) =>
		typeof one === 'string'
			? one
			: (one.insertValue ?? list(one.name)[0] ?? one.displayName);
	const argOf = (arg) => {
		const templates = [
			...list(arg.template),
			...list(arg.generators).flatMap((one) => list(one?.template)),
		];

		return clean({
			n: arg.name,
			t: templates.includes('filepaths')
				? 'files'
				: templates.includes('folders')
					? 'folders'
					: undefined,
			v: [
				...new Set(
					list(arg.suggestions)
						.map(valueOf)
						.filter(
							(one) =>
								typeof one === 'string' &&
								one !== '' &&
								!/[\s{}]/u.test(one),
						),
				),
			],
			c: arg.isCommand === true,
			g: list(arg.generators).length > 0 && templates.length === 0,
			q: arg.isOptional === true,
			r: arg.isVariadic === true,
		});
	};
	const optionOf = (option) =>
		clean({
			n: list(option.name).map((one) => one.replace(/[=[<].*$/u, '')),
			d: brief(option.description),
			a: list(option.args).map(argOf),
			p: option.isPersistent === true,
			e: Boolean(option.requiresSeparator || option.requiresEquals),
		});
	const loaded = async (spec) => {
		if (typeof spec.loadSpec !== 'string') return spec;

		try {
			const held = (await import(new URL(`${spec.loadSpec}.js`, url).href))
				.default;

			return { ...held, ...spec, loadSpec: undefined };
		} catch {
			return spec;
		}
	};
	const nodeOf = async (given, depth) => {
		const spec = await loaded(given);

		return clean({
			n: list(spec.name),
			d: brief(spec.description),
			s:
				depth > 4
					? []
					: await Promise.all(
							list(spec.subcommands)
								.filter((one) => !one.hidden && !one.deprecated)
								.map((one) => nodeOf(one, depth + 1)),
						),
			o: list(spec.options)
				.filter((one) => !one.hidden && !one.deprecated)
				.map(optionOf),
			a: list(spec.args).map(argOf),
		});
	};
	const held = (await import(url)).default;
	const spec = typeof held === 'function' ? await held() : held;

	process.stdout.write(
		JSON.stringify({ ...(await nodeOf(spec, 0)), n: [name] }),
	);
};

const root = process.argv[2] && realpathSync(resolve(process.argv[2]));

if (!root) throw new Error('usage: completions.mjs <folder of the package>');

mkdirSync(OUT, { recursive: true });

/** Puts in a spec what Fig does not have, and the names that say more first. */
const completed = (spec) => {
	const order = (node) => {
		const told = node.n.find((name) => TOLD.includes(name));

		if (told) node.n = [told, ...node.n.filter((name) => name !== told)];
		for (const inner of node.s ?? []) order(inner);
	};

	order(spec);
	for (const [place, added] of Object.entries(ADDED)) {
		const [program, ...path] = place.split(' ');

		if (program !== spec.n[0]) continue;

		const node = path.reduce(
			(at, name) => at.s.find(({ n }) => n.includes(name)),
			spec,
		);

		for (const [names, d] of Object.entries(added)) {
			const list = names.startsWith('-')
				? (node.o ??= [])
				: (node.s ??= []);
			const n = names.replace('=', '').split(',');
			const a = names.endsWith('=') ? [{ n: 'value' }] : undefined;

			if (!list.some((one) => one.n.some((name) => n.includes(name))))
				list.push({ n, d, a });
		}
	}

	for (const [place, names] of Object.entries(FIRST)) {
		const [program, ...path] = place.split(' ');

		if (program !== spec.n[0]) continue;

		const node = path.reduce(
			(at, name) => at.s.find(({ n }) => n.includes(name)),
			spec,
		);
		const wanted = names.split(' ');
		const rank = ({ n }) => {
			const at = wanted.indexOf(n[0]);

			return at === -1 ? wanted.length : at;
		};

		node.s = node.s.toSorted((one, other) => rank(one) - rank(other));
	}

	return spec;
};

for (const name of Object.keys(PROGRAMS)) {
	const url = pathToFileURL(join(root, 'build', `${name}.js`)).href;
	const text = execFileSync(
		process.execPath,
		[
			'--permission',
			`--allow-fs-read=${root}`,
			'--input-type=module',
			'--eval',
			`await (${reader.toString()})(${JSON.stringify(url)}, ${JSON.stringify(name)})`,
		],
		{
			// nothing of the environment of the person is given to it
			env: { SystemRoot: process.env.SystemRoot ?? '' },
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'pipe'],
			timeout: 20_000,
		},
	);

	writeFileSync(
		join(OUT, `${name}.json`),
		`${JSON.stringify(completed(JSON.parse(text)))}\n`,
	);
	console.log(name, Math.round(text.length / 1024), 'KB');
}
