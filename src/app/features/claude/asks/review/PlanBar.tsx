import { Button, ButtonGroup, Dialog, Textarea } from '#libs/ui-core';
import { type RefObject, useState } from 'react';
import { useAppTexts } from '../../../../i18n/texts.hook.ts';
import { showMenu } from '../../../menus/menu.model.ts';
import { TerminalButton } from '../TerminalButton.tsx';
import { type PlanMark, reviewMessage } from './plan-review.model.ts';
import styles from './PlanReview.module.css';

/** How Claude goes on once its plan is approved. */
export type ApproveMode = 'acceptEdits' | 'auto' | 'default';

export interface PlanBarProps {
	/** The button that takes the keyboard when the person comes to answer. */
	main: RefObject<HTMLButtonElement | null>;
	marks: readonly PlanMark[];
	/** What is said of the whole plan. */
	note: string;
	/** With what was said of the plan, when there is something. */
	onApprove: (mode: ApproveMode, note?: string) => void;
	onNote: (note: string) => void;
	onReject: () => void;
	/** Leaves it to the terminal. */
	onRelease: () => void;
	/** Sends the plan back, with what to change. */
	onSend: (message: string) => void;
}

/**
 * What is done with a plan, in one box as the one of a chat: what is said of all of it,
 * and the ways out. With something to correct, sending it goes first.
 *
 * @param props - the corrections, and what each way out does
 *
 * @returns plan bar
 */
export const PlanBar = ({
	main,
	marks,
	note,
	onApprove,
	onNote,
	onReject,
	onRelease,
	onSend,
}: PlanBarProps) => {
	const texts = useAppTexts().asks;
	const [isRead, setRead] = useState(false);
	const message = reviewMessage(marks, note, texts.correct.message);
	const isAsking = message !== '';
	const approve = (mode: ApproveMode) =>
		onApprove(
			mode,
			isAsking
				? reviewMessage(marks, note, {
						...texts.correct.message,
						intro: texts.correct.approvedWith,
					})
				: undefined,
		);
	const approveWith = (mode: ApproveMode) => {
		// the menu had the keyboard: it is the card's again, and goes on from it
		main.current?.focus();
		approve(mode);
	};

	return (
		<form
			className={styles.bar}
			onSubmit={(event) => {
				event.preventDefault();
				if (isAsking) onSend(message);
			}}
		>
			<div className={styles.box}>
				<Textarea
					aria-label={texts.planNote}
					data-takes-files
					onChange={(event) => onNote(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (
							event.key !== 'Enter' ||
							event.shiftKey ||
							event.nativeEvent.isComposing
						)
							return;

						event.preventDefault();
						event.currentTarget.form?.requestSubmit();
					}}
					placeholder={texts.planNote}
					rows={1}
					value={note}
				/>
				<div className={styles.ways}>
					<Button
						className={styles.reject}
						icon='close'
						onClick={onReject}
						size='sm'
						title={texts.rejectPlan}
						variant='destructive'
					>
						<span className={styles.label}>{texts.rejectPlan}</span>
					</Button>
					<TerminalButton onClick={onRelease} />
					<i />
					{isAsking && (
						<Button
							icon='eye'
							onClick={() => setRead(true)}
							size='sm'
							title={texts.correct.read}
							variant='ghost'
						>
							<span className={styles.label}>
								{texts.correct.read}
							</span>
						</Button>
					)}
					<Button
						disabled={!isAsking}
						icon='message-circle'
						size='sm'
						type='submit'
						variant={isAsking ? 'solid' : 'outlined'}
					>
						{marks.length > 0
							? texts.correct.send(marks.length)
							: texts.askChanges}
					</Button>
					<ButtonGroup label={texts.approve}>
						<Button
							icon='check'
							onClick={() => approve('default')}
							ref={main}
							size='sm'
							title={isAsking ? texts.correct.approveHint : undefined}
							variant={isAsking ? 'outlined' : 'solid'}
						>
							{isAsking ? texts.correct.approve : texts.approve}
						</Button>
						<Button
							className={styles.more}
							icon='chevron-down'
							iconOnly
							onClick={({ currentTarget }) =>
								showMenu(
									currentTarget,
									[
										{
											id: 'edits',
											icon: 'edit',
											label: texts.approveEdits,
											onSelect: () =>
												approveWith('acceptEdits'),
										},
										{
											id: 'auto',
											icon: 'zap',
											label: texts.approveAuto,
											onSelect: () => approveWith('auto'),
										},
									],
									{ label: texts.correct.otherWays },
								)
							}
							size='sm'
							title={texts.correct.otherWays}
							variant={isAsking ? 'outlined' : 'solid'}
						>
							{texts.correct.otherWays}
						</Button>
					</ButtonGroup>
				</div>
			</div>
			<Dialog
				onOpenChange={setRead}
				open={isRead}
				title={texts.correct.told}
			>
				<pre className={styles.message}>{message}</pre>
			</Dialog>
		</form>
	);
};
