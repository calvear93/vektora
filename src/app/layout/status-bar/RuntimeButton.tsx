import { Icon, Popover } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { ProfileIcon } from '../../features/profile-icon/ProfileIcon.tsx';
import {
	isOtherNode,
	RUNTIME_NAMES,
	runsHere,
	shortVersion,
	tellsChanges,
} from '../../features/runtime/runtime.model.ts';
import {
	askRuntimeAtom,
	runtimesAtom,
} from '../../features/runtime/runtime.store.ts';
import { shellTurnsAtom } from '../../features/terminal/shell-turn.store.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FoundRuntime } from '../../ipc/ipc.model.ts';
import styles from './StatusBar.module.css';

/** How long after something changed it is asked, in milliseconds: what follows goes too. */
const SETTLE = 250;

/** The icon of the bar is as large as the others. */
const ICON = 14;

const nameOf = ({ kind, version }: FoundRuntime) =>
	[RUNTIME_NAMES[kind], version && shortVersion(version)]
		.filter(Boolean)
		.join(' ');

/**
 * What the current terminal runs its code with: its Node, and the Bun, Deno or Python of
 * a project of theirs, each told by its icon. It stands out when the project asks for
 * another Node. Pressed, it says the version of each one and where it is. Nothing is asked while nothing happens: only as the pane or its
 * folder change, as a command ends, or as it is opened.
 *
 * @returns runtime button; nothing until something is known of a terminal
 */
export const RuntimeButton = () => {
	const texts = useAppTexts().runtime;
	const pane = useAtomValue(activePaneAtom);
	const ask = useSetAtom(askRuntimeAtom);
	const [isOpen, setOpen] = useState(false);
	const isShown =
		pane?.kind === 'terminal' &&
		pane.exitCode === undefined &&
		runsHere(pane.launch);
	const paneId = isShown ? pane.id : undefined;
	const folder = pane?.cwd ?? pane?.launch.cwd;
	const runtime = useAtomValue(runtimesAtom)[paneId ?? ''];
	const turn = useAtomValue(shellTurnsAtom)[paneId ?? '']?.count;

	useEffect(() => {
		if (!paneId) return;

		const timer = setTimeout(() => void ask({ folder, paneId }), SETTLE);

		return () => clearTimeout(timer);
	}, [ask, folder, paneId, turn]);

	if (!pane || !paneId || !runtime?.programs.length) return null;

	const { asked, engines, programs } = runtime;
	const isOther = isOtherNode(runtime);
	const names = programs.map(nameOf).join(', ');
	const label = isOther
		? `${names}. ${texts.other(asked?.text ?? '')}`
		: names;
	// the versions are read in the panel: the hint only says what each icon is
	const hint = [
		programs.map(({ kind }) => RUNTIME_NAMES[kind]).join(', '),
		isOther && texts.other(asked?.text ?? ''),
	]
		.filter(Boolean)
		.join('. ');

	return (
		<Popover
			className={styles.runtime}
			label={texts.title}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) void ask({ folder, paneId });
			}}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={label}
					className={styles.item}
					data-priority='first'
					data-status-runtime
					data-usage={isOther ? 'warning' : undefined}
					title={hint}
					type='button'
				>
					{programs.map(({ kind }) => (
						<span className={styles.program} key={kind}>
							<ProfileIcon
								profile={{ args: [], command: kind }}
								size={ICON}
							/>
							{isOther && kind === 'node' && (
								<Icon name='alert-triangle' size='sm' />
							)}
						</span>
					))}
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{texts.title}</h2>
				{isOther && (
					<p className={styles.warning} role='status'>
						<Icon name='alert-triangle' size='sm' />
						{texts.other(asked?.text ?? '')}
					</p>
				)}
				<dl className={styles.facts}>
					{programs.map(({ kind, path, version }) => (
						<div key={kind}>
							<dt>{RUNTIME_NAMES[kind]}</dt>
							<dd>
								<strong>{version ?? texts.noVersion}</strong>
								<span className={styles.path}>{path}</span>
							</dd>
						</div>
					))}
					{asked && (
						<div>
							<dt>{asked.file}</dt>
							<dd>{texts.asks(asked.text)}</dd>
						</div>
					)}
					{engines && (
						<div>
							<dt>package.json</dt>
							<dd>{texts.admits(engines)}</dd>
						</div>
					)}
				</dl>
				{!tellsChanges(pane.launch, runtime) && (
					<p className={styles.note}>{texts.initial}</p>
				)}
			</div>
		</Popover>
	);
};
