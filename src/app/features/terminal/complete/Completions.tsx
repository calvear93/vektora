import { useLocale } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { agoOf } from '../../git/git.model.ts';
import { type SuggestItem } from '../../suggest/suggest.model.ts';
import { SuggestList } from '../../suggest/SuggestList.tsx';
import { zoomedTerminal } from '../../workspace/zoom.model.ts';
import { getSession } from '../terminal.registry.ts';
import { completionsAtom } from './complete.store.ts';
import { completerOf } from './completers.ts';
import { type Completion } from './completer.ts';
import { type Suggestion } from './suggest.model.ts';
import { useWords, type Words } from './words.hook.ts';
import styles from './Completions.module.css';

/** Where things go in the frame of the terminal, in pixels. */
interface Place {
	/** Where the word begins, and the cursor is. */
	from: number;
	cursor: number;
	/** The row of the cursor. */
	top: number;
	row: number;
	/** Whether there is more room over the row than under it. */
	isOver: boolean;
	/** How much there is where the list goes. */
	room: number;
}

/** What each suggestion says of itself, in the language of the person. */
const useHints = (words: Words) => {
	const texts = useAppTexts().completion;
	const { locale } = useLocale();

	return ({ about, at, kind, note, state }: Suggestion) => {
		const ago = at ? agoOf(new Date(at).toISOString(), locale) : '';

		if (kind === 'past') return { hint: texts.usedHere(ago), more: '' };
		if (kind === 'branch' && state)
			return {
				hint: [texts.branches[state as 'local'], ago]
					.filter(Boolean)
					.join(', '),
				more: note ?? '',
			};
		if (kind === 'file' && state && state in texts.states)
			return { hint: texts.states[state as 'added'], more: '' };
		if (state === 'requirements')
			return { hint: texts.packages(Number(note)), more: '' };
		if (kind === 'folder') return { hint: texts.folder, more: '' };

		const told = about ? words[about] : undefined;

		return {
			hint: told ?? note ?? '',
			more: told && note && told !== note ? note : '',
		};
	};
};

/** A suggestion as a row of the list. */
const itemOf = (
	one: Suggestion,
	{ hint, more }: { hint: string; more: string },
): SuggestItem => {
	const { kind, note, value } = one;
	const isPath = kind === 'file' || kind === 'folder';
	// what a script runs is a part of what it is
	const isRun = kind === 'script' && Boolean(note);

	return {
		id: `${kind}:${value}`,
		kind,
		name: value,
		about: (isRun ? undefined : hint) || undefined,
		more: more || undefined,
		origin: isRun ? 'package.json' : undefined,
		path: isPath ? value : undefined,
		sign: isRun ? note : undefined,
	};
};

/** The keys of the list, under it. */
const Keys = ({ isWalk }: { isWalk: boolean }) => {
	const texts = useAppTexts().completion;
	const completion = useAtomValue(configOf('terminal'))?.terminal.completion;
	const accept = [completion?.acceptTab && 'Tab', completion?.acceptRight && '→']
		.filter((key) => typeof key === 'string')
		.at(0);
	const keys = isWalk
		? [
				['Tab', texts.goIn],
				['←', texts.goUp],
				['Enter', texts.choose],
				['Esc', texts.close],
			]
		: [
				...(accept ? [[accept, texts.accept]] : []),
				['↓', texts.choose],
				['Esc', texts.close],
			];

	return keys.map(([key, does]) => (
		<span key={key}>
			<kbd>{key}</kbd> {does}
		</span>
	));
};

/** What there is, beside the cursor. */
const List = ({
	completion: { at, folder, isIn, suggestions, word },
	paneId,
	place,
}: {
	completion: Completion;
	paneId: string;
	place: Place;
}) => {
	const texts = useAppTexts().completion;
	const hints = useHints(useWords());
	/** What is over the list is not said again in each row. */
	const inside = (path: string) =>
		folder && path.startsWith(folder) ? path.slice(folder.length) : path;

	return (
		<SuggestList
			at={at}
			className={styles.menu}
			crumb={folder}
			isIn={isIn}
			isOver={place.isOver}
			items={suggestions.map((one) => {
				const item = itemOf(one, hints(one));

				return { ...item, name: inside(item.name) };
			})}
			keys={<Keys isWalk={folder !== undefined} />}
			label={texts.label}
			onTake={(index) => completerOf(paneId)?.take(index)}
			style={
				{
					'--at': `${place.from}px`,
					'--room': `${place.room}px`,
					insetBlockEnd: place.isOver
						? `calc(100% - ${place.top - 4}px)`
						: undefined,
					insetBlockStart: place.isOver
						? undefined
						: place.top + place.row + 4,
				} as CSSProperties
			}
			word={inside(word)}
		/>
	);
};

export interface CompletionsProps {
	paneId: string;
}

/**
 * What the line being written in a terminal can go on with: a list beside the cursor, the
 * likeliest in grey after it, or both. The keyboard stays with the terminal.
 *
 * @param props - completions props
 *
 * @returns completions; nothing while there is nothing to suggest
 */
export const Completions = ({ paneId }: CompletionsProps) => {
	const completion = useAtomValue(completionsAtom)[paneId] as
		| Completion
		| undefined;
	const config = useAtomValue(configOf('terminal', 'window'));
	const root = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<Place>();
	const { enabled = false, paths = false } =
		config?.terminal.completion ?? {};
	const isOn = enabled || paths;

	useLayoutEffect(() => {
		const frame = root.current?.parentElement?.getBoundingClientRect();
		const grid = getSession(paneId)?.grid();

		if (!completion || !frame || !grid) return;

		const top = grid.top - frame.top + completion.y * grid.height;
		const left = grid.left - frame.left;
		const under = frame.height - top - grid.height;
		const isOver = under < 240 && top > under;
		const next: Place = {
			cursor: left + completion.x * grid.width,
			from: left + completion.from * grid.width,
			isOver,
			room: (isOver ? top : under) - 12,
			row: grid.height,
			top,
		};

		setPlace((now) =>
			JSON.stringify(now) === JSON.stringify(next) ? now : next,
		);
	}, [completion, paneId]);

	if (!completion || !config || !isOn) return null;

	const { fontFamily, fontSize, letterSpacing } = zoomedTerminal(config);

	return (
		<div
			className={styles.root}
			data-completions
			hidden={!place}
			// the keyboard stays with the terminal
			onPointerDown={(event) => event.preventDefault()}
			ref={root}
		>
			{place && completion.ghost && (
				<span
					aria-hidden
					className={styles.ghost}
					data-completion-ghost
					style={{
						fontFamily,
						fontSize,
						insetBlockStart: place.top,
						insetInlineStart: place.cursor,
						letterSpacing,
						lineHeight: `${place.row}px`,
					}}
				>
					{completion.ghost}
				</span>
			)}
			{place && completion.hasList && (
				<List completion={completion} paneId={paneId} place={place} />
			)}
		</div>
	);
};
