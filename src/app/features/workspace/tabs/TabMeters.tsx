import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	chartPaths,
	type Point,
	scaleTop,
	sumSamples,
	totalOf,
} from '../../../layout/status-bar/performance.model.ts';
import { livePerformanceAtom } from '../../system/performance.store.ts';
import { paneOfPty } from '../../terminal/terminal.registry.ts';
import { type Pane } from '../tabs.model.ts';
import styles from './tabs.module.css';

/** The box a chart is drawn in; it is stretched to the room there is. */
const BOX = { height: 32, width: 120 };

const MEGABYTE = 1024 ** 2;

interface MeterProps {
	/** What it takes now, as it is read. */
	figure: string;
	kind: 'cpu' | 'ram';
	label: string;
	/** The least its scale ends at. */
	least: number;
	points: readonly Point[];
}

/**
 * What is taken of one thing: how much now, and its last two minutes.
 *
 * @param props - meter props
 *
 * @returns meter
 */
const Meter = ({ figure, kind, label, least, points }: MeterProps) => {
	const { area, line } = chartPaths(
		points,
		scaleTop(Math.max(0, ...points.map(({ value }) => value)), least),
		BOX,
	);

	return (
		<div className={styles.meter} data-kind={kind}>
			<span>{label}</span>
			<strong>{figure}</strong>
			<svg
				aria-hidden
				preserveAspectRatio='none'
				viewBox={`0 0 ${BOX.width} ${BOX.height}`}
			>
				<path d={area} data-area />
				<path d={line} vectorEffect='non-scaling-stroke' />
			</svg>
		</div>
	);
};

/**
 * What the terminals of some panes take, together, and how many processes they run.
 * While it is looked at, it is measured each second.
 *
 * @param props - tab meters props
 * @param props.panes - the panes of a tab, or of all the ones of a group
 *
 * @returns tab meters; nothing when nothing runs in them
 */
export const TabMeters = ({ panes: shown }: { panes: readonly Pane[] }) => {
	const texts = useAppTexts().tabCard;
	const { now, sessions } = useAtomValue(livePerformanceAtom);
	const panes = new Set(shown.map(({ id }) => id));
	const ids = (now?.taken.sessions ?? [])
		.filter(({ id, notebook }) => {
			const pane = notebook ?? paneOfPty(id);

			return pane !== undefined && panes.has(pane);
		})
		.map(({ id }) => id);
	const total = totalOf(now, ids);

	if (!total) return null;

	const samples = sumSamples(ids.map((id) => sessions[id] ?? []));
	const cpu = samples.at(-1)?.cpu;

	return (
		<div className={styles.meters}>
			<Meter
				figure={cpu === undefined ? '–' : `${Math.round(cpu)} %`}
				kind='cpu'
				label='CPU'
				least={10}
				points={samples.map(({ at, cpu: value }) => ({ at, value }))}
			/>
			<Meter
				figure={`${Math.round(total.bytes / MEGABYTE)} MB`}
				kind='ram'
				label={texts.memory}
				least={64 * MEGABYTE}
				points={samples.map(({ at, bytes: value }) => ({ at, value }))}
			/>
			<span className={styles.metersNote}>
				{texts.processes(total.processes)}
			</span>
		</div>
	);
};
