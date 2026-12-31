import { Button, Popover, type PopoverTriggerProps } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { BranchList } from './BranchList.tsx';
import { loadBranchesAtom, openHistoryAtom } from './git.store.ts';
import { RemoteActions } from './RemoteActions.tsx';
import styles from './BranchPicker.module.css';

/** How long the list takes to give the focus back once closed, in milliseconds. */
const CLOSING = 60;

export interface BranchPickerProps {
	/** Draws the button it hangs from. */
	renderTrigger: (props: PopoverTriggerProps) => ReactNode;
	className?: string;
}

/**
 * The branches behind a button: the same list in the status bar and in the git panel.
 *
 * @param props - branch picker props
 *
 * @returns branch picker
 */
export const BranchPicker = ({
	className,
	renderTrigger,
}: BranchPickerProps) => {
	const texts = useAppTexts();
	const loadBranches = useSetAtom(loadBranchesAtom);
	const openHistory = useSetAtom(openHistoryAtom);
	const [isOpen, setOpen] = useState(false);

	// a question asked from inside would lose the focus to the list as it goes, and be
	// taken for answered
	const leave = () => {
		setOpen(false);

		return new Promise<void>((resolve) => {
			setTimeout(resolve, CLOSING);
		});
	};

	return (
		<Popover
			className={[styles.root, className].filter(Boolean).join(' ')}
			label={texts.status.branches}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) void loadBranches();
			}}
			open={isOpen}
			renderTrigger={renderTrigger}
		>
			<div className={styles.panel}>
				<RemoteActions onLeave={leave} />
				<BranchList onLeave={leave} />
				<Button
					icon='git-commit'
					onClick={() => {
						setOpen(false);
						openHistory();
					}}
					size='sm'
					variant='ghost'
				>
					{texts.git.openHistory}
				</Button>
			</div>
		</Popover>
	);
};
