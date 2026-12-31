import { Button, Select } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { TemplateField } from '../../viewers/code/TemplateField.tsx';
import { type HttpAuth } from '../../viewers/http/http.model.ts';
import { type TemplateContext } from '../../viewers/http/template.model.ts';
import { isAuthWhole } from './auth.model.ts';
import { oauthsOf } from './oauth.model.ts';
import { oauthAskAtom } from './oauth.store.ts';
import { TokenStatus } from './TokenStatus.tsx';
import styles from './Access.module.css';

export interface AuthFieldsProps {
	auth: HttpAuth;
	context: TemplateContext;
	readOnly?: boolean;
	onChange: (auth: HttpAuth) => void;
}

/** What a request goes with when it is a token of OAuth 2: which one, and how it is. */
const TokenPicker = ({
	name,
	onPick,
	readOnly,
}: {
	name: string;
	onPick: (name: string) => void;
	readOnly?: boolean;
}) => {
	const texts = useAppTexts().access.auth;
	const http = useAtomValue(configOf('http'))?.http;
	const ask = useSetAtom(oauthAskAtom);

	if (!http) return null;

	const environment = http.environments.some(
		(one) => one.name === http.activeEnvironment,
	)
		? http.activeEnvironment
		: '';
	const tokens = oauthsOf(http, environment);
	const held = tokens.find(({ token }) => token.name === name);

	return (
		<>
			<div className={styles.token}>
				<Select
					aria-label={texts.token}
					disabled={readOnly || (tokens.length === 0 && !name)}
					onChange={(event) => onPick(event.target.value)}
					options={[
						...(name === ''
							? [{ label: texts.pick, value: '' }]
							: []),
						...tokens.map(({ token }) => ({
							label: token.name,
							value: token.name,
						})),
						...(name === '' || held
							? []
							: [{ label: texts.tokenGone(name), value: name }]),
					]}
					size='sm'
					value={name}
				/>
				{held && (
					<Button
						icon='edit'
						iconOnly
						onClick={() =>
							ask({
								environment: held.isShared ? '' : environment,
								name,
								onSaved: onPick,
							})
						}
						size='sm'
						variant='ghost'
					>
						{texts.editToken}
					</Button>
				)}
				<Button
					icon='plus'
					onClick={() => ask({ environment: '', onSaved: onPick })}
					size='sm'
					variant={tokens.length === 0 ? 'outlined' : 'ghost'}
				>
					{texts.newToken}
				</Button>
			</div>
			{tokens.length === 0 && !name && (
				<p className={styles.note}>{texts.noTokens}</p>
			)}
			{held && <TokenStatus environment={environment} name={name} />}
		</>
	);
};

/**
 * What a way to say who one is takes: a user and a password, a token, the keys of AWS.
 * While something is missing it says so.
 *
 * @param props - auth fields props
 *
 * @returns auth fields
 */
export const AuthFields = ({
	auth,
	context,
	onChange,
	readOnly,
}: AuthFieldsProps) => {
	const app = useAppTexts();
	const texts = app.access.auth;
	const field = (
		label: string,
		value: string,
		to: (text: string) => HttpAuth,
	) => (
		<div className={styles.half}>
			<span className={styles.caption}>{label}</span>
			<TemplateField
				context={context}
				label={label}
				onChange={(next) => onChange(to(next))}
				readOnly={readOnly}
				value={value}
			/>
		</div>
	);

	return (
		<>
			{auth.kind === 'bearer' &&
				field(app.http.auth.token, auth.token, (token) => ({
					...auth,
					token,
				}))}
			{(auth.kind === 'basic' || auth.kind === 'digest') && (
				<div className={styles.fields}>
					{field(app.http.auth.user, auth.user, (user) => ({
						...auth,
						user,
					}))}
					{field(
						app.http.auth.password,
						auth.password,
						(password) => ({
							...auth,
							password,
						}),
					)}
				</div>
			)}
			{auth.kind === 'aws' && (
				<div className={styles.fields}>
					{(
						[
							'accessKey',
							'secretKey',
							'region',
							'service',
							'session',
						] as const
					).map((part) => (
						<div key={part} style={{ display: 'contents' }}>
							{field(texts[part], auth[part], (value) => ({
								...auth,
								[part]: value,
							}))}
						</div>
					))}
				</div>
			)}
			{auth.kind === 'oauth2' && (
				<TokenPicker
					name={auth.name}
					onPick={(name) => onChange({ kind: 'oauth2', name })}
					readOnly={readOnly}
				/>
			)}
			{auth.kind === 'unknown' ? (
				<p className={styles.problem}>{texts.unknown}</p>
			) : (
				!isAuthWhole(auth) &&
				auth.kind !== 'oauth2' && (
					<p className={styles.note}>{texts.incomplete}</p>
				)
			)}
		</>
	);
};
