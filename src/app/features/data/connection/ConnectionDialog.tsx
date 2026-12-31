import { Button, FormDialog, Icon, Input, toast } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbConnection,
	type DbError,
	type DbServerInfo,
	type DbStage,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configAtom } from '../../../store/config.store.ts';
import {
	branchId,
	connectionAskAtom,
	openBranchesAtom,
	saveConnectionAtom,
} from '../data.store.ts';
import { EngineMark } from '../EngineMark.tsx';
import {
	addressOf,
	dbErrorLine,
	dbErrorOf,
	ENGINES,
	readAddress,
	readWebAddress,
	targetOf,
} from '../engines.ts';
import { JavaDialog, VersionDialog } from '../jdbc/DownloadDialogs.tsx';
import { useJdbc, useTrust } from '../jdbc/jdbc.hook.ts';
import { driverIdOf, infoOf, isByJdbc, isJar } from '../jdbc/jdbc.model.ts';
import {
	connectionOf,
	type ConnectionPart,
	missingIn,
	partsOf,
	tidyConnection,
} from './connection.model.ts';
import { DriverFields } from './DriverFields.tsx';
import { GeneralFields } from './GeneralFields.tsx';
import { OptionFields } from './OptionFields.tsx';
import { OutcomeCard, TrySteps } from './Outcome.tsx';
import { factsOf, isFailure, type Remedy } from './outcome.model.ts';
import { SafetyFields } from './SafetyFields.tsx';
import { TunnelFields } from './TunnelFields.tsx';
import styles from './ConnectionDialog.module.css';

const ICONS = {
	driver: 'puzzle',
	general: 'server',
	options: 'sliders-horizontal',
	safety: 'shield-check',
	tunnel: 'cable',
} as const satisfies Record<ConnectionPart, string>;

/** Where the field of a remedy is. */
const PART_OF: Readonly<Partial<Record<Remedy, ConnectionPart>>> = {
	caFile: 'safety',
	download: 'driver',
	driver: 'driver',
	java: 'driver',
	native: 'driver',
	sshHost: 'tunnel',
	trust: 'driver',
};

/** A try of a connection: its steps, with how long each took, and how it ended. */
interface Try {
	connection: DbConnection;
	passed: ReadonlyMap<DbStage, number>;
	told?: DbError | DbServerInfo;
}

const clock = () => performance.now();

