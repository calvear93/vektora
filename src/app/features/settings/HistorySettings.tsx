import {
	Button,
	NumberInput,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type HistoryConfig } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';

const TIMELINES = ['detail', 'compact'] as const;

/**
 * What is kept of the files that change, apart from Git, and how it is told.
 *
 * @returns the settings of the local history
 */
export const HistorySettings = () => {
	const texts = useAppTexts().fileSettings;
	const dialogs = useDialogs();
	const history = useAtomValue(draftOf('history'))?.history;
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!history) return null;

	const setHistory = (change: Partial<HistoryConfig>) =>
		void updateConfig((current) => ({
			...current,
			history: { ...current.history, ...change },
		}));
	const clear = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.historyClear,
			message: texts.historyClearMessage,
			icon: 'trash',
			title: texts.historyClearTitle,
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().history.clear();
			toast(texts.historyCleared, { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return (
		<SettingsGroup title={texts.historyTitle}>
			<SettingsRow hint={texts.historyHint} label={texts.history}>
				<Switch
					checked={history.enabled}
					onChange={(event) =>
						setHistory({ enabled: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow label={texts.versions}>
				<NumberInput
					disabled={!history.enabled}
					max={500}
					min={5}
					onValueCommit={(versions) => setHistory({ versions })}
					step={5}
					unit={texts.versionsUnit}
					value={history.versions}
				/>
			</SettingsRow>
			<SettingsRow label={texts.days}>
				<NumberInput
					disabled={!history.enabled}
					max={365}
					min={1}
					onValueCommit={(days) => setHistory({ days })}
					step={1}
					unit={texts.daysUnit}
					value={history.days}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.timelineHint} label={texts.timeline}>
				<SegmentedControl
					aria-label={texts.timeline}
					onValueChange={(timeline) => setHistory({ timeline })}
					options={TIMELINES.map((value) => ({
						label: texts.timelines[value],
						value,
					}))}
					size='sm'
					value={
						history.timeline === 'compact' ? 'compact' : 'detail'
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.historyClearHint}
				label={texts.historyClear}
			>
				<Button
					icon='trash'
					onClick={() => void clear()}
					size='sm'
					variant='outlined'
				>
					{texts.historyClear}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};
