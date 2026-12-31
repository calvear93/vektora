import { errorWords } from '../../ipc/error-words.ts';
import { openHistoryAtom } from '../history/history.store.ts';
import { toast, useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { useTellAgent } from '../agents/tell-agent.hook.ts';
import { readGitStatus } from '../git/git-status.ts';
import { showDiffAtom } from '../git/git.store.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import {
	closeDocumentAtom,
	openDocumentAtom,
	openPathsAtom,
	openTerminalAtom,
	renameDocumentsAtom,
} from '../workspace/workspace.store.ts';
import {
	fileManager,
	isFileName,
	joinPath,
	nativePath,
	parentOf,
	changesOf,
	relativeTo,
} from './files.model.ts';
import {
	collapseAllAtom,
	expandAllAtom,
	expandedAtom,
	focusedPathAtom,
	goToDirAtom,
	refreshFilesAtom,
	toggleFolderAtom,
	treeTakesFocusAtom,
} from './files.store.ts';

/**
 * What can be done with a file of the tree: what its menu offers, and what the keys
 * of the tree do. Nothing is deleted outright: it goes to the recycle bin.
 *
 * @param root - the folder the tree starts at
 *
 * @returns the actions on a file, and its menu
 */
export const useFileActions = (root: string) => {
	const { files: texts, git: gitTexts } = useAppTexts();
	const dialogs = useDialogs();
	const showDiff = useSetAtom(showDiffAtom);
	const refresh = useSetAtom(refreshFilesAtom);
	const toggleFolder = useSetAtom(toggleFolderAtom);
	const setFocused = useSetAtom(focusedPathAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const closeDocument = useSetAtom(closeDocumentAtom);
	const openPaths = useAtomValue(openPathsAtom);
	const openTerminal = useSetAtom(openTerminalAtom);
	const renameDocuments = useSetAtom(renameDocumentsAtom);
	const { menu: tellMenu } = useTellAgent();
	const expanded = useAtomValue(expandedAtom);
	const goToDir = useSetAtom(goToDirAtom);
	const takeFocus = useSetAtom(treeTakesFocusAtom);
	const expandAll = useSetAtom(expandAllAtom);
	const collapseAll = useSetAtom(collapseAllAtom);
	const openHistory = useSetAtom(openHistoryAtom);
	const attempt = async (run: () => Promise<void>) => {
		try {
			await run();
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});
		}

		await refresh();
	};
	const copy = (text: string) =>
		void navigator.clipboard.writeText(text).catch(() => undefined);
	const validate = (name: string) =>
		isFileName(name) ? undefined : texts.badName;

	const create = async (dir: string, isDir: boolean) => {
		const name = await dialogs.prompt({
			confirmLabel: texts.create,
			label: texts.name,
			required: true,
			icon: 'plus',
			title: isDir ? texts.newFolder : texts.newFile,
			validate,
		});

		if (!name) return;

		const path = joinPath(dir, name.trim());

		await toggleFolder({ isOpen: true, path: dir });
		await attempt(() => ipc().files.create(path, isDir));
		setFocused(path);
		if (!isDir) openDocument({ from: root, path });
	};

	const rename = async (entry: FileEntry) => {
		const name = await dialogs.prompt({
			confirmLabel: texts.rename,
			defaultValue: entry.name,
			label: texts.name,
			required: true,
			title: texts.renameOf(entry.name),
			validate,
		});

		if (!name || name.trim() === entry.name) return;

		const to = joinPath(parentOf(entry.path), name.trim());

		await attempt(async () => {
			await ipc().files.rename(entry.path, to);
			renameDocuments({ from: entry.path, to });
		});
		setFocused(to);
	};

	const trash = async (entry: FileEntry) => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.delete,
			message: texts.deleteHint,
			icon: 'trash',
			title: texts.deleteOf(entry.name),
			tone: 'danger',
		});

		if (isSure) await attempt(() => ipc().files.trash(entry.path));
	};

	const expandUnder = async (dir: string) => {
		if (await expandAll(dir)) toast(texts.expandStopped);
	};

	const menu = (entry?: FileEntry, isChanged = false): MenuItem[] => {
		// in the empty part of the tree, what is new goes to its root
		const dir = entry
			? entry.kind === 'dir'
				? entry.path
				: parentOf(entry.path)
			: root;
		const path = entry?.path ?? root;
		const isDir = entry?.kind !== 'file';
		const isOpen =
			entry?.kind === 'file' && openPaths.has(path.toLowerCase());

		return [
			...(entry?.kind === 'file'
				? ([
						{
							id: 'open',
							icon: MENU_ICONS.open,
							label: texts.open,
							onSelect: () => openDocument({ from: root, path }),
						},
						{
							id: 'open-beside',
							icon: MENU_ICONS.openBeside,
							label: texts.openBeside,
							onSelect: () =>
								openDocument({
									from: root,
									isBeside: true,
									path,
								}),
						},
						...(isChanged
							? ([
									{
										id: 'changes',
										icon: MENU_ICONS.changes,
										label: gitTexts.showChanges,
										onSelect: () =>
											void attempt(async () => {
												// the tree may start under the root of its
												// repository: git names files from the root
												const status =
													await readGitStatus(root, {
														maxAge: 1000,
													});

												if (status)
													showDiff(
														changesOf(status, path),
													);
											}),
									},
								] satisfies MenuItem[])
							: []),
						{
							id: 'history',
							icon: MENU_ICONS.localHistory,
							label: texts.localHistory,
							onSelect: () => openHistory(path),
						},
					] satisfies MenuItem[])
				: []),
			...(entry?.kind === 'dir'
				? ([
						{
							id: 'enter',
							icon: MENU_ICONS.goTo,
							label: texts.enter,
							onSelect: () => {
								takeFocus(true);
								goToDir(path);
							},
						},
						{
							id: 'expand',
							icon: MENU_ICONS.expandAll,
							label: texts.expandIn,
							onSelect: () => void expandUnder(path),
						},
						{
							id: 'collapse',
							disabled: !expanded.has(path),
							icon: MENU_ICONS.collapseAll,
							label: texts.collapseIn,
							onSelect: () => collapseAll(path),
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'reveal',
				icon: MENU_ICONS.reveal,
				label: (isDir ? texts.openIn : texts.showIn)[fileManager()],
				onSelect: () => void attempt(() => ipc().files.reveal(path)),
			},
			{ type: 'separator' },
			{
				id: 'new-file',
				icon: MENU_ICONS.newFile,
				label: texts.newFile,
				onSelect: () => void create(dir, false),
			},
			{
				id: 'new-folder',
				icon: MENU_ICONS.newFolder,
				label: texts.newFolder,
				onSelect: () => void create(dir, true),
			},
			{ type: 'separator' },
			...(entry
				? ([
						{
							id: 'rename',
							hint: 'F2',
							icon: MENU_ICONS.rename,
							label: texts.rename,
							onSelect: () => void rename(entry),
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'copy-path',
				icon: MENU_ICONS.copy,
				label: texts.copyPath,
				onSelect: () => copy(nativePath(path)),
			},
			{
				id: 'copy-relative',
				disabled: !entry,
				icon: MENU_ICONS.copyRelative,
				label: texts.copyRelative,
				onSelect: () => copy(relativeTo(root, path)),
			},
			{ type: 'separator' },
			{
				id: 'terminal',
				icon: MENU_ICONS.terminal,
				label: texts.terminalHere,
				onSelect: () => openTerminal(undefined, nativePath(dir)),
			},
			...(entry?.kind === 'file'
				? tellMenu({ path: nativePath(path) })
				: []),
			...(entry
				? ([
						{ type: 'separator' },
						...(isOpen
							? ([
									{
										id: 'close',
										icon: MENU_ICONS.close,
										label: texts.close,
										onSelect: () => closeDocument(path),
									},
								] satisfies MenuItem[])
							: []),
						{
							id: 'delete',
							hint: 'Del',
							icon: MENU_ICONS.remove,
							label: texts.delete,
							tone: 'danger',
							onSelect: () => void trash(entry),
						},
					] satisfies MenuItem[])
				: []),
		];
	};

	return { create, expandUnder, menu, rename, trash };
};
