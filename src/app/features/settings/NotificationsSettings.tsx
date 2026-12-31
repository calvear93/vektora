import {
	NumberInput,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { subagentAlertsOf } from '../agents/workers.model.ts';
import { quietAtom } from '../notifications/quiet.store.ts';
import {
	LONG_COMMAND_RANGE,
	longCommandOf,
} from '../terminal/terminal-alert.model.ts';

/**
 * How the person is told of what happens while they look elsewhere, and of what.
 *
 * @returns the settings of the notices
 */
export const NotificationsSettings = () => {
	const { interface: texts, notices, settings: terminal } = useAppTexts();
	const config = useAtomValue(draftOf('agents', 'terminal', 'window'));
	const updateConfig = useSetAtom(updateDraftAtom);
	const [isQuiet, setQuiet] = useAtom(quietAtom);

	if (!config) return null;

	const { alerts } = config.agents;
	const alertSwitch = (
		way: 'flash' | 'notify' | 'sound' | 'subagentSound' | 'terminals',
		isDisabled = false,
	) => (
		<Switch
			disabled={isDisabled}
			checked={alerts[way]}
			onChange={(event) => {
				const { checked } = event.target;

				void updateConfig((current) => ({
					...current,
					agents: {
						...current.agents,
						alerts: {
							...current.agents.alerts,
							[way]: checked,
						},
					},
				}));
			}}
		/>
	);

	return (
		<>
			<SettingsGroup>
				<SettingsRow hint={notices.quietHint} label={notices.quiet}>
					<Switch
						checked={isQuiet}
						onChange={(event) => setQuiet(event.target.checked)}
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={texts.groupAlerts}>
				{(['flash', 'notify', 'sound'] as const).map((way) => (
					<SettingsRow
						hint={texts.alertHints[way]}
						key={way}
						label={texts.alerts[way]}
					>
						{alertSwitch(way)}
					</SettingsRow>
				))}
				<SettingsRow hint={texts.subagentsHint} label={texts.subagents}>
					<SegmentedControl
						aria-label={texts.subagents}
						onValueChange={(subagents) =>
							void updateConfig((current) => ({
								...current,
								agents: {
									...current.agents,
									alerts: {
										...current.agents.alerts,
										subagents,
									},
								},
							}))
						}
						options={(['off', 'quiet', 'all'] as const).map(
							(way) => ({
								label: texts.subagentWays[way],
								value: way,
							}),
						)}
						size='sm'
						value={subagentAlertsOf(alerts.subagents)}
					/>
				</SettingsRow>

				<SettingsRow
					hint={texts.alertHints.subagentSound}
					label={texts.alerts.subagentSound}
				>
					{alertSwitch('subagentSound', !alerts.sound)}
				</SettingsRow>
				<SettingsRow hint={texts.tabNudgeHint} label={texts.tabNudge}>
					<Switch
						checked={config.window.tabNudge}
						onChange={(event) => {
							const tabNudge = event.target.checked;

							void updateConfig((current) => ({
								...current,
								window: { ...current.window, tabNudge },
							}));
						}}
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={texts.groupTerminals}>
				<SettingsRow
					hint={texts.alertHints.terminals}
					label={texts.alerts.terminals}
				>
					{alertSwitch('terminals')}
				</SettingsRow>
				<SettingsRow
					hint={terminal.longCommandHint}
					label={terminal.longCommand}
				>
					<NumberInput
						{...LONG_COMMAND_RANGE}
						disabled={!alerts.terminals}
						onValueCommit={(longCommandSeconds) =>
							void updateConfig((current) => ({
								...current,
								terminal: {
									...current.terminal,
									longCommandSeconds,
								},
							}))
						}
						step={5}
						unit={terminal.longCommandUnit}
						value={
							longCommandOf(config.terminal.longCommandSeconds) /
							1000
						}
					/>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
