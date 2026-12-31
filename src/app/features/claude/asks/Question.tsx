import { Icon } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AskQuestion, visibleText } from './ask.model.ts';
import { type Choice } from './asks.store.ts';
import { InlineText } from './InlineText.tsx';
import { plainOf } from './inline-text.model.ts';
import { splitQuestion } from './question-text.model.ts';
import { QuestionDetail } from './QuestionDetail.tsx';
import styles from './Question.module.css';

interface OptionCardProps {
	isChosen: boolean;
	isMultiple: boolean;
	label: string;
	name: string;
	/** Its key: the number that chooses it. */
	number: number;
	description?: string;
	onChoose: () => void;
}

const OptionCard = ({
	description,
	isChosen,
	isMultiple,
	label,
	name,
	number,
	onChoose,
}: OptionCardProps) => (
	<label className={styles.option} data-chosen={isChosen || undefined}>
		<input
			aria-keyshortcuts={number < 10 ? String(number) : undefined}
			checked={isChosen}
			data-option={number}
			name={name}
			onChange={onChoose}
			type={isMultiple ? 'checkbox' : 'radio'}
		/>
		<span
			aria-hidden
			className={styles.number}
			data-multiple={isMultiple || undefined}
		>
			{number}
		</span>
		<span className={styles.text}>
			<b>
				<InlineText text={label} />
			</b>
			{description && (
				<small>
					<InlineText text={description} />
				</small>
			)}
		</span>
		<span aria-hidden className={styles.mark}>
			<Icon name='check' size='sm' />
		</span>
	</label>
);

interface OwnAnswerProps {
	isChosen: boolean;
	isMultiple: boolean;
	/** Its key: the number that goes to it. */
	number: number;
	value: string;
	onWrite: (value: string) => void;
}

/** The answer in words of the person: a field, always there. */
const OwnAnswer = ({
	isChosen,
	isMultiple,
	number,
	onWrite,
	value,
}: OwnAnswerProps) => {
	const texts = useAppTexts().asks;

	return (
		<label
			className={styles.own}
			data-chosen={isChosen || undefined}
			data-kept={(!isChosen && value !== '') || undefined}
		>
			<span
				aria-hidden
				className={styles.number}
				data-multiple={isMultiple || undefined}
			>
				{number}
			</span>
			<textarea
				aria-keyshortcuts={number < 10 ? String(number) : undefined}
				aria-label={texts.ownAnswer}
				data-option={number}
				data-takes-files
				onChange={(event) => onWrite(event.currentTarget.value)}
				// what was left for an option is taken up again by pressing it; going
				// past it with the keyboard changes nothing
				onClick={() => {
					if (!isChosen && value.trim()) onWrite(value);
				}}
				placeholder={texts.ownPlaceholder}
				rows={1}
				value={value}
			/>
		</label>
	);
};

export interface QuestionProps {
	choice: Choice;
	/** The folder Claude works in. */
	cwd: string;
	/** Whether its question is written over it: the card says the only one. */
	isTitled: boolean;
	name: string;
	question: AskQuestion;
	onChoose: (choice: Choice) => void;
}

/**
 * A question of Claude: what it offers, a card for each option with the number that
 * chooses it, and a field for an answer in words of the person.
 *
 * @param props - the question, and what is chosen
 *
 * @returns question
 */
export const Question = ({
	choice,
	cwd,
	isTitled,
	name,
	onChoose,
	question,
}: QuestionProps) => {
	const texts = useAppTexts().asks;
	// what was written stays while an option takes its place
	const written = choice.written ?? choice.own;
	const { isMultiple, options } = question;
	const { detail, question: asked } = splitQuestion(
		visibleText(question.question),
	);

	return (
		<fieldset className={styles.question}>
			<legend data-hidden={!isTitled || undefined}>
				<InlineText text={asked} />
			</legend>
			<QuestionDetail cwd={cwd} text={detail} />
			<p className={styles.hint}>
				{isMultiple ? texts.chooseSome : texts.chooseOne}
			</p>
			<div className={styles.options} data-count={options.length}>
				{options.map(({ description, label }, at) => {
					const isChosen = choice.chosen.includes(label);

					return (
						<OptionCard
							description={visibleText(description)}
							isChosen={isChosen}
							isMultiple={isMultiple}
							key={label}
							label={visibleText(label)}
							name={name}
							number={at + 1}
							onChoose={() =>
								onChoose(
									isMultiple
										? {
												...choice,
												chosen: isChosen
													? choice.chosen.filter(
															(one) =>
																one !== label,
														)
													: [...choice.chosen, label],
											}
										: {
												chosen: [label],
												own: '',
												written,
											},
								)
							}
						/>
					);
				})}
			</div>
			<OwnAnswer
				isChosen={choice.own.trim() !== ''}
				isMultiple={isMultiple}
				number={options.length + 1}
				onWrite={(value) => {
					const isWritten = value.trim() !== '';

					onChoose({
						// one answer: words of their own take the place of an option
						chosen: isMultiple || !isWritten ? choice.chosen : [],
						own: isWritten ? value : '',
						written: value,
					});
				}}
				value={written}
			/>
		</fieldset>
	);
};

export interface RecapProps {
	/** What was answered to each question, in order; empty when nothing. */
	answers: readonly string[];
	questions: readonly AskQuestion[];
	/** Goes back to a question. */
	onGo: (place: number) => void;
}

/**
 * What is about to be answered, all together: the last look before it is sent.
 *
 * @param props - the questions and their answers
 *
 * @returns recap
 */
export const Recap = ({ answers, onGo, questions }: RecapProps) => {
	const texts = useAppTexts().asks;

	return (
		<div className={styles.recap}>
			<h3>{texts.recap}</h3>
			<ol>
				{questions.map(({ question }, place) => (
					<li key={question}>
						<button onClick={() => onGo(place)} type='button'>
							<span aria-hidden className={styles.number}>
								{place + 1}
							</span>
							<span className={styles.text}>
								<small>
									{plainOf(
										splitQuestion(visibleText(question))
											.question,
									)}
								</small>
								<b data-missing={!answers[place] || undefined}>
									{plainOf(
										visibleText(answers[place] ?? ''),
									) || texts.notAnswered}
								</b>
							</span>
							<Icon name='edit' size='sm' />
						</button>
					</li>
				))}
			</ol>
		</div>
	);
};
