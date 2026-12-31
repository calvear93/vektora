import {
	Button,
	HoverCard,
	Icon,
	type IconName,
	toast,
	Tooltip,
	VirtualList,
	type VirtualListHandle,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	type KeyboardEvent,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { useFileDrag } from '../drop/file-drag.hook.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { Timeline } from '../history/Timeline.tsx';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import {
	keepToolPlacesAtom,
	useToolOrder,
	useToolPlaces,
} from '../tool-order/tool-order.hook.ts';
import { takeTool } from '../tool-order/tool-places.model.ts';
import { viewOf } from '../viewers/language.model.ts';
import {
	activePaneAtom,
	closeDocumentAtom,
	openDocumentAtom,
	openPathsAtom,
	openTerminalAtom,
} from '../workspace/workspace.store.ts';
import { branchesOf, readExplorer } from './explorer-look.model.ts';
import { useFileActions } from './file-menu.hook.ts';
import { FileCard } from './FileCard.tsx';
import { useFilesFollow } from './files-follow.hook.ts';
import { holds } from './files-place.model.ts';
import { FILES_TOOLS, type FilesToolId } from './files-tools.model.ts';
import {
	fileManager,
	flattenTree,
	nameOf,
	nativePath,
	parentOf,
	tidyPath,
	treeMove,
} from './files.model.ts';
import {
	collapseAllAtom,
	expandedAtom,
	filesPlaceAtom,
	type FilesView,
	filesViewAtom,
	focusedPathAtom,
	fromRepositoryAtom,
	goToDirAtom,
	isExpandingAtom,
	nestTurnedAtom,
	openedFromTreeAtom,
	pinnedRootAtom,
	refreshFilesAtom,
	revealFileAtom,
	showsHiddenAtom,
	stepDirAtom,
	stopExpandingAtom,
	toggleFolderAtom,
	toggleNestAtom,
	treeTakesFocusAtom,
} from './files.store.ts';
import { FilesToolsDialog } from './FilesToolsField.tsx';
import { excludedBy, holderOf, USUAL_PATTERNS } from './nesting.model.ts';
import { PathBar } from './PathBar.tsx';
import { RowArrow, RowGuides, RowMark } from './RowLook.tsx';
import island from '../tool-order/tools.module.css';
import styles from './FilesPanel.module.css';

/** How far each tree was scrolled, by the folder it starts at. */
const scrolled = new Map<string, number>();

/** For how long a tree that is being gone through is left where it is. */
const LEFT_ALONE = 800;

/** How much of the bar is for the name of the folder, at least. */
const TITLE_SHARE = 0.28;

/** What parts a tool from the next, in pixels. */
const TOOL_GAP = 4;

/** What is done with the folder on show. */
interface FilesTool {
	id: FilesToolId;
	icon: IconName;
	label: string;
	isOn?: boolean;
	onSelect: () => void;
}

/** The plain icon of a file, for who does not want them in colour. */
const iconOf = (path: string): IconName => {
	const view = viewOf(path);

	if (view === 'markdown' || view === 'pdf') return 'document';
	if (view === 'image') return 'eye';

	return 'file';
};

interface TreeProps {
	/** Whether the bar it is in is open. */
	isShown: boolean;
	view: FilesView;
}

/**
 * The files under a folder, as a tree. One click looks at a file, two keep it open;
 * the arrows move through it, Enter opens, F2 renames, Delete sends to the bin.
 *
 * @param props - tree props
 *
 * @returns tree of files
 */
