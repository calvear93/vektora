import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { type MarkdownPreviewProps } from './MarkdownPreview.tsx';
import styles from './MarkdownView.module.css';

// what reads and cleans Markdown is a chunk of its own: it is brought when the first
// page is shown
const MarkdownPreview = lazy(async () => {
	const preview = await import('./MarkdownPreview.tsx');

	return { default: preview.MarkdownPreview };
});

export interface MarkdownViewProps extends MarkdownPreviewProps {
	labels: MarkdownPreviewProps['labels'] & {
		/** Said while the page is brought. */
		loading?: string;
	};
}

/**
 * The Markdown preview, brought when it is first shown.
 *
 * @param props - markdown view props
 *
 * @returns markdown view
 */
export const MarkdownView = ({ labels, ...props }: MarkdownViewProps) => (
	<Suspense
		fallback={
			<div className={styles.loading}>
				<Spinner label={labels.loading} />
			</div>
		}
	>
		<MarkdownPreview {...props} labels={labels} />
	</Suspense>
);
