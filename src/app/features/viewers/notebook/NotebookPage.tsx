import { Alert, Button, toast, useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useRef,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type KernelFault } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { nativePath, parentOf } from '../../files/files.model.ts';
import { readAnsi } from '../../terminal/terminal.theme.ts';
import { ANSI_NAMES } from '../../themes/theme.model.ts';
import { byName } from '../languages/languages.table.ts';
import { BarTools } from '../shell/BarTools.tsx';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { useThemeCount } from '../theme-count.hook.ts';
import {
	type CellKind,
	cellLanguage,
	clearOutputs,
	insertCell,
	kindOf,
	NotebookError,
	notebookLanguage,
	outputsOf,
} from './notebook.model.ts';
import {
	currentCellsAtom,
	editNotebookAtom,
	notebooksAtom,
	notebookStepsAtom,
	stepNotebookAtom,
	trustedNotebooksAtom,
	trustNotebookAtom,
} from './notebook.store.ts';
import { NotebookCell } from './NotebookCell.tsx';
import { isNotebookTrusted, runnerOf } from './run.model.ts';
import {
	notebookRunsAtom,
	restartNotebookAtom,
	runCellsAtom,
	stopNotebookAtom,
} from './run.store.ts';
import styles from './NotebookPage.module.css';

export interface NotebookPageProps {
	paneId: string;
	/** The path of the notebook. */
	path: string;
	/** Whether it can only be read. */
	readOnly: boolean;
	/** Called when the person asks to save it, from one of its cells. */
	onSave: () => void;
}

/** The colours of a terminal, as variables: `--ansi-0` to `--ansi-15`. */
const ansiVariables = () => {
	const colors = readAnsi(document.documentElement.dataset.theme !== 'light');

	return Object.fromEntries(
		ANSI_NAMES.map((name, index) => [`--ansi-${index}`, colors[name]]),
	) as CSSProperties;
};

/** Why the last cell did not run, with the words of its program when it had some. */
const Fault = ({ fault }: { fault: KernelFault }) => {
	const texts = useAppTexts().viewers.notebook.runFaults;
	const said =
		fault.kind === 'missing'
			? texts.missing[fault.detail]
			: fault.kind === 'old'
				? texts.old(fault.detail)
				: texts[fault.kind];

	return (
		<div className={styles.alert}>
			<Alert tone='warning'>
				{said}
				{(fault.kind === 'ended' || fault.kind === 'start') &&
					fault.detail && <pre>{fault.detail}</pre>}
			</Alert>
		</div>
	);
};

/**
 * A Jupyter notebook: its cells, one under the other, to be read and written. What is
 * changed is not saved until the person says so.
 *
 * @param props - notebook page props
 *
 * @returns notebook page
 */
