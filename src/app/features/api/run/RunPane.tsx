import { stepWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Button,
	Checkbox,
	Field,
	formatNumber,
	Icon,
	NumberInput,
	Progress,
	SegmentedControl,
	Spinner,
	Splitter,
	Switch,
	toast,
	useDialogs,
	useLocale,
	VirtualList,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { methodLabel } from '../client/method.model.ts';
import { type CollectionResult } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { type Ghost, liftGhost } from '../../drag/drag-ghost.ts';
import { pressToDrag } from '../../drag/drag-press.ts';
import { nameOf, parentOf } from '../../files/files.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { isLiveMethod, statusTone } from '../../viewers/http/http.model.ts';
import { trustFileAtom } from '../../viewers/http/http.store.ts';
import { openRequestsAtom } from '../../workspace/workspace.store.ts';
import { AnswerPane } from '../client/AnswerPane.tsx';
import { type ApiTab } from '../client/api-tabs.model.ts';
import { useSaveText } from '../save-text.hook.ts';
import { movePlanned, type PlannedRequest, resultRows } from './run.model.ts';
import { boundLoad, secondsCsv } from './load.model.ts';
import { startLoadAtom } from './load.store.ts';
import { LoadOptions, LoadResults } from './LoadPanel.tsx';
import {
	changeRunAtom,
	loadRunAtom,
	runsAtom,
	startRunAtom,
	stopRunAtom,
	untrustedAtom,
} from './runs.store.ts';
import styles from './Run.module.css';

export interface RunPaneProps {
	/** The tab it is in: its path is the file or the folder that is run. */
	tab: ApiTab;
}

/** The largest file of data that is read here. */
const MOST_DATA = 10_000_000;

/**
 * Many requests, one after another: which, in what order and how many times; then how
 * each went, with its answer at hand. The ones that failed go again on their own.
 *
 * @param props - run pane props
 *
 * @returns run pane
 */
export const RunPane = ({ tab }: RunPaneProps) => {
	const app = useAppTexts();
	const texts = app.api.run;
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const run = useAtomValue(runsAtom)(tab.id);
	const store = useStore();
	const change = useSetAtom(changeRunAtom);
	const load = useSetAtom(loadRunAtom);
	const start = useSetAtom(startRunAtom);
	const stop = useSetAtom(stopRunAtom);
	const startLoad = useSetAtom(startLoadAtom);
	const trust = useSetAtom(trustFileAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const saveText = useSaveText();
	const picker = useRef<HTMLInputElement>(null);
	const [view, setView] = useState<'plan' | 'results'>('plan');
	const [isFailedOnly, setFailedOnly] = useState(false);
	const [chosen, setChosen] = useState<number | null>(null);
	const [drop, setDrop] = useState<number | null>(null);
	const { id: tabId, path } = tab;
	const isRunning = run.runId !== undefined;
	const on = run.plan.filter(({ isOn }) => isOn).length;
	const isLoad = run.mode === 'load';
	const hasResults = isLoad
		? isRunning ||
			run.loadSeconds.length > 0 ||
			run.loadReport !== undefined
		: isRunning || run.results.length > 0;
	const shown = hasResults ? view : 'plan';
	const rows = resultRows(run.results, isFailedOnly);
	const result = chosen === null ? undefined : run.results[chosen];
	const steps = chosen === null ? undefined : run.answers[chosen];
	const count = (outcome: CollectionResult['outcome']) =>
		run.results.filter((one) => one.outcome === outcome).length;
	const failed = count('failed');
	const tests = run.results.flatMap((one) => one.tests);
	const took = (time: number) =>
		time < 10_000
			? app.http.answer.took(formatNumber(Math.round(time), locale))
			: texts.seconds(formatNumber(Math.round(time / 1000), locale));

	// read when it is shown and when the window comes back: what was written meanwhile
	// is what is run
	useEffect(() => {
		const read = () => void load({ path, tabId });

		read();
		globalThis.addEventListener('focus', read);

		return () => globalThis.removeEventListener('focus', read);
	}, [load, path, tabId]);

	const go = async (isAgain = false) => {
		await load({ path, tabId });

		// what the files run is asked for once: they may come from someone else
		// as they were just read: what this was drawn with is from before, and a
		// file that changed meanwhile would be run unasked
		const unknown = store.get(untrustedAtom)(store.get(runsAtom)(tabId));

		if (unknown.length > 0) {
			const isSure = await dialogs.confirm({
				confirmLabel: app.http.trust.confirm,
				message: `${app.http.trust.message} ${unknown.map(({ name }) => name).join(', ')}`,
				icon: 'shield',
				title: texts.trustTitle(unknown.length),
			});

			if (!isSure) return;

			for (const file of unknown) trust(file);
		}

		setView('results');
		setChosen(null);

		if (store.get(runsAtom)(tabId).mode !== 'load') {
			await start({ isAgain, path, tabId });

			return;
		}

		const { seconds, users } = boundLoad(store.get(runsAtom)(tabId).load);

		// many at once, for long: it is asked for, that it is not sent at a server of
		// someone else by mistake
		if (
			users > 1 &&
			!(await dialogs.confirm({
				confirmLabel: texts.start,
				message: app.api.load.confirm(users, seconds),
				title: app.api.load.confirmTitle,
				tone: 'danger',
			}))
		) {
			setView('plan');

			return;
		}

		await startLoad({ path, tabId });
	};

	const readData = async (file: File) => {
		if (file.size > MOST_DATA)
			return void toast(texts.dataTooLarge, { tone: 'danger' });

		change({ data: { name: file.name, text: await file.text() }, tabId });
	};

	const save = async (format: 'json' | 'junit') => {
		if (!run.report) return;

		await saveText({
			folder: path.endsWith('.http') ? parentOf(path) : path,
			name: `${nameOf(path).replace(/\.http$/u, '')}-report.${format === 'json' ? 'json' : 'xml'}`,
			text: await ipc().collections.write(run.report, format),
			title: texts.report,
		});
	};

	/** The figures of a try: they have no address, no body and no secret. */
	const saveLoad = async (format: 'csv' | 'json') => {
		if (!run.loadReport) return;

		await saveText({
			folder: path.endsWith('.http') ? parentOf(path) : path,
			name: `${nameOf(path).replace(/\.http$/u, '')}-load.${format}`,
			text:
				format === 'csv'
					? secondsCsv(run.loadReport.secondsTold)
					: `${JSON.stringify(run.loadReport, null, 2)}\n`,
			title: app.api.load.exportReport,
		});
	};

	const move = (one: PlannedRequest, by: -1 | 1) => {
		const at = run.plan.indexOf(one);
		const to = by === 1 ? at + 2 : at - 1;

		if (to >= 0 && to <= run.plan.length)
			change({ plan: movePlanned(run.plan, one.id, to), tabId });
	};

	const drag = (one: PlannedRequest, event: PointerEvent<HTMLElement>) => {
		const list = event.currentTarget.closest<HTMLElement>('ul');
		const element = event.currentTarget.closest<HTMLElement>('li');

		if (!list || !element) return;

		let ghost: Ghost;
		let to: number | null = null;

		pressToDrag(event, list, {
			onStart: ({ clientX: x, clientY: y }) => {
				ghost = liftGhost(element, { x, y });
			},
			onMove: ({ clientX: x, clientY: y }) => {
				ghost.move({ x, y });

				const over = document
					.elementsFromPoint(x, y)
					.find(
						(node): node is HTMLElement =>
							node instanceof HTMLElement &&
							node.dataset.planned !== undefined &&
							list.contains(node),
					);
				const box = over?.getBoundingClientRect();
				const at = run.plan.findIndex(
					({ id }) => id === over?.dataset.planned,
				);

				to =
					box && at !== -1
						? at + Number(y > box.top + box.height / 2)
						: null;
				setDrop(to);
			},
			onEnd: (isDropped) => {
				ghost.land(element);
				setDrop(null);
				if (isDropped && to !== null)
					change({ plan: movePlanned(run.plan, one.id, to), tabId });
			},
		});
	};

	const plan = (
		<VirtualList
			aria-label={texts.plan}
			className={styles.list}
			itemKey={({ id }) => id}
			items={run.plan}
			renderRow={(one, place, at) => {
				const isLive = isLiveMethod(one.entry.method);

				return (
					<li
						{...place}
						className={styles.planned}
						data-drop={
							drop === at
								? 'before'
								: drop === at + 1 && drop === run.plan.length
									? 'after'
									: undefined
						}
						data-off={!one.isOn || undefined}
						data-planned={one.id}
					>
						<button
							aria-label={app.api.moveRow(one.entry.name)}
							title={app.api.moveRow(one.entry.name)}
							className={styles.grip}
							disabled={isRunning}
							onKeyDown={(event) => {
								const by = { ArrowDown: 1, ArrowUp: -1 }[
									event.key
								] as -1 | 1 | undefined;

								if (!by) return;

								event.preventDefault();
								move(one, by);
							}}
							onPointerDown={(event) => drag(one, event)}
							type='button'
						>
							<Icon name='grip' size='sm' />
						</button>
						<Checkbox
							aria-label={texts.include(one.entry.name)}
							checked={one.isOn}
							disabled={isLive || isRunning}
							onChange={(event) =>
								change({
									tabId,
									plan: run.plan.map((other) =>
										other.id === one.id
											? {
													...other,
													isOn: event.target.checked,
												}
											: other,
									),
								})
							}
							size='sm'
						/>
						<span
							className={styles.method}
							data-method={one.entry.method}
						>
							{methodLabel(one.entry.method)}
						</span>
						<span className={styles.what}>
							<button
								onClick={() =>
									void openRequests({
										index: one.index,
										path:
											run.files.find(
												({ name }) => name === one.file,
											)?.path ?? path,
									})
								}
								type='button'
							>
								{one.entry.name}
							</button>
							<small>{isLive ? texts.live : one.entry.url}</small>
						</span>
						{one.entry.saves.length > 0 && (
							<span className={styles.gives}>
								{one.entry.saves
									.map(({ name, path: from }) =>
										texts.gives(name, from),
									)
									.join(', ')}
							</span>
						)}
						{isLoad && one.isOn && (
							<label
								className={styles.weight}
								title={app.api.load.weightOf(one.entry.name)}
							>
								<small>{app.api.load.weight}</small>
								<NumberInput
									aria-label={app.api.load.weightOf(
										one.entry.name,
									)}
									disabled={isRunning}
									max={20}
									min={1}
									onValueChange={(weight) =>
										change({
											tabId,
											plan: run.plan.map((other) =>
												other.id === one.id
													? {
															...other,
															weight: weight ?? 1,
														}
													: other,
											),
										})
									}
									size='sm'
									value={one.weight ?? 1}
								/>
							</label>
						)}
						{run.files.length > 1 && (
							<small className={styles.of}>{one.file}</small>
						)}
					</li>
				);
			}}
		/>
	);

	const results = (
		<VirtualList
			aria-label={texts.results}
			arrows
			className={styles.list}
			itemKey={({ id }) => id}
			items={rows}
			onArrow={(row) => {
				if (row.kind === 'result') setChosen(row.position);
			}}
			renderRow={(row, place) =>
				row.kind === 'pass' ? (
					<li {...place} className={styles.pass}>
						<strong>
							{texts.pass(row.iteration)}
							{row.row > 0 && `, ${texts.row(row.row)}`}
						</strong>
						{row.failed > 0 && (
							<span data-tone='danger'>
								{texts.failed(row.failed)}
							</span>
						)}
					</li>
				) : (
					<li {...place} className={styles.result}>
						<button
							aria-current={chosen === row.position || undefined}
							onClick={() => setChosen(row.position)}
							type='button'
						>
							<span
								className={styles.mark}
								data-outcome={row.result.outcome}
							>
								<Icon
									label={texts.outcomes[row.result.outcome]}
									name={
										{
											failed: 'close' as const,
											passed: 'check' as const,
											skipped: 'minus' as const,
										}[row.result.outcome]
									}
									size='sm'
								/>
							</span>
							<span
								className={styles.method}
								data-method={row.result.method}
							>
								{methodLabel(row.result.method)}
							</span>
							<span className={styles.what}>
								<span>{row.result.name}</span>
								<small
									data-tone={
										row.result.outcome === 'failed'
											? 'danger'
											: undefined
									}
								>
									{stepWords(row.result) ??
										row.result.tests.find(
											({ passed }) => !passed,
										)?.name ??
										row.result.url}
								</small>
							</span>
							{row.result.tests.length > 0 && (
								<small className={styles.number}>
									{texts.tests(
										row.result.tests.filter(
											({ passed }) => passed,
										).length,
										row.result.tests.length,
									)}
								</small>
							)}
							{row.result.status !== null && (
								<span
									className={styles.status}
									data-tone={statusTone(row.result.status)}
								>
									{row.result.status}
								</span>
							)}
							<small className={styles.number}>
								{took(row.result.elapsedMs)}
							</small>
						</button>
					</li>
				)
			}
		>
			{run.running && (
				<li className={styles.going}>
					<Spinner
						label={texts.sending(run.running.name)}
						size='sm'
					/>
					{run.running.name}
				</li>
			)}
		</VirtualList>
	);

	return (
		<section
			aria-label={texts.titleOf(nameOf(path))}
			className={styles.run}
			data-run=''
		>
			<header className={styles.head}>
				<div className={styles.title}>
					<h2>{nameOf(path)}</h2>
					<p>{texts.chosen(on, run.plan.length)}</p>
				</div>
				<SegmentedControl
					aria-label={app.api.load.mode}
					disabled={isRunning}
					onValueChange={(mode) => {
						setChosen(null);
						change({ mode, tabId });
					}}
					options={[
						{ label: app.api.load.modes.run, value: 'run' },
						{ label: app.api.load.modes.load, value: 'load' },
					]}
					size='sm'
					value={run.mode}
				/>
				{isRunning ? (
					<Button
						disabled={run.isStopping}
						icon='circle-stop'
						onClick={() => stop(tabId)}
						variant='outlined'
					>
						{texts.stop}
					</Button>
				) : (
					<Button
						disabled={on === 0}
						icon='play'
						onClick={() => void go()}
					>
						{texts.start}
					</Button>
				)}
			</header>
			{isLoad && (
				<LoadOptions
					isDisabled={isRunning}
					onChange={(settings) => change({ load: settings, tabId })}
					settings={run.load}
				/>
			)}
			<div className={styles.options} hidden={isLoad}>
				<Field label={texts.repeat}>
					<NumberInput
						disabled={isRunning}
						max={1000}
						min={1}
						onValueChange={(value) =>
							change({ repeat: Math.max(value ?? 1, 1), tabId })
						}
						size='sm'
						stepper
						value={run.repeat}
					/>
				</Field>
				<Field label={texts.pause}>
					<NumberInput
						disabled={isRunning}
						max={600_000}
						min={0}
						onValueChange={(value) =>
							change({ pauseMs: value ?? 0, tabId })
						}
						size='sm'
						step={100}
						unit='ms'
						value={run.pauseMs}
					/>
				</Field>
				<Field hint={texts.dataHint} label={texts.data}>
					<span className={styles.data}>
						<Button
							disabled={isRunning}
							icon='upload'
							onClick={() => picker.current?.click()}
							size='sm'
							variant='outlined'
						>
							{run.data?.name ?? texts.pickData}
						</Button>
						{run.data && !isRunning && (
							<Button
								icon='close'
								iconOnly
								onClick={() =>
									change({ data: undefined, tabId })
								}
								size='sm'
								variant='ghost'
							>
								{texts.dropData}
							</Button>
						)}
					</span>
				</Field>
				<input
					accept='.csv,.json,text/csv,application/json'
					aria-label={texts.data}
					hidden
					onChange={(event) => {
						const [file] = event.target.files ?? [];

						event.target.value = '';
						if (file) void readData(file);
					}}
					ref={picker}
					type='file'
				/>
				<Switch
					checked={run.stopOnFailure}
					disabled={isRunning}
					onChange={(event) =>
						change({ stopOnFailure: event.target.checked, tabId })
					}
				>
					{texts.stopOnFailure}
				</Switch>
			</div>
			{run.problem && (
				<div className={styles.problem}>
					<Alert tone='danger'>{run.problem}</Alert>
				</div>
			)}
			{isLoad && hasResults && (
				<div className={styles.summary}>
					<SegmentedControl
						aria-label={texts.views}
						onValueChange={setView}
						options={[
							{ label: texts.plan, value: 'plan' },
							{ label: texts.results, value: 'results' },
						]}
						size='sm'
						value={shown}
					/>
					{isRunning && (
						<p aria-live='polite' className={styles.counts}>
							<Spinner label={app.api.load.going} size='sm' />
							{app.api.load.going}
						</p>
					)}
					{run.loadReport && !isRunning && (
						<span className={styles.actions}>
							<Button
								icon='download'
								onClick={(event) =>
									showMenu(
										event.currentTarget,
										[
											{
												id: 'json',
												icon: MENU_ICONS.asJson,
												label: app.api.load.exportJson,
												onSelect: () =>
													void saveLoad('json'),
											},
											{
												id: 'csv',
												icon: MENU_ICONS.asCode,
												label: app.api.load.exportCsv,
												onSelect: () =>
													void saveLoad('csv'),
											},
										],
										{ label: app.api.load.exportReport },
									)
								}
								size='sm'
								variant='ghost'
							>
								{app.api.load.exportReport}
							</Button>
						</span>
					)}
				</div>
			)}
			{isLoad && shown === 'results' && (
				<LoadResults
					isRunning={isRunning}
					report={run.loadReport}
					seconds={run.loadSeconds}
				/>
			)}
			{!isLoad && hasResults && (
				<div className={styles.summary}>
					<SegmentedControl
						aria-label={texts.views}
						onValueChange={setView}
						options={[
							{ label: texts.plan, value: 'plan' },
							{ label: texts.results, value: 'results' },
						]}
						size='sm'
						value={shown}
					/>
					<p aria-live='polite' className={styles.counts}>
						<span data-tone='success'>
							{texts.passed(count('passed'))}
						</span>
						{failed > 0 && (
							<button
								aria-pressed={isFailedOnly}
								data-tone='danger'
								onClick={() => {
									setView('results');
									setFailedOnly(!isFailedOnly);
								}}
								title={texts.failedOnly}
								type='button'
							>
								{texts.failed(failed)}
							</button>
						)}
						{count('skipped') > 0 && (
							<span>{texts.skipped(count('skipped'))}</span>
						)}
						{tests.length > 0 && (
							<span>
								{texts.tests(
									tests.filter(({ passed }) => passed).length,
									tests.length,
								)}
							</span>
						)}
						{run.report && (
							<span>{took(run.report.elapsedMs)}</span>
						)}
						{run.report && run.report.end !== 'done' && (
							<span data-tone='warning'>
								{texts.ends[run.report.end]}
							</span>
						)}
					</p>
					{run.report && !isRunning && (
						<span className={styles.actions}>
							{failed > 0 && (
								<Button
									icon='refresh'
									onClick={() => void go(true)}
									size='sm'
									variant='outlined'
								>
									{texts.again}
								</Button>
							)}
							<Button
								icon='download'
								onClick={(event) =>
									showMenu(
										event.currentTarget,
										(['json', 'junit'] as const).map(
											(format) => ({
												id: format,
												icon:
													format === 'json'
														? MENU_ICONS.asJson
														: MENU_ICONS.asCode,
												label: texts.formats[format],
												onSelect: () =>
													void save(format),
											}),
										),
										{ label: texts.report },
									)
								}
								size='sm'
								variant='ghost'
							>
								{texts.report}
							</Button>
						</span>
					)}
					{isRunning && (
						<Progress
							className={styles.progress}
							label={texts.progress(
								run.results.length,
								run.total,
							)}
							max={Math.max(run.total, 1)}
							tone={failed > 0 ? 'danger' : 'brand'}
							value={run.results.length}
						/>
					)}
				</div>
			)}
			{run.status === 'loading' && (
				<div className={styles.nothing}>
					<Spinner label={app.viewers.loading} />
				</div>
			)}
			{run.status === 'ready' && run.plan.length === 0 && (
				<p className={styles.nothing}>{texts.none}</p>
			)}
			{run.plan.length > 0 && shown === 'plan' && plan}
			{run.plan.length > 0 &&
				!isLoad &&
				shown === 'results' &&
				(result ? (
					<Splitter
						className={styles.halves}
						defaultSize={48}
						end={
							steps ? (
								<AnswerPane
									answer={{
										id: `${tabId}:${chosen}`,
										isRunning: false,
										steps,
									}}
									name={result.name}
									onCancel={() => stop(tabId)}
									onSend={() => undefined}
									path={path}
									tabId={`${tabId}:run`}
									tools={
										<Button
											icon='close'
											iconOnly
											onClick={() => setChosen(null)}
											size='sm'
											variant='ghost'
										>
											{app.api.close}
										</Button>
									}
								/>
							) : (
								<p className={styles.nothing}>
									{stepWords(result) ?? texts.noAnswer}
								</p>
							)
						}
						min={20}
						start={results}
					/>
				) : (
					results
				))}
		</section>
	);
};
