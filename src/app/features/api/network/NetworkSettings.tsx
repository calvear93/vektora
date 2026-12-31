import { errorWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	Button,
	Field,
	FormDialog,
	Input,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
	Textarea,
	toast,
	useConfirm,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type CertificateConfig,
	type CertificateInfo,
	type HttpConfig,
	type NetworkConfig,
	type ProxyConfig,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { draftOf, updateDraftAtom } from '../../../store/config.store.ts';
import {
	isWholePath,
	nameOf,
	nativePath,
	tidyPath,
} from '../../files/files.model.ts';
import { ListPager } from '../../lists/ListPager.tsx';
import { usePages } from '../../lists/pages.hook.ts';
import { oauthAskAtom, removeTokenAtom } from '../auth/oauth.store.ts';
import { TokenStatus } from '../auth/TokenStatus.tsx';
import { cookiesOf, isProxyUrl, isSite, networkOf } from './network.model.ts';
import access from '../auth/Access.module.css';
import styles from './NetworkSettings.module.css';

interface PartProps {
	http: HttpConfig;
	onChange: (edit: (http: HttpConfig) => HttpConfig) => Promise<unknown>;
}

const fail = (error: unknown) =>
	toast(errorWords(error), {
		tone: 'danger',
	});

/** The lines of a text, or what is between its commas. */
const linesIn = (text: string) =>
	text
		.split(/[\n,]/u)
		.map((line) => line.trim())
		.filter(Boolean);

/** The settings with something of the network changed. */
const withNetwork = (
	http: HttpConfig,
	change: Partial<NetworkConfig>,
): HttpConfig => ({ ...http, network: { ...networkOf(http), ...change } });

/** The tokens of OAuth 2: of every environment, and of each one. */
const Tokens = ({ http }: { http: HttpConfig }) => {
	const app = useAppTexts();
	const texts = app.access.tokens;
	const confirm = useConfirm();
	const ask = useSetAtom(oauthAskAtom);
	const remove = useSetAtom(removeTokenAtom);
	const all = [
		...(http.auth ?? []).map((token) => ({ environment: '', token })),
		...http.environments.flatMap(({ auth = [], name }) =>
			auth.map((token) => ({ environment: name, token })),
		),
	];
	const { items, paging } = usePages(all);

	return (
		<>
			<SettingsGroup title={texts.title}>
				<p className={styles.note}>
					{all.length === 0 ? texts.empty : texts.hint}
				</p>
				{items.map(({ environment, token: { grant, name } }) => {
					const isUsable =
						environment === '' ||
						environment === http.activeEnvironment;

					return (
						<div
							className={styles.item}
							key={`${environment}\n${name}`}
						>
							<div className={styles.head}>
								<div>
									<strong>{name}</strong>
									<small>
										{environment || texts.every},{' '}
										{texts.grants[grant].toLowerCase()}
									</small>
								</div>
								<Button
									aria-label={app.httpSettings.editOf(name)}
									icon='edit'
									onClick={() => ask({ environment, name })}
									size='sm'
									variant='ghost'
								>
									{app.access.edit}
								</Button>
								<Button
									aria-label={app.httpSettings.removeOf(name)}
									icon='trash'
									onClick={() =>
										void confirm({
											confirmLabel: app.access.remove,
											message: texts.removeMessage,
											title: texts.removeTitle(name),
											tone: 'danger',
										}).then((isSure) =>
											isSure
												? remove({ environment, name })
												: undefined,
										)
									}
									size='sm'
									variant='ghost'
								>
									{app.access.remove}
								</Button>
							</div>
							{isUsable && (
								<TokenStatus
									environment={http.activeEnvironment}
									name={name}
								/>
							)}
						</div>
					);
				})}
				<ListPager {...paging} />
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => ask({ environment: '' })}
				variant='outlined'
			>
				{texts.add}
			</Button>
		</>
	);
};

