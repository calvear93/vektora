import {
	Button,
	formatNumber,
	Popover,
	Progress,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { agentStatus } from '../../features/agents/agents.model.ts';
import { agentActivityAtom } from '../../features/agents/agents.store.ts';
import { typeLine } from '../../features/agents/bar/agent-send.ts';
import { usageTone } from '../../features/usage/usage.model.ts';
import { sessionUsageAtom } from '../../features/usage/usage.store.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { Ring } from './marks.tsx';
import styles from './StatusBar.module.css';

/** What has Claude sum the conversation up, to go on with room. */
const COMPACT = '/compact';

/**
 * How full the conversation of the current agent is. Pressed, it says what that means
 * and has it summed up.
 *
 * @returns context button; nothing when the current pane has no agent that tells it
 */
export const ContextButton = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const pane = useAtomValue(activePaneAtom);
	const activity = useAtomValue(agentActivityAtom);
	const usage = useAtomValue(sessionUsageAtom)[pane?.agent?.id ?? ''];
	const [isOpen, setOpen] = useState(false);

	if (!pane || typeof usage?.context !== 'number') return null;

	const share = `${formatNumber(Math.round(usage.context), locale)}%`;

	return (
		<Popover
			align='end'
			label={texts.context}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.contextOf(share)}
					className={styles.item}
					data-usage={usageTone(usage.context ?? 0)}
					title={`${texts.contextOf(share)}. ${texts.contextHint}`}
					type='button'
				>
					<Ring percent={usage.context ?? 0} />
					<span>{share}</span>
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{pane.title}</h2>
				<Progress
					label={texts.context}
					tone={usageTone(usage.context)}
					value={usage.context}
				/>
				<p className={styles.note}>{texts.contextNote}</p>
				<Button
					disabled={agentStatus(pane, activity) !== 'idle'}
					icon='minimize'
					onClick={() => {
						typeLine(pane.id, COMPACT);
						setOpen(false);
					}}
					size='sm'
					variant='outlined'
				>
					{texts.compact}
				</Button>
			</div>
		</Popover>
	);
};
