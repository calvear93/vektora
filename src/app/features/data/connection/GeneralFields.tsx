import {
	Alert,
	Button,
	Field,
	Input,
	NumberInput,
	PasswordInput,
	Select,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ClipboardEvent, useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type JdbcState, type OdbcSources } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configInfoAtom } from '../../../store/config.store.ts';
import { colorProps, readHex } from '../../workspace/tabs/tab-color.model.ts';
import { colorPickAtom } from '../../workspace/tabs/TabColorDialog.tsx';
import { connectionsAtom } from '../data.store.ts';
import { EngineMark } from '../EngineMark.tsx';
import {
	ENGINE_IDS,
	ENGINES,
	IRIS_SUPERSERVER_PORTS,
	usualPort,
} from '../engines.ts';
import { hasBothWays } from '../jdbc/jdbc.model.ts';
import { type PartProps } from './connection.model.ts';
import { FilePath } from './FilePath.tsx';
import styles from './ConnectionDialog.module.css';

const FOLDERS = 'connection-folders';

export interface GeneralFieldsProps extends PartProps {
	/** What there is to go by JDBC, once it is known. */
	drivers: JdbcState | undefined;
	/** It goes by its JDBC driver. */
	isJdbc: boolean;
	/** Fills the form with an address; gives whether it was one. */
	fillFrom: (text: string) => boolean;
	/** A password is kept for it. */
	hadPassword: boolean;
	/** It goes to other place than the one its password was given for. */
	isElsewhere: boolean;
	onPassword: (password: string) => void;
	/** Nothing while none was written. */
	password?: string;
	/** What is wrong with a field, when that was found. */
	wrongOf: (field: string) => string | undefined;
}

/**
 * Where a connection goes, who comes in, and what may be done with it.
 *
 * @param props - general fields props
 *
 * @returns general fields
 */
