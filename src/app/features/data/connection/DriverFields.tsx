import { Alert, Field, Select, Textarea } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type JdbcState } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configAtom } from '../../../store/config.store.ts';
import { useTrust } from '../jdbc/jdbc.hook.ts';
import {
	driverIdOf,
	fileOf,
	infoOf,
	isByJdbc,
	isJar,
	isUsuallyJdbc,
} from '../jdbc/jdbc.model.ts';
import { type PartProps } from './connection.model.ts';
import styles from './ConnectionDialog.module.css';

/** What is chosen that is not a version: something to do first. */
const OTHER = 'other';
const JAR = 'jar';

export interface DriverFieldsProps extends PartProps {
	/** Asks for another version of the driver. */
	onChoose: () => void;
	onState: (state: JdbcState) => void;
	/** What there is on this machine to go by JDBC. */
	state: JdbcState | undefined;
}

/**
 * What a connection goes by: the engine this app brings or the driver of its maker, with
 * the version of it, and what it is told besides.
 *
 * @param props - the connection, what changes it, and what there is
 *
 * @returns driver fields
 */
export const DriverFields = ({
	change,
	connection,
	onChoose,
	onState,
	state,
}: DriverFieldsProps) => {
	const { connection: texts, jdbc } = useAppTexts().data;
	const config = useAtomValue(configAtom)?.data.jdbc;
	const trust = useTrust();
	const { engine, jdbcFrom } = connection;
	const isJdbc = isByJdbc(config, connection);
	const usual = isUsuallyJdbc(config, engine) ? 'jdbc' : 'native';
	const info = infoOf(state, driverIdOf(connection));

	const pickJar = async () => {
		const jar = await ipc()
			.filePick()
			.catch(() => null);

		if (!jar || !config) return;

		const found = await trust(config, jar);

		if (!found) return;

		onState(found);
		change({ jdbcFrom: jar });
	};
	const versions = [
		...new Set([
			...(info?.here ?? []),
			// one that is not here is still the one that was said
			...(jdbcFrom && !isJar(jdbcFrom) ? [jdbcFrom] : []),
		]),
	];
	const now = info?.isOwn ? fileOf(info.jar) : info?.version;

	return (
		<>
			{engine !== 'jdbc' && (
				<fieldset
					className={`${styles.ways} ${styles.all}`}
					id='connection-driver'
					tabIndex={-1}
				>
					<legend>{texts.way}</legend>
					{(['native', 'jdbc'] as const).map((way) => (
						<label key={way}>
							<input
								checked={(isJdbc ? 'jdbc' : 'native') === way}
								name='driver'
								onChange={() =>
									change({
										// the one of the settings is followed, if it changes
										driver: way === usual ? '' : way,
										...(engine === 'iris' && { port: 0 }),
									})
								}
								type='radio'
								value={way}
							/>
							<b>
								{way === 'jdbc' ? 'JDBC' : jdbc.native}
								{way === usual && (
									<small>{texts.usualWay}</small>
								)}
							</b>
							<span>{texts.ways[way]}</span>
						</label>
					))}
				</fieldset>
			)}
			{isJdbc && (
				<>
					<Field
						hint={isJar(jdbcFrom) ? jdbcFrom : undefined}
						id='connection-download'
						label={jdbc.version}
					>
						<Select
							onChange={({ target }) => {
								if (target.value === OTHER) onChoose();
								else if (target.value === JAR) void pickJar();
								else change({ jdbcFrom: target.value });
							}}
							options={[
								{
									label: texts.inherited(
										now || jdbc.standings.missing,
									),
									value: '',
								},
								...versions.map((version) => ({
									label: info?.here.includes(version)
										? jdbc.downloaded(version)
										: version,
									value: version,
								})),
								...(isJar(jdbcFrom)
									? [
											{
												label: fileOf(jdbcFrom),
												value: jdbcFrom,
											},
										]
									: []),
								...(info?.artifact
									? [{ label: jdbc.other, value: OTHER }]
									: []),
								{ label: jdbc.ownJar, value: JAR },
							]}
							value={jdbcFrom}
						/>
					</Field>
					<Field
						hint={texts.propertiesHint}
						label={texts.properties}
						optional
					>
						<Textarea
							className={styles.code}
							onChange={({ target }) =>
								change({ jdbcProperties: target.value })
							}
							placeholder='applicationIntent=ReadOnly'
							rows={3}
							spellCheck={false}
							value={connection.jdbcProperties}
						/>
					</Field>
					{state && !state.java && (
						<Alert
							className={styles.all}
							title={jdbc.javaNone}
							tone='warning'
						>
							{jdbc.javaNeeded}
						</Alert>
					)}
					<p className={`${styles.note} ${styles.all}`}>
						{texts.driversPlace}
					</p>
				</>
			)}
		</>
	);
};
