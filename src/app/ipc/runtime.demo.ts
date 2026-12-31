import { type FoundRuntime, type ShellRuntime } from './ipc.model.ts';

/** The Node every terminal of the preview starts with. */
const NODE = '22.11.0';

/** What the preview kept of what it was asked, for the checks. */
interface Preview {
	__vektoraRuntimes?: number;
}

/**
 * What the terminals of the preview run their code with. A folder is a project by its
 * name: one with `legacy` asks for an older Node, one with `python` or `bun` is of
 * those, and one with `plain` asks for nothing.
 *
 * @returns what is asked of a terminal, and what changes the Node of one
 */
export const createDemoRuntime = () => {
	const versions = new Map<number, string>();
	const preview = globalThis as Preview;

	return {
		/**
		 * What a terminal runs the code of a folder with.
		 *
		 * @param id - the terminal
		 * @param folder - the folder
		 *
		 * @returns what the core would find
		 */
		of: (id: number, folder = ''): Promise<ShellRuntime> => {
			const version = versions.get(id) ?? NODE;
			const isPlain = folder.includes('plain');
			const others: FoundRuntime[] = [
				{
					kind: 'bun' as const,
					path: 'C:/Users/demo/.bun/bin/bun.exe',
					version: '1.3.4',
				},
				{
					kind: 'deno' as const,
					path: 'C:/Users/demo/.deno/bin/deno.exe',
					version: '2.5.1',
				},
				{
					kind: 'python' as const,
					path: 'C:/Python312/python.exe',
					version: null,
				},
			].filter(({ kind }) => folder.includes(kind));

			preview.__vektoraRuntimes = (preview.__vektoraRuntimes ?? 0) + 1;

			return Promise.resolve({
				engines: isPlain ? null : '>=20',
				isInitial: false,
				asked: isPlain
					? null
					: {
							file: '.nvmrc',
							text: folder.includes('legacy') ? '18.20' : '22',
						},
				programs: [
					{
						kind: 'node',
						path: `C:/Users/demo/AppData/Local/fnm_multishells/${id}/node.exe`,
						version,
					},
					...others,
				],
			});
		},
		/**
		 * Gives a terminal another Node, as a version manager does.
		 *
		 * @param id - the terminal
		 * @param version - the version
		 */
		use: (id: number, version: string) => {
			versions.set(id, version);
		},
	};
};
