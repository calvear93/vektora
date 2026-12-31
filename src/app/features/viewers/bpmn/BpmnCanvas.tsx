import { Button, Input, Tooltip, useTheme } from '#libs/ui-core';
import {
	type FocusEvent,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	useMemo,
	useRef,
	useState,
} from 'react';
import { BarTools } from '../shell/BarTools.tsx';
import { SheetPill } from '../shell/SheetPill.tsx';
import {
	boxOfEdge,
	DIRECTIONS,
	faceOf,
	findNodes,
	flowsByNode,
	kindOf,
	nextNode,
} from './bpmn-look.model.ts';
import { usePannedLayer } from '../shell/panned-layer.hook.ts';
import { type BpmnLabels } from './bpmn.labels.ts';
import { type BpmnDiagram, type BpmnNode } from './bpmn.types.ts';
import { BpmnPanel, type PanelFlow } from './BpmnPanel.tsx';
import { BpmnScene } from './BpmnScene.tsx';
import styles from './BpmnDiagram.module.css';

/** How much of the pane the panel covers, in pixels: from a width it leaves room beside. */
const PANEL = 312;
const PANEL_FROM = 720;

export interface BpmnCanvasProps {
	diagram: BpmnDiagram;
	labels: BpmnLabels;
	/** Shows another diagram of the file. */
	onOpen: (diagram: string) => void;
	onShow?: (line: number) => void;
}

// what was pressed, by what is written on it
const pressed = (target: EventTarget) => {
	const shape =
		target instanceof Element
			? target.closest<SVGElement>('[data-node], [data-edge]')
			: undefined;

	return shape?.dataset.node ?? shape?.dataset.edge;
};

const nodeUnder = (target: EventTarget) =>
	target instanceof Element
		? target.closest<SVGElement>('[data-node]')?.dataset.node
		: undefined;

/**
 * One diagram: moved and zoomed, its nodes looked for, and what the file says of each
 * beside it.
 *
 * @param props - bpmn canvas props
 *
 * @returns bpmn canvas
 */
