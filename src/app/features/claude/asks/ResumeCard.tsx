import { Button, Icon, Input, useLocale } from '#libs/ui-core';
import {
	type KeyboardEvent,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	leaveSessions,
	moveSessions,
	resumeSession,
	searchSessions,
	type SessionsScreen,
	toggleSessions,
} from '../../terminal/claude-sessions.keys.ts';
import {
	type ClaudeSessionRow,
	type ClaudeSessions,
	searchedText,
} from '../../terminal/claude-sessions.model.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { TerminalButton } from './TerminalButton.tsx';
import card from './Asks.module.css';
import styles from './ResumeCard.module.css';

/** How often it is looked at whether the list is still there, in milliseconds. */
const LOOKS = 300;

const AGO = /^(?<count>\d+) (?<unit>day|hour|minute|month|second|week|year)s? ago$/u;

/** How long ago Claude says it was, in the language of the person. */
const agoIn = (locale: string, said: string) => {
	const found = AGO.exec(said)?.groups;

	return found
		? new Intl.RelativeTimeFormat(locale).format(
				-Number(found.count),
				found.unit as Intl.RelativeTimeFormatUnit,
			)
		: said;
};

export interface ResumeCardProps {
	list: ClaudeSessions;
	paneId: string;
}

/**
 * The conversations Claude Code offers to go on with, over its terminal: they are
 * searched, filtered and chosen here. The list is the one on its screen, and each thing
 * that is done presses in it the keys that do it.
 *
 * @param props - resume card props
 *
 * @returns resume card; nothing once it is left to the terminal
 */
