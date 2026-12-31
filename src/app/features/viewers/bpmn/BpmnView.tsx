import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { type BpmnDiagramProps } from './BpmnDiagram.tsx';
import styles from './BpmnDiagram.module.css';

// what draws a diagram is a chunk of its own: it is brought when the first one is shown
const BpmnDiagram = lazy(async () => {
	const diagram = await import('./BpmnDiagram.tsx');

	return { default: diagram.BpmnDiagram };
});

export interface BpmnViewProps extends BpmnDiagramProps {
	/** Said while the diagram is brought. */
	loading?: string;
}

/**
 * The BPMN diagram, brought when it is first shown.
 *
 * @param props - bpmn view props
 *
 * @returns bpmn view
 */
export const BpmnView = ({ loading, ...props }: BpmnViewProps) => (
	<Suspense
		fallback={
			<div className={styles.loading}>
				<Spinner label={loading} />
			</div>
		}
	>
		<BpmnDiagram {...props} />
	</Suspense>
);
