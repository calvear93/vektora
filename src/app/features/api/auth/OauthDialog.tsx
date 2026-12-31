import {
	Button,
	Field,
	FormDialog,
	Input,
	Select,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type HttpConfig, type OauthConfig } from '../../../ipc/ipc.model.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { loadSecretsAtom, secretsAtom } from '../../secrets/secrets.store.ts';
import { NEW_SECRET, secretAskAtom } from '../../variables/variables.store.ts';
import { GRANTS, newOauth, oauthProblems, usesField } from './oauth.model.ts';
import {
	loadTokensAtom,
	type OauthAsk,
	oauthAskAtom,
	putToken,
} from './oauth.store.ts';
import styles from './Access.module.css';

/** The secret a text names: nothing when it names none. */
const secretIn = (text: string) =>
	/^\{\{\s*secret:\s*(?<name>\w+)\s*\}\}$/u.exec(text)?.groups?.['name'] ??
	'';

const linesIn = (text: string) =>
	text
		.split(/[\n,]/u)
		.map((line) => line.trim())
		.filter(Boolean);

const parametersIn = (text: string) =>
	Object.fromEntries(
		text
			.split('\n')
			.map((line) => /^\s*(?<name>[^\s=]+)\s*=(?<value>.*)$/u.exec(line))
			.flatMap((match) =>
				match?.groups
					? [[match.groups['name'], match.groups['value']!.trim()]]
					: [],
			),
	) as Record<string, string>;

const tokensOf = (http: HttpConfig, environment: string) =>
	(environment === ''
		? http.auth
		: http.environments.find(({ name }) => name === environment)?.auth) ??
	[];

interface FormProps {
	ask: OauthAsk;
	http: HttpConfig;
	onClose: () => void;
}

/**
 * The form of a token of OAuth 2: how it is got, who asks for it, and where it may be
 * sent. The secret of the client is named, never written.
 *
 * @param props - form props
 *
 * @returns form of a token
 */
