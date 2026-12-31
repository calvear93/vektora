/*
 * The modules of what is completed: each one is turned on by itself, and has its programs.
 */
import { type CompletionConfig } from '../../../ipc/ipc.model.ts';

export const MODULES = [
	{ id: 'basic', programs: [] },
	{ id: 'git', programs: ['git'] },
	{ id: 'packages', programs: ['npm', 'pnpm', 'yarn', 'bun', 'npx'] },
	{ id: 'runtimes', programs: ['node', 'deno'] },
	{ id: 'python', programs: ['python', 'pip', 'uv', 'poetry'] },
	{ id: 'native', programs: ['cargo', 'rustup', 'dotnet'] },
	{ id: 'claude', programs: ['claude'] },
	{ id: 'tasks', programs: ['make', 'just', 'docker'] },
	{ id: 'ssh', programs: ['ssh', 'scp', 'sftp'] },
	{ id: 'docker', isOptIn: true, programs: ['docker', 'kubectl', 'helm'] },
	{ id: 'cloud', isOptIn: true, programs: ['az', 'gh'] },
	{
		id: 'machine',
		isOptIn: true,
		programs: ['winget', 'scoop', 'fnm', 'nvm', 'wsl'],
	},
	{ id: 'own', isOptIn: true, programs: [] },
] as const satisfies readonly {
	id: string;
	isOptIn?: boolean;
	programs: readonly string[];
}[];

export type ModuleId = (typeof MODULES)[number]['id'];

/**
 * Whether a module is on; the core looks at it too (`complete::is_on`).
 *
 * @param config - what is completed
 * @param id - the module
 *
 * @returns whether it is
 */
export const isModuleOn = (
	{ modules }: Pick<CompletionConfig, 'modules'>,
	id: string,
) => {
	const module = MODULES.find((one) => one.id === id);

	return (
		modules[id] ?? (module !== undefined && !('isOptIn' in module))
	);
};
