import {
	Button,
	EmptyState,
	Icon,
	Input,
	Select,
	Splitter,
	Spinner,
	toast,
	Tooltip,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import {
	type KeyboardEvent,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbConnectionInfo,
	type DbError,
	type DbRisk,
	type DbStatement,
	type DbTableColumns,
} from '../../../ipc/ipc.model.ts';
import { configAtom } from '../../../store/config.store.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { newDraftAtom } from '../../viewers/documents.store.ts';
import { type Pane } from '../../workspace/tabs.model.ts';
import { countCut, textOf, written } from '../cells.model.ts';
import {
	connectionsAtom,
	editQueryAtom,
	loadConnectionsAtom,
	loadNamesAtom,
	maxRowsAtom,
	namesAtom,
	namesKey,
	openQueryAtom,
	pastAtom,
	runScriptAtom,
	runsAtom,
} from '../data.store.ts';
import { exportAskAtom } from '../export/exports.store.ts';
import { EngineMark } from '../EngineMark.tsx';
import {
	addressOf,
	dbErrorDetail,
	dbErrorLine,
	dbErrorOf,
	dbErrorText,
	ENGINES,
} from '../engines.ts';
import {
	hasPages,
	type Look,
	lookAt,
	pathOfTable,
	readLook,
	writeLook,
	writeWhole,
} from '../look.model.ts';
import { placeFrom, type Run, type TextPlace } from '../run.model.ts';
import { QueryEditor, type QueryEditorHandle } from './QueryEditor.tsx';
import { LookBar } from './LookBar.tsx';
import { type ColumnsLayout, plainLayout } from './columns.model.ts';
import { ColumnsButton } from './ColumnsButton.tsx';
import { PageBar } from './PageBar.tsx';
import { ResultGrid, type ResultGridHandle } from './ResultGrid.tsx';
import { EditBar } from '../edit/EditBar.tsx';
import { changesOf, editableOf, NO_EDITS } from '../edit/edit.model.ts';
import {
	dropEditsAtom,
	editsAtom,
	setEditsAtom,
} from '../edit/edits.store.ts';
import { type LinkTarget, sourceOnce, withCondition } from './source.model.ts';
import { PaneClose } from '../../workspace/pane-close/PaneClose.tsx';
import styles from './QueryPane.module.css';

/** How many rows a run may bring. */
const MOST = [100, 1000, 10_000, 100_000] as const;

/** The risks in their order: what is said yes to is no more than what was shown. */
const LADDER: readonly DbRisk[] = [
	'read',
	'write',
	'writeWithoutCondition',
	'destroys',
];

const NO_NAMES: never[] = [];
const NO_WIDTHS: Readonly<Record<number, number>> = {};

/** Time as it is said of a statement. */
const took = (ms: number) =>
	ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

/** For how long a run has gone on, while it does. */
const Elapsed = ({ since }: { since: number }) => {
	const [now, setNow] = useState(since);

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 100);

		return () => clearInterval(timer);
	}, []);

	return (
		<span className={styles.time}>{took(Math.max(0, now - since))}</span>
	);
};

/** All that needs a yes before it is run, each with what it may do. */
const Waiting = ({
	onLine,
	place,
	statements,
}: {
	/** The line of the editor that a line of what is run is in. */
	onLine: (line: number) => number;
	/** The name of the connection, when others depend on it. */
	place: string | undefined;
	statements: readonly DbStatement[];
}) => {
	const texts = useAppTexts().data.query;

	return (
		<>
			{place && <p>{texts.inProduction(place)}</p>}
			<ul className={styles.waiting}>
				{statements.map(({ at, end, risk, start, text }) => (
					<li key={`${start}:${end}`}>
						<strong>{texts.risks[risk]}</strong>{' '}
						<span className={styles.quiet}>
							{texts.onLine(onLine(at.line))}
						</span>
						<code>{text}</code>
					</li>
				))}
			</ul>
		</>
	);
};

