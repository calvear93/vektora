/*
 * What is known of each program, read when the program is first written: all together it
 * is about a megabyte, and most of it is never wanted.
 */
import { ipc } from '../../../ipc/ipc.ts';
import { type ModuleId } from './modules.model.ts';
import { SHELL, SMALL } from './small.ts';
import { readOwn, type Spec } from './spec.model.ts';

const DATA = import.meta.glob<Spec>('./data/*.json', { import: 'default' });

/** The programs of each module, by the names they are run by. */
const PROGRAMS: Readonly<Partial<Record<ModuleId, string>>> = {
	claude: 'claude',
	cloud: 'az gh',
	docker: 'docker docker-compose kubectl helm',
	git: 'git',
	machine: 'winget scoop fnm nvm wsl',
	native: 'cargo rustup dotnet',
	packages: 'npm pnpm yarn bun npx',
	python: 'python pip uv poetry',
	runtimes: 'node deno',
	ssh: 'ssh scp',
	tasks: 'make just docker docker-compose',
};

/** Other names of the same program. */
const ALSO: Readonly<Record<string, string>> = {
	bunx: 'npx',
	k: 'kubectl',
	pip3: 'pip',
	pnpx: 'npx',
	podman: 'docker',
	py: 'python',
	python3: 'python',
	sftp: 'ssh',
};

/** A program that is known, as it was written. */
export interface Program {
	/** The name what is known of it goes by. */
	id: string;
	/** The modules it is of: with none of them on, nothing is said of it. */
	modules: readonly string[];
}

/**
 * The program a word runs.
 *
 * @param word - the first word of a command: `git`, `C:\\tools\\git.exe`
 *
 * @returns the program; nothing for one that is not known
 */
export const programOf = (word: string): Program | undefined => {
	const name =
		word
			.split(/[/\\]/u)
			.at(-1)
			?.toLowerCase()
			.replace(/\.(?:bat|cmd|exe|ps1)$/u, '') ?? '';
	const id = Object.hasOwn(ALSO, name) ? ALSO[name] : name;
	const modules = Object.entries(PROGRAMS)
		.filter(([, names]) => names.split(' ').includes(id))
		.map(([module]) => module);

	if (modules.length > 0) return { id, modules };
	if (Object.hasOwn(SHELL, id)) return { id, modules: ['basic'] };

	return undefined;
};

/** Every program that is known, for the first word. */
export const KNOWN: ReadonlySet<string> = new Set(
	Object.values(PROGRAMS).flatMap((names) => names.split(' ')),
);

const kept = new Map<string, Spec>();

/**
 * What is known of a program, when it was read already.
 *
 * @param id - the program
 *
 * @returns it
 */
export const specNow = (id: string): Spec | undefined =>
	kept.get(id) ??
	(Object.hasOwn(SMALL, id) ? SMALL[id] : undefined) ??
	(Object.hasOwn(SHELL, id) ? SHELL[id] : undefined);

/**
 * Reads what is known of a program.
 *
 * @param id - the program
 *
 * @returns it; nothing when there is nothing to read
 */
export const readSpec = async (id: string) => {
	const now = specNow(id);
	const path = `./data/${id}.json`;

	if (now || !Object.hasOwn(DATA, path)) return now;

	const spec = await DATA[path]();

	kept.set(id, spec);

	return spec;
};

/** The programs of the person, with the files that could not be read. */
export interface OwnPrograms {
	specs: ReadonlyMap<string, Spec>;
	broken: string[];
}

let own: Promise<OwnPrograms> | undefined;

/**
 * Reads what the person wrote of their own programs.
 *
 * @param isAgain - whether to read the files again
 *
 * @returns the programs
 */
export const readOwnPrograms = (isAgain = false) => {
	if (isAgain) own = undefined;

	own ??= ipc()
		.completeOwn()
		.then((files) => {
			const specs = new Map<string, Spec>();
			const broken: string[] = [];

			for (const [name, text] of Object.entries(files))
				try {
					specs.set(
						name.toLowerCase(),
						readOwn(name, JSON.parse(text) as unknown),
					);
				} catch {
					broken.push(name);
				}

			return { broken, specs };
		})
		.catch(() => ({ broken: [], specs: new Map<string, Spec>() }));

	return own;
};
