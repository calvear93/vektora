import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { type NotebookPageProps } from './NotebookPage.tsx';
import styles from './NotebookPage.module.css';

// its cells are editors and pages: they come in a chunk of their own
const NotebookPage = lazy(async () => {
	const page = await import('./NotebookPage.tsx');

	return { default: page.NotebookPage };
});

export interface NotebookViewProps extends NotebookPageProps {
	/** Said while the notebook is brought. */
	loading: string;
}

/**
 * A notebook, brought when the first one is shown.
 *
 * @param props - notebook view props
 *
 * @returns notebook view
 */
export const NotebookView = ({ loading, ...props }: NotebookViewProps) => (
	<Suspense
		fallback={
			<div className={styles.loading}>
				<Spinner label={loading} />
			</div>
		}
	>
		<NotebookPage {...props} />
	</Suspense>
);
