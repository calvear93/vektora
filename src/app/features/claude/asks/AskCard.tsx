import { Badge, Button, Icon, type IconName, Textarea } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type KeyboardEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Ask, type AskAnswer } from '../../../ipc/ipc.model.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import {
	APP_PREFIX,
	askKind,
	type AskKind,
	askLine,
	extrasOf,
	fieldOf,
	fileOf,
	questionsOf,
	risksOf,
	suggestionsOf,
	visibleText,
} from './ask.model.ts';
import { AgentAvatar } from '../../agents/avatar/AgentAvatar.tsx';
import { roleFor } from '../../agents/avatar/avatar.model.ts';
import { useAskCopy } from './ask-copy.hook.ts';
import { AskContent, Extras } from './AskContent.tsx';
import {
	answerAskAtom,
	type Answering,
	answeringAtom,
	askedFocusAtom,
	asksAtom,
	type Choice,
	saidOf,
	foldedAsksAtom,
	leaveThereAtom,
} from './asks.store.ts';
import { InlineText } from './InlineText.tsx';
import { plainOf } from './inline-text.model.ts';
import { splitQuestion } from './question-text.model.ts';
import { readingOf, type PlanMark } from './review/plan-review.model.ts';
import { PlanBar } from './review/PlanBar.tsx';
import { PlanSheet } from './review/PlanSheet.tsx';
import { TerminalButton } from './TerminalButton.tsx';
import styles from './Asks.module.css';

const NO_CHOICES: Choice[] = [];
const NO_MARKS: PlanMark[] = [];

/** The time of a press: read where it happens, never while drawing. */
const clock = () => performance.now();

const ICONS: Record<AskKind, IconName> = {
	app: 'terminal',
	command: 'terminal',
	edit: 'file-code',
	fetch: 'globe',
	other: 'settings',
	plan: 'list',
	question: 'message-circle',
	read: 'file',
	write: 'file-pen-line',
};

/** How long a card that just came ignores a press: it may have come under the pointer. */
const SETTLES = 350;

/**
 * What a card says Claude wants, in a sentence.
 *
 * @returns the title of an ask
 */
export const useAskTitle = () => {
	const texts = useAppTexts().asks;

	return (ask: Ask) => {
		const kind = askKind(ask);
		const questions = questionsOf(ask);

		if (kind === 'question')
			return questions.length === 1
				? plainOf(
						splitQuestion(visibleText(questions[0]!.question))
							.question,
					)
				: texts.questions(questions.length);
		if (kind === 'app')
			return (
				texts.app[ask.tool.slice(APP_PREFIX.length)] ??
				texts.other(ask.tool)
			);
		if (kind === 'edit' || kind === 'read' || kind === 'write')
			return texts[kind](fileOf(ask).name);
		if (kind === 'other') return texts.other(visibleText(ask.tool));

		return texts[kind];
	};
};

export interface AskCardProps {
	ask: Ask;
	/** How many wait in its terminal, this one among them. */
	count: number;
	/** Folds it, when it is one of a list and not the card of its terminal. */
	onFold?: () => void;
}

/**
 * What Claude asks, over its terminal, with the answers. The same is asked in the
 * terminal under it, and the first answer is the one that counts. Nothing is allowed
 * unless the person says so, and what is dangerous or long asks twice.
 *
 * @param props - the ask
 *
 * @returns ask card
 */
