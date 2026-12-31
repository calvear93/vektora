import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useMemo } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { secretsAtom } from '../../secrets/secrets.store.ts';
import {
	NEW_SECRET,
	secretAskAtom,
	variablesAskAtom,
} from '../../variables/variables.store.ts';
import { httpSessionAtom, prepareHttpAtom } from './http.store.ts';
import { type HttpEntry } from './http.model.ts';
import {
	hostOf,
	madeByRuns,
	secretsInUse,
	type TemplateContext,
	type TemplateVariable,
	variablesInUse,
} from './template.model.ts';

type MadeSecret = ReturnType<typeof madeByRuns>['secrets'][number];

export interface TemplateOptions {
	/** What the lines `@name = value` of the file say. */
	file?: Readonly<Record<string, string>>;
	/** The requests of the file: their answers may be read, and what they leave. */
	requests?: readonly HttpEntry[];
	/** The address it is for: a new secret is allowed for its host. */
	url?: string;
}

/**
 * What may be named in a request now: the variables of the settings, of the environment
 * in use, of the file and of the runs; the secrets, and what makes one that is missing.
 *
 * @param options - what the file adds
 *
 * @returns what may be named
 */
export const useTemplate = ({
	file,
	requests = [],
	url = '',
}: TemplateOptions): TemplateContext => {
	const texts = useAppTexts().http.names;
	const http = useAtomValue(configOf('http'))?.http;
	const secrets = useAtomValue(secretsAtom);
	const session = useAtomValue(httpSessionAtom);
	const prepare = useSetAtom(prepareHttpAtom);
	const askVariable = useSetAtom(variablesAskAtom);
	const askSecret = useSetAtom(secretAskAtom);
	const environment = http?.activeEnvironment ?? '';
	const made = madeByRuns(requests);
	const variables = variablesInUse({
		file,
		http,
		made: made.variables,
		session: session.variables,
	});
	const host = hostOf(url, variables);
	const answerKey = requests.flatMap(({ id }) => (id ? [id] : [])).join('\n');
	const secretKey = JSON.stringify([
		...session.secrets,
		...made.secrets.filter(
			({ name }) => !session.secrets.some((one) => one.name === name),
		),
	]);
	const variableKey = JSON.stringify(variables);

	useEffect(() => {
		void prepare();
	}, [environment, prepare]);

	// the editors are told only when something of it is another
	return useMemo(
		(): TemplateContext => ({
			answers: answerKey === '' ? [] : answerKey.split('\n'),
			secrets: secretsInUse(
				secrets,
				JSON.parse(secretKey) as MadeSecret[],
			),
			texts,
			variables: JSON.parse(variableKey) as TemplateVariable[],
			onCreate: (name, isSecret) => {
				if (isSecret)
					askSecret({
						isNew: true,
						secret: {
							...NEW_SECRET,
							allowedHosts: host ? [host] : [],
							name,
						},
					});
				else askVariable({ add: { name }, environment });
			},
		}),
		[
			answerKey,
			askSecret,
			askVariable,
			environment,
			host,
			secrets,
			secretKey,
			texts,
			variableKey,
		],
	);
};
