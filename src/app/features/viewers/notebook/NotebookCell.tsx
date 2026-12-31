import {
	Button,
	DropdownMenu,
	DropdownMenuSeparator,
	DropdownMenuSub,
} from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { type KeyboardEvent, memo, useRef, useState } from 'react';
import { openLink } from '../../browser/browser.store.ts';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { runnerOf } from './run.model.ts';
import { type JsonObject } from './notebook.json.ts';
import { stopNotebookAtom } from './run.store.ts';
import { parentOf } from '../../files/files.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { MenuEntry } from '../../menus/menu.model.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { CodeViewer, editorOf } from '../code/CodeViewer.tsx';
import { useFormatDocument } from '../format/format.hook.ts';
import { canFormat } from '../format/format.model.ts';
import { useMarkdownLabels } from '../markdown/markdown-labels.hook.ts';
import { MarkdownView } from '../markdown/MarkdownView.tsx';
import { CellOutput } from './CellOutput.tsx';
import { useNear } from './near.hook.ts';
import {
	type Cell,
	type CellKind,
	cellPath,
	clearOutputs,
	countOf,
	kindOf,
	markdownOf,
	moveCell,
	outputsOf,
	removeCell,
	setKind,
	setSource,
	sourceOf,
	splitCell,
} from './notebook.model.ts';
import {
	currentCellsAtom,
	editNotebookAtom,
	type NotebookEdit,
	stepNotebookAtom,
} from './notebook.store.ts';
import styles from './NotebookPage.module.css';

const KINDS: readonly CellKind[] = ['code', 'markdown', 'raw'];

/** The icon of each kind of cell, in its menu. */
const KIND_ICONS = {
	code: MENU_ICONS.cellCode,
	markdown: MENU_ICONS.cellText,
	raw: MENU_ICONS.cellRaw,
} as const;

export interface NotebookCellProps {
	paneId: string;
	cell: Cell;
	/** Whether it is the chosen one. */
	isCurrent: boolean;
	/** What it is written in. */
	language: string;
	/** Its place, from 1. */
	number: number;
	/** The path of the notebook. */
	path: string;
	readOnly: boolean;
	/** What it has given so far, while it runs. */
	live?: readonly JsonObject[];
	/** Whether it runs, or waits for its turn. */
	state?: 'running' | 'waiting';
	/** Whether it gave more than what is kept. */
	wasCut?: boolean;
	/** Puts a cell of code, or of text, before it or after it. */
	onInsert: (key: string, side: 'after' | 'before', kind: CellKind) => void;
	/** Runs it, once the notebook is trusted. */
	onRun: (key: string) => void;
	/** Called when the person asks to save the notebook. */
	onSave: () => void;
}

/** The cell beside another one on the page, as an element. */
const besideOf = (element: Element, by: number) => {
	const all = [
		...(element
			.closest('[data-notebook]')
			?.querySelectorAll<HTMLElement>('[data-cell]') ?? []),
	];

	return all[all.indexOf(element as HTMLElement) + by];
};

