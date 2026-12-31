import { Alert, Badge, Button, SegmentedControl } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Ask, type AskAnswer } from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { countLines, type Diff } from '../../diff-engine/diff.model.ts';
import { fileFolder, fileName } from '../../git/git.model.ts';
import { diffLookAtom, diffModeAtom } from '../../git/review/review.store.ts';
import { onDemand } from '../../system/on-demand.tsx';
import { lendKeyboard } from '../../terminal/terminal-focus.ts';
import { ViewerShell } from '../../viewers/shell/ViewerShell.tsx';
import { risksOf } from '../asks/ask.model.ts';
import {
	answerAskAtom,
	askedFocusAtom,
	leaveThereAtom,
	windowAsksAtom,
} from '../asks/asks.store.ts';
import { corrected, proposalOf, twinOf } from './editor.model.ts';
import { proposalsAtom } from './editor.store.ts';
import { TerminalButton } from '../asks/TerminalButton.tsx';
import styles from './ProposalPane.module.css';

// the editor is a chunk of its own: nothing of it loads before there is an edit
const DiffViewer = onDemand(
	async () => (await import('../../viewers/diff/DiffViewer.tsx')).DiffViewer,
);

/** How long an edit is on show before it takes a press meant for something else. */
const SETTLES = 350;

/**
 * An edit of Claude: the file as it is and as it would be. The text it would have can be
 * put right before it is accepted.
 *
 * @param props - the ask of the edit
 *
 * @returns edit
 */
const ProposedEdit = ({ ask }: { ask: Ask }) => {
	const { asks, claudeEditor: texts, git } = useAppTexts();
	const diffView = git.review;
	const answerAsk = useSetAtom(answerAskAtom);
	const leaveThere = useSetAtom(leaveThereAtom);
	const card = twinOf(useAtomValue(windowAsksAtom), ask);
	const [focused, setFocused] = useAtom(askedFocusAtom);
	const [mode, setMode] = useAtom(diffModeAtom);
	const look = useAtomValue(diffLookAtom);
	const [diff, setDiff] = useState<Diff | null>(null);
	const [typed, setTyped] = useState<string>();
	const [isConfirming, setConfirming] = useState(false);
	const isSettled = useRef(false);
	const actions = useRef<HTMLDivElement>(null);
	const { after, before, path } = proposalOf(ask);
	const text = typed === undefined ? undefined : corrected(typed, after);
	// where it is written is what is hard to undo, or to see
	const risks = risksOf({ ...ask, input: { path } });
	const total = diff && countLines(diff);

	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const settle = () => {
		isSettled.current = false;
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			isSettled.current = true;
		}, SETTLES);
	};

	useEffect(() => {
		timer.current = setTimeout(() => {
			isSettled.current = true;
		}, SETTLES);

		return () => clearTimeout(timer.current);
	}, []);

	useEffect(() => {
		if (focused !== ask.id) return;

		const frame = requestAnimationFrame(() => {
			setFocused(null);
			actions.current?.querySelector('button')?.focus();
		});

		return () => cancelAnimationFrame(frame);
	}, [ask.id, focused, setFocused]);

	const answer = (said: AskAnswer) => {
		if (!isSettled.current) return;

		void answerAsk({ answer: said, id: ask.id });
		lendKeyboard(ask.paneId);
	};
	const accept = () => {
		if (risks.length > 0 && !isConfirming) {
			// the second press of a double one does not confirm it
			settle();

			return setConfirming(true);
		}

		answer(
			text === undefined ? { kind: 'allow' } : { kind: 'edited', text },
		);
	};

	return (
		<div className={styles.root} data-proposal={ask.id}>
			<ViewerShell
				folder={fileFolder(path)}
				hint={path}
				marks={
					<>
						<Badge tone='warning'>{texts.proposal}</Badge>
						{total && (
							<span
								aria-label={diffView.counts(
									total.added,
									total.removed,
								)}
								className={styles.counts}
								role='img'
							>
								<ins>+{total.added}</ins>
								<del>−{total.removed}</del>
							</span>
						)}
					</>
				}
				name={fileName(path)}
				path={path}
				views={
					<SegmentedControl
						aria-label={git.diffMode}
						onValueChange={setMode}
						options={[
							{
								icon: 'columns',
								label: git.diffSplit,
								value: 'split',
							},
							{
								icon: 'list',
								label: git.diffUnified,
								value: 'unified',
							},
						]}
						size='sm'
						value={mode}
					/>
				}
			>
				{risks.length > 0 && (
					<Alert tone='warning'>
						{risks.map((risk) => asks.risks[risk]).join(' ')}
					</Alert>
				)}
				<div className={styles.viewer}>
					<DiffViewer
						hasFolds={look.hasFolds}
						isEditable
						labels={{
							after: `${diffView.after}: ${path}`,
							before: `${diffView.before}: ${path}`,
							diff: git.diffOf(path),
							folded: diffView.folded,
							map: diffView.map,
						}}
						mode={mode}
						draft={typed ?? null}
						modified={after}
						onDiff={setDiff}
						onEdit={setTyped}
						original={before}
						path={path}
					/>
				</div>
				<footer className={styles.foot}>
					<p>{texts.canCorrect}</p>
					<div className={styles.actions} ref={actions}>
						<Button onClick={accept} size='sm'>
							{isConfirming
								? asks.allowAnyway
								: text === undefined
									? texts.accept
									: texts.acceptMine}
						</Button>
						<Button
							onClick={() =>
								answer({ kind: 'deny', message: '' })
							}
							size='sm'
							variant='destructive'
						>
							{asks.deny}
						</Button>
						<TerminalButton
							isSmall
							onClick={() => {
								// its card waits folded, to come back to
								if (card) leaveThere(card.id);
								answer({ kind: 'release' });
							}}
						/>
					</div>
				</footer>
			</ViewerShell>
		</div>
	);
};

/**
 * The edits of the Claude of a terminal that wait for the person, one after the other.
 *
 * @param props - proposal pane props
 * @param props.paneId - the pane it is in
 *
 * @returns proposal pane
 */
export const ProposalPane = ({ paneId }: { paneId: string }) => {
	const ask = useAtomValue(proposalsAtom).get(
		paneId.slice('proposal:'.length),
	);

	return ask ? <ProposedEdit ask={ask} key={ask.id} /> : null;
};
