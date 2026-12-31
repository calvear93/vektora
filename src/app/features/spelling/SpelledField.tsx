import {
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { showMenu } from '../menus/menu.model.ts';
import { isWrong, learnWords, suggestionsOf } from './speller.ts';
import { spellingItems } from './spelling-menu.ts';
import {
	plainWord,
	type SpellingPlace,
	type Word,
	wordsIn,
} from './spelling.model.ts';
import { type Spelling, useSpelling } from './spelling.store.ts';
import styles from './SpelledField.module.css';

/** How long the writing rests before new words are looked at, in milliseconds. */
const REST = 300;

/** What makes a letter be in the same place in both. */
const COPIED = [
	'fontFamily',
	'fontFeatureSettings',
	'fontSize',
	'fontStyle',
	'fontWeight',
	'letterSpacing',
	'lineHeight',
	'overflowWrap',
	'paddingBottom',
	'paddingLeft',
	'paddingRight',
	'paddingTop',
	'tabSize',
	'textAlign',
	'textIndent',
	'wordBreak',
	'wordSpacing',
] as const;

/** The words of a text that are wrong, once they are known. */
const useWrongWords = (text: string, spelling: Spelling | undefined) => {
	const [round, setRound] = useState(0);
	const [rested, setRested] = useState('');
	const words = useMemo(
		() =>
			spelling
				? wordsIn(text).filter(
						({ word }) => !spelling.right.has(plainWord(word)),
					)
				: [],
		[spelling, text],
	);

	useEffect(() => {
		if (!spelling) return;

		let isOver = false;
		const timer = setTimeout(async () => {
			const isNew = await learnWords(
				words.map(({ word }) => word),
				spelling.languages,
			);

			if (isOver) return;
			setRested(text);
			if (isNew) setRound((now) => now + 1);
		}, REST);

		return () => {
			isOver = true;
			clearTimeout(timer);
		};
	}, [spelling, text, words]);

	return useMemo(
		() =>
			words.filter(
				({ to, word }) =>
					// the word at the end that is being written is not wrong yet
					(to < text.length || rested === text) &&
					isWrong(word, spelling!.languages) === true,
			),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- a round is what is known now
		[rested, round, spelling, text, words],
	);
};

export interface SpelledFieldProps {
	/** The field, with its text: a `textarea`. */
	children: ReactNode;
	place: SpellingPlace;
	/** Its text. */
	value: string;
	/** What it is about: the words of its project are right in it. */
	path?: string;
}

/**
 * Has the words of a field that are wrong underlined, with others offered by a right
 * click or `Ctrl+.`. The field stays as it is: the lines are drawn over it.
 *
 * @param props - spelled field props
 *
 * @returns spelled field
 */
export const SpelledField = ({
	children,
	path,
	place,
	value,
}: SpelledFieldProps) => {
	const texts = useAppTexts();
	const spelling = useSpelling(place, path);
	const wrong = useWrongWords(value, spelling);
	const box = useRef<HTMLDivElement>(null);
	const lines = useRef<HTMLDivElement>(null);
	const hasMarks = wrong.length > 0;

	useLayoutEffect(() => {
		const field = box.current?.querySelector('textarea');
		const over = lines.current;

		if (!field || !over || !hasMarks) return;

		const place = () => {
			const own = getComputedStyle(field);

			for (const name of COPIED) over.style[name] = own[name];

			// the room of the bar that scrolls it is not of the text
			Object.assign(over.style, {
				height: `${field.clientHeight}px`,
				left: `${field.offsetLeft + field.clientLeft}px`,
				top: `${field.offsetTop + field.clientTop}px`,
				width: `${field.clientWidth}px`,
			});
			over.scrollTo({ top: field.scrollTop });
		};
		const follow = () => over.scrollTo({ top: field.scrollTop });
		const resized = new ResizeObserver(place);

		place();
		resized.observe(field);
		field.addEventListener('scroll', follow, { passive: true });

		return () => {
			resized.disconnect();
			field.removeEventListener('scroll', follow);
		};
	}, [hasMarks, value]);

	const offer = async (
		word: Word,
		at: { clientX: number; clientY: number },
	) => {
		const field = box.current?.querySelector('textarea');

		if (!field || !spelling) return;

		const suggestions = await suggestionsOf(word.word, spelling.languages);

		showMenu(
			at,
			spellingItems({
				spelling,
				suggestions,
				texts,
				word,
				onReplace: field.disabled
					? undefined
					: (text) => {
							field.focus();
							field.setSelectionRange(word.from, word.to);
							// as the person would: it can be undone with the keyboard
							document.execCommand('insertText', false, text);
						},
			}),
			{ label: texts.spelling.menu(word.word) },
		);
	};
	const markOf = (word: Word) =>
		lines.current?.querySelector(`[data-from="${word.from}"]`);

	const onContextMenu = (event: MouseEvent) => {
		const word = wrong.find((one) =>
			[...(markOf(one)?.getClientRects() ?? [])].some(
				({ bottom, left, right, top }) =>
					event.clientX >= left &&
					event.clientX <= right &&
					event.clientY >= top &&
					event.clientY <= bottom,
			),
		);

		if (!word) return;

		event.preventDefault();
		event.stopPropagation();
		void offer(word, { clientX: event.clientX, clientY: event.clientY });
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== '.' || !(event.ctrlKey || event.metaKey)) return;

		const field = event.target as HTMLTextAreaElement;
		const word =
			wrong.find(({ to }) => to >= field.selectionStart) ?? wrong[0];
		const mark = word && markOf(word);

		if (!mark) return;

		event.preventDefault();
		event.stopPropagation();

		const { bottom, left } = mark.getBoundingClientRect();

		void offer(word, { clientX: left, clientY: bottom });
	};

	return (
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the field is what has them: this only listens
		<div
			className={styles.field}
			onContextMenu={onContextMenu}
			onKeyDownCapture={onKeyDown}
			ref={box}
		>
			{children}
			{hasMarks && (
				<div aria-hidden className={styles.lines} ref={lines}>
					{wrong.map((word, index) => (
						<span key={word.from}>
							{value.slice(wrong[index - 1]?.to ?? 0, word.from)}
							<mark data-from={word.from}>
								{value.slice(word.from, word.to)}
							</mark>
						</span>
					))}
					{/* a line that ends the text takes its room */}
					{`${value.slice(wrong.at(-1)?.to)}\u200B`}
				</div>
			)}
		</div>
	);
};