const NotebookCellView = ({
	paneId,
	cell,
	isCurrent,
	language,
	live,
	number,
	onInsert,
	onRun,
	onSave,
	path,
	readOnly,
	state,
	wasCut = false,
}: NotebookCellProps) => {
	const texts = useAppTexts().viewers;
	const markdownLabels = useMarkdownLabels();
	const change = useSetAtom(editNotebookAtom);
	const step = useSetAtom(stepNotebookAtom);
	const choose = useSetAtom(currentCellsAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const stop = useSetAtom(stopNotebookAtom);
	const format = useFormatDocument();
	const root = useRef<HTMLElement>(null);
	const isNear = useNear(root);
	/** The line the keyboard goes to: the text of the cell was asked for. */
	const [line, setLine] = useState<number>();
	/** Whether the text of a cell of Markdown is written, and not read as a page. */
	const [isWriting, setWriting] = useState(false);
	const { key } = cell;
	const kind = kindOf(cell);
	const source = sourceOf(cell);
	const count = countOf(cell);
	const outputs = live ?? outputsOf(cell);
	const textPath = cellPath(path, key, language);
	const isPage = kind === 'markdown' && !isWriting && source.trim() !== '';
	const label = texts.notebook.cellOf(number, texts.notebook.kinds[kind]);

	const edit = (
		how: NotebookEdit['edit'],
		more?: Pick<NotebookEdit, 'burst'>,
	) => {
		if (!readOnly) change({ paneId, edit: how, ...more });
	};

	const editor = () =>
		editorOf(root.current?.querySelector('[data-code-viewer]') ?? null);

	/** Puts the keyboard in the text of the cell. */
	const write = () => {
		const view = editor();

		setWriting(true);
		if (view) view.focus();
		else setLine(1);
	};

	const goTo = (by: number) => {
		if (!root.current) return;

		const beside = besideOf(root.current, by);

		beside?.focus();
		beside?.scrollIntoView({ block: 'nearest' });
	};

	/** What a cell that is done does: its code is run, and its page is read again. */
	const finish = (isLeft: boolean, isRun = false) => {
		setWriting(false);
		if (kind === 'code' && isRun && !state) onRun(key);
		if (isLeft && root.current && !besideOf(root.current, 1))
			onInsert(key, 'after', 'code');
		else if (isLeft) goTo(1);
		else root.current?.focus();
	};

	const split = () => {
		const at = editor()?.state.selection.main.head ?? 0;

		edit((notebook) => splitCell(notebook, key, at).notebook);
	};

	const remove = () => {
		if (root.current)
			(besideOf(root.current, 1) ?? besideOf(root.current, -1))?.focus();
		edit((notebook) => removeCell(notebook, key));
	};

	/** The keys of a cell whose text is not being written. */
	const KEYS: Readonly<Record<string, () => void>> = {
		Delete: remove,
		Enter: write,
		a: () => onInsert(key, 'before', 'code'),
		ArrowDown: () => goTo(1),
		ArrowUp: () => goTo(-1),
		b: () => onInsert(key, 'after', 'code'),
		m: () => edit((notebook) => setKind(notebook, key, 'markdown')),
		y: () => edit((notebook) => setKind(notebook, key, 'code')),
	};

	const handleKey = (event: KeyboardEvent<HTMLElement>) => {
		if (event.defaultPrevented) return;

		if (event.target !== root.current) {
			// the editor did not take it: nothing of its own is open
			if (event.key === 'Escape') {
				event.preventDefault();
				finish(false);
			}

			return;
		}

		const isControl = event.ctrlKey || event.metaKey;
		const letter = event.key.toLowerCase();
		const act =
			isControl && !event.altKey
				? letter === 'z' || letter === 'y'
					? () =>
							step(
								paneId,
								letter === 'y' || event.shiftKey
									? 'redo'
									: 'undo',
							)
					: undefined
				: event.altKey || event.shiftKey
					? undefined
					: KEYS[event.key];

		if (!act) return;

		event.preventDefault();
		act();
	};

	return (
		// a cell is gone through with the keyboard, and holds what is written in it
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- it has the keys of a cell
		<article
			aria-current={isCurrent || undefined}
			aria-label={label}
			className={styles.cell}
			data-cell={key}
			data-kind={kind}
			data-state={state}
			onFocusCapture={() => choose(paneId, key)}
			onKeyDown={handleKey}
			// before the editor, which breaks a line with them
			onKeyDownCapture={(event) => {
				if (
					event.key !== 'Enter' ||
					event.altKey ||
					!(event.ctrlKey || event.metaKey || event.shiftKey) ||
					(event.target as Element).closest('button')
				)
					return;

				event.preventDefault();
				event.stopPropagation();
				finish(event.shiftKey, !readOnly);
			}}
			ref={root}
			// the cells are gone through with the arrows
			// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the same
			tabIndex={isCurrent ? 0 : -1}
		>
			<div className={styles.gutter}>
				{kind === 'code' && (
					<span
						className={styles.count}
						title={
							state === 'waiting'
								? texts.notebook.waiting
								: undefined
						}
					>
						{`[${state ? '*' : (count ?? ' ')}]`}
					</span>
				)}
				{kind === 'code' && !readOnly && runnerOf(language) && (
					<span className={styles.run}>
						<Button
							icon={state === 'running' ? 'square' : 'play'}
							iconOnly
							onClick={() =>
								state === 'running'
									? void stop(paneId)
									: onRun(key)
							}
							size='sm'
							variant='ghost'
						>
							{state === 'running'
								? texts.notebook.stop
								: texts.notebook.runOf(number)}
						</Button>
					</span>
				)}
			</div>
			<div className={styles.content}>
				{isPage ? (
					// a press on a link is of the page
					<div
						className={styles.page}
						onDoubleClick={readOnly ? undefined : write}
					>
						<MarkdownView
							basePath={parentOf(path)}
							isPiece
							labels={markdownLabels(label)}
							loadImage={(image) => ipc().files.readImage(image)}
							onOpenExternal={openLink}
							onOpenFile={(next) => openDocument({ path: next })}
							text={markdownOf(cell)}
						/>
					</div>
				) : (
					<div className={styles.source}>
						{isNear ? (
							<CodeViewer
								labels={{ editor: label }}
								line={line}
								onChange={(text) => {
									// a text that starts is not a page yet
									setWriting(true);
									edit(
										(notebook) =>
											setSource(notebook, key, text),
										{ burst: `text:${key}` },
									);
								}}
								onLineShown={() => setLine(undefined)}
								onSave={onSave}
								path={textPath}
								readOnly={readOnly}
								text={source}
								wrap={kind !== 'code'}
							/>
						) : (
							<pre>{source || ' '}</pre>
						)}
					</div>
				)}
				{kind === 'code' && outputs.length > 0 && (
					<div
						aria-label={texts.notebook.outputOf(number)}
						className={styles.outputs}
						role='group'
					>
						{outputs.map((output, index) => (
							<CellOutput
								basePath={parentOf(path)}

								key={index}
								output={output}
							/>
						))}
					</div>
				)}
				{wasCut && (
					<p className={styles.note}>{texts.notebook.wasCut}</p>
				)}
			</div>
			{!readOnly && (
				<div className={styles.actions}>
					{kind === 'markdown' && (
						<Button
							icon={isPage ? 'edit' : 'check'}
							iconOnly
							onClick={() => (isPage ? write() : finish(false))}
							size='sm'
							variant='ghost'
						>
							{isPage ? texts.edit : texts.notebook.read}
						</Button>
					)}
					<Button
						disabled={number === 1}
						icon='arrow-up'
						iconOnly
						onClick={() =>
							edit((notebook) => moveCell(notebook, key, -1))
						}
						size='sm'
						variant='ghost'
					>
						{texts.notebook.moveUp}
					</Button>
					<Button
						icon='arrow-down'
						iconOnly
						onClick={() =>
							edit((notebook) => moveCell(notebook, key, 1))
						}
						size='sm'
						variant='ghost'
					>
						{texts.notebook.moveDown}
					</Button>
					<DropdownMenu
						align='end'
						icon='more'
						label={texts.notebook.actionsOf(number)}
					>
						<DropdownMenuSub
							icon={KIND_ICONS[kind]}
							label={texts.notebook.kind}
						>
							{KINDS.map((other) => (
								<MenuEntry
									aria-current={other === kind || undefined}
									icon={KIND_ICONS[other]}
									key={other}
									onSelect={() =>
										edit((notebook) =>
											setKind(notebook, key, other),
										)
									}
								>
									{texts.notebook.kinds[other]}
								</MenuEntry>
							))}
						</DropdownMenuSub>
						<MenuEntry
							disabled={isPage}
							icon={MENU_ICONS.splitText}
							onSelect={split}
						>
							{texts.notebook.split}
						</MenuEntry>
						<MenuEntry
							disabled={!canFormat(textPath)}
							icon={MENU_ICONS.format}
							onSelect={() => {
								choose(paneId, key);
								void format?.();
							}}
						>
							{texts.format}
						</MenuEntry>
						<MenuEntry
							disabled={outputs.length === 0}
							icon={MENU_ICONS.clear}
							onSelect={() =>
								edit((notebook) => clearOutputs(notebook, key))
							}
						>
							{texts.notebook.clear}
						</MenuEntry>
						<DropdownMenuSeparator />
						<MenuEntry
							icon={MENU_ICONS.remove}
							onSelect={remove}
							tone='danger'
						>
							{texts.notebook.remove}
						</MenuEntry>
					</DropdownMenu>
				</div>
			)}
		</article>
	);
};

/**
 * A cell of a notebook: its code in an editor, or its text as a page, and what running
 * it gave. Its keys are the ones of Jupyter: Enter writes in it, Escape leaves it, the
 * arrows go to another one. Drawn again only when it changes: a letter in one cell does
 * not touch the others.
 */
export const NotebookCell = memo(NotebookCellView);