const FileTree = ({ isShown, view }: TreeProps) => {
	const texts = useAppTexts().files;
	const expanded = useAtomValue(expandedAtom);
	const showsHidden = useAtomValue(showsHiddenAtom);
	const [focused, setFocused] = useAtom(focusedPathAtom);
	const shown = useAtomValue(activePaneAtom)?.document?.path;
	const toggleFolder = useSetAtom(toggleFolderAtom);
	const keepTree = useSetAtom(openedFromTreeAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const closeDocument = useSetAtom(closeDocumentAtom);
	const openPaths = useAtomValue(openPathsAtom);
	const look = readExplorer(
		useAtomValue(configOf('window'))?.window.explorer,
	);
	const actions = useFileActions(view.root);
	const tree = useRef<VirtualListHandle>(null);
	// going back to a tree, it is where it was left
	const [scrollStart] = useState(() => scrolled.get(view.root));
	const touched = useRef(-Infinity);
	const revealFile = useSetAtom(revealFileAtom);
	const nestTurned = useAtomValue(nestTurnedAtom);
	const toggleNest = useSetAtom(toggleNestAtom);
	const nestingMode =
		useAtomValue(configOf('editor'))?.editor.nesting ?? 'vscode';
	const { project } = view;
	// as the project says, or always with the usual patterns; never when it is off
	const isNesting =
		nestingMode === 'on' ||
		(nestingMode === 'vscode' && project?.nesting === true);
	const startsOpen = project?.nestingExpand === true;
	const hasOwnPatterns =
		project !== undefined &&
		project !== null &&
		Object.keys(project.nestingPatterns).length > 0;
	const nesting = {
		isExcluded: project
			? excludedBy(project.exclude, project.folder)
			: undefined,
		patterns: isNesting
			? hasOwnPatterns
				? project.nestingPatterns
				: USUAL_PATTERNS
			: undefined,
		isOpen: (path: string) => startsOpen !== nestTurned.has(path),
	};
	const rows = flattenTree(
		view.root,
		view.children,
		expanded,
		showsHidden,
		nesting,
	);
	// the row a Tab comes to: the one that had the keyboard, or the first
	const tabStop = Math.max(
		0,
		rows.findIndex(({ entry }) => entry.path === focused),
	);
	// the file that is brought into view, until its row is there
	const sought = useRef<string | null>(null);
	const see = useEffectEvent(() => {
		const at = rows.findIndex(({ entry }) => entry.path === sought.current);

		if (at === -1) {
			// it may be under another file, which opens: its row is there next
			const holder = sought.current
				? holderOf(view.children, sought.current, nesting.patterns)
				: undefined;

			if (
				holder &&
				!nesting.isOpen(holder) &&
				rows.some(({ entry }) => entry.path === holder)
			)
				toggleNest(holder);

			return;
		}

		sought.current = null;
		tree.current?.reveal(at);
	});

	// its folders open after they are read, and a long tree takes a while
	useEffect(() => see(), [rows]);

	// the file on show is seen in the tree: its folders open, and it comes into view
	// when it is out of it. Not while the person goes through the tree
	useEffect(() => {
		if (!shown || !isShown) return;
		if (performance.now() - touched.current < LEFT_ALONE) return;

		void (async () => {
			if (!(await revealFile(shown))) return;

			sought.current = tidyPath(shown);
			requestAnimationFrame(() => see());
		})();
	}, [isShown, revealFile, shown, view.root]);

	const [takesFocus, setTakesFocus] = useAtom(treeTakesFocusAtom);
	const enter = useEffectEvent(() => {
		if (!takesFocus) return;

		setTakesFocus(false);
		tree.current?.focus(tabStop);
	});

	// gone to with the keyboard, the keyboard goes on in it
	useEffect(() => enter(), []);

	const touch = () => {
		touched.current = performance.now();
		sought.current = null;
	};
	const drag = useFileDrag(
		(path) => void toggleFolder({ isOpen: true, path }),
	);
	const focusRow = (path: string) => {
		setFocused(path);
		tree.current?.focus(rows.findIndex(({ entry }) => entry.path === path));
	};
	const activate = (entry: FileEntry, isPreview: boolean) => {
		if (entry.kind === 'dir') void toggleFolder({ path: entry.path });
		else {
			keepTree({ path: entry.path, root: view.root });
			openDocument({ from: view.root, isPreview, path: entry.path });
		}
	};
	const onKeyDown = (event: KeyboardEvent, entry: FileEntry) => {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			activate(entry, event.key === ' ');
		} else if (event.key === 'F2') void actions.rename(entry);
		else if (event.key === 'Delete') void actions.trash(entry);
		else {
			const move = treeMove(rows, entry.path, event.key);

			if (move.type === 'none') return;

			event.preventDefault();
			if (move.type === 'focus') focusRow(move.path);
			// the files under a file are there already: nothing is read for them
			else if (entry.kind === 'file') toggleNest(move.path);
			else
				void toggleFolder({
					isOpen: move.type === 'expand',
					path: move.path,
				});
		}
	};

	// a key in the tree puts the card of a row away, as it does a hint: going through
	// the rows with the arrows, nothing covers them until the pointer moves again
	const [isKeyed, setKeyed] = useState(false);

	useEffect(() => {
		const key = ({ target }: Event) => {
			if (target instanceof Element && target.closest('[role="tree"]'))
				setKeyed(true);
		};
		const move = () => setKeyed(false);

		document.addEventListener('keydown', key, true);
		document.addEventListener('pointermove', move, true);

		return () => {
			document.removeEventListener('keydown', key, true);
			document.removeEventListener('pointermove', move, true);
		};
	}, []);

	const branches =
		look.guides === 'branches'
			? branchesOf(rows.map(({ depth }) => depth))
			: undefined;

	if (rows.length === 0) return <p className={styles.note}>{texts.empty}</p>;

	return (
		<VirtualList
			aria-label={texts.treeOf(nameOf(view.root))}
			as='div'
			className={styles.tree}
			data-root={view.root}
			data-slow-hint=''
			handle={tree}
			itemKey={({ entry }) => entry.path}
			items={rows}
			onContextMenu={(event) => {
				// a row has its own menu: this one is of the empty part
				if (event.target === event.currentTarget)
					showMenu(event, actions.menu(), {
						label: nameOf(view.root),
					});
			}}
			onKeyDownCapture={touch}
			onPointerDown={touch}
			onScroll={({ currentTarget }) =>
				scrolled.set(view.root, currentTarget.scrollTop)
			}
			onWheel={touch}
			// a Tab finds it wherever the tree is scrolled
			pinned={[tabStop]}
			renderRow={(
				{ depth, entry, isExpanded, nested, position, siblings },
				row,
			) => {
				const mark = view.marks.get(entry.path.toLowerCase());
				const isFolder = entry.kind === 'dir';
				const isOpen = openPaths.has(entry.path.toLowerCase());

				return (
					// said of a row for who cannot see its colour
					// eslint-disable-next-line jsx-a11y/role-supports-aria-props
					<div
						{...row}
						aria-description={mark && texts.marks[mark]}
						aria-expanded={
							entry.kind === 'dir' || nested
								? isExpanded
								: undefined
						}
						aria-label={entry.name}
						aria-level={depth + 1}
						aria-posinset={position}
						aria-selected={
							entry.path === (shown && tidyPath(shown))
						}
						aria-setsize={siblings}
						className={styles.row}
						data-hidden={entry.hidden || undefined}
						data-kind={entry.kind}
						data-mark={mark}
						data-open={isOpen || undefined}
						data-path={entry.path}
						onAuxClick={(event) => {
							// the middle button closes it, as it does a tab
							if (event.button === 1 && isOpen)
								closeDocument(entry.path);
						}}
						onClick={() => {
							setFocused(entry.path);
							activate(entry, true);
						}}
						onContextMenu={(event) => {
							setFocused(entry.path);
							showMenu(
								event,
								actions.menu(
									entry,
									mark !== undefined && mark !== 'untracked',
								),
								{ label: entry.name },
							);
						}}
						onDoubleClick={() => {
							if (entry.kind === 'file') activate(entry, false);
						}}
						onFocus={() => setFocused(entry.path)}
						onKeyDown={(event) => onKeyDown(event, entry)}
						onPointerDown={(event) => drag(event, entry)}
						role='treeitem'
						style={{ '--depth': depth } as CSSProperties}
						tabIndex={row['data-row'] === tabStop ? 0 : -1}
					>
						<RowGuides
							depth={depth}
							lines={branches?.[row['data-row']]}
						/>
						{isFolder ? (
							<RowArrow
								arrows={look.arrows}
								isOpen={isExpanded}
							/>
						) : nested ? (
							// the files under it: shown and put away from its arrow, the
							// row itself opens the file
							<span
								aria-hidden
								className={styles.nest}
								data-nest=''
								onClick={(event) => {
									event.stopPropagation();
									setFocused(entry.path);
									toggleNest(entry.path);
								}}
								onDoubleClick={(event) =>
									event.stopPropagation()
								}
							>
								<RowArrow
									// with none, this is still what opens it
									arrows={
										look.arrows === 'none'
											? 'chevron'
											: look.arrows
									}
									isOpen={isExpanded}
								/>
							</span>
						) : (
							look.arrows !== 'none' && (
								<span className={styles.twist} />
							)
						)}
						<FileIcon
							className={styles.icon}
							fallback={iconOf(entry.path)}
							isFolder={isFolder}
							isOpen={isExpanded}
							isOptional
							path={entry.path}
						/>
						<HoverCard
							className={styles.nameHover}
							// gone as soon as the pointer is on another row
							closeDelay={0}
							// what is known of it, once the pointer rests on its name
							content={
								<FileCard
									entry={entry}
									mark={mark}
									root={view.root}
								/>
							}
							disabled={isKeyed}
							openDelay={650}
							// it opens over the rows under it: the pointer goes on to them
							passive
							side='right'
						>
							<span className={styles.name}>{entry.name}</span>
						</HoverCard>
						{mark && (
							<RowMark
								isFolder={isFolder}
								mark={mark}
								status={look.status}
							/>
						)}
						{isOpen && (
							<button
								aria-label={texts.closeOf(entry.name)}
								className={styles.close}
								onClick={(event) => {
									event.stopPropagation();
									closeDocument(entry.path);
								}}
								onDoubleClick={(event) =>
									event.stopPropagation()
								}
								// the keys of the tree move by rows: its menu closes it too
								tabIndex={-1}
								title={texts.close}
								type='button'
							>
								<Icon name='close' size='xs' />
							</button>
						)}
					</div>
				);
			}}
			role='tree'
			scrollStart={scrollStart}
			tabIndex={-1}
		/>
	);
};