export const BpmnCanvas = ({
	diagram,
	labels,
	onOpen,
	onShow,
}: BpmnCanvasProps) => {
	const { reducedMotion } = useTheme();
	const {
		fit,
		goTo,
		grab,
		isDragged,
		isWhole,
		layer,
		pane,
		reveal,
		scale,
		setScale,
		zoom,
	} = usePannedLayer(diagram.bounds, reducedMotion);
	const panel = useRef<HTMLElement>(null);
	const [hovered, setHovered] = useState<string>();
	const [selected, setSelected] = useState<string>();
	const [focused, setFocused] = useState<string>();
	const [sought, setSought] = useState('');
	const [turn, setTurn] = useState(0);
	const nodes = useMemo(
		() => new Map(diagram.nodes.map((node) => [node.id, node])),
		[diagram],
	);
	const edges = useMemo(
		() => new Map(diagram.edges.map((edge) => [edge.id, edge])),
		[diagram],
	);
	const flows = useMemo(() => flowsByNode(diagram), [diagram]);
	const matches = useMemo(
		() => findNodes(diagram.nodes, sought),
		[diagram, sought],
	);
	// the text may have changed under what was chosen, or looked for
	const at = matches.length > 0 ? turn % matches.length : 0;
	const found = useMemo(
		() =>
			[...matches.slice(at), ...matches.slice(0, at)].map(({ id }) => id),
		[matches, at],
	);
	const chosenNode = nodes.get(selected ?? '');
	const chosen = chosenNode ?? edges.get(selected ?? '');
	const first = diagram.nodes.find(
		({ type }) => type !== 'pool' && type !== 'lane',
	);
	const stop =
		nodes.get(focused ?? '')?.id ?? first?.id ?? diagram.nodes[0]?.id;

	const covered = () =>
		(pane.current?.clientWidth ?? 0) >= PANEL_FROM ? PANEL : 0;

	const focusNode = (id: string) => {
		const shapes =
			layer.current?.querySelectorAll<SVGElement>('[data-node]') ?? [];

		[...shapes]
			.find(({ dataset }) => dataset.node === id)
			?.focus({ preventScroll: true });
	};

	const choose = (id: string) => {
		const node = nodes.get(id);
		const edge = edges.get(id);

		setSelected(id);

		if (node) {
			setFocused(id);
			reveal(faceOf(node), covered());
		} else if (edge) reveal(boxOfEdge(edge), covered());
	};

	const close = () => {
		setSelected(undefined);

		if (chosenNode) focusNode(chosenNode.id);
		else pane.current?.focus({ preventScroll: true });
	};

	const showMatch = (list: BpmnNode[], index: number) => {
		if (list.length === 0) return;

		const next = (index + list.length) % list.length;

		setTurn(next);
		setFocused(list[next].id);
		goTo(faceOf(list[next]));
	};

	const onKeyDown = (event: KeyboardEvent) => {
		const node = nodes.get(nodeUnder(event.target) ?? '');
		const direction = DIRECTIONS[event.key];

		if (event.ctrlKey || event.metaKey || event.altKey) return;

		if (event.key === 'Escape' && chosen) close();
		else if (node && (event.key === 'Enter' || event.key === ' '))
			choose(node.id);
		else if (node && direction) {
			const next = nextNode(diagram.nodes, node, direction);

			if (next) focusNode(next.id);
		} else {
			grab.onKeyDown(event);

			return;
		}

		event.preventDefault();
	};

	const nameOf = (id: string | undefined) =>
		nodes.get(id ?? '')?.name.replaceAll('\n', ' ') ||
		(id ?? labels.detail.unnamed);

	const flowsOf = (side: 'incoming' | 'outgoing'): PanelFlow[] => {
		const end = side === 'incoming' ? 'source' : 'target';

		if (!chosen) return [];

		// a flow is told by its two ends
		if (!('markers' in chosen)) {
			const id = chosen[end];

			return id !== undefined && nodes.has(id)
				? [{ id, text: nameOf(id) }]
				: [];
		}

		return (flows.get(chosen.id)?.[side] ?? []).map((edge) => ({
			id: edge.id,
			text: [edge.name, nameOf(edge[end])].filter(Boolean).join(' · '),
		}));
	};

	const opens = chosenNode?.opens;

	// what the pane does with the pointer and the keyboard, over what moves it
	const hands = {
		...grab,
		onKeyDown,
		onPointerLeave: () => setHovered(undefined),
		onClick: (event: MouseEvent) => {
			if (isDragged()) return;

			const id = pressed(event.target);

			if (id === undefined) setSelected(undefined);
			else choose(id);
		},
		onDoubleClick: (event: MouseEvent) => {
			const inside = nodes.get(nodeUnder(event.target) ?? '')?.opens;

			if (inside !== undefined) onOpen(inside);
		},
		onFocus: (event: FocusEvent) => {
			const node = nodes.get(nodeUnder(event.target) ?? '');

			if (!node) return;

			setFocused(node.id);

			// the pointer is on what it presses already
			if (event.target.matches(':focus-visible'))
				reveal(faceOf(node), chosen === undefined ? 0 : covered());
		},
		onPointerOver: (event: PointerEvent) =>
			setHovered(nodeUnder(event.target)),
	};

	return (
		<>
			<BarTools>
				<div className={styles.find}>
					<Input
						aria-label={labels.find}
						className={styles.sought}
						onChange={(event) => {
							const text = event.target.value;

							setSought(text);
							showMatch(findNodes(diagram.nodes, text), 0);
						}}
						onKeyDown={(event) => {
							if (event.key === 'Enter')
								showMatch(
									matches,
									at + (event.shiftKey ? -1 : 1),
								);
							else if (event.key === 'Escape' && sought !== '')
								setSought('');
							else return;

							event.preventDefault();
						}}
						placeholder={labels.find}
						size='sm'
						type='search'
						value={sought}
					/>
					{sought.trim() !== '' && (
						<>
							<span aria-live='polite' className={styles.count}>
								{labels.findCount(
									matches.length > 0 ? at + 1 : 0,
									matches.length,
								)}
							</span>
							<Tooltip
								content={labels.findPrevious}
								describes={false}
							>
								<Button
									disabled={matches.length === 0}
									icon='chevron-up'
									iconOnly
									onClick={() => showMatch(matches, at - 1)}
									size='sm'
									variant='ghost'
								>
									{labels.findPrevious}
								</Button>
							</Tooltip>
							<Tooltip
								content={labels.findNext}
								describes={false}
							>
								<Button
									disabled={matches.length === 0}
									icon='chevron-down'
									iconOnly
									onClick={() => showMatch(matches, at + 1)}
									size='sm'
									variant='ghost'
								>
									{labels.findNext}
								</Button>
							</Tooltip>
						</>
					)}
				</div>
			</BarTools>
			<div className={styles.stage}>
				{/* the diagram takes the keyboard as a whole, and each node inside of it */}
				<div
					aria-label={
						diagram.name === ''
							? labels.diagram
							: `${labels.diagram}: ${diagram.name}`
					}
					className={styles.pane}
					data-own-zoom
					ref={pane}
					role='group'
					{...hands}
				>
					<svg className={styles.canvas} role='presentation'>
						{/* the one thing that moves: where it is, is written on it and
						    never drawn by React */}
						<g ref={layer}>
							<g
								transform={`translate(${-diagram.bounds.x} ${-diagram.bounds.y})`}
							>
								<BpmnScene
									diagram={diagram}
									found={found}
									hovered={hovered}
									labels={labels}
									selected={selected}
									stop={stop}
								/>
							</g>
						</g>
					</svg>
				</div>
				{(diagram.isPlaced || diagram.left > 0) && (
					<p className={styles.said}>
						{[
							diagram.isPlaced && labels.placed,
							diagram.left > 0 && labels.left(diagram.left),
						]
							.filter(Boolean)
							.join(' ')}
					</p>
				)}
				{chosen && (
					<BpmnPanel
						incoming={flowsOf('incoming')}
						item={chosen}
						key={chosen.id}
						kind={kindOf(chosen, labels)}
						labels={labels.detail}
						onChoose={(id) => {
							choose(id);
							// once what it tells of is another
							requestAnimationFrame(() =>
								panel.current?.focus({ preventScroll: true }),
							);
						}}
						onClose={close}
						onOpen={
							opens === undefined
								? undefined
								: () => onOpen(opens)
						}
						onShow={onShow}
						outgoing={flowsOf('outgoing')}
						ref={panel}
					/>
				)}
				<SheetPill
					isWhole={isWhole}
					onFit={fit}
					onOwnSize={() => setScale(1)}
					onZoom={zoom}
					scale={scale}
				/>
			</div>
		</>
	);
};
