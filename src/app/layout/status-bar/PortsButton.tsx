import { Icon, Popover } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { openLink } from '../../features/browser/browser.store.ts';
import { portsAtom } from '../../features/system/performance.store.ts';
import { paneOfPty } from '../../features/terminal/terminal.registry.ts';
import { useGoToPane } from '../../features/workspace/go-to-pane.hook.ts';
import { workspaceAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

/**
 * The ports the programs of the terminals listen on: a server that was started. Each
 * one opens in the browser, or goes to its terminal.
 *
 * @returns ports button; nothing while none is open
 */
export const PortsButton = () => {
	const texts = useAppTexts().status;
	const panes = useAtomValue(workspaceAtom).tabs.flatMap((tab) => tab.panes);
	const goToPane = useGoToPane();
	const ports = useAtomValue(portsAtom);
	const [isOpen, setOpen] = useState(false);

	// the ones of the terminals of this window
	const shown = ports.flatMap(({ id, port }) => {
		const pane = panes.find((known) => known.id === paneOfPty(id));

		return pane ? [{ pane, port }] : [];
	});

	if (shown.length === 0) return null;

	return (
		<Popover
			align='end'
			label={texts.ports}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					className={styles.item}
					title={texts.portsHint}
					type='button'
				>
					<Icon name='globe' size='sm' />
					<span>
						{shown.length === 1
							? `:${shown[0].port}`
							: texts.portsCount(shown.length)}
					</span>
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{texts.ports}</h2>
				<ul className={styles.rows}>
					{shown.map(({ pane, port }) => (
						<li
							className={styles.notice}
							key={`${pane.id}:${port}`}
						>
							<button
								className={styles.row}
								onClick={() => {
									openLink(`http://localhost:${port}`);
									setOpen(false);
								}}
								title={texts.portOpen(port)}
								type='button'
							>
								<Icon name='external-link' size='sm' />
								<span className={styles.rowText}>
									localhost:{port}
								</span>
							</button>
							<button
								className={styles.link}
								onClick={() => {
									goToPane(pane.id);
									setOpen(false);
								}}
								type='button'
							>
								<Icon name='terminal' size='sm' />
								<span className={styles.rowText}>
									{pane.title}
								</span>
							</button>
						</li>
					))}
				</ul>
			</div>
		</Popover>
	);
};