export const NotebookPage = ({
	paneId,
	onSave,
	path,
	readOnly,
}: NotebookPageProps) => {
	const texts = useAppTexts().viewers.notebook;
	const read = useAtomValue(notebooksAtom)[paneId];
	const steps = useAtomValue(notebookStepsAtom)[paneId];
	const current = useAtomValue(currentCellsAtom)[paneId];
	const edit = useSetAtom(editNotebookAtom);
	const step = useSetAtom(stepNotebookAtom);
	const choose = useSetAtom(currentCellsAtom);
	const run = useAtomValue(notebookRunsAtom)[paneId];
	const trusted = useAtomValue(trustedNotebooksAtom);
	const trust = useSetAtom(trustNotebookAtom);
	const runCells = useSetAtom(runCellsAtom);
	const stop = useSetAtom(stopNotebookAtom);
	const restart = useSetAtom(restartNotebookAtom);
	const dialogs = useDialogs();
	const root = useRef<HTMLDivElement>(null);

	/** The cell that was just put: the keyboard goes to it once it is there. */
	const added = useRef<string>(undefined);
	const themeCount = useThemeCount();
	const colors = useMemo(
		() => ansiVariables(),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- read again with the theme
		[themeCount],
	);

	const start = async (keys: readonly string[]) => {
		if (!read || read instanceof NotebookError) return;

		const asked = read.cells.filter(
			(cell) => keys.includes(cell.key) && kindOf(cell) === 'code',
		);
		const runners = asked.map((cell) => runnerOf(cellLanguage(read, cell)));
		const wrong = asked.find((_cell, index) => !runners[index]);

		if (wrong) {
			const name = cellLanguage(read, wrong);

			return void toast(texts.cannotRun(byName(name)?.name ?? name));
		}
		if (asked.length === 0) return;

		// what a notebook runs is asked for once: it may come from someone else
		if (!isNotebookTrusted(trusted, path, read)) {
			const runtimes = [
				...new Set(runners.flatMap((runner) => runner?.runtime ?? [])),
			];
			const programs = await Promise.all(
				runtimes.map((runtime) =>
					ipc()
						.kernels.find(runtime, parentOf(path))
						.catch(() => null),
				),
			);
			const isSure = await dialogs.confirm({
				confirmLabel: texts.trust.confirm,
				icon: 'shield',
				title: texts.trust.title,
				message: texts.trust.message(
					programs
						.flatMap((program) =>
							program ? nativePath(program) : [],
						)
						.join(', '),
				),
			});

			if (!isSure) return;

			trust(path, read);
		}

		void runCells(
			paneId,
			asked.map(({ key }) => key),
		);
	};
	const latest = useRef({ onSave, start });

	useEffect(() => {
		latest.current = { onSave, start };
	});

	// the same ones for good: a letter in a cell draws no other cell again
	const save = useCallback(() => latest.current.onSave(), []);
	const runOne = useCallback(
		(key: string) => void latest.current.start([key]),
		[],
	);
	const insert = useCallback(
		(key: string | undefined, side: 'after' | 'before', kind: CellKind) =>
			edit({
				paneId,
				edit: (notebook) => {
					const at = notebook.cells.findIndex(
						(cell) => cell.key === key,
					);
					const put = insertCell(
						notebook,
						at === -1
							? notebook.cells.length
							: at + (side === 'after' ? 1 : 0),
						kind,
					);

					added.current = put.key;

					return put.notebook;
				},
			}),
		[edit, paneId],
	);

	useEffect(() => {
		const key = added.current;

		if (!key) return;

		added.current = undefined;

		const cell = root.current?.querySelector<HTMLElement>(
			`[data-cell="${CSS.escape(key)}"]`,
		);

		cell?.focus();
		cell?.scrollIntoView({ block: 'nearest' });
	}, [read]);

	if (!read) return null;
	if (read instanceof NotebookError)
		return (
			<div className={styles.root}>
				<ViewerNote icon='alert-circle' isError>
					{texts.faults[read.fault]}
				</ViewerNote>
			</div>
		);

	const { cells } = read;
	const language = notebookLanguage(read);
	const chosen = cells.some(({ key }) => key === current)
		? current
		: cells[0]?.key;
	const hasOutputs = cells.some((cell) => outputsOf(cell).length > 0);
	const running = run?.current;
	const canRun = cells.some(
		(cell) => kindOf(cell) === 'code' && runnerOf(cellLanguage(read, cell)),
	);

	return (
		<div
			className={styles.root}
			style={
				{
					...colors,
				} as CSSProperties
			}
		>
			<BarTools>
				<div
					aria-label={texts.tools}
					className={styles.tools}
					role='toolbar'
				>
					<span className={styles.language}>
						{byName(language)?.name ?? language}
					</span>
					{!readOnly && (
						<>
							{running === undefined ? (
								<Button
									disabled={!canRun}
									icon='play'
									onClick={() =>
										void start(cells.map(({ key }) => key))
									}
									size='sm'
									variant='ghost'
								>
									{texts.runAll}
								</Button>
							) : (
								<Button
									icon='square'
									onClick={() => void stop(paneId)}
									size='sm'
									variant='ghost'
								>
									{run?.isStopping
										? texts.stopNow
										: texts.stop}
								</Button>
							)}
							<Button
								disabled={!run?.count}
								icon='refresh'
								iconOnly
								onClick={() => void restart(paneId)}
								size='sm'
								variant='ghost'
							>
								{texts.restartHint}
							</Button>
							<Button
								icon='plus'
								onClick={() => insert(chosen, 'after', 'code')}
								size='sm'
								variant='ghost'
							>
								{texts.addCode}
							</Button>
							<Button
								icon='plus'
								onClick={() =>
									insert(chosen, 'after', 'markdown')
								}
								size='sm'
								variant='ghost'
							>
								{texts.addText}
							</Button>
							<Button
								disabled={!steps?.canUndo}
								icon='undo'
								iconOnly
								onClick={() => step(paneId, 'undo')}
								size='sm'
								variant='ghost'
							>
								{texts.undo}
							</Button>
							<Button
								disabled={!steps?.canRedo}
								icon='redo'
								iconOnly
								onClick={() => step(paneId, 'redo')}
								size='sm'
								variant='ghost'
							>
								{texts.redo}
							</Button>
							<Button
								disabled={!hasOutputs}
								icon='eraser'
								iconOnly
								onClick={() =>
									edit({
										paneId,
										edit: (notebook) =>
											clearOutputs(notebook),
									})
								}
								size='sm'
								variant='ghost'
							>
								{texts.clearAll}
							</Button>
						</>
					)}
				</div>
			</BarTools>
			{run?.fault && <Fault fault={run.fault} />}
			<div
				className={styles.scroller}
				data-notebook
				onPointerDown={(event) => {
					const cell = (event.target as Element).closest<HTMLElement>(
						'[data-cell]',
					);

					if (cell?.dataset.cell) choose(paneId, cell.dataset.cell);
				}}
				ref={root}
			>
				{cells.length === 0 && (
					<ViewerNote icon='notebook-pen'>{texts.empty}</ViewerNote>
				)}
				{cells.map((cell, index) => (
					<NotebookCell
						cell={cell}
						isCurrent={cell.key === chosen}
						key={cell.key}
						language={cellLanguage(read, cell)}
						number={index + 1}
						live={cell.key === running ? run?.outputs : undefined}
						onInsert={insert}
						onRun={runOne}
						onSave={save}
						paneId={paneId}
						path={path}
						readOnly={readOnly}
						state={
							cell.key === running
								? 'running'
								: run?.queue.includes(cell.key)
									? 'waiting'
									: undefined
						}
						wasCut={run?.cut === cell.key}
					/>
				))}
			</div>
		</div>
	);
};