export const GeneralFields = ({
	change,
	connection,
	drivers,
	fillFrom,
	hadPassword,
	isElsewhere,
	isJdbc,
	onPassword,
	password,
	wrongOf,
}: GeneralFieldsProps) => {
	const { connection: texts } = useAppTexts().data;
	const platform = useAtomValue(configInfoAtom)?.platform;
	const isWindows = platform !== 'macos' && platform !== 'linux';
	const connections = useAtomValue(connectionsAtom) ?? [];
	const pickColor = useSetAtom(colorPickAtom);
	const [sources, setSources] = useState<OdbcSources>();
	const engine = ENGINES[connection.engine];
	const has = (field: (typeof engine.fields)[number]) =>
		engine.fields.includes(field);
	const isOdbc = connection.engine === 'odbc';
	const isIris = connection.engine === 'iris';
	const isSuperserver =
		isIris && !isJdbc && IRIS_SUPERSERVER_PORTS.includes(connection.port);
	// and the other way about
	const isWeb =
		isIris && isJdbc && [80, 443, 52_773].includes(connection.port);
	const others = (drivers?.drivers ?? []).filter(
		({ id }) => !(hasBothWays as (id: string) => boolean)(id),
	);
	const folders = new Set(
		connections.flatMap(({ folder }) => (folder ? [folder] : [])),
	);

	useEffect(() => {
		if (!isOdbc) return;

		let isWanted = true;

		ipc()
			.data.odbcSources()
			.then((found) => {
				if (isWanted) setSources(found);
			})
			// none is offered: it can still be written
			.catch(() => undefined);

		return () => {
			isWanted = false;
		};
	}, [isOdbc]);

	/**
	 * Only when it is pasted, or when the field is left: one that is being written
	 * (`postgres://`) is an address before it says anything, and would empty the form.
	 */
	const pasteHost = (event: ClipboardEvent<HTMLInputElement>) => {
		if (fillFrom(event.clipboardData.getData('text')))
			event.preventDefault();
	};

	return (
		<>
			<fieldset className={`${styles.engines} ${styles.all}`}>
				<legend>{texts.engine}</legend>
				{ENGINE_IDS.filter((id) => id !== 'odbc' || isWindows).map(
					(id) => (
						<label className={styles.engine} key={id}>
							<input
								checked={connection.engine === id}
								name='engine'
								onChange={() =>
									change({
										engine: id,
										options: {},
										port: 0,
										// what is said of a driver is of its engine
										driver: '',
										jdbcFrom: '',
										jdbcProperties: '',
									})
								}
								type='radio'
								value={id}
							/>
							<EngineMark engine={id} size='md' />
							<span>{ENGINES[id].label}</span>
						</label>
					),
				)}
			</fieldset>
			<Field hint={texts.nameHint} label={texts.name} optional>
				<Input
					onChange={(event) => change({ name: event.target.value })}
					value={connection.name}
				/>
			</Field>
			<div className={styles.place}>
				<Field label={texts.folder} optional>
					<Input
						list={FOLDERS}
						onChange={(event) =>
							change({ folder: event.target.value })
						}
						value={connection.folder}
					/>
				</Field>
				<datalist id={FOLDERS}>
					{[...folders].map((folder) => (
						<option key={folder} value={folder} />
					))}
				</datalist>
				<div className={styles.color}>
					<Button
						onClick={() =>
							pickColor({
								apply: (color) => change({ color }),
								current: readHex(connection.color),
							})
						}
						type='button'
						variant='outlined'
						{...colorProps(readHex(connection.color))}
					>
						<span aria-hidden className={styles.dot} />
						{texts.color}
					</Button>
					{connection.color && (
						<Button
							icon='close'
							iconOnly
							onClick={() => change({ color: '' })}
							title={texts.noColor}
							type='button'
							variant='ghost'
						>
							{texts.noColor}
						</Button>
					)}
				</div>
			</div>
			{has('file') && (
				<Field
					className={styles.all}
					error={wrongOf('file')}
					hint={texts.fileHint}
					id='connection-file'
					label={texts.file}
					required
				>
					{(control) => (
						<FilePath
							{...control}
							name='file'
							onPath={(file) => change({ file })}
							path={connection.file}
							placeholder={String.raw`C:\data\shop.db`}
						/>
					)}
				</Field>
			)}
			{has('odbc') && (
				<>
					{sources && sources.dataSources.length > 0 && (
						<Field label={texts.odbcSource}>
							<Select
								onChange={(event) =>
									change({ odbc: event.target.value })
								}
								options={[
									{ label: texts.odbcWritten, value: '' },
									...sources.dataSources.map(
										({ driver, name }) => ({
											label: `${name} (${driver})`,
											value: name,
										}),
									),
								]}
								value={
									sources.dataSources.some(
										({ name }) => name === connection.odbc,
									)
										? connection.odbc
										: ''
								}
							/>
						</Field>
					)}
					<Field
						className={styles.all}
						error={wrongOf('odbc')}
						hint={texts.odbcHint}
						id='connection-odbc'
						label={texts.odbc}
						required
					>
						<Input
							onChange={(event) =>
								change({ odbc: event.target.value })
							}
							placeholder={`Driver={${sources?.drivers[0] ?? 'IBM DB2'}};Server=…`}
							required
							spellCheck={false}
							value={connection.odbc}
						/>
					</Field>
				</>
			)}
			{has('jdbc') && (
				<>
					<Field
						error={wrongOf('jdbcDriver')}
						hint={texts.jdbcDriverHint}
						id='connection-jdbcDriver'
						label={texts.jdbcDriver}
						required
					>
						<Select
							onChange={({ target }) => {
								const { address = '' } =
									others.find(
										({ id }) => id === target.value,
									) ?? {};
								const { jdbcUrl } = connection;

								change({
									jdbcDriver: target.value,
									jdbcFrom: '',
									// the example of another one is not something written
									...((!jdbcUrl ||
										others.some(
											(one) => one.address === jdbcUrl,
										)) && { jdbcUrl: address }),
								});
							}}
							options={[
								{ label: texts.choose, value: '' },
								...others.map(({ id, name }) => ({
									label: name,
									value: id,
								})),
							]}
							value={connection.jdbcDriver}
						/>
					</Field>
					<Field
						className={styles.all}
						error={wrongOf('jdbcUrl')}
						hint={texts.jdbcUrlHint}
						id='connection-jdbcUrl'
						label={texts.jdbcUrl}
						required
					>
						<Input
							onChange={(event) =>
								change({ jdbcUrl: event.target.value })
							}
							placeholder='jdbc:oracle:thin:@//server:1521/service'
							required
							spellCheck={false}
							value={connection.jdbcUrl}
						/>
					</Field>
				</>
			)}
			{has('server') && (
				<div className={styles.pair}>
					<Field
						error={wrongOf('host')}
						id='connection-host'
						hint={
							isIris && !isJdbc
								? texts.irisHostHint
								: texts.hostHint
						}
						label={texts.host}
					>
						<Input
							onBlur={(event) => {
								fillFrom(event.target.value);
							}}
							onChange={(event) =>
								change({ host: event.target.value })
							}
							onPaste={pasteHost}
							placeholder='localhost'
							spellCheck={false}
							value={connection.host}
						/>
					</Field>
					<Field
						error={wrongOf('port')}
						id='connection-port'
						label={isIris && !isJdbc ? texts.webPort : texts.port}
					>
						<NumberInput
							max={65_535}
							min={0}
							onValueChange={(port) =>
								change({ port: port ?? 0 })
							}
							placeholder={String(usualPort(connection, isJdbc))}
							value={connection.port || null}
						/>
					</Field>
				</div>
			)}
			{isSuperserver && (
				<Alert
					title={texts.superserver(connection.port)}
					tone='warning'
				>
					{texts.superserverHint}
				</Alert>
			)}
			{isWeb && (
				<Alert
					title={texts.webPortTitle(connection.port)}
					tone='warning'
				>
					{texts.webPortHint}
				</Alert>
			)}
			{has('database') && (
				<Field
					error={wrongOf('database')}
					id='connection-database'
					label={
						connection.engine === 'iris'
							? texts.namespace
							: texts.database
					}
					optional={connection.engine !== 'iris'}
					required={connection.engine === 'iris'}
				>
					<Input
						onChange={(event) =>
							change({ database: event.target.value })
						}
						placeholder={
							connection.engine === 'iris'
								? 'USER'
								: connection.engine === 'redis'
									? '0'
									: undefined
						}
						required={connection.engine === 'iris'}
						spellCheck={false}
						value={connection.database}
					/>
				</Field>
			)}
			{has('user') && (
				<>
					<Field label={texts.user}>
						<Input
							autoComplete='off'
							onChange={(event) =>
								change({ user: event.target.value })
							}
							placeholder={engine.user}
							spellCheck={false}
							value={connection.user}
						/>
					</Field>
					<Field
						error={wrongOf('password')}
						id='connection-password'
						hint={
							isElsewhere && password === undefined
								? texts.passwordAgain
								: hadPassword
									? texts.passwordKept
									: texts.passwordHint
						}
						label={texts.password}
					>
						<PasswordInput
							autoComplete='new-password'
							onChange={(event) => onPassword(event.target.value)}
							value={password ?? ''}
						/>
					</Field>
				</>
			)}
			<Switch
				checked={connection.readOnly}
				description={
					engine.refusesWrites
						? texts.readOnlyHint
						: texts.readOnlyWeakHint
				}
				onChange={(event) => change({ readOnly: event.target.checked })}
			>
				{texts.readOnly}
			</Switch>
			<Switch
				checked={connection.production}
				description={texts.productionHint}
				onChange={(event) =>
					change({ production: event.target.checked })
				}
			>
				{texts.production}
			</Switch>
		</>
	);
};
