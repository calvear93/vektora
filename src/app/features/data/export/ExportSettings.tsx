import {
	Button,
	Input,
	Select,
	SettingsGroup,
	SettingsRow,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type ExportConfig,
	type ExportFormat,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { draftOf, updateDraftAtom } from '../../../store/config.store.ts';
import { FORMATS } from './export.model.ts';
import styles from './Exports.module.css';

/** Some values and the one that is written, that may be an unusual one. */
const withOwn = (values: readonly number[], own: number) =>
	[...new Set([...values, own])].toSorted((one, other) => one - other);

/**
 * How a table is taken to a file when nothing else is said.
 *
 * @returns settings of the exports
 */
export const ExportSettings = () => {
	const { exports } = useAppTexts().data;
	const { settings: texts } = exports;
	const { locale } = useLocale();
	const config = useAtomValue(draftOf('data'))?.data.export;
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	const give = (change: Partial<ExportConfig>) =>
		void updateConfig((current) => ({
			...current,
			data: {
				...current.data,
				export: { ...current.data.export, ...change },
			},
		}));
	const numbers = (
		name: 'atOnce' | 'pageRows' | 'pageSeconds' | 'retries',
		values: readonly number[],
		label: (value: number) => string = String,
	) => (
		<Select
			onChange={({ target }) => give({ [name]: Number(target.value) })}
			options={withOwn(values, config[name]).map((value) => ({
				label: label(value),
				value: String(value),
			}))}
			value={String(config[name])}
		/>
	);

	return (
		<SettingsGroup title={texts.title}>
			<SettingsRow hint={texts.strategyHint} label={texts.strategy}>
				<Select
					onChange={({ target }) => give({ strategy: target.value })}
					options={(['auto', 'key', 'stream'] as const).map((id) => ({
						label: exports.strategies[id].name,
						value: id,
					}))}
					value={config.strategy}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.pageRowsHint} label={texts.pageRows}>
				{numbers('pageRows', [0, 5000, 20_000, 100_000], (rows) =>
					rows ? rows.toLocaleString(locale) : exports.automatic,
				)}
			</SettingsRow>
			<SettingsRow hint={texts.pageSecondsHint} label={texts.pageSeconds}>
				{numbers('pageSeconds', [0, 30, 120, 600, 3600], (seconds) =>
					seconds
						? seconds < 60
							? exports.times.seconds(seconds)
							: exports.times.minutes(Math.round(seconds / 60))
						: exports.noLimit,
				)}
			</SettingsRow>
			<SettingsRow hint={texts.retriesHint} label={texts.retries}>
				{numbers('retries', [0, 3, 5, 10])}
			</SettingsRow>
			<SettingsRow hint={texts.formatHint} label={texts.format}>
				<Select
					onChange={({ target }) =>
						give({ format: target.value as ExportFormat })
					}
					options={FORMATS.map((format) => ({
						label: exports.fileFormats[format],
						value: format,
					}))}
					value={config.format}
				/>
			</SettingsRow>
			<SettingsRow group hint={texts.folderHint} label={texts.folder}>
				<div className={styles.file}>
					<Input
						aria-label={texts.folder}
						onChange={({ target }) =>
							give({ folder: target.value })
						}
						spellCheck={false}
						value={config.folder}
					/>
					<Button
						icon='folder-open'
						iconOnly
						onClick={() =>
							void ipc()
								.folderPick()
								.then((folder) => {
									if (folder) give({ folder });
								})
						}
						variant='outlined'
					>
						{exports.pick}
					</Button>
				</div>
			</SettingsRow>
			<SettingsRow hint={texts.atOnceHint} label={texts.atOnce}>
				{numbers('atOnce', [1, 2, 4])}
			</SettingsRow>
		</SettingsGroup>
	);
};