/** What went wrong, with the way to its place. */
const Trouble = ({
	at,
	error,
	onShow,
}: {
	/** Where what was run begins in its editor. */
	at: TextPlace;
	error: DbError;
	onShow: (place: TextPlace) => void;
}) => {
	const { errors, query: texts } = useAppTexts().data;
	const { code, hint } = error;
	const detail = dbErrorDetail(error);
	const position = error.position && placeFrom(at, error.position);

	return (
		<div className={styles.trouble} role='alert'>
			<p>
				<strong>{dbErrorText(error, errors)}</strong>
			</p>
			{detail && <p>{detail}</p>}
			{hint && <p className={styles.quiet}>{hint}</p>}
			<p className={styles.quiet}>
				{code && code !== 'toConfirm' && <code>{code}</code>}
				{position && (
					<button onClick={() => onShow(position)} type='button'>
						{texts.goToLine(position.line)}
					</button>
				)}
			</p>
		</div>
	);
};

/** What each statement of a run did. */
const Messages = ({
	onShow,
	run,
}: {
	onShow: (place: TextPlace) => void;
	run: Run;
}) => {
	const texts = useAppTexts().data.query;

	return (
		<div className={styles.messages}>
			{run.error && (
				<Trouble at={run.at} error={run.error} onShow={onShow} />
			)}
			<ol>
				{run.statements.map((statement, order) => {
					const {
						affected,
						elapsedMs,
						error,
						notices,
						status,
						text,
					} = statement;
					const place = placeFrom(run.at, {
						column: 1,
						line: statement.line,
					});
					const count = run.results
						.filter((result) => result.statement === order)
						.reduce((sum, result) => sum + result.rows.length, 0);
					const hasRows = run.results.some(
						(result) => result.statement === order,
					);

					return (
						<li data-status={status} key={order}>
							<button
								className={styles.statement}
								onClick={() => onShow(place)}
								title={texts.goToLine(place.line)}
								type='button'
							>
								<code>{text.replaceAll(/\s+/gu, ' ')}</code>
							</button>
							<span className={styles.quiet}>
								{status === 'running'
									? texts.running
									: [
											hasRows && texts.rows(count),
											!hasRows &&
												affected !== undefined &&
												texts.affected(affected),
											elapsedMs !== undefined &&
												took(elapsedMs),
										]
											.filter(Boolean)
											.join(', ')}
							</span>
							{notices.map((notice, index) => (
								<p className={styles.quiet} key={index}>
									{notice}
								</p>
							))}
							{error && (
								<Trouble
									at={run.at}
									error={error}
									onShow={onShow}
								/>
							)}
						</li>
					);
				})}
			</ol>
		</div>
	);
};

