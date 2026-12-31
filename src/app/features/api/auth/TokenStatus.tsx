import { errorWords } from '../../../ipc/error-words.ts';
import {
	Badge,
	Button,
	CopyButton,
	Icon,
	toast,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { needsLogin } from './oauth.model.ts';
import {
	forgetTokenAtom,
	loadTokensAtom,
	loginAtom,
	loginsAtom,
	stopLoginAtom,
	tokenKey,
	tokensAtom,
} from './oauth.store.ts';
import styles from './Access.module.css';

export interface TokenStatusProps {
	/** The environment it is used in; empty for none. */
	environment: string;
	name: string;
}

const TONES = {
	ended: 'warning',
	missing: 'neutral',
	ready: 'success',
	renewable: 'success',
} as const;

const fail = (error: unknown) =>
	toast(errorWords(error), {
		tone: 'danger',
	});

/**
 * How a token of OAuth 2 is, and what is done with it: to log in, with the code that is
 * written in another device when it goes that way, or to log out.
 *
 * @param props - token status props
 *
 * @returns token status
 */
export const TokenStatus = ({ environment, name }: TokenStatusProps) => {
	const texts = useAppTexts().access.tokens;
	const { locale } = useLocale();
	const token = useAtomValue(tokensAtom)[environment]?.find(
		(one) => one.name === name,
	);
	const login = useAtomValue(loginsAtom)[tokenKey(environment, name)];
	const load = useSetAtom(loadTokensAtom);
	const logIn = useSetAtom(loginAtom);
	const stop = useSetAtom(stopLoginAtom);
	const forget = useSetAtom(forgetTokenAtom);
	const at = { environment, name };

	useEffect(() => {
		void load(environment);
	}, [environment, load, name]);

	if (login)
		return (
			<div className={styles.login} role='status'>
				{login.code ? (
					<>
						<p>{texts.device(login.code.url)}</p>
						<div className={styles.code}>
							<strong>{login.code.userCode}</strong>
							<CopyButton value={login.code.userCode} />
							<Button
								icon='external-link'
								onClick={() =>
									void ipc()
										.files.openExternal(
											login.code?.completeUrl ??
												login.code?.url ??
												'',
										)
										.catch(fail)
								}
								size='sm'
								variant='outlined'
							>
								{texts.codeOpen}
							</Button>
						</div>
					</>
				) : (
					<p>{texts.waiting}</p>
				)}
				<Button
					onClick={() => void stop(at).catch(fail)}
					size='sm'
					variant='ghost'
				>
					{texts.cancel}
				</Button>
			</div>
		);

	if (!token) return null;

	const isAsking = needsLogin(token);

	return (
		<div className={styles.status}>
			<Badge dot tone={TONES[token.status]}>
				{texts.status[token.status]}
			</Badge>
			{token.ends !== undefined && token.status === 'ready' && (
				<span className={styles.soft}>
					{texts.ends(
						new Date(token.ends * 1000).toLocaleString(locale, {
							dateStyle: 'short',
							timeStyle: 'short',
						}),
					)}
				</span>
			)}
			<Button
				onClick={() => void logIn(at).catch(fail)}
				size='sm'
				variant={isAsking ? 'solid' : 'ghost'}
			>
				{token.status === 'missing' ? texts.login : texts.loginAgain}
			</Button>
			{token.status !== 'missing' && (
				<Button
					onClick={() => void forget(at).catch(fail)}
					size='sm'
					title={texts.forgetHint}
					variant='ghost'
				>
					{texts.forget}
				</Button>
			)}
			{token.problem && (
				<p className={styles.problem}>
					<Icon name='alert-triangle' size='sm' /> {token.problem}
				</p>
			)}
		</div>
	);
};
