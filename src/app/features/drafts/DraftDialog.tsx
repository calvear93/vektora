import { Button, Checkbox, Dialog } from '#libs/ui-core';
import { useAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useCopyDraft } from './draft-copy.hook.ts';
import { draftHtml } from './draft-copy.ts';
import {
	copyBlocksAtom,
	type DraftPreview,
	draftPreviewAtom,
} from './drafts.store.ts';
import styles from './Drafts.module.css';

/**
 * What Claude wrote to be copied, as it will be pasted, and the ways to copy it.
 *
 * @param props - draft dialog props
 * @param props.preview - the draft, and the ones beside it
 *
 * @returns draft dialog
 */
export const DraftDialog = ({
	preview: { at, drafts },
}: {
	preview: DraftPreview;
}) => {
	const { drafts: texts } = useAppTexts();
	const [, setPreview] = useAtom(draftPreviewAtom);
	const [hasBlocks, setHasBlocks] = useAtom(copyBlocksAtom);
	const copy = useCopyDraft();
	const draft = drafts[at];
	const main = useRef<HTMLButtonElement>(null);
	const page = useRef<HTMLDivElement>(null);

	useEffect(() => {
		// cleaned by draftHtml: plain tags alone, with nothing that runs. A link is seen,
		// not followed: it is a page to look at
		if (page.current && draft)
			page.current.innerHTML = draftHtml(draft).replaceAll(
				'<a href=',
				'<a title=',
			);
	}, [draft]);

	if (!draft) return null;

	const take = async (as: 'format' | 'markdown' | 'text') => {
		await copy(draft, as);
		setPreview(null);
	};

	return (
		<Dialog
			footer={
				<div className={styles.footer}>
					<Button
						onClick={() => void take('markdown')}
						variant='ghost'
					>
						{texts.asMarkdown}
					</Button>
					<Button
						onClick={() => void take('text')}
						variant='outlined'
					>
						{texts.asText}
					</Button>
					<Button
						ref={main}
						icon='copy'
						onClick={() => void take('format')}
					>
						{texts.copy}
					</Button>
				</div>
			}
			initialFocus={main}
			onOpenChange={(isOpen) => {
				if (!isOpen) setPreview(null);
			}}
			open
			size='lg'
			title={texts.title[draft.kind]}
		>
			{drafts.length > 1 && (
				<div
					aria-label={texts.which}
					className={styles.others}
					role='group'
				>
					{drafts.map((one, index) => (
						<button
							aria-pressed={index === at}
							key={one.id}
							onClick={() => setPreview({ at: index, drafts })}
							type='button'
						>
							{one.title || texts.title[one.kind]}
						</button>
					))}
				</div>
			)}
			<div className={styles.page} data-draft-page ref={page} />
			<Checkbox
				checked={hasBlocks}
				onChange={(event) => setHasBlocks(event.currentTarget.checked)}
			>
				{texts.blocks}
			</Checkbox>
		</Dialog>
	);
};
