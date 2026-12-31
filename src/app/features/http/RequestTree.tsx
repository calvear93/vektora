import { Icon, Input, VirtualList } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useMemo,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { codeAskAtom, commonAskAtom } from '../api/asks.store.ts';
import {
	apiFilesAtom,
	loadApiFileAtom,
} from '../api/client/api-files.store.ts';
import { activeTab } from '../api/client/api-tabs.model.ts';
import { methodLabel } from '../api/client/method.model.ts';
import { useRequestActions } from '../api/client/request-actions.hook.ts';
import {
	insertRequest,
	moveRequest,
	placesInserted,
	placesMoved,
	placesRemoved,
} from '../api/client/request-move.model.ts';
import { EXPORTS, useExport } from '../api/export/export.hook.ts';
import { type Ghost, liftGhost } from '../drag/drag-ghost.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { fileManager, joinPath } from '../files/files.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { removeRequest, requestText } from '../viewers/http/http-edit.model.ts';
import {
	activePaneAtom,
	openRequestsAtom,
	openRunAtom,
} from '../workspace/workspace.store.ts';
import { useCollectionActions } from './collection-actions.hook.ts';
import { httpRootAtom, type ListedFile, listedIn } from './http-files.store.ts';
import { type RequestRow, requestRows } from './request-tree.model.ts';
import styles from './HttpPanel.module.css';

export interface RequestTreeProps {
	/** The files, as they were read. */
	files: readonly ListedFile[];
	/** What is said when there are none. */
	none: string;
	/** What goes beside the search. */
	tools?: ReactNode;
}

/** Where a request that is dragged would go: before a row, or after the last of a file. */
interface Drop {
	/** The row the line is drawn on, and at which of its edges. */
	id: string;
	before: number;
	isAfter: boolean;
	path: string;
}

/**
 * The requests of a folder as a tree: folders, files and what each file asks. One
 * click looks at a request, two keep it open; they are dragged to another place, or to
 * another file.
 *
 * @param props - request tree props
 *
 * @returns request tree
 */
