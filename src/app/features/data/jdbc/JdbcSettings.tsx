import {
	Button,
	InfoNote,
	SegmentedControl,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbEngine,
	type JdbcConfig,
	type JdbcDriver,
	type JdbcDriverInfo,
	type JdbcSource,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import {
	draftOf,
	onSettledAtom,
	updateDraftAtom,
} from '../../../store/config.store.ts';
import { EngineMark } from '../EngineMark.tsx';
import { ENGINES } from '../engines.ts';
import { JavaDialog, VersionDialog } from './DownloadDialogs.tsx';
import { DriverDialog, SourceDialog } from './DriverDialogs.tsx';
import { useJdbc, useTrust } from './jdbc.hook.ts';
import {
	fileOf,
	hasBothWays,
	isUsuallyJdbc,
	withDriver,
	withEngine,
} from './jdbc.model.ts';
import styles from './Jdbc.module.css';

/** The dialog that is open, and what it is of. */
type Asked =
	| { dialog: 'driver'; id: string; info?: JdbcDriverInfo }
	| { dialog: 'java' }
	| { dialog: 'source'; isNew: boolean; source: JdbcSource }
	| { dialog: 'version'; info: JdbcDriverInfo };

const MEMORY = [128, 256, 512, 1024];

/**
 * How each engine is reached: by the engine this app brings, or by the JDBC driver of its
 * maker; with where drivers come from, and the Java they run with.
 *
 * @returns settings of the drivers
 */
export const JdbcSettings = () => {
	const texts = useAppTexts().data.jdbc;
	const config = useAtomValue(draftOf('data'))?.data.jdbc;
	const updateConfig = useSetAtom(updateDraftAtom);
	const onSettled = useSetAtom(onSettledAtom);
	const [state, setState] = useJdbc(config);
	const [asked, setAsked] = useState<Asked>();
	const trust = useTrust();

	if (!config) return null;

	const change = (next: (held: JdbcConfig) => JdbcConfig) =>
		void updateConfig((current) => ({
			...current,
			data: { ...current.data, jdbc: next(current.data.jdbc) },
		}));
	const say = (id: string, driver: Partial<JdbcDriver>) =>
		change((held) => withDriver(held, id, driver));
	const setSources = (next: (held: JdbcSource[]) => JdbcSource[]) =>
		change((held) => ({ ...held, sources: next(held.sources) }));
	const close = () => setAsked(undefined);

	const pickJar = async (id: string) => {
		const jar = await ipc()
			.filePick()
			.catch(() => null);

		if (!jar) return;

		const next = withDriver(config, id, { jar, version: '' });
		const found = await trust(next, jar);

		if (!found) return;

		setState(found);
		say(id, { jar, version: '' });
	};
	const standingOf = (info: JdbcDriverInfo) => {
		if (info.standing === 'unknown') return 'unknown';
		if (info.standing === 'ready') return info.isOwn ? 'own' : 'ready';
		if (info.isOwn) return 'lost';

		return hasBothWays(info.id as DbEngine) &&
			!isUsuallyJdbc(config, info.id as DbEngine)
			? 'unused'
			: 'missing';
	};

	const drawDriver = (info: JdbcDriverInfo) => {
		const engine = info.id as DbEngine;
		const isKnown = hasBothWays(engine);
		const name = isKnown ? ENGINES[engine].label : info.name;
		const standing = standingOf(info);

		return (
			<tr key={info.id}>
				<th scope='row'>
					<span className={styles.engine}>
						<EngineMark engine={isKnown ? engine : 'jdbc'} />
						<span>{name}</span>
					</span>
				</th>
				<td>
					{isKnown ? (
						<SegmentedControl
							aria-label={texts.wayOf(name)}
							onValueChange={(way) =>
								change((held) =>
									withEngine(held, engine, way === 'jdbc'),
								)
							}
							options={[
								{ label: texts.native, value: 'native' },
								{ label: 'JDBC', value: 'jdbc' },
							]}
							size='sm'
							value={
								isUsuallyJdbc(config, engine)
									? 'jdbc'
									: 'native'
							}
						/>
					) : (
						<span className={styles.mute}>{texts.onlyJdbc}</span>
					)}
				</td>
				<td className={styles.jar}>
					<code title={info.isOwn ? info.jar : info.artifact}>
						{info.isOwn
							? fileOf(info.jar)
							: `${info.artifact.split(':')[1] ?? ''} ${info.version}`}
					</code>
					<span className={styles.standing} data-standing={standing}>
						{texts.standings[standing]}
					</span>
				</td>
				<td>
					<span className={styles.actions}>
						{standing === 'unknown' && (
							<Button
								onClick={() =>
									void trust(config, info.jar).then(
										(found) => {
											if (found) setState(found);
										},
									)
								}
								size='sm'
								variant='outlined'
							>
								{texts.review}
							</Button>
						)}
						{info.artifact && (
							<Button
								aria-label={texts.versionOf(name)}
								onClick={() =>
									setAsked({ dialog: 'version', info })
								}
								size='sm'
								variant='outlined'
							>
								{standing === 'missing'
									? texts.downloadIt
									: texts.versionButton}
							</Button>
						)}
						<Button
							aria-label={texts.jarOf(name)}
							onClick={() => void pickJar(info.id)}
							size='sm'
							variant='outlined'
						>
							{texts.pickJar}
						</Button>
						<Button
							icon='edit'
							iconOnly
							onClick={() =>
								setAsked({
									dialog: 'driver',
									id: info.id,
									info,
								})
							}
							size='sm'
							title={texts.editDriver(name)}
							variant='ghost'
						>
							{texts.editDriver(name)}
						</Button>
						{!isKnown && !info.address && (
							<Button
								icon='trash'
								iconOnly
								onClick={() =>
									change((held) => {
										const { [info.id]: _, ...drivers } =
											held.drivers;

										return { ...held, drivers };
									})
								}
								size='sm'
								title={texts.removeOf(name)}
								variant='ghost'
							>
								{texts.removeOf(name)}
							</Button>
						)}
					</span>
				</td>
			</tr>
		);
	};
	const move = (index: number, by: number) =>
		setSources((held) => {
			const next = [...held];
			const [one] = next.splice(index, 1);

			next.splice(index + by, 0, one!);

			return next;
		});
	const java = state?.java;

	return (
		<>
			<SettingsGroup className={styles.wide} title={texts.title}>
				<InfoNote className={styles.note}>{texts.about}</InfoNote>
				<div className={styles.scroll}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th scope='col'>{texts.engine}</th>
								<th scope='col'>{texts.way}</th>
								<th scope='col'>{texts.driver}</th>
								<th aria-label={texts.actions} scope='col' />
							</tr>
						</thead>
						<tbody>{state?.drivers.map(drawDriver)}</tbody>
					</table>
				</div>
				<Button
					className={styles.add}
					icon='plus'
					onClick={() =>
						setAsked({ dialog: 'driver', id: crypto.randomUUID() })
					}
					size='sm'
					variant='ghost'
				>
					{texts.addDriver}
				</Button>
			</SettingsGroup>
			<SettingsGroup title={texts.sources}>
				{config.sources.map((source, index) => (
					<SettingsRow
						group
						hint={
							state?.withPassword.includes(source.id)
								? texts.withPassword(source.url)
								: source.url
						}
						key={source.id}
						label={source.name}
					>
						<span className={styles.actions}>
							{config.sources.length > 1 && (
								<>
									<Button
										disabled={index === 0}
										icon='arrow-up'
										iconOnly
										onClick={() => move(index, -1)}
										size='sm'
										title={texts.moveUp(source.name)}
										variant='ghost'
									>
										{texts.moveUp(source.name)}
									</Button>
									<Button
										icon='trash'
										iconOnly
										onClick={() => {
											setSources((held) =>
												held.filter(
													({ id }) =>
														id !== source.id,
												),
											);
											// its password goes when the change is applied
											void onSettled(async () => {
												const { sources } = (
													await ipc().configGet()
												).data.jdbc;

												if (
													!sources.some(
														({ id }) =>
															id === source.id,
													)
												)
													await ipc().data.jdbc.sourcePassword(
														source,
														'',
													);
											});
										}}
										size='sm'
										title={texts.removeOf(source.name)}
										variant='ghost'
									>
										{texts.removeOf(source.name)}
									</Button>
								</>
							)}
							<Button
								icon='edit'
								iconOnly
								onClick={() =>
									setAsked({
										dialog: 'source',
										isNew: false,
										source,
									})
								}
								size='sm'
								title={texts.editSource(source.name)}
								variant='ghost'
							>
								{texts.editSource(source.name)}
							</Button>
							<Switch
								aria-label={texts.useSource(source.name)}
								checked={source.isOn}
								onChange={({ target }) =>
									setSources((held) =>
										held.map((one) =>
											one.id === source.id
												? {
														...one,
														isOn: target.checked,
													}
												: one,
										),
									)
								}
							/>
						</span>
					</SettingsRow>
				))}
				<Button
					className={styles.add}
					icon='plus'
					onClick={() =>
						setAsked({
							dialog: 'source',
							isNew: true,
							source: {
								id: crypto.randomUUID(),
								isOn: true,
								name: '',
								url: '',
								user: '',
							},
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.addSource}
				</Button>
			</SettingsGroup>
			<SettingsGroup title='Java'>
				<SettingsRow
					hint={
						java
							? texts.javaFound(java.version, java.path)
							: state
								? texts.javaNone
								: undefined
					}
					label={texts.java}
				>
					<Select
						onChange={({ target }) => {
							if (target.value === 'download')
								setAsked({ dialog: 'java' });
							else if (target.value === 'pick')
								void ipc()
									.folderPick()
									.then((folder) => {
										if (folder)
											change((held) => ({
												...held,
												java: folder,
											}));
									});
							else if (target.value === '')
								change((held) => ({ ...held, java: '' }));
						}}
						options={[
							{ label: texts.javaDetect, value: '' },
							...(config.java
								? [{ label: config.java, value: 'own' }]
								: []),
							{ label: texts.javaPick, value: 'pick' },
							...(java?.isOwn
								? []
								: [
										{
											label: texts.javaDownload,
											value: 'download',
										},
									]),
						]}
						value={config.java ? 'own' : ''}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.memoryHint} label={texts.memory}>
					<Select
						onChange={({ target }) =>
							change((held) => ({
								...held,
								memoryMegabytes: Number(target.value),
							}))
						}
						options={[
							...new Set([...MEMORY, config.memoryMegabytes]),
						]
							.toSorted((one, other) => one - other)
							.map((size) => ({
								label:
									size % 1024 === 0
										? `${size / 1024} GB`
										: `${size} MB`,
								value: String(size),
							}))}
						value={String(config.memoryMegabytes)}
					/>
				</SettingsRow>
			</SettingsGroup>
			{asked?.dialog === 'version' && (
				<VersionDialog
					config={config}
					driver={asked.info}
					onChosen={(version, found) => {
						if (found) setState(found);
						say(asked.info.id, { jar: '', version });
					}}
					onClose={close}
				/>
			)}
			{asked?.dialog === 'java' && (
				<JavaDialog
					config={config}
					onClose={close}
					onDone={(found) => {
						setState(found);
						change((held) => ({ ...held, java: '' }));
					}}
				/>
			)}
			{asked?.dialog === 'driver' && (
				<DriverDialog
					driver={
						config.drivers[asked.id] ?? {
							artifact: '',
							class: '',
							jar: '',
							name: '',
							version: '',
						}
					}
					onClose={close}
					onSave={(driver) =>
						say(
							asked.id,
							// the versions of one are not the ones of another
							driver.artifact ===
								(config.drivers[asked.id]?.artifact ?? '')
								? driver
								: { ...driver, version: '' },
						)
					}
					usual={
						asked.info &&
						(hasBothWays(asked.info.id as DbEngine) ||
							asked.info.address)
							? asked.info
							: undefined
					}
				/>
			)}
			{asked?.dialog === 'source' && (
				<SourceDialog
					hadPassword={
						state?.withPassword.includes(asked.source.id) ?? false
					}
					isNew={asked.isNew}
					onClose={close}
					onSave={(source) =>
						setSources((held) =>
							asked.isNew
								? [...held, source]
								: held.map((one) =>
										one.id === source.id ? source : one,
									),
						)
					}
					source={asked.source}
				/>
			)}
		</>
	);
};
