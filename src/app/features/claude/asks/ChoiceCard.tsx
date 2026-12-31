import { Button, Icon } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { type ClaudeChoice, isTold } from '../../terminal/claude-choice.model.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { TerminalButton } from './TerminalButton.tsx';
import styles from './Asks.module.css';

/** How long the hook of what is asked is waited for: with one, it has a better card. */
const WAITS = 900;

/** The same for what always has a hook: on a busy computer it takes a few seconds. */
const WAITS_TOLD = 5000;

/** How often it is looked at whether it is still asked, in milliseconds. */
const LOOKS = 300;

/** How long a card that just came ignores a press: it may have come under the pointer. */
const SETTLES = 350;

/** An answer that says no: Claude writes them in English, whatever the language. */
const NO = /^no\b/iu;

export interface ChoiceCardProps {
	choice: ClaudeChoice;
	paneId: string;
}

/**
 * What Claude Code asks by itself, over its terminal, with a button for each answer. It is
 * read from the screen, and each button types the number that chooses it: nothing is
 * answered by itself, and the card goes when the question does.
 *
 * @param props - choice card props
 *
 * @returns choice card; nothing for a moment, and once it is left to the terminal
 */
export const ChoiceCard = ({ choice, paneId }: ChoiceCardProps) => {
	const [shownAt, setShownAt] = useState<number>();
	const [isLeft, setLeft] = useState(false);
	const { detail, options, title } = choice;
	const waits = isTold(choice) ? WAITS_TOLD : WAITS;

	useEffect(() => {
		const timer = setTimeout(() => setShownAt(performance.now()), waits);
		// answered in the terminal, or by a hook, Claude goes on printing: what was read of
		// its screen is of before
		const looking = setInterval(
			() => getSession(paneId)?.lookForChoice(),
			LOOKS,
		);

		return () => {
			clearTimeout(timer);
			clearInterval(looking);
		};
	}, [paneId, waits]);

	if (shownAt === undefined || isLeft) return null;

	return (
		<div className={styles.place}>
			<section
				aria-label={title}
				className={styles.card}
				data-choice
				data-kind='choice'
			>
				<header>
					<Icon name='message-circle' size='sm' />
					<h2>{title}</h2>
				</header>
				{detail.length > 0 && (
					<div className={styles.content}>
						{detail.map((line) => (
							<p className={styles.said} key={line}>
								{line}
							</p>
						))}
					</div>
				)}
				<footer>
					{options.map(({ key, label }, place) => (
						<Button
							key={key}
							onClick={(event) => {
								if (event.timeStamp - shownAt < SETTLES) return;

								getSession(paneId)?.answerChoice(choice, key);
								giveKeyboard(paneId);
							}}
							size='sm'
							variant={
								NO.test(label)
									? 'destructive'
									: place === 0
										? 'solid'
										: 'outlined'
							}
						>
							{label}
						</Button>
					))}
					<span className={styles.away}>
						<TerminalButton
							onClick={() => {
								setLeft(true);
								giveKeyboard(paneId);
							}}
						/>
					</span>
				</footer>
			</section>
		</div>
	);
};
