import { errorWords } from '../../ipc/error-words.ts';
import {
	Badge,
	Button,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ClaudeIntegration } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { linkChecks, linkState } from './link-health.model.ts';
import {
	changeLinkAtom,
	checkLinkAtom,
	linkBusyAtom,
	linkPluginAtom,
	linkProblemAtom,
	provenVersionAtom,
} from './link-health.store.ts';

const PARTS = ['cards', 'drives', 'editor'] as const;

/**
 * What connects Claude to the app: what each part does, and the plugin that gives it to
 * the sessions the person opens by hand. It is all off until they turn it on, and
 * nothing is written in the settings of Claude but by its own commands.
 *
 * @returns integration group
 */
export const IntegrationGroup = () => {
	const { integration: texts, link } = useAppTexts();
	const dialogs = useDialogs();
	const config = useAtomValue(draftOf('agents'));
	const updateConfig = useSetAtom(updateDraftAtom);
	const plugin = useAtomValue(linkPluginAtom);
	const problem = useAtomValue(linkProblemAtom);
	const busy = useAtomValue(linkBusyAtom);
	const proven = useAtomValue(provenVersionAtom);
	const check = useSetAtom(checkLinkAtom);
	const changeLink = useSetAtom(changeLinkAtom);
	const isBusy = busy !== null;
	const state = plugin && linkState(plugin, proven);
	const why =
		problem ||
		plugin?.problem ||
		(plugin &&
			state === 'broken' &&
			linkChecks(plugin)
				.filter(({ isOk }) => !isOk)
				.map(({ check }) => link.wrongs[check])
				.join('. '));
	const integration = config?.agents.integration;
	const isOn = integration?.enabled ?? false;

	// asking starts Claude for a moment: only when there is something to know
	useEffect(() => {
		if (isOn) void check();
	}, [check, isOn]);

	if (!integration) return null;

	const change = (part: Partial<ClaudeIntegration>) =>
		void updateConfig((current) => ({
			...current,
			agents: {
				...current.agents,
				integration: { ...current.agents.integration, ...part },
			},
		})).catch((error: unknown) =>
			toast(errorWords(error), { tone: 'danger' }),
		);

	const set = async (install: boolean) => {
		const isSure = await dialogs.confirm(
			install
				? {
						confirmLabel: texts.install,
						message: texts.installMessage(plugin?.folder ?? ''),
						icon: 'download',
						title: texts.installTitle,
					}
				: {
						confirmLabel: texts.remove,
						message: texts.removeMessage,
						title: texts.removeTitle,
					},
		);

		if (!isSure) return;

		if (await changeLink(install))
			toast(install ? texts.installed : texts.removed, {
				tone: 'success',
			});
	};
	const repair = async () => {
		if (await changeLink(true)) toast(link.repaired, { tone: 'success' });
	};

	return (
		<SettingsGroup title={texts.title}>
			<SettingsRow hint={texts.enabledHint} label={texts.enabled}>
				<Switch
					checked={isOn}
					onChange={() => change({ enabled: !isOn })}
				/>
			</SettingsRow>
			{isOn && (
				<>
					{PARTS.map((part) => (
						<SettingsRow
							hint={texts.hints[part]}
							key={part}
							label={texts.parts[part]}
						>
							<Switch
								checked={integration[part]}
								onChange={() =>
									change({ [part]: !integration[part] })
								}
							/>
						</SettingsRow>
					))}
					<SettingsRow
						hint={why || texts.byHandHint}
						label={texts.byHand}
					>
						{plugin?.isInstalled ? (
							<>
								<Badge
									tone={
										state === 'broken'
											? 'warning'
											: 'success'
									}
								>
									{plugin.isEnabled
										? texts.isInstalled
										: texts.isDisabled}
								</Badge>
								{state === 'broken' && (
									<Button
										disabled={isBusy}
										icon='wrench'
										loading={busy === 'change'}
										onClick={() => void repair()}
										size='sm'
									>
										{link.repair}
									</Button>
								)}
								<Button
									disabled={isBusy}
									onClick={() => void set(false)}
									size='sm'
									variant='outlined'
								>
									{texts.remove}
								</Button>
							</>
						) : (
							<Button
								disabled={isBusy || (!plugin && !problem)}
								loading={busy === 'change'}
								onClick={() => void set(true)}
								size='sm'
								variant='outlined'
							>
								{texts.install}
							</Button>
						)}
					</SettingsRow>
				</>
			)}
		</SettingsGroup>
	);
};