export const AskCard = ({ ask, count, onFold }: AskCardProps) => {
	const texts = useAppTexts().asks;
	const title = useAskTitle()(ask);
	const { copyWithKeys, openMenu } = useAskCopy(ask);
	const answerAsk = useSetAtom(answerAskAtom);
	const leaveThere = useSetAtom(leaveThereAtom);
	const [folded, setFolded] = useAtom(foldedAsksAtom);
	const [focused, setFocused] = useAtom(askedFocusAtom);
	const next = useAtomValue(asksAtom).find(
		({ id, paneId }) => paneId === ask.paneId && id !== ask.id,
	);
	const card = useRef<HTMLElement>(null);
	const main = useRef<HTMLButtonElement>(null);
	const [answering, setAnswering] = useAtom(answeringAtom);
	const {
		choices = NO_CHOICES,
		marks = NO_MARKS,
		note = '',
		refusal = null,
		step: at = 0,
	} = answering[ask.id] ?? {};
	const [isConfirming, setConfirming] = useState(false);
	const [came, setCame] = useState(() => performance.now());
	const kind = askKind(ask);
	// a plan is read, and corrected: in its terminal it is a page of its own
	const isPage = kind === 'plan' && !onFold;
	const plan = isPage ? fieldOf(ask, 'plan') : '';
	const reading = useMemo(() => readingOf(plan), [plan]);
	const risks = risksOf(ask);
	const isRisky = risks.length > 0;
	const always = texts.alwaysApp[ask.tool.slice(APP_PREFIX.length)];
	const isFolded = !onFold && folded.has(ask.id);
	const questions = questionsOf(ask);
	const hasRecap = questions.length > 1;
	// past the last question, all that was answered is looked at before it is sent
	const step = Math.min(at, hasRecap ? questions.length : 0);
	const hasAnswer = (place: number) => saidOf(choices[place]) !== '';
	const isAnswered =
		questions.length > 0 && questions.every((_, place) => hasAnswer(place));
	const isLast = step === (hasRecap ? questions.length : 0);
	const keep = (now: Partial<Answering>) =>
		setAnswering((before) => ({
			...before,
			[ask.id]: { ...(before[ask.id] ?? { choices, step }), ...now },
		}));
	const setNote = (said: string) => keep({ note: said });
	const setRefusal = (said: string | null) =>
		keep({ refusal: said ?? undefined });
	/**
	 * Asks why not. What is asked may be on two cards, in its terminal and in a list: the
	 * keyboard goes to the field of the one that was pressed.
	 */
	const askWhyNot = () => {
		setRefusal('');
		requestAnimationFrame(() =>
			card.current?.querySelector('textarea')?.focus(),
		);
	};
	const choose = (place: number, choice: Choice) => {
		const now = questions.map((_, one) =>
			one === place ? choice : (choices[one] ?? { chosen: [], own: '' }),
		);

		keep({ choices: now, step: place });
	};
	/** Goes to a question, with the keyboard when the card has it. */
	const go = (place: number) => {
		const hadKeyboard = card.current?.contains(document.activeElement);

		keep({ step: place });
		// a press meant for the last question does not send them all
		if (place === questions.length) setCame(clock());

		if (hadKeyboard)
			requestAnimationFrame(() => {
				const body = card.current;
				const option =
					body?.querySelector<HTMLElement>(
						'input:checked, [data-chosen] > textarea',
					) ??
					body?.querySelector<HTMLElement>('input') ??
					main.current;

				option?.focus();
			});
	};

	const fold = (isIn: boolean) => {
		if (onFold) return onFold();

		const others = [...folded].filter((id) => id !== ask.id);

		setFolded(new Set(isIn ? [...others, ask.id] : others));
	};

	// the person came to answer: the keyboard goes to what is safe to press
	useEffect(() => {
		if (onFold || focused !== ask.id) return;
		// drawn first: there is no button to go to while it is folded
		if (isFolded)
			return setFolded(
				(before) => new Set([...before].filter((id) => id !== ask.id)),
			);

		const frame = requestAnimationFrame(() => {
			setFocused(null);
			if (isRisky) card.current?.focus();
			// a question starts on what it offers: nothing can be sent yet
			else if (main.current?.disabled)
				card.current?.querySelector('input')?.focus();
			else main.current?.focus();
		});

		return () => cancelAnimationFrame(frame);
	}, [ask.id, focused, isFolded, isRisky, onFold, setFocused, setFolded]);

	const answer = (said: AskAnswer) => {
		// a press meant for what was under it
		if (clock() - came < SETTLES) return;

		const hadKeyboard = card.current?.contains(document.activeElement);

		void answerAsk({ id: ask.id, answer: said });
		// in a list, the next one opens in its place
		if (onFold && said.kind !== 'release') return;
		// what waits after it in the same terminal goes on from the keyboard
		if (hadKeyboard && next && said.kind !== 'release') setFocused(next.id);
		else if (hadKeyboard || said.kind === 'release')
			giveKeyboard(ask.paneId);
	};
	/** To its terminal, which asks it too: the card waits folded, to come back to. */
	const goThere = () => {
		leaveThere(ask.id);
		if (onFold) onFold();
		giveKeyboard(ask.paneId);
	};
	/** Allows it; what deserves a second look is asked again first. */
	const allow = (how: Omit<AskAnswer & { kind: 'allow' }, 'kind'> = {}) => {
		if (isRisky && !isConfirming) {
			// the second press of a double one does not confirm it
			setCame(clock());

			return setConfirming(true);
		}

		answer({ kind: 'allow', ...how });
	};
	const send = () =>
		answer({
			kind: 'answers',
			answers: Object.fromEntries(
				questions.map(({ question }, place) => [
					question,
					saidOf(choices[place]),
				]),
			),
		});
	/** On with what was chosen: the next question, or the answer to all of them. */
	const goOn = () => {
		if (!isLast && hasAnswer(step)) return go(step + 1);
		if (isLast && isAnswered) send();
	};
	/** The keys of a question: a number chooses, Enter goes on. */
	const answerWithKeys = (event: KeyboardEvent) => {
		const { target } = event;

		if (event.ctrlKey || event.altKey || event.metaKey) return false;
		// held down, it does not go through all of them, nor presses the button it came to
		if (event.key === 'Enter' && event.repeat && !event.shiftKey)
			return true;
		if (
			event.nativeEvent.isComposing ||
			target instanceof HTMLButtonElement
		)
			return false;

		if (event.key === 'Enter') {
			// Shift+Enter is a new line of what is being written
			if (event.shiftKey) return false;
			if (clock() - came >= SETTLES) goOn();

			return true;
		}
		if (target instanceof HTMLTextAreaElement) return false;

		const option =
			/^[1-9]$/u.test(event.key) &&
			card.current?.querySelector<HTMLElement>(
				`[data-option="${event.key}"]`,
			);

		if (!option) return false;

		option.focus();
		option.click();

		return true;
	};
	/** The arrows go through what can be answered, and from the card itself to it. */
	const moveWithKeys = ({ key, repeat, target }: KeyboardEvent) => {
		const isCard = target === card.current;
		const isButton = target instanceof HTMLButtonElement;

		// held down since the terminal, it does not press what it came to
		if (key === 'Enter' && repeat && isButton) return true;
		if (kind === 'question') {
			if (!isCard || !/^Arrow(?:Down|Up)$/u.test(key)) return false;

			card.current?.querySelector('input')?.focus();

			return true;
		}

		const buttons = [
			...(card.current?.querySelectorAll<HTMLElement>(
				'[data-standing] button, [data-actions] button:not(:disabled)',
			) ?? []),
		];
		const from = buttons.indexOf(target as HTMLElement);
		const step = /^Arrow(?:Down|Right)$/u.test(key)
			? 1
			: /^Arrow(?:Left|Up)$/u.test(key)
				? -1
				: 0;

		if (isCard && (step !== 0 || (key === 'Enter' && !isRisky))) {
			main.current?.focus();

			return true;
		}
		if (from === -1 || step === 0) return false;

		buttons.at((from + step) % buttons.length)?.focus();

		return true;
	};
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (
			copyWithKeys(event) ||
			(kind === 'question' && answerWithKeys(event))
		) {
			// it is not for the terminal under it
			event.preventDefault();
			event.stopPropagation();

			return;
		}
		if (moveWithKeys(event)) return event.preventDefault();
		if (event.key !== 'Escape') return;
		// a window over the card closes by itself
		if (isPage && (event.target as Element).closest('dialog')) return;
		// in a list there is nothing of its own to leave: the list closes
		if (onFold && refusal === null && !isConfirming) return;

		event.stopPropagation();
		event.preventDefault();
		// first what was started here, then the card itself
		if (refusal !== null) setRefusal(null);
		else if (isConfirming) setConfirming(false);
		else {
			fold(true);
			giveKeyboard(ask.paneId);
		}
	};

	if (isFolded)
		return (
			<button
				className={styles.folded}
				data-ask={ask.id}
				// the keyboard comes with it: its numbers choose here again
				onClick={() => setFocused(ask.id)}
				type='button'
			>
				<Icon name={ICONS[kind]} size='sm' />
				<span>{title}</span>
				{count > 1 && <small>{texts.of(count)}</small>}
			</button>
		);

	/** What can be allowed from now on. What is dangerous is allowed this time, and no more. */
	const standing =
		isRisky || kind === 'plan' || kind === 'question'
			? []
			: [
					...suggestionsOf(ask).map(
						({ index, isKept, kind: way, what }) => ({
							hint: isKept ? texts.keptHint : texts.sessionHint,
							how: { suggestion: index },
							id: `${index}`,
							label: texts.always[way],
							what: way === 'mode' ? undefined : what,
						}),
					),
					...(kind === 'app' && always
						? [
								{
									hint: texts.sessionHint,
									how: { always: true },
									id: 'app',
									label: always,
									what: undefined,
								},
							]
						: []),
				];
	const refuse = (
		<Button
			icon={kind === 'plan' ? 'message-circle' : 'close'}
			onClick={askWhyNot}
			size='sm'
			variant={kind === 'plan' ? 'outlined' : 'destructive'}
		>
			{kind === 'plan' ? texts.askChanges : texts.deny}
		</Button>
	);

	return (
		// Escape leaves it, from any of its buttons
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- its buttons are what is pressed
		<section
			aria-label={title}
			className={styles.card}
			data-ask={ask.id}
			data-listed={onFold ? '' : undefined}
			data-kind={kind}
			data-page={isPage || undefined}
			data-risky={isRisky || undefined}
			onContextMenu={(event) => openMenu(event)}
			onKeyDown={onKeyDown}
			ref={card}
			tabIndex={-1}
		>
			<header>
				<Icon name={ICONS[kind]} size='sm' />
				<h2>
					{questions.length === 1 ? (
						<InlineText
							text={
								splitQuestion(
									visibleText(questions[0]!.question),
								).question
							}
						/>
					) : (
						title
					)}
					{isPage && plan.trim() && (
						<small>
							{texts.correct.reading(reading.minutes)}
							{reading.sections > 1 &&
								` · ${texts.correct.sections(reading.sections)}`}
							{marks.length === 0 && ` · ${texts.correct.howTo}`}
						</small>
					)}
				</h2>
				{questions.length > 1 && (
					<nav
						aria-label={texts.questionSteps}
						className={styles.steps}
					>
						{questions.map(({ header, question }, place) => (
							<button
								aria-current={
									place === step ? 'step' : undefined
								}
								className={styles.step}
								data-answered={hasAnswer(place) || undefined}
								key={question}
								onClick={() => go(place)}
								type='button'
							>
								<Icon
									name={
										hasAnswer(place)
											? 'check'
											: 'circle-dot'
									}
									size='sm'
								/>
								{visibleText(header) ||
									texts.questionAt(place + 1)}
							</button>
						))}
						<button
							aria-current={isLast ? 'step' : undefined}
							className={styles.step}
							onClick={() => go(questions.length)}
							type='button'
						>
							<Icon name='list-checks' size='sm' />
							{texts.review}
						</button>
					</nav>
				)}
				{ask.agent && (
					<small className={styles.agent}>
						<AgentAvatar
							figure={roleFor(ask.agent)}
							mood='waiting'
							size={20}
						/>
						{texts.by(visibleText(ask.agent))}
					</small>
				)}
				{count > 1 && <small>{texts.of(count)}</small>}
				{marks.length > 0 && (
					<>
						<Badge tone='warning'>
							{texts.correct.count(marks.length)}
						</Badge>
						<Button
							icon='undo'
							iconOnly
							onClick={() => keep({ marks: marks.slice(0, -1) })}
							size='sm'
							title={texts.correct.undo}
							variant='ghost'
						>
							{texts.correct.undo}
						</Button>
					</>
				)}
				<Button
					icon='chevron-down'
					iconOnly
					onClick={() => fold(true)}
					size='sm'
					title={texts.fold}
					variant='ghost'
				>
					{texts.fold}
				</Button>
			</header>
			<div
				className={styles.content}
				data-ask-content
				data-cwd={ask.cwd}
			>
				{isPage && plan.trim() ? (
					<>
						<PlanSheet
							cwd={ask.cwd}
							marks={marks}
							onChange={(now) => keep({ marks: now })}
							onMenu={openMenu}
							plan={plan}
						/>
						<Extras ask={ask} />
					</>
				) : (
					<AskContent
						ask={ask}
						choices={choices}
						onChoose={choose}
						onGo={go}
						questions={questions}
						step={step}
					/>
				)}
			</div>
			{isRisky && (
				<ul className={styles.risks}>
					{risks.map((risk) => (
						<li key={risk}>
							<Icon name='alert-triangle' size='sm' />
							{texts.risks[risk]}
						</li>
					))}
				</ul>
			)}
			{refusal === null && standing.length > 0 && (
				<ul className={styles.standing} data-standing>
					{standing.map(({ hint, how, id, label, what }) => (
						<li key={id}>
							<Button
								icon='shield-check'
								onClick={() => allow(how)}
								size='sm'
								title={hint}
								variant='outlined'
							>
								<span>
									{label}
									{what && <> <code>{what}</code></>}
								</span>
							</Button>
						</li>
					))}
				</ul>
			)}
			{isPage ? (
				<PlanBar
					main={main}
					marks={marks}
					note={note}
					onApprove={(mode, note) => allow({ mode, note })}
					onNote={setNote}
					onReject={() =>
						answer({ kind: 'deny', message: texts.planRejected })
					}
					onRelease={goThere}
					onSend={(message) => answer({ kind: 'deny', message })}
				/>
			) : refusal === null ? (
				<footer data-actions>
					{kind === 'question' ? (
						<>
							{step > 0 && (
								<Button
									icon='arrow-left'
									onClick={() => go(step - 1)}
									size='sm'
									variant='outlined'
								>
									{texts.previous}
								</Button>
							)}
							<Button
								disabled={
									isLast ? !isAnswered : !hasAnswer(step)
								}
								onClick={goOn}
								ref={main}
								size='sm'
							>
								{isLast ? texts.answer : texts.next}
								<span aria-hidden className={styles.key}>
									↵
								</span>
							</Button>
						</>
					) : kind === 'plan' ? (
						<>
							<Button
								icon='check'
								onClick={() => allow({ mode: 'default' })}
								ref={main}
								size='sm'
							>
								{texts.approve}
							</Button>
							<Button
								icon='edit'
								onClick={() => allow({ mode: 'acceptEdits' })}
								size='sm'
								variant='outlined'
							>
								{texts.approveEdits}
							</Button>
							<Button
								icon='zap'
								onClick={() => allow({ mode: 'auto' })}
								size='sm'
								title={texts.approveAutoHint}
								variant='caution'
							>
								{texts.approveAuto}
							</Button>
							{refuse}
						</>
					) : (
						<>
							<Button
								icon={isRisky ? 'alert-triangle' : 'check'}
								onClick={() => allow()}
								ref={main}
								size='sm'
								variant={
									isConfirming
										? 'caution'
										: isRisky
											? 'warning'
											: 'solid'
								}
							>
								{isConfirming ? texts.allowAnyway : texts.allow}
							</Button>
							{refuse}
						</>
					)}
					{kind !== 'app' && (
						<span className={styles.away}>
							<TerminalButton onClick={goThere} />
						</span>
					)}
				</footer>
			) : (
				<form
					className={styles.refusal}
					onSubmit={(event) => {
						event.preventDefault();
						answer({ kind: 'deny', message: refusal });
					}}
				>
					<Textarea
						aria-label={texts.refusal}
						data-takes-files
						onChange={(event) =>
							setRefusal(event.currentTarget.value)
						}
						onKeyDown={(event) => {
							if (event.key === 'Enter' && !event.shiftKey) {
								event.preventDefault();
								event.currentTarget.form?.requestSubmit();
							}
						}}
						placeholder={
							kind === 'plan'
								? texts.changesPlaceholder
								: texts.refusal
						}
						rows={2}
						value={refusal}
					/>
					<Button
						disabled={kind === 'plan' && refusal.trim() === ''}
						icon={kind === 'plan' ? 'message-circle' : 'close'}
						size='sm'
						type='submit'
						variant={kind === 'plan' ? 'solid' : 'destructive'}
					>
						{kind === 'plan' ? texts.askChanges : texts.deny}
					</Button>
					<Button
						onClick={() => setRefusal(null)}
						size='sm'
						variant='ghost'
					>
						{texts.back}
					</Button>
				</form>
			)}
		</section>
	);
};

