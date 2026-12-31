import { Button, Spinner } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { lazy, Suspense } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { LINES } from '../drive/drive.model.ts';
import { proposalOf } from '../editor/editor.model.ts';
import {
	differencesOfAtom,
	goToProposalAtom,
} from '../editor/editor.store.ts';
import {
	APP_PREFIX,
	askKind,
	type AskQuestion,
	changesOf,
	commandOf,
	countChanges,
	extrasOf,
	fieldOf,
	fileOf,
	rawInput,
	visibleText,
} from './ask.model.ts';
import { type Choice, saidOf } from './asks.store.ts';
import { Question, Recap } from './Question.tsx';
import styles from './Asks.module.css';

// what draws Markdown is heavy, and most asks are commands
const PlanText = lazy(async () => {
	const { PlanText: Text } = await import('./PlanText.tsx');

	return { default: Text };
});

const MARKS = { added: '+', removed: '−', same: ' ' } as const;

export interface AskContentProps {
	ask: Ask;
	choices: Choice[];
	questions: AskQuestion[];
	/** The question in sight, of several: they are answered one at a time. Past the
	 * last one, all that was answered. */
	step: number;
	onChoose: (place: number, choice: Choice) => void;
	/** Goes to a question. */
	onGo: (place: number) => void;
}

/** What a tool is given besides what its card draws. */
export const Extras = ({ ask }: { ask: Ask }) => {
	const extras = extrasOf(ask);

	return (
		extras.length > 0 && (
			<pre className={styles.extras} data-extras>
				{extras.join('\n')}
			</pre>
		)
	);
};

/**
 * An edit to allow: its file and what changes in it. With its differences on show beside
 * it, only how much changes; closed, all of it, and a way back to them.
 */
const Edit = ({ ask }: { ask: Ask }) => {
	const { asks: texts, git, tabCard } = useAppTexts();
	const differences = useAtomValue(differencesOfAtom)(ask);
	const goToProposal = useSetAtom(goToProposalAtom);
	const { added, removed } = countChanges(
		ask,
		differences && proposalOf(differences.ask),
	);

	return (
		<>
			<div className={styles.file}>
				<p className={styles.path}>{fileOf(ask).path}</p>
				<span
					aria-label={git.review.counts(added, removed)}
					className={styles.counts}
					role='img'
				>
					<ins>+{added}</ins>
					<del>−{removed}</del>
				</span>
				{differences && (
					<Button
						icon='columns'
						onClick={() =>
							goToProposal({
								paneId: ask.paneId,
								title: tabCard.kinds.proposal,
							})
						}
						size='sm'
						variant='ghost'
					>
						{texts.seeChanges}
					</Button>
				)}
			</div>
			{!differences?.isOpen && (
				<div className={styles.changes}>
					{changesOf(ask).map((lines, piece) => (
						<pre key={piece}>
							{lines.map(({ kind: change, text }, line) => (
								<span data-change={change} key={line}>
									<i aria-hidden>{MARKS[change]}</i>
									{text}
									{'\n'}
								</span>
							))}
						</pre>
					))}
				</div>
			)}
			<Extras ask={ask} />
		</>
	);
};

/**
 * What Claude asks, whole: the command, the change, the plan or the questions. All of it
 * is text of a model: nothing of it is run or read as a page, but a plan, which is
 * cleaned first.
 *
 * @param props - the ask, and what is chosen of its questions
 *
 * @returns content
 */
export const AskContent = ({
	ask,
	choices,
	onChoose,
	onGo,
	questions,
	step,
}: AskContentProps) => {
	const texts = useAppTexts().asks;
	const kind = askKind(ask);
	const { path } = fileOf(ask);

	if (kind === 'question') {
		const question = questions[step];

		if (!question)
			return (
				<Recap
					answers={questions.map((_, place) =>
						saidOf(choices[place]),
					)}
					onGo={onGo}
					questions={questions}
				/>
			);

		return (
			<Question
				cwd={ask.cwd}
				choice={choices[step] ?? { chosen: [], own: '' }}
				isTitled={questions.length > 1}
				key={question.question}
				name={`${ask.id}-${step}`}
				onChoose={(choice) => onChoose(step, choice)}
				question={question}
			/>
		);
	}

	if (kind === 'plan')
		return (
			<>
				{fieldOf(ask, 'plan').trim() === '' ? (
					<p className={styles.path}>{texts.noPlan}</p>
				) : (
					<Suspense
						fallback={<Spinner label={texts.loading} size='sm' />}
					>
						<PlanText cwd={ask.cwd} text={fieldOf(ask, 'plan')} />
					</Suspense>
				)}
				<Extras ask={ask} />
			</>
		);

	if (kind === 'edit' || kind === 'write') return <Edit ask={ask} />;

	// nothing to read whole: which terminal, and how much of it
	if (ask.tool === `${APP_PREFIX}read_terminal`)
		return (
			<p className={styles.plain}>
				{texts.readsLines(
					typeof ask.input.lines === 'number'
						? ask.input.lines
						: LINES,
					visibleText(fieldOf(ask, 'where')),
				)}
			</p>
		);

	// one that is not known here is told whole: which of its fields matters is not known
	if (kind === 'other')
		return <pre className={styles.command}>{rawInput(ask)}</pre>;

	const text =
		commandOf(ask) ||
		fieldOf(ask, 'url') ||
		fieldOf(ask, 'query') ||
		path ||
		rawInput(ask);
	const why = fieldOf(ask, 'description') || fieldOf(ask, 'prompt');

	return (
		<>
			<pre className={styles.command}>{visibleText(text)}</pre>
			{why && <p className={styles.why}>{visibleText(why)}</p>}
			<Extras ask={ask} />
			{kind === 'app' && fieldOf(ask, 'where') && (
				<p className={styles.why}>
					{texts.where(visibleText(fieldOf(ask, 'where')))}
				</p>
			)}
			{ask.tool === `${APP_PREFIX}write_in_terminal` && (
				<p className={styles.why}>
					{ask.input.enter === true ? texts.sendsIt : texts.leavesIt}
				</p>
			)}
		</>
	);
};
