import { errorWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	Button,
	Checkbox,
	Dialog,
	Field,
	FormDialog,
	Input,
	useConfirm,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Cookie } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { ListPager } from '../../lists/ListPager.tsx';
import { usePages } from '../../lists/pages.hook.ts';
import { cookiesAskAtom } from '../asks.store.ts';
import { cookiesOf } from '../network/network.model.ts';
import { byDomain, cookieProblems, newCookie } from './jar.model.ts';
import access from '../auth/Access.module.css';
import styles from './Cookies.module.css';

const reason = errorWords;

/** A moment as a field of the form takes it, in the time of this computer. */
const toField = (seconds: number | undefined) => {
	if (seconds === undefined) return '';

	const date = new Date(seconds * 1000);

	return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
		.toISOString()
		.slice(0, 16);
};

interface CookieFormProps {
	/** The cookie as it is; nothing for a new one. */
	cookie?: Cookie;
	environment: string;
	onClose: () => void;
	onSaved: (cookies: Cookie[]) => void;
}

const CookieForm = ({
	cookie: before,
	environment,
	onClose,
	onSaved,
}: CookieFormProps) => {
	const texts = useAppTexts().access.jar;
	const [cookie, setCookie] = useState(() => before ?? newCookie());
	const write = (change: Partial<Cookie>) =>
		setCookie((held) => ({ ...held, ...change }));

	const submit = async () => {
		const made = {
			...cookie,
			domain: cookie.domain.trim(),
			name: cookie.name.trim(),
		};
		const [wrong] = cookieProblems(made);

		if (wrong)
			throw new Error(
				texts.problems[wrong as keyof typeof texts.problems] ?? wrong,
			);

		onSaved(await ipc().cookies.save(environment, made, before));
		onClose();
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			title={before ? texts.editTitle(before.name) : texts.addTitle}
		>
			<div className={access.form}>
				<div className={access.pair}>
					<Field label={texts.name} required>
						<Input
							onChange={(event) =>
								write({ name: event.target.value })
							}
							required
							spellCheck={false}
							value={cookie.name}
						/>
					</Field>
					<Field label={texts.domain} required>
						<Input
							onChange={(event) =>
								write({ domain: event.target.value })
							}
							placeholder='api.example.com'
							required
							spellCheck={false}
							value={cookie.domain}
						/>
					</Field>
				</div>
				<Field label={texts.value}>
					<Input
						autoComplete='off'
						onChange={(event) =>
							write({ value: event.target.value })
						}
						spellCheck={false}
						value={cookie.value}
					/>
				</Field>
				<div className={access.pair}>
					<Field label={texts.path} required>
						<Input
							onChange={(event) =>
								write({ path: event.target.value })
							}
							required
							spellCheck={false}
							value={cookie.path}
						/>
					</Field>
					<Field label={texts.expires} optional>
						<Input
							onChange={(event) => {
								const at = Date.parse(event.target.value);

								write({
									expires: Number.isNaN(at)
										? undefined
										: Math.round(at / 1000),
								});
							}}
							type='datetime-local'
							value={toField(cookie.expires)}
						/>
					</Field>
				</div>
				{(['secure', 'httpOnly', 'hostOnly'] as const).map((rule) => (
					<Checkbox
						checked={cookie[rule]}
						key={rule}
						onChange={(event) =>
							write({ [rule]: event.target.checked })
						}
					>
						{texts[rule]}
					</Checkbox>
				))}
			</div>
		</FormDialog>
	);
};

/**
 * The cookies the sites gave in the environment in use, by site: they are read, changed,
 * added and deleted.
 *
 * @returns the dialog while it is open
 */