const OauthForm = ({ ask, http, onClose }: FormProps) => {
	const texts = useAppTexts().access.tokens;
	const updateConfig = useSetAtom(updateConfigAtom);
	const secrets = useAtomValue(secretsAtom) ?? [];
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const loadTokens = useSetAtom(loadTokensAtom);
	const askSecret = useSetAtom(secretAskAtom);
	const [environment, setEnvironment] = useState(ask.environment);
	const [token, setToken] = useState<OauthConfig>(
		() =>
			tokensOf(http, ask.environment).find(
				({ name }) => name === ask.name,
			) ?? newOauth(''),
	);
	const [hosts, setHosts] = useState(() => token.hosts.join('\n'));
	const [parameters, setParameters] = useState(() =>
		Object.entries(token.parameters)
			.map(([name, value]) => `${name} = ${value}`)
			.join('\n'),
	);
	const write = (change: Partial<OauthConfig>) =>
		setToken((held) => ({ ...held, ...change }));
	const secret = secretIn(token.clientSecret);
	const has = (field: keyof OauthConfig) => usesField(token.grant, field);

	useEffect(() => {
		void loadSecrets();
	}, [loadSecrets]);

	const submit = async () => {
		const made = {
			...token,
			hosts: linesIn(hosts),
			name: token.name.trim(),
			parameters: parametersIn(parameters),
		};
		const [wrong] = oauthProblems(made);

		if (wrong)
			throw new Error(
				texts.problems[wrong as keyof typeof texts.problems] ?? wrong,
			);

		const isSame =
			ask.name === made.name && ask.environment === environment;

		if (
			!isSame &&
			tokensOf(http, environment).some(({ name }) => name === made.name)
		)
			throw new Error(texts.taken);

		await updateConfig((config) => ({
			...config,
			http: putToken(
				config.http,
				made,
				environment,
				ask.name === undefined
					? undefined
					: { environment: ask.environment, name: ask.name },
			),
		}));
		await loadTokens(http.activeEnvironment);
		ask.onSaved?.(made.name);
		onClose();
	};

	const line = (
		field:
			| 'authorizationUrl'
			| 'clientId'
			| 'deviceUrl'
			| 'redirectUrl'
			| 'scope'
			| 'tokenUrl',
		label: string,
		rest: {
			hint?: string;
			isOptional?: boolean;
			placeholder?: string;
		} = {},
	) => (
		<Field
			hint={rest.hint}
			label={label}
			optional={rest.isOptional}
			required={!rest.isOptional}
		>
			<Input
				onChange={(event) => write({ [field]: event.target.value })}
				placeholder={rest.placeholder}
				required={!rest.isOptional}
				spellCheck={false}
				value={token[field]}
			/>
		</Field>
	);

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			title={
				ask.name === undefined
					? texts.addTitle
					: texts.editTitle(ask.name)
			}
		>
			<div className={styles.form}>
				<div className={styles.pair}>
					<Field label={texts.name} required>
						<Input
							onChange={(event) =>
								write({ name: event.target.value })
							}
							required
							spellCheck={false}
							value={token.name}
						/>
					</Field>
					{http.environments.length > 0 && (
						<Field label={texts.environment}>
							<Select
								onChange={(event) =>
									setEnvironment(event.target.value)
								}
								options={[
									{ label: texts.every, value: '' },
									...http.environments.map(({ name }) => ({
										label: name,
										value: name,
									})),
								]}
								value={environment}
							/>
						</Field>
					)}
				</div>
				<Field label={texts.grant}>
					<Select
						onChange={(event) =>
							write({
								grant: event.target
									.value as OauthConfig['grant'],
							})
						}
						options={GRANTS.map((grant) => ({
							label: texts.grants[grant],
							value: grant,
						}))}
						value={token.grant}
					/>
				</Field>
				{has('authorizationUrl') &&
					line('authorizationUrl', texts.authorizationUrl, {
						placeholder: 'https://login.example.com/authorize',
					})}
				{has('deviceUrl') &&
					line('deviceUrl', texts.deviceUrl, {
						placeholder: 'https://login.example.com/device',
					})}
				{line('tokenUrl', texts.tokenUrl, {
					placeholder: 'https://login.example.com/token',
				})}
				{line('clientId', texts.clientId)}
				<Field
					hint={texts.secretHint}
					label={texts.clientSecret}
					optional={token.grant !== 'clientCredentials'}
					required={token.grant === 'clientCredentials'}
				>
					<Select
						onChange={(event) =>
							write({
								clientSecret: event.target.value
									? `{{secret:${event.target.value}}}`
									: '',
							})
						}
						options={[
							{ label: texts.noSecret, value: '' },
							...secrets.map(({ name }) => ({
								label: name,
								value: name,
							})),
							// one that is not there any more is still what it says
							...(secret &&
							!secrets.some(({ name }) => name === secret)
								? [{ label: secret, value: secret }]
								: []),
						]}
						value={secret}
					/>
				</Field>
				<div>
					<Button
						icon='key'
						onClick={() => {
							const host = URL.canParse(token.tokenUrl)
								? new URL(token.tokenUrl).hostname
								: '';

							askSecret({
								isNew: true,
								secret: {
									...NEW_SECRET,
									allowedHosts: host ? [host] : [],
								},
							});
						}}
						size='sm'
						variant='ghost'
					>
						{texts.newSecret}
					</Button>
				</div>
				<Field hint={texts.hostsHint} label={texts.hosts} required>
					<Textarea
						onChange={(event) => setHosts(event.target.value)}
						required
						rows={2}
						spellCheck={false}
						value={hosts}
					/>
				</Field>
				{line('scope', texts.scope, {
					isOptional: true,
					placeholder: 'read write',
				})}
				{has('redirectUrl') &&
					line('redirectUrl', texts.redirectUrl, {
						hint: texts.redirectHint,
						isOptional: true,
						placeholder: 'http://127.0.0.1:8400/callback',
					})}
				<Field label={texts.credentialsIn}>
					<Select
						onChange={(event) =>
							write({
								credentialsIn: event.target
									.value as OauthConfig['credentialsIn'],
							})
						}
						options={(['header', 'body'] as const).map((value) => ({
							label: texts.credentials[value],
							value,
						}))}
						value={token.credentialsIn}
					/>
				</Field>
				<Field
					hint={texts.parametersHint}
					label={texts.parameters}
					optional
				>
					<Textarea
						onChange={(event) => setParameters(event.target.value)}
						rows={2}
						spellCheck={false}
						value={parameters}
					/>
				</Field>
			</div>
		</FormDialog>
	);
};

/**
 * The form of a token of OAuth 2, wherever it is asked for.
 *
 * @returns the form while it is open
 */
export const OauthDialog = () => {
	const [ask, setAsk] = useAtom(oauthAskAtom);
	const http = useAtomValue(configOf('http'))?.http;

	return ask && http ? (
		<OauthForm ask={ask} http={http} onClose={() => setAsk(null)} />
	) : null;
};