export interface AskRowProps {
	ask: Ask;
	/** What it is from: the name of its tab. */
	from?: string;
	/** Goes to its card. */
	onOpen: () => void;
}

/**
 * What Claude asks, small: for a list, or the card of a tab. What is read whole in a
 * line is answered here; the rest, in its card.
 *
 * @param props - the ask
 *
 * @returns ask row
 */
export const AskRow = ({ ask, from, onOpen }: AskRowProps) => {
	const texts = useAppTexts().asks;
	const title = useAskTitle()(ask);
	const answerAsk = useSetAtom(answerAskAtom);
	const kind = askKind(ask);
	const line = askLine(ask);
	// only what is seen whole here may be allowed from here
	const isWhole =
		kind === 'command' &&
		risksOf(ask).length === 0 &&
		extrasOf(ask).length === 0 &&
		line === visibleText(String(ask.input.command)).trim();

	return (
		<div className={styles.row} data-ask-row={ask.id}>
			<button className={styles.what} onClick={onOpen} type='button'>
				{from && <b>{from}</b>}
				<span>{title}</span>
				{kind !== 'question' && line && <code>{line}</code>}
			</button>
			<div className={styles.answers}>
				{isWhole && (
					<>
						<Button
							onClick={() =>
								void answerAsk({
									id: ask.id,
									answer: { kind: 'allow' },
								})
							}
							size='sm'
						>
							{texts.allow}
						</Button>
						<Button
							onClick={() =>
								void answerAsk({
									id: ask.id,
									answer: { kind: 'deny' },
								})
							}
							size='sm'
							variant='destructive'
						>
							{texts.deny}
						</Button>
					</>
				)}
				<Button
					onClick={onOpen}
					size='sm'
					variant={isWhole ? 'ghost' : 'outlined'}
				>
					{kind === 'question' ? texts.answer : texts.see}
				</Button>
			</div>
		</div>
	);
};