export const ResumeCard = ({ list, paneId }: ResumeCardProps) => {
	const texts = useAppTexts().asks.resume;
	const { locale } = useLocale();
	const id = useId();
	const field = useRef<HTMLInputElement>(null);
	const options = useRef<HTMLDivElement>(null);
	const [isLeft, setLeft] = useState(false);
	const [text, setText] = useState(list.query);
	const [picked, setPicked] = useState(() =>
		Math.max(
			list.rows.findIndex(({ isCurrent }) => isCurrent),
			0,
		),
	);
	// the screen says how it is filtered only with the keys in the list
	const [filters, setFilters] = useState({
		isEverywhere: list.isEverywhere ?? false,
		isOfBranch: list.isOfBranch ?? false,
	});
	const isEverywhere = list.isEverywhere ?? filters.isEverywhere;
	const isOfBranch = list.isOfBranch ?? filters.isOfBranch;
	// one thing after the other: each reads the screen the one before left
	const turn = useRef(Promise.resolve());
	const at = Math.min(picked, Math.max(list.rows.length - 1, 0));

	if (
		isEverywhere !== filters.isEverywhere ||
		isOfBranch !== filters.isOfBranch
	)
		setFilters({ isEverywhere, isOfBranch });

	useEffect(() => {
		const looking = setInterval(
			() => getSession(paneId)?.lookForSessions(),
			LOOKS,
		);

		return () => clearInterval(looking);
	}, [paneId]);

	// it was just asked for from the keyboard of its terminal, which gets it back
	useLayoutEffect(() => {
		const input = field.current;

		if (getSession(paneId)?.element.contains(document.activeElement))
			input?.focus();

		return () => {
			if (
				input?.closest('section')?.contains(document.activeElement) ||
				document.activeElement === document.body
			)
				giveKeyboard(paneId);
		};
	}, [paneId]);

	useEffect(() => {
		options.current
			?.querySelector('[aria-selected="true"]')
			?.scrollIntoView({ block: 'nearest' });
	}, [at, list]);

	if (isLeft) return null;

	const inTurn = (run: (screen: SessionsScreen) => Promise<unknown>) => {
		const session = getSession(paneId);

		if (!session) return;

		turn.current = turn.current
			.then(async () => {
				await run(session.sessionsScreen());
				session.lookForSessions();
			})
			.catch(() => undefined);
	};
	const resume = (row: ClaudeSessionRow | undefined) => {
		if (row) inTurn((screen) => resumeSession(screen, row));
	};
	const move = (way: 'down' | 'up') => {
		setPicked(way === 'down' ? list.rows.length - 1 : 0);
		inTurn((screen) => moveSessions(screen, way));
	};
	const leave = () => inTurn(leaveSessions);
	const onKeyDown = (event: KeyboardEvent) => {
		const { key } = event;

		if (event.nativeEvent.isComposing) return;
		if (key === 'Escape') leave();
		else if (key === 'ArrowDown')
			if (at < list.rows.length - 1) setPicked(at + 1);
			else if (list.below > 0) move('down');
			else return event.preventDefault();
		else if (key === 'ArrowUp')
			if (at > 0) setPicked(at - 1);
			else if (list.above > 0) move('up');
			else return event.preventDefault();
		else if (key === 'Enter' && event.target === field.current) {
			if (!event.repeat) resume(list.rows[at]);
		} else return;

		event.preventDefault();
		event.stopPropagation();
	};
	const more = (way: 'down' | 'up', count: number) =>
		count > 0 && (
			<button
				className={styles.more}
				onClick={() => move(way)}
				tabIndex={-1}
				type='button'
			>
				<Icon
					name={way === 'down' ? 'chevron-down' : 'chevron-up'}
					size='sm'
				/>
				{texts.more(count)}
			</button>
		);

	return (
		<div className={card.place}>
			{/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys are the ones of the field and the list in it */}
			<section
				aria-label={texts.title}
				className={card.card}
				data-ask='resume'
				data-kind='resume'
				onKeyDown={onKeyDown}
			>
				<header>
					<Icon name='history' size='sm' />
					<h2>{texts.title}</h2>
					{list.total !== undefined && (
						<small>{texts.total(list.total)}</small>
					)}
				</header>
				<div className={styles.search}>
					<Input
						aria-activedescendant={
							list.rows.length > 0 ? `${id}-${at}` : undefined
						}
						aria-controls={id}
						aria-expanded
						aria-label={texts.search}
						autoComplete='off'
						onChange={(event) => {
							const said = event.currentTarget.value;

							setText(said);
							setPicked(0);
							inTurn((screen) =>
								searchSessions(screen, searchedText(said)),
							);
						}}
						placeholder={texts.search}
						ref={field}
						role='combobox'
						spellCheck={false}
						value={text}
					/>
				</div>
				<div className={styles.rows}>
					{more('up', list.above)}
					<div
						aria-label={texts.title}
						id={id}
						ref={options}
						role='listbox'
					>
						{list.rows.map((row, place) => {
							const [when = '', ...details] = row.details;

							return (
								// the keyboard stays in the field, which moves through them
								// eslint-disable-next-line jsx-a11y/click-events-have-key-events -- see above
								<div
									aria-selected={place === at}
									className={styles.row}
									id={`${id}-${place}`}
									// eslint-disable-next-line react/no-array-index-key -- two may have the same name
									key={`${row.name}-${place}`}
									onClick={() => resume(row)}
									role='option'
									tabIndex={-1}
								>
									<b>{row.name}</b>
									<small>
										<span>{agoIn(locale, when)}</span>
										{details.map((detail) => (
											<span key={detail}>{detail}</span>
										))}
									</small>
									<Icon name='arrow-right' size='sm' />
								</div>
							);
						})}
					</div>
					{list.rows.length === 0 && (
						<p className={styles.none}>
							{list.query ? texts.noMatch(list.query) : texts.none}
						</p>
					)}
					{more('down', list.below)}
				</div>
				<footer>
					<Button
						disabled={list.rows.length === 0}
						icon='play'
						onClick={() => resume(list.rows[at])}
						size='sm'
					>
						{texts.resume}
					</Button>
					<Button
						aria-pressed={isEverywhere}
						icon='folder'
						onClick={() =>
							inTurn((screen) =>
								toggleSessions(screen, 'everywhere'),
							)
						}
						size='sm'
						variant={isEverywhere ? 'filled' : 'outlined'}
					>
						{texts.everywhere}
					</Button>
					<Button
						aria-pressed={isOfBranch}
						icon='git-branch'
						onClick={() =>
							inTurn((screen) => toggleSessions(screen, 'branch'))
						}
						size='sm'
						variant={isOfBranch ? 'filled' : 'outlined'}
					>
						{texts.ofBranch}
					</Button>
					<span className={card.away}>
						<Button onClick={leave} size='sm' variant='ghost'>
							{texts.cancel}
						</Button>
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
