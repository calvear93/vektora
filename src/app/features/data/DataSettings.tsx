import {
	NumberInput,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type DataConfig } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { filtersAtom } from './filters/filters.store.ts';
import { PAGE_ROWS } from './look.model.ts';
import { STATEMENT_SECONDS } from './times.model.ts';

/**
 * How databases are connected to, and what is asked before writing. Each connection may
 * say something else.
 *
 * @returns settings of the connections to databases
 */
export const DataSettings = ({
	part,
}: {
	part: 'connections' | 'objects' | 'results';
}) => {
	const { settings: texts, times } = useAppTexts().data;
	const data = useAtomValue(draftOf('data'))?.data;
	const updateConfig = useSetAtom(updateDraftAtom);
	const filters = useAtomValue(filtersAtom);
	const give = (change: Partial<DataConfig>) =>
		void updateConfig((current) => ({
			...current,
			data: { ...current.data, ...change },
		}));

	if (!data) return null;

	const offered = (STATEMENT_SECONDS as readonly number[]).includes(
		data.statementSeconds,
	)
		? STATEMENT_SECONDS
		: // one that was written in the file is not lost for being an unusual one
			[data.statementSeconds, ...STATEMENT_SECONDS];

	if (part === 'objects')
		return (
			<SettingsGroup title={texts.objects}>
				<SettingsRow
					hint={texts.hideSystemHint}
					label={texts.hideSystem}
				>
					<Switch
						checked={data.hideSystem}
						onChange={({ target }) =>
							give({ hideSystem: target.checked })
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.groupByKindHint}
					label={texts.groupByKind}
				>
					<Switch
						checked={data.groupByKind}
						onChange={({ target }) =>
							give({ groupByKind: target.checked })
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.defaultFilterHint}
					label={texts.defaultFilter}
				>
					<Select
						disabled={filters.length === 0}
						onChange={({ target }) =>
							give({ defaultFilter: target.value })
						}
						options={[
							{ label: texts.noFilter, value: '' },
							...filters.map(({ id, name }) => ({
								label: name,
								value: id,
							})),
						]}
						value={data.defaultFilter}
					/>
				</SettingsRow>
			</SettingsGroup>
		);
	if (part === 'results')
		return (
			<SettingsGroup title={texts.results}>
				<SettingsRow hint={texts.pageRowsHint} label={texts.pageRows}>
					<Select
						onChange={({ target }) =>
							give({ pageRows: Number(target.value) })
						}
						options={PAGE_ROWS.map((rows) => ({
							label: rows.toLocaleString(),
							value: String(rows),
						}))}
						value={String(data.pageRows)}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.datesHint} label={texts.dates}>
					<Select
						onChange={({ target }) => give({ dates: target.value })}
						options={(['iso', 'dayFirst'] as const).map((id) => ({
							label: texts.dateStyles[id],
							value: id,
						}))}
						value={data.dates}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.nullTextHint} label={texts.nullText}>
					<Select
						onChange={({ target }) =>
							give({ nullText: target.value })
						}
						options={[
							...new Set([
								...Object.values(texts.nullTexts),
								data.nullText,
							]),
						].map((text) => ({ label: text, value: text }))}
						value={data.nullText}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.cellHint} label={texts.cell}>
					<Select
						onChange={({ target }) =>
							give({ cellKilobytes: Number(target.value) })
						}
						options={[16, 64, 256, 1024].map((size) => ({
							label: `${size} KB`,
							value: String(size),
						}))}
						value={String(data.cellKilobytes)}
					/>
				</SettingsRow>
			</SettingsGroup>
		);

	return (
		<>
			<SettingsGroup title={texts.times}>
				<SettingsRow hint={texts.connectHint} label={texts.connect}>
					<NumberInput
						max={600}
						min={1}
						onValueCommit={(connectSeconds) =>
							give({ connectSeconds })
						}
						step={5}
						unit={texts.secondsUnit}
						value={data.connectSeconds}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.statementHint} label={texts.statement}>
					<Select
						onChange={(event) =>
							give({
								statementSeconds: Number(event.target.value),
							})
						}
						options={offered.map((seconds) => ({
							label: times.statement(seconds),
							value: String(seconds),
						}))}
						value={String(data.statementSeconds)}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.idleHint} label={texts.idle}>
					<NumberInput
						max={1440}
						min={1}
						onValueCommit={(idleMinutes) => give({ idleMinutes })}
						step={5}
						unit={texts.minutesUnit}
						value={data.idleMinutes}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.reconnectHint} label={texts.reconnect}>
					<Switch
						checked={data.reconnect}
						onChange={({ target }) =>
							give({ reconnect: target.checked })
						}
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={texts.care}>
				<SettingsRow hint={texts.readOnlyHint} label={texts.readOnly}>
					<Switch
						checked={data.readOnly}
						onChange={({ target }) =>
							give({ readOnly: target.checked })
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.confirmProductionHint}
					label={texts.confirmProduction}
				>
					<Switch
						checked={data.confirmProduction}
						onChange={({ target }) =>
							give({ confirmProduction: target.checked })
						}
					/>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