/**
 * The files of the tab on show: the folder its terminal or its agent is in, or the one
 * of its file. It follows the tab, unless it is told to stay, and says where it is.
 *
 * @returns files panel
 */
export const FilesPanel = () => {
	const texts = useAppTexts().files;
	const { dir, isKept } = useAtomValue(filesPlaceAtom);
	const view = useAtomValue(filesViewAtom);
	const [pinned, setPinned] = useAtom(pinnedRootAtom);
	const [showsHidden, setShowsHidden] = useAtom(showsHiddenAtom);
	const [fromRepository, setFromRepository] = useAtom(fromRepositoryAtom);
	const refresh = useSetAtom(refreshFilesAtom);
	const root = view?.root ?? (dir ? tidyPath(dir) : '');
	const actions = useFileActions(root);
	const isShown = useFilesFollow();
	const expanded = useAtomValue(expandedAtom);
	const isExpanding = useAtomValue(isExpandingAtom);
	const stopExpanding = useSetAtom(stopExpandingAtom);
	const collapseAll = useSetAtom(collapseAllAtom);
	const openTerminal = useSetAtom(openTerminalAtom);
	const goToDir = useSetAtom(goToDirAtom);
	const step = useSetAtom(stepDirAtom);
	const takeFocus = useSetAtom(treeTakesFocusAtom);
	const head = useRef<HTMLElement>(null);
	const [room, setRoom] = useState(4);
	const placeTexts = useAppTexts().toolPlaces;
	const keepPlaces = useSetAtom(keepToolPlacesAtom);
	const [isCustomizing, setCustomizing] = useState(false);
	const look = useAtomValue(configOf('window'))?.window;
	const explorer = readExplorer(look?.explorer);
	const hasView = view !== null;

	const native = nativePath(root);
	const copyPath = async () => {
		try {
			await navigator.clipboard.writeText(native);
			toast(texts.copied, { tone: 'success' });
		} catch {
			// the clipboard is not the app's to have: nothing was copied
		}
	};
	const hasOpen = [...expanded].some(
		(path) => path !== root && holds(root, path),
	);
	const tools: FilesTool[] = view
		? [
				{
					id: 'new-file',
					icon: MENU_ICONS.newFile,
					label: texts.newFile,
					onSelect: () => void actions.create(root, false),
				},
				{
					id: 'new-folder',
					icon: MENU_ICONS.newFolder,
					label: texts.newFolder,
					onSelect: () => void actions.create(root, true),
				},
				isExpanding
					? {
							id: 'expand',
							icon: MENU_ICONS.stop,
							label: texts.stopExpanding,
							onSelect: () => stopExpanding(),
						}
					: hasOpen
						? {
								id: 'expand',
								icon: MENU_ICONS.collapseAll,
								label: texts.collapseAll,
								onSelect: () => collapseAll(root),
							}
						: {
								id: 'expand',
								icon: MENU_ICONS.expandAll,
								label: texts.expandAll,
								onSelect: () => void actions.expandUnder(root),
							},
				{
					id: 'open-in',
					icon: MENU_ICONS.reveal,
					label: texts.openIn[fileManager()],
					onSelect: () => void ipc().files.reveal(root),
				},
				{
					id: 'refresh',
					icon: MENU_ICONS.refresh,
					label: texts.refresh,
					onSelect: () => void refresh(),
				},
				{
					id: 'terminal',
					icon: MENU_ICONS.terminal,
					label: texts.terminalHere,
					onSelect: () => openTerminal(undefined, native),
				},
				{
					id: 'pin',
					icon: MENU_ICONS.pin,
					isOn: pinned !== null,
					label: texts.pin,
					onSelect: () => setPinned(pinned === null ? root : null),
				},
				{
					id: 'copy-path',
					icon: MENU_ICONS.copy,
					label: texts.copyPath,
					onSelect: () => void copyPath(),
				},
				{
					id: 'hidden',
					icon: MENU_ICONS.hidden,
					isOn: showsHidden,
					label: texts.showHidden,
					onSelect: () => setShowsHidden(!showsHidden),
				},
				{
					id: 'repository',
					icon: MENU_ICONS.placeRepository,
					isOn: fromRepository,
					label: texts.atRepository,
					onSelect: () => setFromRepository(!fromRepository),
				},
			]
		: [];
	const placed = useToolPlaces(FILES_TOOLS);
	// in the order the person left them: dragged, the ones they use most come first
	const { handle, ordered } = useToolOrder(
		'files',
		placed.bar,
		'x',
		(id) => void keepPlaces('files', takeTool(placed, id, 'menu', 0)),
	);
	const toolsOf = (ids: readonly string[]) =>
		ids.flatMap((id) => tools.find((tool) => tool.id === id) ?? []);
	const atHand = toolsOf(ordered);
	const shownTools = atHand.slice(0, room);
	const entryOf = ({ id, icon, isOn, label, onSelect }: FilesTool) => ({
		id,
		icon,
		label,
		onSelect,
		...(isOn !== undefined && { checked: isOn }),
	});
	const separator = { type: 'separator' } as const;
	// the ones that do not fit go to the menu, from the last one
	const left = atHand.slice(room).map(entryOf);
	const away = toolsOf(placed.menu).map(entryOf);
	const options: MenuItem[] = [
		...left,
		...(left.length > 0 && away.length > 0 ? [separator] : []),
		...away,
		...(left.length + away.length > 0 ? [separator] : []),
		{
			id: 'customize',
			icon: MENU_ICONS.options,
			label: placeTexts.customize,
			onSelect: () => setCustomizing(true),
		},
	];

	useLayoutEffect(() => {
		const element = head.current;

		if (!element) return;

		const fit = () => {
			const button = element.querySelector('button');

			if (!button) return;

			const free =
				element.clientWidth * (1 - TITLE_SHARE) - 16 - TOOL_GAP;

			// one place is the one of the menu
			setRoom(
				Math.max(
					0,
					Math.floor(free / (button.offsetWidth + TOOL_GAP)) - 1,
				),
			);
		};
		const watching = new ResizeObserver(fit);

		fit();
		watching.observe(element);

		return () => watching.disconnect();
	}, [hasView]);

	const onKeyDown = (event: KeyboardEvent) => {
		if (!event.altKey || event.ctrlKey || event.metaKey) return;
		// with Shift it is a button of the panel that moves
		if (event.shiftKey) return;

		const isInTree =
			event.target instanceof Element &&
			event.target.closest('[role="tree"]') !== null;

		if (event.key.startsWith('Arrow') && isInTree) takeFocus(true);
		if (event.key === 'ArrowLeft') step(-1);
		else if (event.key === 'ArrowRight') step(1);
		else if (event.key === 'ArrowUp') {
			if (parentOf(root) !== root) goToDir(parentOf(root));
		} else return;

		event.preventDefault();
		event.stopPropagation();
	};

	return (
		// the keys and the buttons of a mouse that go through folders
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
		<section
			aria-label={texts.title}
			className={styles.panel}
			// what is changed in its window is seen here at once
			data-editing={isCustomizing || undefined}
			data-guides={explorer.guides}
			data-rows={explorer.rows}
			data-selection={explorer.selection}
			data-tint={explorer.tint || undefined}
			data-tools={look?.filesTools === 'always' ? undefined : 'hover'}
			onKeyDownCapture={onKeyDown}
			onMouseUp={({ button }) => {
				if (button === 3) step(-1);
				if (button === 4) step(1);
			}}
		>
			<header className={styles.head} ref={head}>
				<h2 className={styles.title}>
					{root ? nameOf(root) : texts.title}
				</h2>
				<div
					aria-label={texts.tools}
					className={island.tools}
					data-tool-bar=''
					role='toolbar'
				>
					{shownTools.map(({ id, icon, isOn, label, onSelect }) => (
						<Tooltip content={label} describes={false} key={id}>
							<Button
								aria-pressed={isOn}
								className={island.tool}
								icon={icon}
								iconOnly
								onClick={onSelect}
								size='sm'
								variant='ghost'
								{...handle(id)}
							>
								{label}
							</Button>
						</Tooltip>
					))}
				</div>
				{view && (
					<Tooltip content={texts.options} describes={false}>
						<Button
							className={island.tool}
							data-tool-menu=''
							icon='more'
							iconOnly
							onClick={({ currentTarget }) =>
								showMenu(currentTarget, options, {
									label: texts.options,
								})
							}
							size='sm'
							variant='ghost'
						>
							{texts.options}
						</Button>
					</Tooltip>
				)}
			</header>
			<FilesToolsDialog
				onOpenChange={setCustomizing}
				open={isCustomizing}
			/>
			{root && <PathBar path={root} />}
			{pinned !== null && (
				<p className={styles.pinned}>
					<Icon name='pin' size='xs' />
					<span>{texts.pinnedAt(nameOf(pinned))}</span>
					<Button
						onClick={() => setPinned(null)}
						size='sm'
						variant='ghost'
					>
						{texts.follow}
					</Button>
				</p>
			)}
			{dir && isKept && <p className={styles.note}>{texts.kept}</p>}
			{!dir && <p className={styles.note}>{texts.noFolder}</p>}
			{dir && !view && (
				<p className={styles.note} role='status'>
					{texts.reading}
				</p>
			)}
			{view?.error && <p className={styles.note}>{view.error}</p>}
			{view && !view.error && (
				<FileTree isShown={isShown} key={view.root} view={view} />
			)}
			<Timeline />
		</section>
	);
};
