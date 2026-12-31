import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { type DbmlDiagramProps } from './DbmlDiagram.tsx';
import styles from './DbmlDiagram.module.css';

// what draws a diagram is a chunk of its own: it is brought when the first one is shown
const DbmlDiagram = lazy(async () => {
	const diagram = await import('./DbmlDiagram.tsx');

	return { default: diagram.DbmlDiagram };
});

export interface DbmlViewProps extends DbmlDiagramProps {
	labels: DbmlDiagramProps['labels'] & {
		/** Said while the diagram is brought. */
		loading?: string;
	};
}

/**
 * The DBML diagram, brought when it is first shown.
 *
 * @param props - dbml view props
 *
 * @returns dbml view
 */
export const DbmlView = ({ labels, ...props }: DbmlViewProps) => (
	<Suspense
		fallback={
			<div className={styles.loading}>
				<Spinner label={labels.loading} />
			</div>
		}
	>
		<DbmlDiagram {...props} labels={labels} />
	</Suspense>
);