/** The form itself: a new one for each connection that is asked for. */
const Form = ({
	ask: { connection: given, field, isNew },
	onClose,
}: {
	ask: { connection: DbConnection; field?: string; isNew: boolean };
	onClose: () => void;
}) => {
	const { connection: texts, errors, jdbc } = useAppTexts().data;
	const save = useSetAtom(saveConnectionAtom);
	const [open, setOpen] = useAtom(openBranchesAtom);
	const data = useAtomValue(configAtom)?.data;
	const usualSeconds = data?.connectSeconds ?? 30;
	const [connection, setConnection] = useState(given);
	const isJdbc = isByJdbc(data?.jdbc, connection);
	const [drivers, setDrivers] = useJdbc(isJdbc ? data?.jdbc : undefined);
	const [bringing, setBringing] = useState<'driver' | 'java' | 'version'>();
	const trust = useTrust();
	// nothing written leaves the one it has
	const [password, setPassword] = useState<string>();
	const [part, setPart] = useState<ConnectionPart>('general');
	const [isPasting, setPasting] = useState(false);
	const [last, setLast] = useState<Try>();
	const [missing, setMissing] = useState<string>();
	// the try that counts: what comes of one that was left is not told
	const turn = useRef(0);
	const isTrying = last !== undefined && !last.told;
	const told = last?.told;
	const parts = partsOf(connection);
	const shown = parts.includes(part) ? part : 'general';
	const hadPassword =
		!isNew && 'hasPassword' in given && given.hasPassword === true;

	const leaveTry = () => {
		if (isTrying)
			void ipc()
				.data.stopOpening(connection.id, 'form')
				.catch(() => undefined);
		turn.current += 1;
		setLast(undefined);
	};
	const change = (more: Partial<DbConnection>) => {
		setConnection((current) => ({ ...current, ...more }));
		setMissing(undefined);
		leaveTry();
	};
	/** Shows a field, wherever it is, and leaves the cursor in it. */
	const goTo = (name: string) => {
		flushSync(() => setPart(PART_OF[name as Remedy] ?? 'general'));
		(
			document.getElementById(`connection-${name}`) ??
			// what is done from the part, and has no field of its own
			document.getElementById('connection-download') ??
			document.getElementById('connection-driver')
		)?.focus();
	};

	useEffect(() => {
		// the dialog leaves the focus in its first control as it opens
		if (field) requestAnimationFrame(() => goTo(field));
	}, [field]);

	useEffect(
		() => () => {
			void ipc()
				.data.stopOpening(given.id, 'form')
				.catch(() => undefined);
		},
		[given.id],
	);

	const tryIt = async (tried = connection) => {
		const mine = (turn.current += 1);
		const isCurrent = () => mine === turn.current;
		const asked = connectionOf(tried);
		let before = clock();

		setLast({ connection: asked, passed: new Map() });

		const end = (told: DbError | DbServerInfo) => {
			if (isCurrent()) setLast((now) => now && { ...now, told });
		};

		try {
			end(
				await ipc().data.test(asked, password, (stage) => {
					if (!isCurrent()) return;

					const now = clock();
					const took = now - before;

					before = now;
					setLast(
						(one) =>
							one && {
								...one,
								passed: new Map(one.passed).set(stage, took),
							},
					);
				}),
			);
		} catch (error) {
			end(dbErrorOf(error));
		}
	};
	const keep = async () => {
		const tidy = connectionOf(connection);
		const lacks = missingIn(tidy);

		if (lacks) {
			setMissing(lacks);
			goTo(lacks);
			throw new Error(texts.missing);
		}

		try {
			await save({ connection: tidy, password });
		} catch (error) {
			throw new Error(dbErrorLine(dbErrorOf(error), errors), {
				cause: error,
			});
		}
	};
	const keepAndOpen = async () => {
		try {
			await keep();
		} catch (error) {
			return toast(String((error as Error).message), { tone: 'danger' });
		}

		const branch = branchId(connection.id);

		if (!open.includes(branch)) setOpen([...open, branch]);
		onClose();
	};
	const remedy = (what: Remedy) => {
		if (what === 'retry') return void tryIt();
		if (what === 'waitMore') {
			const longer = {
				...connection,
				connectSeconds: Math.min(
					600,
					factsOf(connection, usualSeconds, isJdbc).seconds * 2,
				),
			};

			setConnection(longer);

			return void tryIt(longer);
		}
		if (what === 'askAccess') {
			void navigator.clipboard.writeText(
				texts.accessRequest(factsOf(connection, usualSeconds, isJdbc)),
			);

			return void toast(texts.requestCopied, { tone: 'success' });
		}
		if (what === 'download') return setBringing('driver');
		if (what === 'java') return setBringing('java');
		if (what === 'native') {
			const native = {
				...connection,
				driver: 'native',
				// its port is another one
				...(connection.engine === 'iris' && { port: 0 }),
			};

			setConnection(native);

			return void tryIt(native);
		}
		if (what === 'trust' && data && told && isFailure(told) && told.hint)
			return void trust(data.jdbc, told.hint).then((found) => {
				if (!found) return;

				setDrivers(found);
				void tryIt();
			});

		goTo(what);
	};
	/**
	 * An address fills the whole form: the one of a database, and the one of the web of
	 * IRIS. Gives whether it was one.
	 */
	const fillFrom = (text: string) => {
		const read = readAddress(text);
		const web =
			!read && connection.engine === 'iris'
				? readWebAddress(text)
				: undefined;

		if (!read && !web) return false;

		change(read ? read.change : web!);
		if (read?.password) setPassword(read.password);
		setPasting(false);
		toast(texts.filled, { tone: 'success' });

		return true;
	};
	const cause = told && isFailure(told) ? told.cause : undefined;
	const wrongField = {
		database: 'database',
		driver: isJdbc ? '' : 'odbc',
		host: 'host',
		login: 'password',
		port: 'port',
	}[cause as string];
	const wrongOf = (name: string) =>
		missing === name
			? texts.missing
			: cause && wrongField === name
				? texts.causes[cause].title
				: undefined;
	const shared = { change, connection };
	const driver = infoOf(drivers, driverIdOf(connection));

	return (
		<>
			<FormDialog
				className={styles.dialog}
				description={
					<span className={styles.about}>
						<EngineMark engine={connection.engine} />
						{connection.engine === 'jdbc'
							? texts.byOnlyJdbc
							: partsOf(connection).includes('driver')
								? texts.by(
										ENGINES[connection.engine].label,
										isJdbc,
									)
								: ENGINES[connection.engine].label}
						{!isNew && <span>{addressOf(connection)}</span>}
					</span>
				}
				footerStart={
					<Button
						icon={isTrying ? undefined : 'plug'}
						onClick={() => {
							if (isTrying) leaveTry();
							else void tryIt();
						}}
						type='button'
						variant='outlined'
					>
						{isTrying ? texts.stopTest : texts.test}
					</Button>
				}
				isDirty={connection !== given || password !== undefined}
				onOpenChange={(isOpen) => {
					if (!isOpen) onClose();
				}}
				onSubmit={keep}
				open
				submitLabel={texts.save}
				title={isNew ? texts.addTitle : texts.editTitle(given.name)}
			>
				<div className={styles.form}>
					<nav aria-label={texts.partsLabel} className={styles.side}>
						{parts.map((id) => (
							<button
								aria-current={shown === id || undefined}
								key={id}
								onClick={() => setPart(id)}
								type='button'
							>
								<Icon name={ICONS[id]} size='sm' />
								{texts.parts[id]}
								{id === 'tunnel' && connection.sshHost && (
									<small>{texts.on}</small>
								)}
								{id === 'driver' && (
									<small>
										{isJdbc ? 'JDBC' : jdbc.native}
									</small>
								)}
							</button>
						))}
					</nav>
					<div className={styles.fields} data-part={shown}>
						{shown === 'general' && (
							<>
								<div className={styles.paste}>
									{isPasting ? (
										<Input
											aria-label={texts.address}
											onChange={(event) =>
												fillFrom(event.target.value)
											}
											onKeyDown={(event) => {
												if (event.key !== 'Escape')
													return;

												// only this is left, not the form
												event.preventDefault();
												event.stopPropagation();
												setPasting(false);
											}}
											placeholder='postgres://user@server:5432/database'
											// it was asked for: the cursor goes with it
											ref={(input) => input?.focus()}
											spellCheck={false}
										/>
									) : (
										<Button
											icon='clipboard'
											onClick={() => setPasting(true)}
											size='sm'
											type='button'
											variant='ghost'
										>
											{texts.pasteAddress}
										</Button>
									)}
								</div>
								<GeneralFields
									{...shared}
									drivers={drivers}
									fillFrom={fillFrom}
									hadPassword={hadPassword}
									isJdbc={isJdbc}
									// the password that is kept is only for where it was given for
									isElsewhere={
										hadPassword &&
										targetOf(tidyConnection(connection)) !==
											targetOf(tidyConnection(given))
									}
									onPassword={(written) => {
										setPassword(written);
										leaveTry();
									}}
									password={password}
									wrongOf={wrongOf}
								/>
							</>
						)}
						{shown === 'safety' && <SafetyFields {...shared} />}
						{shown === 'tunnel' && <TunnelFields {...shared} />}
						{shown === 'driver' && (
							<DriverFields
								{...shared}
								onChoose={() => setBringing('version')}
								onState={setDrivers}
								state={drivers}
							/>
						)}
						{shown === 'options' && <OptionFields {...shared} />}
					</div>
				</div>
				{last && (
					// the form may be longer than the window
					<div
						aria-live='polite'
						className={styles.try}
						ref={(element) =>
							element?.scrollIntoView({ block: 'nearest' })
						}
					>
						{parts.includes('tunnel') && <TrySteps {...last} />}
						{last.told && (
							<OutcomeCard
								connection={last.connection}
								isJdbc={isJdbc}
								onOpen={() => void keepAndOpen()}
								onRemedy={remedy}
								told={last.told}
								usualSeconds={usualSeconds}
							/>
						)}
					</div>
				)}
			</FormDialog>
			{/* apart: a form does not go inside of another */}
			{bringing === 'java' && data && (
				<JavaDialog
					config={data.jdbc}
					onClose={() => setBringing(undefined)}
					onDone={(found) => {
						setDrivers(found);
						void tryIt();
					}}
				/>
			)}
			{(bringing === 'driver' || bringing === 'version') &&
				data &&
				driver && (
					<VersionDialog
						config={data.jdbc}
						driver={driver}
						onChosen={(version, found) => {
							if (found) setDrivers(found);

							const now = {
								...connection,
								// the one the settings give is followed, if it changes
								jdbcFrom:
									bringing === 'driver' &&
									found &&
									infoOf(found, driver.id)?.version ===
										version
										? ''
										: version,
							};

							leaveTry();
							setConnection(now);
							// it was missing for a try, that goes on
							if (bringing === 'driver') void tryIt(now);
						}}
						onClose={() => setBringing(undefined)}
						version={
							isJar(connection.jdbcFrom)
								? undefined
								: connection.jdbcFrom
						}
					/>
				)}
		</>
	);
};

/**
 * The form of a connection to a database, while it is asked for.
 *
 * @returns connection dialog
 */
export const ConnectionDialog = () => {
	const [ask, setAsk] = useAtom(connectionAskAtom);

	return (
		ask && (
			<Form
				ask={ask}
				key={ask.connection.id}
				onClose={() => setAsk(null)}
			/>
		)
	);
};
