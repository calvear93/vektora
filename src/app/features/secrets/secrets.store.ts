import { errorWords } from '../../ipc/error-words.ts';
import { atom } from 'jotai';
import { type SecretInfo } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { environmentSecrets } from '../viewers/http/environments.model.ts';

/** What may be known of the secrets; nothing before they were asked for. */
export const secretsAtom = atom<SecretInfo[] | null>(null);

/** Why the secrets could not be read; nothing when they were. */
export const secretsProblemAtom = atom<string | null>(null);

/** Reads again what may be known of the secrets. */
export const loadSecretsAtom = atom(null, async (_get, set) => {
	try {
		set(secretsAtom, await ipc().secrets.list());
		set(secretsProblemAtom, null);
	} catch (error) {
		set(secretsProblemAtom, errorWords(error));
	}
});

/** Forgets the secrets of these that no environment names any more. */
export const forgetUnnamedAtom = atom(
	null,
	async (get, set, names: readonly string[]) => {
		const named = new Set(environmentSecrets(get(configAtom)?.http));
		const gone = names.filter((name) => !named.has(name));

		for (const name of gone)
			await ipc()
				.secrets.delete(name)
				.catch(() => undefined);

		if (gone.length > 0) await set(loadSecretsAtom);
	},
);
