import { Button } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import {
	openOutputAtom,
	readableDraft,
	runCodeAtom,
} from '../terminal/output/output.store.ts';
import { usePointerLook } from '../terminal/output/pointer-look.hook.ts';
import { typedToRun } from '../terminal/output/run-code.model.ts';
import { useCopyDraft } from './draft-copy.hook.ts';
import {
	type Draft,
	type DraftPlace,
	placeOfDraft,
	quoteFromRows,
	quotesIn,
} from './drafts.model.ts';
import { claudePanesAtom } from '../agents/agents.store.ts';
import {
	copyBlocksAtom,
	draftsAtom,
	previewDraftAtom,
} from './drafts.store.ts';
import styles from './Drafts.module.css';

/** The room the buttons take, with the scroll bar beside them, in pixels. */
const ROOM = 116;

interface Corner {
	draft: Draft;
	left: number;
	top: number;
}

const NONE: readonly Draft[] = [];

export interface DraftCornerProps {
	/** Who answers there: its agent, or the terminal where Claude was opened by hand. */
	id: string;
	paneId: string;
	/** An agent of the app; elsewhere, only while Claude is in the terminal. */
	isAgent: boolean;
}

/**
 * The buttons over the corner of what Claude wrote to be copied, while the pointer is on
 * it: a quote, a code or a table. They copy what it wrote, not what the terminal shows.
 * A quote whose words were not told is read from the rows it is drawn in.
 * Nothing is looked for until there is something to copy, or a Claude that may write it.
 *
 * @param props - the terminal
 *
 * @returns draft corner; nothing with the pointer elsewhere
 */
export const DraftCorner = ({ id, isAgent, paneId }: DraftCornerProps) => {
	const { drafts: texts, terminal } = useAppTexts();
	const openOutput = useSetAtom(openOutputAtom);
	const runCode = useSetAtom(runCodeAtom);
	const all = useAtomValue(draftsAtom)[id]?.all ?? NONE;
	const hasBlocks = useAtomValue(copyBlocksAtom);
	const preview = useSetAtom(previewDraftAtom);
	const copy = useCopyDraft();
	const anchor = useRef<HTMLSpanElement>(null);
	const buttons = useRef<HTMLDivElement>(null);
	const [corner, setCorner] = useState<Corner>();
	const isClaude = useAtomValue(claudePanesAtom).has(paneId) || isAgent;
	const hasAny = all.length > 0 || isClaude;

	const look = (frame: HTMLElement, _x: number, y: number) => {
		const session = getSession(paneId);
		const screen = session?.viewed();

		if (!session || !screen) return setCorner(undefined);

		const box = frame.getBoundingClientRect();
		const row = Math.floor((y - screen.top) / screen.rowHeight);

		const show = (draft: Draft, place: DraftPlace) => {
			const right = screen.left + (place.column + 2) * screen.columnWidth;
			const next = {
				draft,
				left: Math.max(0, Math.min(right - box.left, box.width - ROOM)),
				top: Math.max(
					2,
					screen.top - box.top + place.first * screen.rowHeight - 4,
				),
			};

			setCorner((now) =>
				now?.draft.id === draft.id &&
				now.draft.markdown === draft.markdown &&
				now.left === next.left &&
				now.top === next.top
					? now
					: next,
			);
		};

		// the last one goes first: what was said a moment ago is what is wanted
		for (const draft of all.toReversed()) {
			if (draft.kind !== 'quote' && !hasBlocks) continue;

			const place = placeOfDraft(screen.rows, draft);

			if (!place || row < place.first || row > place.last) continue;

			return show(draft, place);
		}

		const seen = isClaude
			? quotesIn(screen.rows).find(
					({ first, last }) => row >= first && row <= last,
				)
			: undefined;

		if (!seen) return setCorner(undefined);

		const { columns, rows } = session.rowsAround(
			row,
			(text) => quotesIn([text]).length > 0,
		);
		const draft = quoteFromRows(rows, columns);

		if (!draft.markdown) return setCorner(undefined);

		show(draft, {
			...seen,
			column: Math.max(
				...screen.rows
					.slice(seen.first, seen.last + 1)
					.map((one) => one.length),
			),
		});
	};

	usePointerLook({
		anchor,
		buttons,
		isOn: hasAny,
		leave: () => setCorner(undefined),
		look,
	});

	const readable = corner && readableDraft(corner.draft);
	const canRun =
		corner?.draft.kind === 'code' &&
		typedToRun(corner.draft.markdown, corner.draft.title) !== undefined;

	return (
		<>
			<span hidden ref={anchor} />
			{corner && (
				<div
					className={styles.corner}
					data-draft-corner={corner.draft.kind}
					// the keyboard stays with the terminal
					onPointerDown={(event) => event.preventDefault()}
					ref={buttons}
					style={{
						insetBlockStart: corner.top,
						insetInlineStart: corner.left,
					}}
				>
					<Button
						icon='copy'
						iconOnly
						onClick={() => void copy(corner.draft, 'format')}
						size='sm'
						title={texts.copy}
						variant='ghost'
					>
						{texts.copy}
					</Button>
					<Button
						icon='eye'
						iconOnly
						onClick={() => preview({ draft: corner.draft, id })}
						size='sm'
						title={texts.look}
						variant='ghost'
					>
						{texts.look}
					</Button>
					{readable && (
						<Button
							icon={readable.extension === 'csv' ? 'table' : 'braces'}
							iconOnly
							onClick={() =>
								openOutput({
									name: texts.title[corner.draft.kind],
									readable,
									text: corner.draft.markdown,
								})
							}
							size='sm'
							title={terminal.output.openAs[readable.extension]}
							variant='ghost'
						>
							{terminal.output.openAs[readable.extension]}
						</Button>
					)}
					{canRun && (
						<Button
							icon='play'
							iconOnly
							onClick={() =>
								void runCode({ draft: corner.draft, paneId })
							}
							size='sm'
							title={terminal.output.run}
							variant='ghost'
						>
							{terminal.output.run}
						</Button>
					)}
				</div>
			)}
		</>
	);
};
