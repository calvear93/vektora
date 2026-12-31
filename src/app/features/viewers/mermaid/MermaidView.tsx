import { Spinner } from '#libs/ui-core';
import { onDemand } from '../../system/on-demand.tsx';
import { type MermaidPanelProps } from './MermaidPanel.tsx';
import styles from './MermaidPanel.module.css';

export interface MermaidViewProps extends MermaidPanelProps {
	/** Said while the canvas is brought. */
	loading?: string;
}

/**
 * The canvas of a Mermaid file, brought when it is first shown.
 *
 * @param props - mermaid view props
 *
 * @returns mermaid view
 */
export const MermaidView = onDemand<MermaidViewProps>(
	async () => (await import('./MermaidPanel.tsx')).MermaidPanel,
	({ loading }) => (
		<div className={styles.loading}>
			<Spinner label={loading} />
		</div>
	),
);
