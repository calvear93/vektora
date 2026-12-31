import {
	Field,
	Input,
	NumberInput,
	Select,
	Switch,
	Textarea,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configAtom } from '../../../store/config.store.ts';
import { ENGINES } from '../engines.ts';
import { STATEMENT_SECONDS } from '../times.model.ts';
import { OPTIONS, type PartProps, SWITCHES } from './connection.model.ts';
import styles from './ConnectionDialog.module.css';

/**
 * How long things are waited for, what is run when it opens, and what only its engine
 * knows.
 *
 * @param props - the connection, and what changes it
 *
 * @returns option fields
 */
export const OptionFields = ({ change, connection }: PartProps) => {
	const { connection: texts, times } = useAppTexts().data;
	const usual = useAtomValue(configAtom)?.data;
	const engine = ENGINES[connection.engine];
	const switched = SWITCHES[connection.engine];
	const own = OPTIONS[connection.engine] ?? [];

	return (
		<>
			<Field label={texts.connectSeconds}>
				<NumberInput
					max={600}
					min={0}
					name='connectSeconds'
					onValueChange={(seconds) =>
						change({ connectSeconds: seconds ?? 0 })
					}
					placeholder={
						usual &&
						texts.inherited(times.seconds(usual.connectSeconds))
					}
					value={connection.connectSeconds || null}
				/>
			</Field>
			<Field label={texts.statementSeconds}>
				<Select
					onChange={(event) =>
						change({ statementSeconds: Number(event.target.value) })
					}
					options={[
						{
							label: usual
								? texts.inherited(
										times.statement(usual.statementSeconds),
									)
								: '',
							value: '0',
						},
						...STATEMENT_SECONDS.map((seconds) => ({
							label: times.statement(seconds),
							// nothing written is what the settings say
							value: String(seconds || -1),
						})),
					]}
					value={String(connection.statementSeconds)}
				/>
			</Field>
			<Field label={texts.idleMinutes}>
				<NumberInput
					max={1440}
					min={0}
					onValueChange={(minutes) =>
						change({ idleMinutes: minutes ?? 0 })
					}
					placeholder={
						usual &&
						texts.inherited(times.minutes(usual.idleMinutes))
					}
					value={connection.idleMinutes || null}
				/>
			</Field>
			{own.map((name) => (
				<Field
					hint={name === 'instance' ? texts.instanceHint : undefined}
					key={name}
					label={texts.options[name as keyof typeof texts.options]}
					optional
				>
					<Input
						onChange={(event) =>
							change({
								options: {
									...connection.options,
									[name]: event.target.value,
								},
							})
						}
						spellCheck={false}
						value={connection.options[name] ?? ''}
					/>
				</Field>
			))}
			{engine.fields.includes('urlPrefix') && (
				<Field
					hint={texts.urlPrefixHint}
					label={texts.urlPrefix}
					optional
				>
					<Input
						onChange={(event) =>
							change({ urlPrefix: event.target.value })
						}
						placeholder='/iris'
						spellCheck={false}
						value={connection.urlPrefix}
					/>
				</Field>
			)}
			{switched && (
				<div className={styles.all}>
					<Switch
						checked={
							connection.options[switched.name] === switched.on
						}
						description={texts.switches[`${switched.name}Hint`]}
						onChange={(event) => {
							const { [switched.name]: _, ...rest } =
								connection.options;

							change({
								options: event.target.checked
									? { ...rest, [switched.name]: switched.on }
									: rest,
							});
						}}
					>
						{texts.switches[switched.name]}
					</Switch>
				</div>
			)}
			{engine.isSql && (
				<Field
					className={styles.all}
					hint={
						connection.readOnly
							? texts.initSqlReadHint
							: texts.initSqlHint
					}
					label={texts.initSql}
					optional
				>
					<Textarea
						className={styles.code}
						onChange={(event) =>
							change({ initSql: event.target.value })
						}
						rows={3}
						spellCheck={false}
						value={connection.initSql}
					/>
				</Field>
			)}
		</>
	);
};