/** What the last run gave: a sheet for each result, and what was said. */
const Results = ({
	connection,
	database,
	look,
	names,
	onFollow,
	onLook,
	onSaved,
	onShow,
	paneId,
	run,
}: {
	connection: DbConnectionInfo;
	/** The database it was opened for. */
	database: string | undefined;
	/** The table that is looked at, while its statement is the one that was written. */
	look: Look | undefined;
	names: readonly DbTableColumns[];
	onFollow: (target: LinkTarget, condition: string) => void;
	/** Asks for the rows of that table that are so. */
	onLook: (change: Partial<Look>) => Promise<boolean>;
	/** What was changed is saved: the rows are read again. */
	onSaved: () => void;
	onShow: (place: TextPlace) => void;
	paneId: string;
	run: Run;
}) => {
	const { rowEdit: editTexts, exports, grid, query: texts } = useAppTexts().data;
	const newDraft = useSetAtom(newDraftAtom);
	const askExport = useSetAtom(exportAskAtom);
	const [chosen, setChosen] = useState<string>();
	const [search, setSearch] = useState('');
	const [isReading, setReading] = useState(false);
	// by the columns: the next page of a table is seen as the one before it
	const [looks, setLooks] = useState<
		Readonly<
			Record<
				string,
				{
					layout?: ColumnsLayout;
					widths?: Readonly<Record<number, number>>;
				}
			>
		>
	>({});
	const hasFailed =
		run.error !== undefined ||
		run.statements.some(({ status }) => status === 'failed');
	// what went wrong is what is looked at first, and the last rows when nothing did
	const usual =
		hasFailed || run.results.length === 0
			? 'messages'
			: run.results.at(-1)!.id;
	const shown =
		chosen === 'messages' || run.results.some(({ id }) => id === chosen)
			? chosen!
			: usual;
	const result = run.results.find(({ id }) => id === shown);
	const statement = result && run.statements[result.statement];
	const [open, close] = ENGINES[connection.engine].quotes;
	const quote = (name: string) =>
		`${open}${name.replaceAll(close, close + close)}${close}`;
	const sources = run.results.map((one) =>
		sourceOnce(
			run.statements[one.statement]?.text ?? '',
			one.columns,
			names,
			database,
		),
	);
	const source = sources[run.results.findIndex(({ id }) => id === shown)];
	const isPartial =
		result !== undefined &&
		(result.truncated !== undefined ||
			(look !== undefined &&
				(look.offset! > 0 || result.rows.length >= look.rows!)));
	const edited = useAtomValue(editsAtom)[paneId];
	const setEdits = useSetAtom(setEditsAtom);
	const gridHandle = useRef<ResultGridHandle>(null);
	const editable = run.isRunning
		? undefined
		: editableOf(connection, run, source);
	const canEdit = typeof editable === 'object';
	const shape = JSON.stringify(result?.columns.map(({ name }) => name));
	const kept = looks[shape] ?? {};
	const layout = kept.layout ?? plainLayout(result?.columns.length ?? 0);
	const keep = (change: typeof kept) =>
		setLooks((now) => ({ ...now, [shape]: { ...now[shape], ...change } }));
	const isPaged = look !== undefined && hasPages(connection.engine);
	const placeOf = (name: string) =>
		result?.columns.findIndex((column) => column.name === name) ?? -1;
	const table = /\bfrom\s+(?<name>[^\s(,;]+)/iu.exec(statement?.text ?? '')
		?.groups?.name;
	const openAs = (as: 'csv' | 'json') => {
		if (!result) return;

		const cut = countCut(result.rows);

		// a file that looks whole and is not is worse than one that says so
		if (cut > 0) toast(grid.exportedCut(cut), { tone: 'warning' });
		newDraft({
			extension: as,
			name: table?.split('.').at(-1)?.replaceAll(/\W+/gu, '') || 'result',
			text: written(as, result.columns, result.rows),
		});
	};
	/** Only what reads is run again to be taken to a file. */
	const canExport =
		ENGINES[connection.engine].isSql && statement?.risk === 'read';
	const exportAll = () => {
		if (!result || !statement) return;

		const name = table?.split('.').at(-1)?.replaceAll(/["[\]`]/gu, '');
		// in an order of the person it is a query: a table is read by its key
		const path =
			look && !look.order?.length
				? pathOfTable(connection.engine, look.table, database)
				: undefined;

		askExport({
			columns: result.columns,
			connection,
			database,
			name: name || connection.name,
			// the page on show is not all of it
			source: path
				? { condition: look?.condition ?? '', path, type: 'table' }
				: {
						text: look
							? writeWhole(connection.engine, look)
							: statement.text,
						type: 'query',
					},
		});
	};
	/** The table it is of, or its place; the ones of a table that comes again, numbered. */
	const labelOf = (index: number) => {
		const name = sources[index]?.name;

		if (!name)
			return run.results.length === 1
				? texts.result
				: texts.resultOf(index + 1);

		const isAgain = sources.filter((one) => one?.name === name).length > 1;
		const order = sources
			.slice(0, index + 1)
			.filter((one) => one?.name === name).length;

		return isAgain ? `${name} (${order})` : name;
	};
	const tabs = [
		...run.results.map(({ id, rows }, index) => ({
			id,
			label: labelOf(index),
			count: rows.length,
		})),
		{ id: 'messages', count: undefined, label: texts.messages },
	];
	const step = (event: KeyboardEvent<HTMLButtonElement>) => {
		const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

		if (!by) return;

		event.preventDefault();

		const next = tabs.at(
			(tabs.findIndex(({ id }) => id === shown) + by) % tabs.length,
		)!;

		setChosen(next.id);
		event.currentTarget.parentElement
			?.querySelector<HTMLElement>(`[data-result="${next.id}"]`)
			?.focus();
	};

	return (
		<section aria-label={texts.results} className={styles.results}>
			<header className={styles.bar}>
				<div
					aria-label={texts.results}
					className={styles.tabs}
					role='tablist'
				>
					{tabs.map(({ count, id, label }) => (
						<button
							aria-selected={id === shown}
							data-failed={
								(id === 'messages' && hasFailed) || undefined
							}
							data-result={id}
							key={id}
							onClick={() => setChosen(id)}
							onKeyDown={step}
							role='tab'
							tabIndex={id === shown ? 0 : -1}
							type='button'
						>
							{label}
							{count !== undefined && <small>{count}</small>}
						</button>
					))}
				</div>
				{run.isRunning ? (
					<span className={styles.going}>
						<Spinner label={texts.running} size='sm' />
						<Elapsed since={run.startedAt} />
					</span>
				) : (
					result && (
						<>
							<span className={styles.time}>
								{[
									result.truncated &&
										(result.truncated === 'rows'
											? texts.onlyFirst(
													result.rows.length,
												)
											: texts.tooMuch(
													result.rows.length,
												)),
									statement?.elapsedMs !== undefined &&
										took(statement.elapsedMs),
								]
									.filter(Boolean)
									.join(', ')}
							</span>
							<Input
								aria-label={grid.search}
								className={styles.search}
								onChange={(event) =>
									setSearch(event.target.value)
								}
								placeholder={
									isPartial
										? grid.searchHere(result.rows.length)
										: grid.search
								}
								size='sm'
								type='search'
								value={search}
							/>
							{canEdit && (
								<Button
									disabled={edited?.isSaving}
									icon='plus'
									iconOnly
									onClick={() => gridHandle.current?.add()}
									size='sm'
									title={editTexts.add}
									variant='ghost'
								>
									{editTexts.add}
								</Button>
							)}
							<ColumnsButton
								columns={result.columns}
								layout={layout}
								onLayout={(next) => keep({ layout: next })}
							/>
							<Button
								aria-pressed={isReading}
								icon='panel-right'
								iconOnly
								onClick={() => setReading(!isReading)}
								size='sm'
								title={grid.read}
								variant='ghost'
							>
								{grid.read}
							</Button>
							<Button
								icon='download'
								iconOnly
								onClick={(event) =>
									showMenu(
										event.currentTarget,
										[
											...(['csv', 'json'] as const).map(
												(as): MenuItem => ({
													id: as,
													icon:
														as === 'csv'
															? MENU_ICONS.asCsv
															: MENU_ICONS.asJson,
													label: texts.openAs[as],
													onSelect: () => openAs(as),
												}),
											),
											...(canExport
												? ([
														{ type: 'separator' },
														{
															id: 'file',
															icon: MENU_ICONS.export,
															label: exports.menuResult,
															onSelect: exportAll,
														},
													] satisfies MenuItem[])
												: []),
										],
										{ label: texts.export },
									)
								}
								size='sm'
								title={texts.export}
								variant='ghost'
							>
								{texts.export}
							</Button>
						</>
					)
				)}
			</header>
			{look && (
				<LookBar
					condition={look.condition}
					isRunning={run.isRunning}
					onApply={(condition) => onLook({ condition, offset: 0 })}
				/>
			)}
			{result ? (
				result.columns.length === 1 &&
				result.rows.length === 1 &&
				textOf(result.rows[0]![0]).includes('\n') ? (
					// one long text (a plan, what a command tells) is read, not put in a cell
					<pre className={styles.plain}>
						{textOf(result.rows[0]![0])}
					</pre>
				) : (
					<ResultGrid
						editing={
							canEdit
								? {
										edits: edited?.edits ?? NO_EDITS,
										editable,
										isBusy: edited?.isSaving ?? false,
										onEdits: (edits) =>
											setEdits({
												ask: {
													...changesOf(
														editable,
														result,
														edits,
													),
													connectionId: connection.id,
													database,
													isProduction:
														connection.production,
													path: editable.path,
												},
												edits,
												paneId,
											}),
									}
								: editTexts.why[editable ?? 'running']
						}
						handle={gridHandle}
						isReading={isReading}
						layout={layout}
						offset={look?.offset}
						key={`${run.startedAt}:${result.id}`}
						isPartial={isPartial}
						onFilter={
							look &&
							((condition) =>
								void onLook({
									condition: withCondition(
										look.condition,
										condition,
									),
									offset: 0,
								}))
						}
						onFollow={onFollow}
						onLayout={(next) => keep({ layout: next })}
						onReading={setReading}
						onSort={
							isPaged
								? (sort) =>
										void onLook({
											offset: 0,
											order: sort
												? [
														{
															column: result
																.columns[
																sort.column
															]!.name,
															isDescending:
																sort.isDescending,
														},
													]
												: [],
										})
								: undefined
						}
						onWidths={(widths) => keep({ widths })}
						serverSort={
							isPaged
								? {
										sort: look.order?.[0] && {
											column: placeOf(
												look.order[0].column,
											),
											isDescending:
												look.order[0].isDescending,
										},
									}
								: undefined
						}
						widths={kept.widths ?? NO_WIDTHS}
						engine={connection.engine}
						quote={quote}
						result={result}
						search={search}
						source={source}
						table={table}
					/>
				)
			) : (
				<Messages onShow={onShow} run={run} />
			)}
			{result && canEdit && (
				<EditBar
					connection={connection}
					offset={look?.offset}
					onGoTo={(place) => gridHandle.current?.goTo(place)}
					onSaved={onSaved}
					paneId={paneId}
				/>
			)}
			{result && isPaged && (
				<PageBar
					count={result.rows.length}
					isCut={result.truncated !== undefined}
					isRunning={run.isRunning}
					look={look}
					onPage={(change) =>
						void onLook({
							...change,
							// the pages of rows in no order may have the same row twice
							order: look.order?.length
								? look.order
								: result.columns.flatMap(({ name }, column) =>
										source?.columns[column]?.isKey
											? [
													{
														column: name,
														isDescending: false,
													},
												]
											: [],
									),
						})
					}
				/>
			)}
		</section>
	);
};

/**
 * An editor of a database: what is written over what it gives. Ctrl+Enter runs the
 * statement of the cursor, or what is chosen; with Shift, all of it. What writes in a
 * place marked as production, or takes away what cannot be brought back, is asked about.
 *
 * @param props - query pane props
 * @param props.pane - the pane it fills
 *
 * @returns query pane
 */
export const QueryPane = ({ pane }: { pane: Pane }) => {
	const { data } = useAppTexts();
	const texts = data.query;
	const connections = useAtomValue(connectionsAtom);
	const load = useSetAtom(loadConnectionsAtom);
	const loadNames = useSetAtom(loadNamesAtom);
	const allNames = useAtomValue(namesAtom);
	const run = useAtomValue(runsAtom)[pane.id];
	const runScript = useSetAtom(runScriptAtom);
	const edit = useSetAtom(editQueryAtom);
	const openQuery = useSetAtom(openQueryAtom);
	const past = useAtomValue(pastAtom);
	const pageRows = useAtomValue(configAtom)?.data.pageRows;
	const asksInProduction =
		useAtomValue(configAtom)?.data.confirmProduction ?? true;
	const [maxRows, setMaxRows] = useAtom(maxRowsAtom);
	const store = useStore();
	const dropEdits = useSetAtom(dropEditsAtom);
	const dialogs = useDialogs();
	const editor = useRef<QueryEditorHandle>(null);
	const [problem, setProblem] = useState<string>();
	const query = pane.query!;
	const connection = connections?.find(({ id }) => id === query.connectionId);
	const names =
		(connection && allNames[namesKey(connection.id, query.database)]) ??
		NO_NAMES;
	const isRunning = run?.isRunning === true;

	useEffect(() => {
		if (!connections) void load();
	}, [connections, load]);

	useEffect(() => {
		if (!connection) return;

		void loadNames({
			id: connection.id,
			path: query.database
				? [{ kind: 'database', name: query.database }]
				: [],
		});
	}, [connection, loadNames, query.database]);

	/** Whether the rows that come may take the place of the ones that were changed. */
	const mayLose = async () => {
		if (!store.get(editsAtom)[pane.id]) return true;

		const isSure = await dialogs.confirm({
			confirmLabel: data.rowEdit.discard,
			message: data.rowEdit.discardHint,
			title: data.rowEdit.discardTitle,
			tone: 'danger',
		});

		if (isSure) dropEdits(pane.id);

		return isSure;
	};

	/** Runs a script, once the person said yes to all of it that needs one. */
	const execute = async (
		script: string,
		at: TextPlace = { column: 1, line: 1 },
	) => {
		if (!connection) return;

		const usual: DbRisk =
			connection.production && asksInProduction ? 'read' : 'write';
		let allowed: DbRisk = usual;

		if (!(await mayLose())) return;

		try {
			// where nothing can be written, the core says so: there is nothing to ask
			const waiting = connection.readOnly
				? []
				: (await ipc().data.split(connection.engine, script)).filter(
						({ risk }) =>
							LADDER.indexOf(risk) > LADDER.indexOf(usual),
					);

			if (waiting.length > 0) {
				const isSure = await dialogs.confirm({
					confirmLabel: texts.runIt,
					message: (
						<Waiting
							onLine={(line) => line + at.line - 1}
							place={
								connection.production
									? connection.name
									: undefined
							}
							statements={waiting}
						/>
					),
					title: texts.confirmTitle(waiting.length),
					tone: 'danger',
				});

				if (!isSure) return;

				allowed = LADDER.findLast((risk) =>
					waiting.some((statement) => statement.risk === risk),
				)!;
			}
		} catch (error) {
			return setProblem(dbErrorLine(dbErrorOf(error), data.errors));
		}

		await runScript({
			allowed,
			at,
			database: query.database,
			id: connection.id,
			paneId: pane.id,
			script,
		});
	};
	const runFrom = async (isAll: boolean) => {
		if (!connection || isRunning || !editor.current) return;

		setProblem(undefined);

		const { from, text, to } = editor.current.read();
		const placeOf = (offset: number) => {
			const before = text.slice(0, offset).split('\n');

			return { column: before.at(-1)!.length + 1, line: before.length };
		};

		if (from !== to && !isAll) {
			return execute(text.slice(from, to), placeOf(from));
		}
		if (isAll) return text.trim() ? execute(text) : undefined;

		try {
			const statements = await ipc().data.split(connection.engine, text);
			// the one the cursor is in, or the last one before it
			const here =
				statements.find(
					({ end, start }) => from >= start && from <= end,
				) ??
				statements.findLast(({ end }) => end <= from) ??
				statements[0];

			if (!here) return;

			await execute(text.slice(here.start, here.end), here.at);
		} catch (error) {
			setProblem(dbErrorLine(dbErrorOf(error), data.errors));
		}
	};
	const look = connection && readLook(connection.engine, query.text);
	const lookFor = async (change: Partial<Look>) => {
		if (!connection || !look || isRunning) return true;

		const { engine } = connection;
		const text = writeLook(engine, { ...look, ...change });

		try {
			// a condition, and not one with another statement after it
			if ((await ipc().data.split(engine, text)).length !== 1)
				return false;
		} catch (error) {
			setProblem(dbErrorLine(dbErrorOf(error), data.errors));

			return false;
		}

		if (!(await mayLose())) return true;

		editor.current?.write(text, { isQuiet: true });
		await execute(text);

		return true;
	};
	/** Brings the rows as they are, once some were changed. It only reads. */
	const readAgain = () => {
		const text = run?.statements[0]?.text;

		if (connection && text)
			void runScript({
				allowed: 'read',
				at: run.at,
				database: query.database,
				id: connection.id,
				paneId: pane.id,
				script: text,
			});
	};
	const follow = ({ path, table }: LinkTarget, condition: string) => {
		const text =
			connection &&
			lookAt(connection.engine, path, '', condition, pageRows);

		if (text)
			openQuery({ connection, isRun: true, path, text, title: table });
	};
	const stop = () => {
		if (connection && isRunning)
			void ipc().data.cancel(connection.id, pane.id);
	};
	const show = ({ column, line }: TextPlace) =>
		editor.current?.show(line, column);

	// opened to look at a table: it is run once, and not when it is opened again
	const begin = useEffectEvent(() => {
		if (!query.runsOnOpen) return;

		edit({ change: { runsOnOpen: false }, paneId: pane.id });
		void execute(query.text);
	});
	const isKnown = connection !== undefined;

	useEffect(() => {
		if (isKnown) queueMicrotask(begin);
	}, [isKnown]);

	if (!connections) return <Spinner label={data.loading} />;
	if (!connection)
		return (
			<EmptyState icon='database' title={texts.gone}>
				{texts.goneHint}
			</EmptyState>
		);

	return (
		<div
			className={styles.pane}
			data-production={connection.production || undefined}
		>
			<header className={styles.bar}>
				{isRunning ? (
					<Button
						icon='square'
						onClick={stop}
						size='sm'
						title={`${texts.stop} (Ctrl+.)`}
						variant='outlined'
					>
						{texts.stop}
					</Button>
				) : (
					<Button
						icon='play'
						onClick={() => void runFrom(false)}
						size='sm'
						title={texts.runHint}
					>
						{texts.run}
					</Button>
				)}
				<Button
					disabled={isRunning}
					onClick={() => void runFrom(true)}
					size='sm'
					title={texts.runAllHint}
					variant='ghost'
				>
					{texts.runAll}
				</Button>
				<span className={styles.where} title={addressOf(connection)}>
					<EngineMark engine={connection.engine} />
					<span>{connection.name}</span>
					{query.database && (
						<span className={styles.quiet}>{query.database}</span>
					)}
				</span>
				{connection.production && (
					<Tooltip content={data.productionHint}>
						<span className={styles.production}>
							{data.production}
						</span>
					</Tooltip>
				)}
				{connection.readOnly && (
					<Tooltip content={data.readOnlyHint}>
						<span className={styles.lock}>
							<Icon name='lock' size='sm' />
							{data.readOnly}
						</span>
					</Tooltip>
				)}
				<span className={styles.space} />
				<Button
					disabled={(past[connection.id] ?? []).length === 0}
					icon='history'
					iconOnly
					onClick={(event) =>
						showMenu(
							event.currentTarget,
							(past[connection.id] ?? [])
								.slice(0, 20)
								.map((script, index) => ({
									id: String(index),
									icon: MENU_ICONS.past,
									label: script
										.replaceAll(/\s+/gu, ' ')
										.slice(0, 80),
									onSelect: () =>
										editor.current?.write(script),
								})),
							{ label: texts.past },
						)
					}
					size='sm'
					title={texts.past}
					variant='ghost'
				>
					{texts.past}
				</Button>
				<Select
					aria-label={texts.maxRows}
					className={styles.most}
					onChange={(event) => setMaxRows(Number(event.target.value))}
					options={MOST.map((most) => ({
						label: texts.most(most),
						value: String(most),
					}))}
					size='sm'
					value={String(maxRows)}
				/>
				<PaneClose />
			</header>
			<Splitter
				className={styles.split}
				defaultSize={38}
				end={
					run ? (
						<Results
							connection={connection}
							database={query.database}
							look={look}
							names={names}
							onFollow={follow}
							onLook={lookFor}
						onSaved={readAgain}
						paneId={pane.id}
							onShow={show}
							run={run}
						/>
					) : (
						<p className={styles.hint}>
							{problem ?? texts.nothingYet}
						</p>
					)
				}
				min={12}
				orientation='vertical'
				start={
					<QueryEditor
						engine={connection.engine}
						handle={editor}
						hint={texts.write}
						isFocused={!query.text}
						label={texts.editor}
						names={names}
						onChange={(text) =>
							edit({ change: { text }, paneId: pane.id })
						}
						onRun={(isAll) => void runFrom(isAll)}
						onStop={stop}
						text={query.text}
					/>
				}
				storageKey='vektora.data-split'
			/>
		</div>
	);
};
