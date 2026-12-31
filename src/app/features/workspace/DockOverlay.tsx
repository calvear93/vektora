import { useAtomValue } from 'jotai';
import { type CSSProperties } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Side, SIDES } from '../../layout/layout.model.ts';
import { sideBarsAtom } from '../../layout/layout.store.ts';
import { BAND, barElement, boxOf, edgeBox, isBarOpen } from './dock-target.ts';
import { type BarTarget, type Dock, dockAtom } from './dock.store.ts';
import { type Box, zoneBox, ZONES } from './pane-layout.model.ts';
import { PaneIcon } from './PaneIcon.tsx';
import { workspaceAtom } from './workspace.store.ts';
import styles from './DockOverlay.module.css';

const place = ({ height, left, top, width }: Box): CSSProperties => ({
	height,
	left,
	top,
	width,
});

/** Nothing is drawn outside the window: near its edges, the card stays inside. */
const keepInside = (card: HTMLElement | null) => {
	if (!card) return;

	const { height, width } = card.getBoundingClientRect();

	card.style.left = `${Math.max(0, Math.min(card.offsetLeft, window.innerWidth - width - 16))}px`;
	card.style.top = `${Math.max(0, Math.min(card.offsetTop, window.innerHeight - height - (card.dataset.hint ? 32 : 16)))}px`;
};

/** The half of a box at an end of it: along its height, or its width. */
const halfOf = (box: Box, isAcross: boolean, isEnd: boolean): Box =>
	isAcross
		? {
				...box,
				left: isEnd ? box.left + box.width / 2 : box.left,
				width: box.width / 2,
			}
		: {
				...box,
				height: box.height / 2,
				top: isEnd ? box.top + box.height / 2 : box.top,
			};

/** What something let go in a bar would take, and where among its names. */
const landingIn = (
	{ at, index, side }: BarTarget,
	size: number,
	own: string | undefined,
): { box?: Box; mark?: Box } => {
	const bar = barElement(side);

	// a closed one opens to its size
	if (!bar || !isBarOpen(side)) return { box: edgeBox(side, size) };

	const halves = [...bar.querySelectorAll('[data-bar-half]')];

	if (at === 'start' || at === 'end')
		return { box: halfOf(boxOf(bar), side === 'bottom', at === 'end') };

	const half = halves[at];
	const box = boxOf(half ?? bar);
	const strip = half?.querySelector('[data-bar-strip]');

	if (index === undefined || !strip) return { box };

	const others = [
		...strip.querySelectorAll<HTMLElement>('[data-bar-item]'),
	].filter(({ dataset }) => dataset.barItem !== own);
	const next = others[index]?.getBoundingClientRect();
	const last = others.at(-1)?.getBoundingClientRect();
	const names = boxOf(strip);

	return {
		box,
		mark: {
			height: names.height,
			left: (next?.left ?? last?.right ?? names.left) - 1,
			top: names.top,
			width: 2,
		},
	};
};

/** Props of the places of the bars. */
interface BarZonesProps {
	dock: Dock;
	/** What is dragged, as a bar knows it. */
	item?: string;
}

/**
 * The bars, while something is dragged that can go to them: a closed one as a band at
 * its edge, with its name; an open one by its outline. The one under the pointer
 * shows what would be taken, at its real size.
 */
const BarZones = ({ dock, item }: BarZonesProps) => {
	const names = useAppTexts().layout.bar;
	const bars = useAtomValue(sideBarsAtom);
	const { target } = dock;
	const onto =
		typeof target === 'object' && 'side' in target ? target : undefined;
	const landing = onto && landingIn(onto, bars[onto.side].width, item);
	const zone = (side: Side) => {
		const isOpen = isBarOpen(side);
		const bar = barElement(side);
		const box = isOpen && bar ? boxOf(bar) : edgeBox(side, BAND);

		return (
			box && (
				<div
					className={styles.band}
					data-open={isOpen || undefined}
					data-over={onto?.side === side || undefined}
					data-side={side}
					key={side}
					style={place(box)}
				>
					{!isOpen && <span>{names[side]}</span>}
				</div>
			)
		);
	};

	return (
		<>
			{SIDES.map(zone)}
			{landing?.box && (
				<div className={styles.preview} style={place(landing.box)} />
			)}
			{landing?.mark && (
				<div className={styles.insert} style={place(landing.mark)} />
			)}
		</>
	);
};

/**
 * What is drawn over the window while a pane or a tab is dragged: a pane follows the
 * pointer as a card with its name, and the pane under it shows where it would land: the half it would
 * take, or all of it for a swap, with a mark for each place it can go to. The bars show
 * themselves too: they are places for it, and the only ones for a view.
 *
 * @returns dock overlay; nothing while nothing is dragged
 */
export const DockOverlay = () => {
	const { docking: texts, layout } = useAppTexts();
	const bars = layout.bar;
	const dock = useAtomValue(dockAtom);

	const { tabs: all } = useAtomValue(workspaceAtom);

	if (!dock) return null;

	const tab = all.find(({ panes }) =>
		panes.some(({ id }) => id === dock.paneId),
	);
	const pane = tab?.panes.find(({ id }) => id === dock.paneId);
	const { target: onto } = dock;
	const target =
		typeof onto === 'object' && 'paneId' in onto ? onto : undefined;
	const hint =
		dock.hint ??
		(onto === 'tabs'
			? texts.tab
			: onto === 'window'
				? texts.newWindow
				: onto && 'side' in onto
					? bars[onto.side]
					: target && texts.zones[target.zone]);

	const measured = target
		? document.querySelector(
				`[data-pane-frame="${CSS.escape(target.paneId)}"]`,
			)
		: undefined;
	const frame = measured ? boxOf(measured) : undefined;
	const tabs =
		dock.target === 'tabs'
			? document.querySelector('[data-tab-bar]')?.getBoundingClientRect()
			: undefined;

	return (
		<div aria-hidden className={styles.overlay} data-over-pages=''>
			<BarZones
				dock={dock}
				item={
					dock.view ?? (tab?.panes.length === 1 ? tab.id : undefined)
				}
			/>
			{frame && target && (
				<>
					<div
						className={styles.preview}
						data-pane=''
						style={place(zoneBox(frame, target.zone))}
					>
						<span className={styles.previewName}>
							{pane && <PaneIcon pane={pane} />}
							<span className={styles.ghostText}>
								{dock.label}
							</span>
						</span>
					</div>
					<div
						className={styles.compass}
						style={{
							left: frame.left + frame.width / 2,
							top: frame.top + frame.height / 2,
						}}
					>
						{ZONES.map((zone) => (
							<span
								className={styles.mark}
								data-current={zone === target.zone || undefined}
								data-zone={zone}
								key={zone}
							/>
						))}
					</div>
				</>
			)}
			{tabs && <div className={styles.tabs} style={place(tabs)} />}
			{(!dock.hasGhost || hint) && (
				<div
					className={styles.ghost}
					data-dock-card=''
					data-hint={dock.hasGhost ? 'where' : undefined}
					data-landing={dock.target ? '' : undefined}
					ref={keepInside}
					style={{ left: dock.x, top: dock.y }}
				>
					{!dock.hasGhost && (
						<>
							{pane && <PaneIcon pane={pane} />}
							<span className={styles.ghostText}>
								{dock.label}
							</span>
						</>
					)}
					{hint && <span className={styles.ghostHint}>{hint}</span>}
				</div>
			)}
		</div>
	);
};
