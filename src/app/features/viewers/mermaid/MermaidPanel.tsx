import { Button, toast, Tooltip, useTheme } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { newDraftAtom } from '../documents.store.ts';
import { drawText } from '../markdown/page.diagram.ts';
import { BarTools } from '../shell/BarTools.tsx';
import { usePannedLayer } from '../shell/panned-layer.hook.ts';
import {
	copyPicture,
	type PictureKind,
	savePicture,
	standalone,
} from '../shell/picture.ts';
import { SheetPill } from '../shell/SheetPill.tsx';
import { type Size } from '../shell/view.model.ts';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { useThemeCount } from '../theme-count.hook.ts';
import {
	mermaidProblem,
	type MermaidProblem,
	type Starter,
	STARTER_IDS,
	STARTERS,
} from './mermaid.model.ts';
import look from '../markdown/diagram-look.module.css';
import styles from './MermaidPanel.module.css';

/** How long the text rests before it is drawn again: a person is still writing it. */
const DRAW_DELAY = 250;

const NOTHING: Size = { height: 0, width: 0 };

const nameOf = (path: string) =>
	(path.split(/[/\\]/u).at(-1) ?? path).replace(/\.(?:mermaid|mmd)$/iu, '');

export interface MermaidPanelProps {
	/** The file the text is of. */
	path: string;
	text: string;
	/** Writes a text in the file; without it the file is only read. */
	onChange?: (text: string) => void;
	/** Shows a line of the text. */
	onShow: (line: number) => void;
}

/**
 * The diagram of a Mermaid file, on a canvas that is dragged and zoomed. While the text
 * cannot be read the last drawing stays, with what is wrong and where; an empty file
 * offers something to start from.
 *
 * @param props - mermaid panel props
 *
 * @returns mermaid panel
 */
