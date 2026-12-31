import { Spinner } from '#libs/ui-core';
import { onDemand } from '../../system/on-demand.tsx';
import { type CodeViewerProps } from './CodeViewer.tsx';
import styles from './CodeViewer.module.css';

export interface CodeViewProps extends CodeViewerProps {
	labels: CodeViewerProps['labels'] & {
		/** Said while the editor is brought. */
		loading?: string;
	};
}

/**
 * The code viewer. The editor is a chunk of its own: it is read while the app rests, or
 * when the first file is opened if that comes first.
 *
 * @param props - code view props
 *
 * @returns code view
 */
export const CodeView = onDemand<CodeViewProps>(
	async () => (await import('./CodeViewer.tsx')).CodeViewer,
	({ labels }) => (
		<div className={styles.loading}>
			<Spinner label={labels.loading} />
		</div>
	),
);