const Cookies = ({ http, onChange }: PartProps) => {
	const texts = useAppTexts().access;
	const cookies = cookiesOf(http);
	const write = (change: Partial<typeof cookies>) =>
		void onChange((held) => ({
			...held,
			cookies: { ...cookiesOf(held), ...change },
		}));

	return (
		<SettingsGroup title={texts.cookiesTitle}>
			<SettingsRow hint={texts.cookiesOnHint} label={texts.cookiesOn}>
				<Switch
					checked={cookies.enabled}
					onChange={(event) =>
						write({ enabled: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.cookiesKeepHint} label={texts.cookiesKeep}>
				<Switch
					checked={cookies.keep}
					disabled={!cookies.enabled}
					onChange={(event) => write({ keep: event.target.checked })}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/** The proxy that is written by hand: its address, who asks it, and its password. */
const ManualProxy = ({
	onChange,
	proxy,
}: {
	onChange: (proxy: ProxyConfig) => Promise<unknown>;
	proxy: ProxyConfig;
}) => {
	const texts = useAppTexts().access;
	const [draft, setDraft] = useState(proxy);
	const [exclusions, setExclusions] = useState(proxy.exclusions.join('\n'));
	const [password, setPassword] = useState('');
	const [isKept, setKept] = useState(false);
	const isWrong = draft.url.trim() !== '' && !isProxyUrl(draft.url);
	const isDirty =
		draft.url !== proxy.url ||
		draft.user !== proxy.user ||
		exclusions !== proxy.exclusions.join('\n') ||
		password !== '';

	useEffect(() => {
		let isGone = false;

		ipc()
			.network.hasProxyPassword(proxy)
			.then((has) => {
				if (!isGone) setKept(has);
			})
			.catch(() => undefined);

		return () => {
			isGone = true;
		};
	}, [proxy]);

	const save = async () => {
		const next = {
			...draft,
			exclusions: linesIn(exclusions),
			url: draft.url.trim(),
			user: draft.user.trim(),
		};

		// the password is of the address and the user: they go first
		await onChange(next);

		if (password !== '') {
			await ipc().network.setProxyPassword(next, password);
			setPassword('');
			setKept(true);
		}
	};

	return (
		<form
			className={styles.form}
			onSubmit={(event) => {
				event.preventDefault();
				if (!isWrong) void save().catch(fail);
			}}
		>
			<Field
				error={isWrong ? texts.proxyWrong : undefined}
				hint={texts.proxyAddressHint}
				label={texts.proxyAddress}
				required
			>
				<Input
					onChange={(event) =>
						setDraft({ ...draft, url: event.target.value })
					}
					required
					spellCheck={false}
					value={draft.url}
				/>
			</Field>
			<div className={access.pair}>
				<Field label={texts.proxyUser} optional>
					<Input
						autoComplete='off'
						onChange={(event) =>
							setDraft({ ...draft, user: event.target.value })
						}
						spellCheck={false}
						value={draft.user}
					/>
				</Field>
				<Field
					hint={texts.proxyPasswordHint}
					label={texts.proxyPassword}
					optional
				>
					<Input
						autoComplete='new-password'
						onChange={(event) => setPassword(event.target.value)}
						placeholder={
							isKept ? texts.proxyPasswordKept : undefined
						}
						type='password'
						value={password}
					/>
				</Field>
			</div>
			<Field
				hint={texts.proxyExclusionsHint}
				label={texts.proxyExclusions}
				optional
			>
				<Textarea
					onChange={(event) => setExclusions(event.target.value)}
					rows={2}
					spellCheck={false}
					value={exclusions}
				/>
			</Field>
			<div className={styles.actions}>
				<Button disabled={!isDirty || isWrong} size='sm' type='submit'>
					{texts.save}
				</Button>
				{isKept && (
					<Button
						onClick={() =>
							void ipc()
								.network.setProxyPassword(proxy, '')
								.then(() => setKept(false))
								.catch(fail)
						}
						size='sm'
						variant='ghost'
					>
						{texts.forget}
					</Button>
				)}
			</div>
		</form>
	);
};

const Proxy = ({ http, onChange }: PartProps) => {
	const texts = useAppTexts().access;
	const { proxy } = networkOf(http);
	const write = (next: ProxyConfig) =>
		onChange((held) => withNetwork(held, { proxy: next }));

	return (
		<SettingsGroup title={texts.proxyTitle}>
			<SettingsRow hint={texts.proxyHint} label={texts.proxy}>
				<Select
					onChange={(event) =>
						void write({
							...proxy,
							mode: event.target.value as ProxyConfig['mode'],
						})
					}
					options={(['system', 'none', 'manual'] as const).map(
						(mode) => ({
							label: texts.proxyModes[mode],
							value: mode,
						}),
					)}
					value={proxy.mode}
				/>
			</SettingsRow>
			{proxy.mode === 'manual' && (
				<ManualProxy onChange={write} proxy={proxy} />
			)}
		</SettingsGroup>
	);
};

/** What a certificate says of itself. */
const Certificate = ({ info }: { info: CertificateInfo }) => {
	const texts = useAppTexts().access.certificates;
	const { locale } = useLocale();

	return (
		<dl className={styles.facts}>
			<dt>{texts.issuer}</dt>
			<dd>{info.issuer}</dd>
			<dt>{texts.fingerprint}</dt>
			<dd>
				<code>{info.fingerprint}</code>
			</dd>
			<dt />
			<dd>
				{texts.ends(
					new Date(info.ends * 1000).toLocaleDateString(locale, {
						dateStyle: 'medium',
					}),
				)}
			</dd>
		</dl>
	);
};

/** A file with authorities: each is trusted by itself, once it was looked at. */
const Authority = ({
	file,
	onRemove,
}: {
	file: string;
	onRemove: () => Promise<unknown>;
}) => {
	const app = useAppTexts().access;
	const texts = app.certificates;
	const [found, setFound] = useState<CertificateInfo[]>([]);
	const [problem, setProblem] = useState('');

	useEffect(() => {
		let isGone = false;

		ipc()
			.network.authorities(file)
			.then((infos) => {
				if (!isGone) setFound(infos);
			})
			.catch((error: unknown) => {
				if (!isGone) setProblem(errorWords(error));
			});

		return () => {
			isGone = true;
		};
	}, [file]);

	const accept = async ({ fingerprint, isAccepted }: CertificateInfo) => {
		await ipc().network.accept([fingerprint], !isAccepted);
		setFound(await ipc().network.authorities(file));
	};

	return (
		<div className={styles.item}>
			<div className={styles.head}>
				<div>
					<strong>{nameOf(file)}</strong>
					<small>{nativePath(file)}</small>
				</div>
				<Button
					aria-label={texts.removeOf(nameOf(file))}
					icon='trash'
					onClick={() => void onRemove()}
					size='sm'
					variant='ghost'
				>
					{app.remove}
				</Button>
			</div>
			{problem && <Alert tone='danger'>{problem}</Alert>}
			{found.map((info) => (
				<div className={styles.certificate} key={info.fingerprint}>
					<div className={styles.head}>
						<div>
							<strong>{info.subject}</strong>
						</div>
						{info.isAccepted && (
							<Badge tone='success'>{texts.accepted}</Badge>
						)}
						<Button
							onClick={() => void accept(info).catch(fail)}
							size='sm'
							variant={info.isAccepted ? 'ghost' : 'outlined'}
						>
							{info.isAccepted ? texts.revoke : texts.accept}
						</Button>
					</div>
					<Certificate info={info} />
				</div>
			))}
		</div>
	);
};

/** The form of a file of authorities, or of a certificate of a client. */
const FileForm = ({
	kind,
	onClose,
	onSubmit,
}: {
	kind: 'authority' | 'client';
	onClose: () => void;
	onSubmit: (
		certificate: CertificateConfig,
		passphrase: string,
	) => Promise<unknown>;
}) => {
	const texts = useAppTexts().access.certificates;
	const isClient = kind === 'client';

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async (data: FormData) => {
				const text = (name: string) => String(data.get(name) ?? '');
				const [file = '', keyFile = ''] = ['file', 'keyFile'].map(
					(name) => text(name).trim(),
				);
				const site = text('site').trim();

				if (isClient && !isSite(site)) throw new Error(texts.siteWrong);
				if (
					!isWholePath(file) ||
					(keyFile !== '' && !isWholePath(keyFile))
				)
					throw new Error(texts.pathWrong);

				await onSubmit(
					{
						file: tidyPath(file),
						keyFile: keyFile && tidyPath(keyFile),
						site,
					},
					text('passphrase'),
				);
				onClose();
			}}
			open
			title={isClient ? texts.clientAdd : texts.authoritiesAdd}
		>
			<div className={access.form}>
				{isClient && (
					<Field
						hint={texts.clientSiteHint}
						label={texts.clientSite}
						required
					>
						<Input name='site' required spellCheck={false} />
					</Field>
				)}
				<Field
					hint={
						isClient
							? `${texts.path} ${texts.clientFileHint}`
							: texts.path
					}
					label={isClient ? texts.clientFile : texts.authorityFile}
					required
				>
					<Input name='file' required spellCheck={false} />
				</Field>
				{isClient && (
					<>
						<Field
							hint={texts.clientKeyHint}
							label={texts.clientKey}
							optional
						>
							<Input name='keyFile' spellCheck={false} />
						</Field>
						<Field
							hint={texts.passphraseHint}
							label={texts.passphrase}
							optional
						>
							<Input
								autoComplete='new-password'
								name='passphrase'
								type='password'
							/>
						</Field>
					</>
				)}
			</div>
		</FormDialog>
	);
};

/** A certificate that says who asks, for a site. */
const ClientCertificate = ({
	certificate,
	onRemove,
}: {
	certificate: CertificateConfig;
	onRemove: () => Promise<unknown>;
}) => {
	const app = useAppTexts().access;
	const [info, setInfo] = useState<CertificateInfo | null>(null);
	const [problem, setProblem] = useState('');
	const { file, site } = certificate;

	useEffect(() => {
		let isGone = false;

		ipc()
			.network.certificate(certificate)
			.then((found) => {
				if (!isGone) setInfo(found);
			})
			.catch((error: unknown) => {
				if (!isGone) setProblem(errorWords(error));
			});

		return () => {
			isGone = true;
		};
	}, [certificate]);

	return (
		<div className={styles.item}>
			<div className={styles.head}>
				<div>
					<strong>{site}</strong>
					<small>{info ? info.subject : nativePath(file)}</small>
				</div>
				<Button
					aria-label={app.certificates.removeOf(site)}
					icon='trash'
					onClick={() => void onRemove()}
					size='sm'
					variant='ghost'
				>
					{app.remove}
				</Button>
			</div>
			{problem && <Alert tone='danger'>{problem}</Alert>}
			{info && <Certificate info={info} />}
		</div>
	);
};

const Certificates = ({ http, onChange }: PartProps) => {
	const app = useAppTexts().access;
	const texts = app.certificates;
	const confirm = useConfirm();
	const network = networkOf(http);
	const [form, setForm] = useState<'authority' | 'client' | null>(null);
	const [site, setSite] = useState('');
	const [problem, setProblem] = useState('');
	const write = (edit: (held: NetworkConfig) => Partial<NetworkConfig>) =>
		onChange((held) => withNetwork(held, edit(networkOf(held))));

	const addInsecure = async () => {
		const wanted = site.trim().toLowerCase();

		// it is of one site: a whole domain at once is not taken
		if (!isSite(wanted) || wanted.startsWith('*'))
			return setProblem(texts.siteWrong);
		if (network.insecureSites.includes(wanted))
			return setProblem(texts.taken);

		setProblem('');

		const isSure = await confirm({
			confirmLabel: texts.insecureYes,
			message: texts.insecureMessage(wanted),
			title: texts.insecureTitle(wanted),
			tone: 'danger',
		});

		if (!isSure) return;

		await write(({ insecureSites }) => ({
			insecureSites: [...insecureSites, wanted],
		}));
		setSite('');
	};

	return (
		<>
			<SettingsGroup title={texts.authorities}>
				<p className={styles.note}>
					{network.authorities.length === 0
						? texts.authoritiesEmpty
						: texts.authoritiesHint}
				</p>
				{network.authorities.map((file) => (
					<Authority
						file={file}
						key={file}
						onRemove={() =>
							write(({ authorities }) => ({
								authorities: authorities.filter(
									(one) => one !== file,
								),
							}))
						}
					/>
				))}
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => setForm('authority')}
				variant='outlined'
			>
				{texts.authoritiesAdd}
			</Button>
			<SettingsGroup title={texts.client}>
				{network.certificates.length === 0 && (
					<p className={styles.note}>{texts.clientEmpty}</p>
				)}
				{network.certificates.map((certificate) => (
					<ClientCertificate
						certificate={certificate}
						key={`${certificate.site}\n${certificate.file}`}
						onRemove={async () => {
							// its passphrase goes with it, and that is not brought back
							const isSure = await confirm({
								confirmLabel: texts.clientRemove,
								message: texts.clientRemoveMessage,
								title: texts.clientRemoveTitle(
									certificate.site,
								),
								tone: 'danger',
							});

							if (!isSure) return;

							await ipc()
								.network.setPassphrase(certificate, '')
								.catch(() => undefined);
							await write(({ certificates }) => ({
								certificates: certificates.filter(
									(one) =>
										one.site !== certificate.site ||
										one.file !== certificate.file,
								),
							}));
						}}
					/>
				))}
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => setForm('client')}
				variant='outlined'
			>
				{texts.clientAdd}
			</Button>
			<SettingsGroup title={texts.insecure}>
				{network.insecureSites.length > 0 ? (
					<Alert tone='warning'>{texts.insecureHint}</Alert>
				) : (
					<p className={styles.note}>{texts.insecureEmpty}</p>
				)}
				{network.insecureSites.map((one) => (
					<div className={styles.item} key={one}>
						<div className={styles.head}>
							<div>
								<strong>{one}</strong>
							</div>
							<Button
								aria-label={texts.removeOf(one)}
								icon='trash'
								onClick={() =>
									void write(({ insecureSites }) => ({
										insecureSites: insecureSites.filter(
											(other) => other !== one,
										),
									}))
								}
								size='sm'
								variant='ghost'
							>
								{app.remove}
							</Button>
						</div>
					</div>
				))}
				<form
					className={styles.add}
					onSubmit={(event) => {
						event.preventDefault();
						void addInsecure().catch(fail);
					}}
				>
					<Field
						error={problem || undefined}
						label={texts.insecureAdd}
					>
						<Input
							onChange={(event) => setSite(event.target.value)}
							placeholder='localhost:8443'
							spellCheck={false}
							value={site}
						/>
					</Field>
					<Button
						disabled={site.trim() === ''}
						type='submit'
						variant='outlined'
					>
						{app.add}
					</Button>
				</form>
			</SettingsGroup>
			{form && (
				<FileForm
					kind={form}
					onClose={() => setForm(null)}
					onSubmit={async (certificate, passphrase) => {
						if (form === 'authority') {
							if (network.authorities.includes(certificate.file))
								throw new Error(texts.taken);

							// read first: one that has none is told here
							await ipc().network.authorities(certificate.file);

							return write(({ authorities }) => ({
								authorities: [...authorities, certificate.file],
							}));
						}
						if (
							network.certificates.some(
								(one) => one.site === certificate.site,
							)
						)
							throw new Error(texts.taken);

						await ipc().network.setPassphrase(
							certificate,
							passphrase,
						);
						await ipc().network.certificate(certificate);

						return write(({ certificates }) => ({
							certificates: [...certificates, certificate],
						}));
					}}
				/>
			)}
		</>
	);
};

/**
 * How requests leave this computer: the tokens they go with, the cookies the sites gave,
 * the proxy, and the certificates that are trusted on the way.
 *
 * @param props - network settings props
 * @param props.part - the part on show
 *
 * @returns settings of the network
 */
export const NetworkSettings = ({
	part,
}: {
	part: 'certificates' | 'proxy' | 'sessions';
}) => {
	const http = useAtomValue(draftOf('http'))?.http;
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!http) return null;

	const change: PartProps['onChange'] = (edit) =>
		updateConfig((config) => ({ ...config, http: edit(config.http) }));

	return (
		<>
			{part === 'sessions' && (
				<>
					<Tokens http={http} />
					<Cookies http={http} onChange={change} />
				</>
			)}
			{part === 'proxy' && <Proxy http={http} onChange={change} />}
			{part === 'certificates' && (
				<Certificates http={http} onChange={change} />
			)}
		</>
	);
};
