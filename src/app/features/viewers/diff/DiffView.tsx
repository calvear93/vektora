import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { type DiffViewerProps } from './DiffViewer.tsx';

// the editor and its way of comparing are a chunk of their own: nothing of them
// loads before a change is looked at
const DiffViewer = lazy(async () => ({
	default: (await import('./DiffViewer.tsx')).DiffViewer,
}));

export interface DiffViewProps extends DiffViewerProps {
	labels: DiffViewerProps['labels'] & {
		/** Said while the viewer loads. */
		loading?: string;
	};
}

/**
 * A change to a file, with its viewer loaded when it is first shown.
 *
 * @param props - diff view props
 *
 * @returns diff view
 */
export const DiffView = ({ labels, ...props }: DiffViewProps) => (
	<Suspense fallback={<Spinner label={labels.loading} />}>
		<DiffViewer {...props} labels={labels} />
	</Suspense>
);
