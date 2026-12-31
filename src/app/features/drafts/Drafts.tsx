import { useAtomValue } from 'jotai';
import { lazy, Suspense } from 'react';
import { draftPreviewAtom } from './drafts.store.ts';

// what reads Markdown is heavy: it comes with the first one that is looked at
const DraftDialog = lazy(async () => {
	const { DraftDialog: Page } = await import('./DraftDialog.tsx');

	return { default: Page };
});

/**
 * The preview of what Claude wrote to be copied, when one is open.
 *
 * @returns drafts
 */
export const Drafts = () => {
	const preview = useAtomValue(draftPreviewAtom);

	return (
		preview && (
			<Suspense fallback={null}>
				<DraftDialog preview={preview} />
			</Suspense>
		)
	);
};