export const RequestTree = ({ files, none, tools }: RequestTreeProps) => {
	const app = useAppTexts();
	const texts = app.http;
	const actions = useRequestActions();
	const collections = useCollectionActions();
	const held = useAtomValue(apiFilesAtom);
	const load = useSetAtom(loadApiFileAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const openRun = useSetAtom(openRunAtom);
	const askCode = useSetAtom(codeAskAtom);
	const askCommon = useSetAtom(commonAskAtom);
	const root = useAtomValue(httpRootAtom);
	const exportFiles = useExport();
	const pane = useAtomValue(activePaneAtom);
	const [query, setQuery] = useState('');
	const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
	const [focused, setFocused] = useState<string | null>(null);
	const [drop, setDrop] = useState<Drop | null>(null);
	const rows = useMemo(
		() =>
			requestRows(
				// what is being written is told as it is now
				files.map((file) => {
					const open = held[file.path];

					return open?.status === 'ready' && open.text !== open.saved
						? { ...file, requests: listedIn(open.text) }
						: file;
				}),
				shut,
				query,
			),
		[files, held, query, shut],
	);
	const open = pane?.api && activeTab(pane.api);
	const shown = open && `${open.path}#${open.index}`;
	const focusable = rows.some(({ id }) => id === focused)
		? focused
		: (rows.find(({ id }) => id === shown)?.id ?? rows[0]?.id);

	const toggle = (id: string) =>
		setShut((before) => {
			const next = new Set(before);

			if (!next.delete(id)) next.add(id);

			return next;
		});
	const press = (row: RequestRow, isPreview: boolean) => {
		setFocused(row.id);
		if (row.kind === 'request')
			void openRequests({
				index: row.index,
				isPreview,
				path: row.file.path,
			});
		else if (isPreview) toggle(row.id);
	};

	/** At which edge of a row the one that is dragged would go. */
	const edgeOf = (row: RequestRow) => {
		if (drop?.id !== row.id) return;
		if (row.kind === 'file') return 'in';

		return drop.isAfter ? 'after' : 'before';
	};

	const menuOf = (row: RequestRow): MenuItem[] => {
		if (row.kind !== 'request') {
			const path =
				row.kind === 'file'
					? row.file.path
					: joinPath(root, row.id.slice(0, -1));
			const inside =
				row.kind === 'file'
					? [{ name: row.name, path }]
					: files
							.filter(({ name }) => name.startsWith(row.id))
							.map((file) => ({
								name: file.name.slice(row.id.length),
								path: file.path,
							}));
			const tools: MenuItem[] = [
				{
					id: 'run',
					icon: MENU_ICONS.run,
					label: app.api.run.startAll,
					onSelect: () => openRun({ path }),
				},
			];
			const exports: MenuItem = {
				icon: MENU_ICONS.export,
				label: app.api.export.label,
				type: 'submenu',
				items: EXPORTS.map((format) => ({
					id: `export-${format}`,
					icon: MENU_ICONS.export,
					label: app.api.export.formats[format],
					onSelect: () => void exportFiles(path, inside, format),
				})),
			};

			// what is done to the file or the folder itself: last, and what takes it away
			// after a line
			const own: MenuItem[] = [
				{ type: 'separator' },
				{
					id: 'rename',
					icon: MENU_ICONS.rename,
					label: texts.list.rename,
					onSelect: () => void collections.rename(path),
				},
				{
					id: 'duplicate',
					icon: MENU_ICONS.duplicate,
					label: texts.list.duplicate,
					onSelect: () => void collections.duplicate(path),
				},
				{ type: 'separator' },
				{
					id: 'remove',
					icon: MENU_ICONS.remove,
					label: texts.list.remove,
					onSelect: () => void collections.trash(path),
					tone: 'danger',
				},
			];

			if (row.kind === 'folder')
				return [
					{
						id: 'reveal',
						icon: MENU_ICONS.reveal,
						label: app.files.showIn[fileManager()],
						onSelect: () => void ipc().files.reveal(path),
					},
					{ type: 'separator' },
					...tools,
					exports,
					...own,
				];

			return [
				{
					id: 'text',
					icon: MENU_ICONS.source,
					label: app.api.text,
					onSelect: () =>
						void openRequests({
							asText: true,
							path: row.file.path,
						}),
				},
				{
					id: 'reveal',
					icon: MENU_ICONS.reveal,
					label: app.files.showIn[fileManager()],
					onSelect: () => void ipc().files.reveal(row.file.path),
				},
				{ type: 'separator' },
				{
					id: 'add',
					icon: MENU_ICONS.add,
					label: app.api.newRequest,
					onSelect: () => void actions.add(row.file.path),
				},
				{
					id: 'curl',
					icon: MENU_ICONS.paste,
					label: texts.list.fromCurl,
					onSelect: () => void actions.pasteCurl(row.file.path),
				},
				{ type: 'separator' },
				...tools,
				{
					id: 'common',
					icon: MENU_ICONS.access,
					label: app.access.common.menu,
					onSelect: () => askCommon({ path: row.file.path }),
				},
				exports,
				...own,
			];
		}

		const at = { index: row.index, path: row.file.path };

		return [
			{
				id: 'rename',
				icon: MENU_ICONS.rename,
				label: texts.list.rename,
				onSelect: () => void actions.rename(at),
			},
			{
				id: 'copy',
				icon: MENU_ICONS.duplicate,
				label: texts.list.duplicate,
				onSelect: () => void actions.duplicate(at),
			},
			{
				id: 'curl',
				icon: MENU_ICONS.asCurl,
				label: texts.list.copyCurl,
				onSelect: () => void actions.copyCurl(at),
			},
			{ type: 'separator' },
			{
				id: 'send',
				icon: MENU_ICONS.send,
				label: texts.send,
				onSelect: () =>
					// once it is open: a connection that stays open is of its tab,
					// and with none it was not opened at all
					void openRequests(at).then((tabId) =>
						actions.send({ ...at, tabId }),
					),
			},
			{
				id: 'code',
				icon: MENU_ICONS.asCode,
				label: app.api.code.title,
				onSelect: () => void load(at.path).then(() => askCode(at)),
			},
			{ type: 'separator' },
			{
				id: 'remove',
				icon: MENU_ICONS.remove,
				label: texts.list.remove,
				tone: 'danger',
				onSelect: () => void actions.remove(at),
			},
		];
	};
	/** Takes a request to another place, of its file or of another. */
	const move = async (
		{ file, index }: Extract<RequestRow, { kind: 'request' }>,
		{ before, path }: Drop,
	) => {
		const from = await load(file.path);

		if (from.status !== 'ready') return;
		if (path === file.path)
			return actions.change(
				path,
				moveRequest(from.text, index, before),
				placesMoved(index, before),
			);

		const to = await load(path);

		if (to.status !== 'ready') return;

		// it is written in the other before it leaves this one, and it only leaves when
		// the other has it
		const isWritten = await actions.change(
			path,
			insertRequest(to.text, requestText(from.text, index), before),
			placesInserted(before),
		);

		if (!isWritten) return;

		await actions.change(
			file.path,
			removeRequest(from.text, index),
			placesRemoved(index),
		);
	};

	const drag = (row: RequestRow, event: PointerEvent<HTMLElement>) => {
		const list = event.currentTarget.closest<HTMLElement>('[role="tree"]');

		if (row.kind !== 'request' || query !== '' || !list) return;

		const element = event.currentTarget;
		let ghost: Ghost;
		let to: Drop | null = null;

		pressToDrag(event, list, {
			onEnd: (isDropped) => {
				ghost.land(element);
				setDrop(null);
				if (isDropped && to) void move(row, to);
			},
			onMove: ({ clientX: x, clientY: y }) => {
				ghost.move({ x, y });

				const over = document
					.elementsFromPoint(x, y)
					.find(
						(one): one is HTMLElement =>
							one instanceof HTMLElement &&
							one.dataset.request !== undefined &&
							list.contains(one),
					);
				const target = rows.find(
					({ id }) => id === over?.dataset.request,
				);
				const box = over?.getBoundingClientRect();

				if (!target || !box || target.kind === 'folder') to = null;
				else if (target.kind === 'file')
					to = {
						id: target.id,
						// on a file, it goes to its end
						before: target.file.requests.length,
						isAfter: true,
						path: target.file.path,
					};
				else {
					const isAfter = y > box.top + box.height / 2;

					to = {
						id: target.id,
						before: target.index + Number(isAfter),
						isAfter,
						path: target.file.path,
					};
				}

				setDrop(to);
			},
			onStart: ({ clientX: x, clientY: y }) => {
				ghost = liftGhost(element, { x, y });
			},
		});
	};

	const handleKeys = (event: KeyboardEvent, row: RequestRow) => {
		if (event.key === 'F2' && row.kind === 'request') {
			event.preventDefault();
			void actions.rename({ index: row.index, path: row.file.path });
		}
		if (event.key === 'Delete' && row.kind === 'request') {
			event.preventDefault();
			void actions.remove({ index: row.index, path: row.file.path });
		}
		if (
			row.kind !== 'request' &&
			query === '' &&
			event.key === (row.isOpen ? 'ArrowLeft' : 'ArrowRight')
		) {
			event.preventDefault();
			toggle(row.id);
		}
	};

	return (
		<div className={styles.view}>
			<div className={styles.tools}>
				<Input
					aria-label={texts.panel.search}
					onChange={(event) => setQuery(event.target.value)}
					placeholder={texts.panel.search}
					size='sm'
					spellCheck={false}
					value={query}
				/>
				{tools}
			</div>
			{root && (
				<button
					className={styles.place}
					onClick={() => void ipc().files.reveal(root)}
					title={`${texts.panel.savedIn}\n${app.files.showIn[fileManager()]}`}
					type='button'
				>
					<Icon name='folder-open' size='xs' />
					{/* cut at its start, and still read from left to right */}
					<span className={styles.placePath}>
						<bdi dir='ltr'>{root}</bdi>
					</span>
				</button>
			)}
			{rows.length === 0 && (
				<p className={styles.note}>
					{files.length === 0 ? none : texts.panel.noneFound}
				</p>
			)}
			<VirtualList
				aria-label={texts.requests}
				arrows
				as='div'
				className={styles.tree}
				itemKey={({ id }) => id}
				items={rows}
				onArrow={({ id }) => setFocused(id)}
				pinned={[
					Math.max(
						rows.findIndex(({ id }) => id === focusable),
						0,
					),
				]}
				renderRow={(row, place) => (
					<div
						{...place}
						aria-expanded={
							row.kind === 'request' ? undefined : row.isOpen
						}
						aria-level={row.depth + 1}
						aria-selected={row.id === shown}
						className={styles.node}
						data-drop={edgeOf(row)}
						data-kind={row.kind}
						data-request={row.id}
						onClick={() => press(row, true)}
						onContextMenu={(event) => {
							event.stopPropagation();
							setFocused(row.id);
							showMenu(event, menuOf(row));
						}}
						onDoubleClick={() => press(row, false)}
						onKeyDown={(event) => {
							if (event.key === 'Enter' || event.key === ' ') {
								event.preventDefault();
								press(row, event.key === ' ');
								if (row.kind !== 'request') toggle(row.id);
							} else handleKeys(event, row);
						}}
						onPointerDown={(event) => drag(row, event)}
						role='treeitem'
						style={{ '--depth': row.depth } as CSSProperties}
						tabIndex={row.id === focusable ? 0 : -1}
						title={
							row.kind === 'request'
								? row.request.url
								: row.kind === 'file'
									? row.file.path
									: undefined
						}
					>
						{row.kind === 'request' ? (
							<>
								<span
									className={styles.method}
									data-method={row.request.method}
								>
									{methodLabel(row.request.method)}
								</span>
								<span className={styles.cut}>
									{row.request.name}
								</span>
							</>
						) : (
							<>
								<Icon
									name={
										row.isOpen
											? 'chevron-down'
											: 'chevron-right'
									}
									size='sm'
								/>
								{row.kind === 'folder' ? (
									<Icon name='folder' size='sm' />
								) : (
									<FileIcon path={row.file.path} />
								)}
								<span className={styles.cut}>{row.name}</span>
								{row.kind === 'file' &&
									held[row.file.path]?.text !==
										held[row.file.path]?.saved && (
										<span
											className={styles.unsaved}
											title={app.api.unsaved}
										/>
									)}
							</>
						)}
						{row.kind === 'file' && (
							<button
								aria-label={`${app.api.newRequest}: ${row.name}`}
								title={app.api.newRequest}
								className={styles.nodeAdd}
								onClick={(event) => {
									event.stopPropagation();
									void actions.add(row.file.path);
								}}
								onPointerDown={(event) =>
									event.stopPropagation()
								}
								tabIndex={-1}
								type='button'
							>
								<Icon name='plus' size='sm' />
							</button>
						)}
					</div>
				)}
				role='tree'
			/>
		</div>
	);
};
