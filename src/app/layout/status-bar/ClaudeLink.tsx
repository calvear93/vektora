import { Button, Icon, Popover, toast } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { claudeJoinsAtom } from '../../features/agents/agents.store.ts';
import {
	linkChecks,
	linkState,
} from '../../features/claude/link-health.model.ts';
import {
	changeLinkAtom,
	checkLinkAtom,
	checkLinkOnceAtom,
	linkBusyAtom,
	linkPluginAtom,
	linkProblemAtom,
	provenVersionAtom,
} from '../../features/claude/link-health.store.ts';
import { settingsOpenAtom } from '../../features/settings/settings-draft.store.ts';
import {
	settingsSectionAtom,
	settingsTargetAtom,
} from '../../features/shortcuts/actions.hook.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { ShellLinkFact } from './ShellLinkFact.tsx';
import { useStatusLook } from './status-look.hook.ts';
import styles from './StatusBar.module.css';

/** How long after the window opens Claude is asked, in milliseconds: it can wait. */
const LATER = 6000;

/**
 * Whether the sessions of Claude the person opens by hand are connected to the app. It
 * says little while all is well, and stands out when something is to be put right, or
 * when the session in front started without the plugin: its plans, its questions and its
 * permissions are only in the terminal, and nothing else would say why.
 * Pressed, it says what was looked at, and puts it right: only then is anything of
 * Claude changed. It is asked as the window opens and when the person asks, not at
 * intervals: each time starts Claude for a moment.
 *
 * @returns claude link; nothing while the connection is off, or not known yet, nor while
 *   all is well, unless the settings say so
 */
export const ClaudeLink = () => {
	const { integration, link: texts } = useAppTexts();
	const isOn = useAtomValue(configOf('agents'))?.agents.integration.enabled;
	const plugin = useAtomValue(linkPluginAtom);
	const busy = useAtomValue(linkBusyAtom);
	const problem = useAtomValue(linkProblemAtom);
	const [proven, setProven] = useAtom(provenVersionAtom);
	const check = useSetAtom(checkLinkAtom);
	const checkOnce = useSetAtom(checkLinkOnceAtom);
	const change = useSetAtom(changeLinkAtom);
	const openSettings = useSetAtom(settingsOpenAtom);
	const setSection = useSetAtom(settingsSectionAtom);
	const setTarget = useSetAtom(settingsTargetAtom);
	const pane = useAtomValue(activePaneAtom);
	const joins = useAtomValue(claudeJoinsAtom);
	const [isOpen, setOpen] = useState(false);
	const look = useStatusLook();
	const isTold = [...joins.values()].includes('joined');
	const version = plugin?.version;

	useEffect(() => {
		if (!isOn) return;

		const timer = setTimeout(() => void checkOnce(), LATER);

		return () => clearTimeout(timer);
	}, [checkOnce, isOn]);

	// a session that spoke is the proof that this version of Claude is understood
	useEffect(() => {
		if (isTold && version) setProven(version);
	}, [isTold, setProven, version]);

	if (!isOn || (!plugin && !problem)) return null;

	const state = plugin ? linkState(plugin, proven) : 'broken';
	const isWrong = state === 'broken' || state === 'missing';
	const join = pane?.kind === 'terminal' ? joins.get(pane.id) : undefined;
	// a plugin to put right comes first: it is why, and starting again would not do
	const isSilent = !isWrong && state !== 'absent' && join === 'silent';
	const label = isSilent ? texts.silent : texts.states[state];
	const isWell = !isWrong && !isSilent && state !== 'absent';

	// what is being read stays, also once it was put right
	if (isWell && look.claude === 'problem' && !isOpen) return null;

	const why = problem || plugin?.problem;

	const repair = async () => {
		if (await change(true)) toast(texts.repaired, { tone: 'success' });
	};

	return (
		<Popover
			align='end'
			className={styles.wide}
			label={texts.title}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={`Claude: ${label}`}
					className={styles.item}
					data-claude-link={state}
					data-claude-silent={isSilent || undefined}
					data-usage={isWrong || isSilent ? 'warning' : undefined}
					title={`Claude: ${label}`}
					type='button'
				>
					<Icon
						name={isWrong || isSilent ? 'alert-triangle' : 'link'}
						size='sm'
					/>
					<span className={styles.itemText}>
						{isWrong && texts.wrong}
						{isSilent && texts.silentShort}
						{!isWrong && !isSilent && 'Claude'}
					</span>
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{texts.title}</h2>
				<p
					className={
						isWrong || isSilent ? styles.warning : styles.note
					}
					role='status'
				>
					{(isWrong || isSilent) && (
						<Icon name='alert-triangle' size='sm' />
					)}
					{busy ? texts.busy[busy] : label}
				</p>
				{plugin && (
					<ul className={styles.checks}>
						{linkChecks(plugin).map(({ check, isOk }) => (
							<li data-ok={isOk} key={check}>
								<Icon
									name={isOk ? 'check' : 'alert-triangle'}
									size='sm'
								/>
								<span>
									{isOk
										? texts.checks[check]
										: texts.wrongs[check]}
								</span>
								{check === 'found' && version && (
									<span className={styles.path}>
										{version}
									</span>
								)}
							</li>
						))}
					</ul>
				)}
				{why && <p className={styles.said}>{why}</p>}
				{pane?.kind === 'terminal' && (
					<dl className={styles.facts}>
						{join && (
							<div>
								<dt>{texts.session}</dt>
								<dd data-claude-join={join}>
									{texts.sessions[join]}
								</dd>
							</div>
						)}
						<ShellLinkFact pane={pane} />
					</dl>
				)}
				{(state === 'broken' || state === 'absent') && (
					<p className={styles.note}>{texts.repairHint}</p>
				)}
				<div className={styles.actions}>
					{(state === 'broken' || state === 'absent') && (
						<Button
							disabled={busy !== null}
							icon='wrench'
							loading={busy === 'change'}
							onClick={() => void repair()}
							size='sm'
						>
							{state === 'absent' ? texts.install : texts.repair}
						</Button>
					)}
					<Button
						disabled={busy !== null}
						icon='refresh'
						loading={busy === 'check'}
						onClick={() => void check()}
						size='sm'
						variant='outlined'
					>
						{texts.again}
					</Button>
					<Button
						icon='settings'
						onClick={() => {
							setSection('claude');
							setTarget(integration.enabled);
							openSettings(true);
							setOpen(false);
						}}
						size='sm'
						variant='ghost'
					>
						{texts.settings}
					</Button>
				</div>
			</div>
		</Popover>
	);
};
