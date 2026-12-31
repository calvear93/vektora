import { Button } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { CommitCard } from './CommitCard.tsx';
import { type BlamePart } from './git.model.ts';
import { openHistoryAtom, showDiffAtom } from './git.store.ts';

export interface AuthorDetailProps {
	/** The top of the repository. */
	dir: string;
	part: BlamePart;
	/** Called once something was done from it. */
	onDone: () => void;
	/** Shows the file as it was before the commit; not offered without it. */
	onBefore?: (part: BlamePart) => void;
}

/**
 * The commit that wrote a line, with what can be done from there: to open it, to see what
 * it changed in the file, and to go on back, to the file before it.
 *
 * @param props - author detail props
 *
 * @returns author detail
 */
export const AuthorDetail = ({
	dir,
	onBefore,
	onDone,
	part,
}: AuthorDetailProps) => {
	const texts = useAppTexts().git;
	const openHistory = useSetAtom(openHistoryAtom);
	const showDiff = useSetAtom(showDiffAtom);
	const { author, hash, path, previous, previousPath, subject, time } = part;

	if (!hash) return null;

	return (
		<CommitCard
			commit={{
				author,
				date: new Date(time * 1000).toISOString(),
				hash,
				subject,
			}}
			dir={dir}
			actions={
				<>
					{previous && onBefore && (
						<Button
							icon='history'
							onClick={() => {
								onDone();
								onBefore(part);
							}}
							size='sm'
							variant='ghost'
						>
							{texts.fileBefore}
						</Button>
					)}
					<Button
						icon='file-diff'
						onClick={() => {
							onDone();
							showDiff({
								dir,
								originalPath:
									previousPath && previousPath !== path
										? previousPath
										: undefined,
								path,
								source: hash,
							});
						}}
						size='sm'
						variant='ghost'
					>
						{texts.seeChange}
					</Button>
					<Button
						icon='git-commit'
						onClick={() => {
							onDone();
							openHistory(hash);
						}}
						size='sm'
						variant='ghost'
					>
						{texts.openCommit}
					</Button>
				</>
			}
		/>
	);
};
