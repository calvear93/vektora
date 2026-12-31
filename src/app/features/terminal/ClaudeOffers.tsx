import { useAtomValue } from 'jotai';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { SuggestList } from '../suggest/SuggestList.tsx';
import { offerListsAtom } from './choice.store.ts';
import { chooseOffer } from './claude-offers.keys.ts';
import { type ClaudeOffer } from './claude-offers.model.ts';
import { getSession } from './terminal.registry.ts';
import styles from './ClaudeOffers.module.css';

/** Where the menu goes in the frame of the terminal, in pixels. */
interface Place {
	/** What covers the rows of the list of Claude. */
	cover: { height: number; left: number; top: number; width: number };
	left: number;
	/** From the end of the frame to the box of Claude. */
	bottom: number;
}

/** The name of a file, and the folder it is in. */
const partsOf = ({ kind, name }: ClaudeOffer) => {
	if (kind !== 'file' && kind !== 'folder') return { label: name };

	const whole = name.replaceAll('\\', '/').replace(/\/$/u, '');
	const cut = whole.lastIndexOf('/');

	return {
		label: whole.slice(cut + 1),
		where: cut === -1 ? undefined : whole.slice(0, cut),
		whole,
	};
};

export interface ClaudeOffersProps {
	paneId: string;
}

/**
 * What Claude offers while a file or a command is being named, in a menu beside it and
 * over its own list. The keyboard stays with Claude, which goes on choosing with the keys
 * of always; a press on one has Claude write it.
 *
 * @param props - claude offers props
 *
 * @returns claude offers; nothing while Claude offers nothing
 */
export const ClaudeOffers = ({ paneId }: ClaudeOffersProps) => {
	const texts = useAppTexts().composer;
	const list = useAtomValue(offerListsAtom)[paneId];
	const root = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<Place>();

	useLayoutEffect(() => {
		const frame = root.current?.parentElement?.getBoundingClientRect();
		const grid = getSession(paneId)?.grid();

		if (!list || !frame || !grid) return;

		const left = grid.left - frame.left;
		const top = grid.top - frame.top;
		const next: Place = {
			bottom: frame.height - (top + list.to * grid.height),
			cover: {
				height: (list.to - list.from) * grid.height,
				left,
				top: top + list.from * grid.height,
				width: frame.width - left,
			},
			left: left + list.column * grid.width,
		};

		setPlace((now) =>
			JSON.stringify(now) === JSON.stringify(next) ? now : next,
		);
	}, [list, paneId]);

	if (!list) return null;

	const choose = (offer: ClaudeOffer) => {
		const screen = getSession(paneId)?.offersScreen();

		if (screen) void chooseOffer(screen, offer);
	};

	return (
		<div
			className={styles.root}
			data-claude-offers
			hidden={!place}
			// the keyboard stays with the terminal
			onPointerDown={(event) => event.preventDefault()}
			ref={root}
		>
			<div aria-hidden className={styles.cover} style={place?.cover} />
			<SuggestList
				at={Math.max(
					list.offers.findIndex(({ isCurrent }) => isCurrent),
					0,
				)}
				className={styles.menu}
				isOver
				items={list.offers.map((offer) => {
					const { label, where, whole } = partsOf(offer);

					return {
						id: `${offer.kind}:${offer.name}`,
						kind:
							offer.kind === 'command'
								? 'command'
								: whole === undefined
									? 'value'
									: offer.kind === 'folder'
										? 'folder'
										: 'file',
						name: label,
						about: offer.hint || undefined,
						origin: where,
						path: whole,
					};
				})}
				label={
					list.offers[0].kind === 'command' ? texts.commands : texts.files
				}
				onTake={(at) => choose(list.offers[at])}
				style={
					{
						'--at': `${place?.left ?? 0}px`,
						insetBlockEnd: place?.bottom,
					} as CSSProperties
				}
				word=''
			/>
		</div>
	);
};
