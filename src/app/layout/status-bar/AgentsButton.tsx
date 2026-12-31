import { Icon, Popover } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import {
	agentStatus,
	type AgentStatus,
} from '../../features/agents/agents.model.ts';
import {
	agentActivityAtom,
	agentPanesAtom,
	agentWorkersAtom,
} from '../../features/agents/agents.store.ts';
import { AgentAvatar } from '../../features/agents/avatar/AgentAvatar.tsx';
import { roleFor } from '../../features/agents/avatar/avatar.model.ts';
import { useGoToPane } from '../../features/workspace/go-to-pane.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

/** The order they are listed in: who needs the person goes first. */
const ORDER: readonly AgentStatus[] = [
	'waiting',
	'error',
	'working',
	'starting',
	'running',
	'idle',
	'ended',
];

const TONES: Partial<Record<AgentStatus, string>> = {
	error: 'danger',
	idle: 'success',
	waiting: 'warning',
	working: 'info',
};

/**
 * How many agents work and how many wait for the person. Pressed, it goes to the one
 * that waits; with none waiting, it lists them all.
 *
 * @returns agents button; nothing while no agent is open
 */
export const AgentsButton = () => {
	const texts = useAppTexts();
	const activity = useAtomValue(agentActivityAtom);
	const panes = useAtomValue(agentPanesAtom);
	const workers = useAtomValue(agentWorkersAtom);
	const goToPane = useGoToPane();
	const [isOpen, setOpen] = useState(false);
	const agents = panes
		.map((pane) => ({ pane, status: agentStatus(pane, activity) }))
		.sort(
			(one, other) =>
				ORDER.indexOf(one.status) - ORDER.indexOf(other.status),
		);

	if (agents.length === 0) return null;

	const waiting = agents.filter(({ status }) => status === 'waiting');
	const working = agents.filter(({ status }) => status === 'working').length;

	return (
		<Popover
			align='end'
			label={texts.status.agents}
			onOpenChange={(open) => {
				if (open && waiting[0]) return goToPane(waiting[0].pane.id);

				setOpen(open);
			}}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					className={styles.item}
					data-kind='agents'
					data-usage={waiting.length > 0 ? 'warning' : undefined}
					title={
						waiting[0]
							? texts.status.agentsGo(waiting[0].pane.title)
							: texts.status.agents
					}
					type='button'
				>
					<Icon name='bot' size='sm' />
					<span>
						{[
							working > 0 && texts.status.agentsWorking(working),
							waiting.length > 0 &&
								texts.status.agentsWaiting(waiting.length),
						]
							.filter(Boolean)
							.join(' · ') || agents.length}
					</span>
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{texts.status.agents}</h2>
				<ul className={styles.rows}>
					{agents.map(({ pane, status }) => (
						<li key={pane.id}>
							<button
								className={styles.row}
								onClick={() => {
									goToPane(pane.id);
									setOpen(false);
								}}
								type='button'
							>
								<span
									aria-hidden
									className={styles.tone}
									data-tone={TONES[status]}
								/>
								<span className={styles.rowText}>
									{pane.title}
									{(
										workers[pane.agent?.id ?? pane.id] ?? []
									).map(({ id, kind, text }) => (
										<span
											className={styles.worker}
											data-worker={id}
											key={id}
										>
											<AgentAvatar
												figure={roleFor(kind)}
												mood='working'
												size={20}
											/>
											<span>{text || kind}</span>
										</span>
									))}
								</span>
								<span className={styles.rowHint}>
									{texts.agents.status[status]}
								</span>
							</button>
						</li>
					))}
				</ul>
			</div>
		</Popover>
	);
};
