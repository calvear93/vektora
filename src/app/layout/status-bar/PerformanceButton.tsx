import { formatNumber, Icon, Popover, useLocale } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useRef, useState } from 'react';
import {
	livePerformanceAtom,
	performanceAtom,
} from '../../features/system/performance.store.ts';
import { paneOfPty } from '../../features/terminal/terminal.registry.ts';
import {
	focusPaneAtom,
	workspaceAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type TreeUsage } from '../../ipc/ipc.model.ts';
import { LiveChart } from './LiveChart.tsx';
import { Spark } from './marks.tsx';
import { cpuShare, memoryFigure } from './status.model.ts';
import { useStatusLook } from './status-look.hook.ts';
import { TroubleList } from './TroubleList.tsx';
import styles from './StatusBar.module.css';

const MEGABYTE = 1024 * 1024;

/** The least the scales end at: a tenth of the processors, and 200 MB. */
const LEAST_CPU = 10;
const LEAST_MEMORY = 200;

/**
 * What the app and its terminals take of processor and of memory, with the line of the
 * last minutes. Pressed, it draws both as they go, and lists what each terminal and
 * each agent takes; a row goes to its pane.
 *
 * @returns performance button; nothing until the app was measured
 */
export const PerformanceButton = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const look = useStatusLook();
	const [isOpen, setOpen] = useState(false);
	const { before, now, samples } = useAtomValue(
		isOpen ? livePerformanceAtom : performanceAtom,
	);
	const workspace = useAtomValue(workspaceAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const root = useRef<HTMLDivElement>(null);

	if (!now || now.taken.app.bytes === 0) return null;

	const elapsed = before ? now.at - before.at : 0;
	const megabytes = (bytes: number) =>
		`${formatNumber(Math.round(bytes / MEGABYTE), locale)} MB`;
	const figure = (bytes: number) => {
		const { unit, value } = memoryFigure(bytes);

		return `${formatNumber(value, locale)} ${unit}`;
	};
	const share = (usage: TreeUsage, earlier: TreeUsage | undefined) => {
		const taken = cpuShare(earlier, usage, elapsed, now.taken.cores);

		return taken === undefined
			? '–'
			: `${formatNumber(Math.round(taken), locale)} %`;
	};
	const panes = workspace.tabs.flatMap(({ panes: all }) => all);
	const rows = now.taken.sessions.map((session) => {
		const paneId = session.notebook ?? paneOfPty(session.id);
		const pane = panes.find(({ id }) => id === paneId);

		return {
			...session,
			earlier: before?.taken.sessions.find(({ id }) => id === session.id),
			pane,
		};
	});
	const cpu = samples.map(({ at, cpu: value }) => ({ at, value }));
	const memory = samples.map(({ at, bytes }) => ({
		at,
		value: bytes / MEGABYTE,
	}));
	const percent = (value: number) =>
		`${formatNumber(Math.round(value), locale)} %`;
	const last = cpu.at(-1);
	const ago = (elapsed: number) =>
		new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
			-Math.round(elapsed / 1000),
			'second',
		);
	const sessions = rows.reduce((sum, { bytes }) => sum + bytes, 0);

	return (
		<Popover
			align='end'
			className={styles.wide}
			label={texts.performance}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					className={`${styles.item} ${styles.figures}`}
					title={texts.memoryHint}
					type='button'
				>
					{cpu.length > 1 ? (
						<Spark least={LEAST_CPU} points={cpu} />
					) : (
						<Icon name='activity' size='sm' />
					)}
					{last && (
						<span className={styles.figure}>
							{percent(last.value)}
						</span>
					)}
					<Icon
						className={styles.memory}
						name='memory-stick'
						size='sm'
					/>
					{look.memory === 'apart' ? (
						<>
							<span>
								{texts.memoryApp(figure(now.taken.app.bytes))}
							</span>
							{rows.length > 0 && (
								<span className={styles.sessions}>
									{texts.memorySessions(figure(sessions))}
								</span>
							)}
						</>
					) : (
						<span
							aria-label={texts.memoryAll(
								figure(now.taken.app.bytes + sessions),
							)}
							data-memory='together'
							role='img'
						>
							{figure(now.taken.app.bytes + sessions)}
						</span>
					)}
				</button>
			)}
		>
			<div className={styles.panel} ref={root}>
				<header className={styles.panelHead}>
					<h2 className={styles.panelTitle}>{texts.performance}</h2>
					<span className={styles.rowHint}>
						{texts.cores(now.taken.cores)}
					</span>
				</header>
				<div className={styles.charts}>
					<LiveChart
						ago={ago}
						format={percent}
						hint={texts.lastMinutes}
						label={texts.perfCpu}
						least={LEAST_CPU}
						points={cpu}
					/>
					<LiveChart
						ago={ago}
						format={(value) =>
							`${formatNumber(Math.round(value), locale)} MB`
						}
						hint={texts.lastMinutes}
						label={texts.perfMemory}
						least={LEAST_MEMORY}
						points={memory}
					/>
				</div>
				<table className={styles.table}>
					<thead>
						<tr>
							<th scope='col'>{texts.perfName}</th>
							<th scope='col'>{texts.perfMemory}</th>
							<th scope='col'>{texts.perfCpu}</th>
							<th scope='col'>{texts.perfProcesses}</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope='row'>{texts.perfApp}</th>
							<td>{megabytes(now.taken.app.bytes)}</td>
							<td>{share(now.taken.app, before?.taken.app)}</td>
							<td>{now.taken.app.processes}</td>
						</tr>
						{rows.map(({ id, earlier, pane, ...usage }) => (
							<tr key={id}>
								<th scope='row'>
									{pane ? (
										<button
											className={styles.link}
											onClick={() => {
												focusPane(pane.id);
												setOpen(false);
											}}
											type='button'
										>
											<Icon
												name={
													pane.kind === 'agent'
														? 'bot'
														: pane.kind ===
															  'document'
															? 'notebook-pen'
															: 'terminal'
												}
												size='sm'
											/>
											<span className={styles.rowText}>
												{pane.title}
											</span>
										</button>
									) : (
										texts.perfOther
									)}
								</th>
								<td>{megabytes(usage.bytes)}</td>
								<td>{share(usage, earlier)}</td>
								<td>{usage.processes}</td>
							</tr>
						))}
					</tbody>
				</table>
				<TroubleList />
				<p className={styles.note}>{texts.perfNote}</p>
			</div>
		</Popover>
	);
};
