import { Alert, Button } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { type ShownPanel } from './agents.store.ts';
import styles from './AgentPanelView.module.css';

/** What a panel may do: its scripts and forms work. */
const ALLOWED =
	'allow-downloads allow-forms allow-modals allow-popups allow-scripts';

interface AgentPanelViewProps {
	/** Closes it; the menu of its agent shows it again. */
	onClose: () => void;
	shown: ShownPanel;
}

/**
 * The panel of an agent: the page its harness, or the agent itself, asked to show
 * beside its terminal. The page runs in a frame of its own, apart from the app: it
 * reaches nothing of it.
 *
 * @param props - agent panel props
 *
 * @returns agent panel
 */
export const AgentPanelView = ({ onClose, shown }: AgentPanelViewProps) => {
	const texts = useAppTexts().panel;
	// loading the page again is giving the frame a new life
	const [reloads, setReloads] = useState(0);
	const { error, panel, version } = shown;

	return (
		<section
			aria-label={panel?.title ?? texts.title}
			className={styles.panel}
		>
			<header className={styles.head}>
				<h3 className={styles.title} title={panel?.url}>
					{panel?.title ?? texts.title}
				</h3>
				{panel && (
					<Button
						icon='refresh'
						iconOnly
						onClick={() => setReloads((count) => count + 1)}
						size='sm'
						variant='ghost'
					>
						{texts.reload}
					</Button>
				)}
				{panel?.external && (
					<Button
						icon='globe'
						iconOnly
						onClick={() => void ipc().panelOpen(panel.url)}
						size='sm'
						variant='ghost'
					>
						{texts.openInBrowser}
					</Button>
				)}
				<Button
					icon='close'
					iconOnly
					onClick={onClose}
					size='sm'
					variant='ghost'
				>
					{texts.close}
				</Button>
			</header>
			{error && (
				<Alert
					className={styles.error}
					title={texts.error}
					tone='warning'
				>
					{error}
				</Alert>
			)}
			{panel && (
				<iframe
					className={styles.frame}
					key={`${panel.url}:${version}:${reloads}`}
					// a server has an origin of its own, and its session with it; a page of the
					// harness comes from an address of the app, that is taken for its interface:
					// it is given one of nobody
					sandbox={
						panel.external
							? `${ALLOWED} allow-same-origin`
							: ALLOWED
					}
					src={panel.url}
					title={panel.title}
				/>
			)}
		</section>
	);
};
