import { atom } from 'jotai';
import { ipc } from '../../../ipc/ipc.ts';
import { updateConfigAtom } from '../../../store/config.store.ts';
import { joinPath } from '../../files/files.model.ts';
import { loadHttpFilesAtom } from '../../http/http-files.store.ts';
import { loadSecretsAtom } from '../../secrets/secrets.store.ts';
import { newApiDraftAtom } from '../client/api.store.ts';
import { type ImportPlan } from './draft.model.ts';

/** A secret of what is imported, as the person left it. */
export interface SecretToKeep {
	hosts: string[];
	name: string;
	note: string;
	value: string;
}

/** What to make of what was read. */
export interface ImportOrder {
	/** The folder the files go to; without one they are drafts. */
	folder: string | null;
	plan: ImportPlan;
	secrets: readonly SecretToKeep[];
	/** Whether its sets of values are made environments. */
	withEnvironments: boolean;
}

/** A name that is not taken in a folder: the same, or with a number. */
const freeName = (name: string, taken: ReadonlySet<string>) => {
	const plain = name.replace(/\.http$/u, '');
	let free = name;

	for (let count = 2; taken.has(free.toLowerCase()); count += 1)
		free = `${plain}-${count}.http`;

	return free;
};

/**
 * Makes what was imported: its files, its environments and its secrets. Nothing that is
 * there is written over. Gives where each file is.
 */
export const importAtom = atom(
	null,
	async (
		_get,
		set,
		{ folder, plan, secrets, withEnvironments }: ImportOrder,
	): Promise<string[]> => {
		const paths: string[] = [];

		// first the secrets: a file that names one that is not there does not work
		for (const { hosts, name, note, value } of secrets)
			await ipc().secrets.save(
				{ allowedHosts: hosts, allowRun: false, name, note },
				value,
			);

		if (secrets.length > 0) await set(loadSecretsAtom);

		if (withEnvironments && plan.environments.length > 0)
			await set(updateConfigAtom, (held) => ({
				...held,
				http: {
					...held.http,
					environments: [
						// what a person has in one of the same name stays as it is
						...held.http.environments.map((one) => {
							const more = plan.environments.find(
								({ name }) => name === one.name,
							);

							return more
								? {
										...one,
										variables: {
											...more.variables,
											...one.variables,
										},
									}
								: one;
						}),
						...plan.environments.filter(
							({ name }) =>
								!held.http.environments.some(
									(one) => one.name === name,
								),
						),
					],
				},
			}));

		if (folder === null)
			for (const { name, text } of plan.files)
				set(newApiDraftAtom, {
					name: name.replace(/\.http$/u, ''),
					text,
				});
		else {
			const taken = new Set(
				(await ipc().files.list(folder)).map(({ name }) =>
					name.toLowerCase(),
				),
			);

			for (const { name, text } of plan.files) {
				const free = freeName(name, taken);
				const path = joinPath(folder, free);

				taken.add(free.toLowerCase());
				await ipc().files.create(path, false);
				await ipc().files.write(path, text);
				paths.push(path);
			}

			await set(loadHttpFilesAtom);
		}

		return paths;
	},
);