export const MermaidPanel = ({
	onChange,
	onShow,
	path,
	text,
}: MermaidPanelProps) => {
	const { viewers } = useAppTexts();
	const texts = viewers.mermaid;
	const { reducedMotion } = useTheme();
	const themeCount = useThemeCount();
	const newDraft = useSetAtom(newDraftAtom);
	const drawing = useRef<SVGGElement>(null);
	const isFirst = useRef(true);
	const [svg, setSvg] = useState<string>();
	const [own, setOwn] = useState(NOTHING);
	const [problem, setProblem] = useState<MermaidProblem>();
	const { fit, grab, isWhole, layer, pane, scale, setScale, zoom } =
		usePannedLayer({ ...own, x: 0, y: 0 }, reducedMotion);
	const isEmpty = text.trim() === '';

	useEffect(() => {
		let isCurrent = true;

		// the first text is drawn at once, the next ones when the writing rests
		const timer = setTimeout(
			async () => {
				if (text.trim() === '') {
					setSvg(undefined);
					setProblem(undefined);

					return;
				}

				try {
					const drawn = await drawText(text);

					if (!isCurrent) return;

					setSvg(drawn);
					setProblem(undefined);
				} catch (error) {
					if (isCurrent) setProblem(mermaidProblem(error, text));
				}
			},
			isFirst.current || text.trim() === '' ? 0 : DRAW_DELAY,
		);

		isFirst.current = false;

		return () => {
			isCurrent = false;
			clearTimeout(timer);
		};
	}, [text, themeCount]);

	useEffect(() => {
		const place = drawing.current;

		if (!place) return;

		// drawn by Mermaid at its strict level and cleaned after
		place.innerHTML = svg ?? '';

		const image = place.querySelector('svg');
		const { height = 0, width = 0 } = image?.viewBox.baseVal ?? {};

		// inside another drawing it has no size of its own but the one it is told
		image?.setAttribute('width', String(width));
		image?.setAttribute('height', String(height));
		image?.style.removeProperty('max-width');
		setOwn({ height, width });
	}, [svg]);

	const take = async (
		run: (picture: ReturnType<typeof standalone>) => Promise<unknown>,
		said: string,
	) => {
		const image = drawing.current?.querySelector('svg');

		if (!image) return;

		try {
			// `false` when the person left the dialog: nothing was done
			if ((await run(standalone(image))) !== false)
				toast(said, { tone: 'success' });
		} catch {
			toast(texts.noPicture, { tone: 'danger' });
		}
	};
	const save = (kind: PictureKind) =>
		void take(
			({ size, text: picture }) =>
				savePicture(nameOf(path), kind, picture, size),
			texts.saved,
		);

	const exports = (): MenuItem[] => [
		{
			id: 'source',
			icon: MENU_ICONS.copy,
			label: texts.copySource,
			onSelect: () =>
				void take(
					() => navigator.clipboard.writeText(text),
					texts.copied,
				),
		},
		{
			id: 'svg',
			icon: MENU_ICONS.copy,
			label: texts.copySvg,
			onSelect: () =>
				void take(
					(picture) => navigator.clipboard.writeText(picture.text),
					texts.copied,
				),
		},
		{
			id: 'png',
			icon: MENU_ICONS.copy,
			label: texts.copyPng,
			onSelect: () =>
				void take(
					(picture) => copyPicture(picture.text, picture.size),
					texts.copied,
				),
		},
		{ type: 'separator' },
		{
			id: 'save:svg',
			icon: MENU_ICONS.save,
			label: texts.saveSvg,
			onSelect: () => save('svg'),
		},
		{
			id: 'save:png',
			icon: MENU_ICONS.save,
			label: texts.savePng,
			onSelect: () => save('png'),
		},
	];

	// an empty file takes it; what is written already is never replaced
	const start = (id: Starter) => {
		if (isEmpty && onChange) onChange(STARTERS[id]);
		else newDraft({ extension: 'mmd', name: id, text: STARTERS[id] });
	};

	return (
		<>
			<BarTools>
				<Tooltip content={texts.starts} describes={false}>
					<Button
						aria-haspopup='menu'
						icon='plus'
						iconOnly
						onClick={(event) =>
							showMenu(
								event,
								STARTER_IDS.map((id) => ({
									icon: MENU_ICONS.structure,
									id,
									label: texts.starters[id],
									onSelect: () => start(id),
								})),
								{ label: texts.starts },
							)
						}
						size='sm'
						variant='ghost'
					>
						{texts.starts}
					</Button>
				</Tooltip>
				<Tooltip content={texts.export} describes={false}>
					<Button
						aria-haspopup='menu'
						disabled={svg === undefined}
						icon='share'
						iconOnly
						onClick={(event) =>
							showMenu(event, exports(), { label: texts.export })
						}
						size='sm'
						variant='ghost'
					>
						{texts.export}
					</Button>
				</Tooltip>
			</BarTools>
			<div className={styles.viewer}>
				<div className={styles.pane} data-own-zoom ref={pane} {...grab}>
					<svg
						aria-label={viewers.previewOf(
							path.split(/[/\\]/u).at(-1) ?? path,
						)}
						className={`${styles.canvas} ${look.look}`}
						role='img'
					>
						<g ref={layer}>
							<g ref={drawing} />
						</g>
					</svg>
				</div>
				{isEmpty && svg === undefined && (
					<div className={styles.empty}>
						<ViewerNote
							action={
								<div className={styles.starters}>
									{STARTER_IDS.map((id) => (
										<Button
											key={id}
											onClick={() => start(id)}
											size='sm'
											variant='outlined'
										>
											{texts.starters[id]}
										</Button>
									))}
								</div>
							}
							icon='workflow'
						>
							{texts.empty}
						</ViewerNote>
					</div>
				)}
				{problem && (
					<div className={styles.problem} role='alert'>
						<span>
							{(svg === undefined
								? texts.invalidFirst
								: texts.invalid)(
								`${problem.line}: ${problem.message}`,
							)}
						</span>
						<Button
							onClick={() => onShow(problem.line)}
							size='sm'
							variant='outlined'
						>
							{texts.goToError}
						</Button>
					</div>
				)}
				{svg !== undefined && (
					<SheetPill
						isWhole={isWhole}
						onFit={fit}
						onOwnSize={() => setScale(1)}
						onZoom={zoom}
						scale={scale}
					/>
				)}
			</div>
		</>
	);
};
