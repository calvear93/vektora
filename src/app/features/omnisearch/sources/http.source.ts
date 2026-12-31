import { type AppTexts } from '../../../i18n/en.ts';
import { type HttpConfig, type SecretInfo } from '../../../ipc/ipc.model.ts';
import { type ListedFile } from '../../http/http-files.store.ts';
import { environmentSecrets } from '../../viewers/http/environments.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

/** What requests are made with. */
export interface HttpSources {
	/** The files of requests of the folder on show. */
	files: readonly ListedFile[];
	http: HttpConfig | undefined;
	secrets: readonly SecretInfo[];
	texts: AppTexts;
}

export interface HttpHandlers {
	openRequest: (path: string, line: number) => void;
	openSecret: (secret: SecretInfo) => void;
	/** Opens the values of an environment; empty for the ones of every one. */
	openVariables: (environment: string) => void;
}

/**
 * The requests of the folder on show, the variables of each environment, and the
 * secrets, by their names: a value that is a secret is never told.
 *
 * @param sources - the files, the environments and the secrets
 * @param handlers - what opens each
 *
 * @returns the requests, the variables and the secrets
 */
export const httpItems = (
	{ files, http, secrets, texts }: HttpSources,
	handlers: HttpHandlers,
): SearchItem[] => {
	const { http: names, httpSettings, search } = texts;
	const ofVariables = new Set(environmentSecrets(http));

	return [
		...files.flatMap(({ name: file, path, requests }) =>
			requests.map(({ line, method, name, url }): SearchItem => ({
				id: `request:${path}:${name}`,
				action: search.actions.open,
				color: 'green',
				detail: file,
				icon: 'send',
				keywords: [method, url, 'http'],
				kind: 'request',
				label: name,
				scope: 'files',
				run: () => handlers.openRequest(path, line),
			})),
		),
		...[
			{ name: '', variables: http?.variables ?? {} },
			...(http?.environments ?? []),
		].flatMap((environment) =>
			Object.entries(environment.variables).map(
				([name, value]): SearchItem => ({
					id: `variable:${environment.name}:${name}`,
					action: search.actions.open,
					color: 'blue',
					icon: 'variable',
					kind: 'variable',
					label: name,
					scope: 'settings',
					detail: `${environment.name || httpSettings.every} · ${
						/^\{\{\s*secret:/u.test(value)
							? names.names.hidden
							: value
					}`,
					run: () => handlers.openVariables(environment.name),
				}),
			),
		),
		...secrets
			.filter(({ name }) => !ofVariables.has(name))
			.map((secret): SearchItem => ({
				id: `secret:${secret.name}`,
				action: search.actions.open,
				color: 'red',
				detail: secret.allowedHosts.join(', '),
				icon: 'key',
				kind: 'secret',
				label: secret.name,
				scope: 'settings',
				run: () => handlers.openSecret(secret),
			})),
	];
};