export const CookiesDialog = () => {
	const texts = useAppTexts();
	const jar = texts.access.jar;
	const { locale } = useLocale();
	const confirm = useConfirm();
	const close = useSetAtom(cookiesAskAtom);
	const http = useAtomValue(configOf('http'))?.http;
	const environment = http?.activeEnvironment ?? '';
	const [cookies, setCookies] = useState<Cookie[] | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [edited, setEdited] = useState<Cookie | 'new' | null>(null);
	const { items, paging } = usePages(
		byDomain(cookies ?? []).flatMap((site) => site.cookies),
	);

	useEffect(() => {
		let isGone = false;

		ipc()
			.cookies.list(environment)
			.then((held) => {
				if (!isGone) setCookies(held);
			})
			.catch((error: unknown) => {
				if (!isGone) setProblem(reason(error));
			});

		return () => {
			isGone = true;
		};
	}, [environment]);

	const change = (asked: Promise<Cookie[]>) =>
		void asked.then(setCookies).catch((error: unknown) => {
			setProblem(reason(error));
		});
	const clear = async () => {
		const isSure = await confirm({
			confirmLabel: jar.clear,
			message: jar.clearMessage,
			title: jar.clearTitle,
			tone: 'danger',
		});

		if (isSure) change(ipc().cookies.clear(environment));
	};

	return (
		<>
			<Dialog
				description={jar.intro(environment || texts.http.noEnvironment)}
				footer={
					<>
						<Button
							disabled={!cookies || cookies.length === 0}
							icon='trash'
							onClick={() => void clear()}
							variant='ghost'
						>
							{jar.clear}
						</Button>
						<Button
							icon='plus'
							onClick={() => setEdited('new')}
							variant='outlined'
						>
							{jar.add}
						</Button>
					</>
				}
				onOpenChange={(isOpen) => {
					if (!isOpen) close(false);
				}}
				open
				size='lg'
				title={jar.title}
			>
				<div className={styles.jar}>
					{http && !cookiesOf(http).enabled && (
						<Alert tone='warning'>{jar.off}</Alert>
					)}
					{problem && <Alert tone='danger'>{problem}</Alert>}
					{cookies?.length === 0 && (
						<p className={access.note}>{jar.empty}</p>
					)}
					{byDomain(items).map(({ cookies: own, domain }) => (
						<section key={domain}>
							<header>
								<h3>{domain}</h3>
								<Button
									icon='trash'
									iconOnly
									onClick={() =>
										change(
											ipc().cookies.clear(
												environment,
												domain,
											),
										)
									}
									size='sm'
									variant='ghost'
								>
									{jar.clearOf(domain)}
								</Button>
							</header>
							<ul>
								{own.map((cookie) => (
									<li key={`${cookie.name}\n${cookie.path}`}>
										<button
											aria-label={jar.editOf(cookie.name)}
											onClick={() => setEdited(cookie)}
											type='button'
										>
											<strong>{cookie.name}</strong>
											<code>{cookie.value}</code>
											<small>
												{cookie.path === '/'
													? ''
													: `${cookie.path} `}
												{cookie.expires === undefined
													? jar.session
													: new Date(
															cookie.expires *
																1000,
														).toLocaleDateString(
															locale,
															{
																dateStyle:
																	'medium',
															},
														)}
											</small>
										</button>
										{cookie.secure && (
											<Badge size='sm'>Secure</Badge>
										)}
										{cookie.httpOnly && (
											<Badge size='sm'>HttpOnly</Badge>
										)}
										<Button
											icon='trash'
											iconOnly
											onClick={() =>
												change(
													ipc().cookies.remove(
														environment,
														cookie,
													),
												)
											}
											size='sm'
											variant='ghost'
										>
											{jar.removeOf(cookie.name)}
										</Button>
									</li>
								))}
							</ul>
						</section>
					))}
					<ListPager {...paging} />
				</div>
			</Dialog>
			{edited && (
				<CookieForm
					cookie={edited === 'new' ? undefined : edited}
					environment={environment}
					onClose={() => setEdited(null)}
					onSaved={setCookies}
				/>
			)}
		</>
	);
};
