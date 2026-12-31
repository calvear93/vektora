import { toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { linkItems } from '../browser/link-menu.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { saveAsProfileAtom } from '../settings/profile-save.store.ts';
import { useAppActions } from '../shortcuts/actions.hook.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import { editorAt, type EditorPress } from '../viewers/code/editor-in-use.ts';
import { openOutputAtom, openPathAtom } from '../terminal/output/output.store.ts';
import { readableOf } from '../terminal/output/tables.model.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { canSplit, type Pane, type Tab } from './tabs.model.ts';
import {
	closePaneAtom,
	focusPaneAtom,
	popPaneAtom,
	workspaceAtom,
	zoomPaneAtom,
} from './workspace.store.ts';

/**
 * The menu of a terminal: what a right click on it offers.
 *
 * @returns what builds the menu of a pane
 */
export const usePaneMenu = () => {
	const {
		browser: linkTexts,
		pane: texts,
		tabs: tabTexts,
		terminal: { output },
	} = useAppTexts();
	const saveAsProfile = useSetAtom(saveAsProfileAtom);
	const actions = useAppActions();
	const store = useStore();
	const keys = useAtomValue(configOf('keybindings'))?.keybindings ?? {};
	const closePane = useSetAtom(closePaneAtom);
	const zoomPane = useSetAtom(zoomPaneAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const popPane = useSetAtom(popPaneAtom);
	const openPath = useSetAtom(openPathAtom);
	const openOutput = useSetAtom(openOutputAtom);

	return (pane: Pane, tab: Tab, press?: EditorPress): MenuItem[] => {
		// read when it opens: what changes in the tabs meanwhile draws nothing
		const workspace = store.get(workspaceAtom);
		const session = getSession(pane.id);
		const isSplit = tab.panes.length > 1;

		const link = session?.link;
		const written = document.getSelection()?.toString() ?? '';
		// what is of the pane, whatever it shows: where it is, and how it ends
		const ofPane: MenuItem[] = [
			{
				id: 'split',
				disabled: !canSplit(workspace),
				hint: shortcutLabel(keys.split),
				icon: MENU_ICONS.split,
				label: texts.split,
				onSelect: () => {
					focusPane(pane.id);
					actions.split();
				},
			},
			{
				id: 'split-down',
				disabled: !canSplit(workspace),
				icon: MENU_ICONS.splitDown,
				label: texts.splitDown,
				onSelect: () => {
					focusPane(pane.id);
					actions.split(undefined, 'bottom');
				},
			},
			...(isSplit
				? ([
						{
							id: 'pop-out',
							icon: MENU_ICONS.moveTo,
							label: texts.popOut,
							onSelect: () => popPane(pane.id),
						},
						{
							id: 'zoom',
							hint: shortcutLabel(keys.zoomPane),
							icon: tab.zoomedPaneId
								? MENU_ICONS.restore
								: MENU_ICONS.maximize,
							label: tab.zoomedPaneId
								? texts.restore
								: texts.maximize,
							onSelect: () => zoomPane(pane.id),
						},
					] satisfies MenuItem[])
				: []),
			...(pane.kind === 'terminal'
				? ([
						{
							id: 'save-profile',
							icon: MENU_ICONS.save,
							label: tabTexts.saveAsProfile,
							onSelect: () => void saveAsProfile(pane.id),
						},
					] satisfies MenuItem[])
				: []),
			{ type: 'separator' },
			{
				id: 'close',
				hint: shortcutLabel(keys.closePane),
				icon: MENU_ICONS.close,
				label: texts.close,
				onSelect: () => closePane(pane.id),
			},
		];

		// only a terminal has a screen to copy from or to clear: elsewhere, what is left is
		// of the pane
		if (pane.kind !== 'terminal' && pane.kind !== 'agent') {
			// on the text of an editor, what can be done with it goes first
			const ofEditor = press && editorAt(press.target)?.menu(press);

			if (ofEditor)
				return [...ofEditor, { type: 'separator' }, ...ofPane];

			return [
				...(written
					? ([
							{
								id: 'copy',
								icon: MENU_ICONS.copy,
								label: texts.copy,
								onSelect: () =>
									void navigator.clipboard.writeText(written),
							},
							{ type: 'separator' },
						] satisfies MenuItem[])
					: []),
				...ofPane,
			];
		}

		// in the box of Claude, what is done with its text goes first
		const field =
			press && session?.field?.isAt(press) ? session.field : undefined;

		if (field)
			return [
				{
					id: 'cut',
					disabled: !field.text(),
					hint: 'Ctrl+X',
					icon: MENU_ICONS.cut,
					label: texts.cut,
					onSelect: () => void field.cut(),
				},
				{
					id: 'copy',
					disabled: !field.text(),
					hint: 'Ctrl+C',
					icon: MENU_ICONS.copy,
					label: texts.copy,
					onSelect: () => void field.copy().catch(() => undefined),
				},
				{
					id: 'paste',
					icon: MENU_ICONS.paste,
					label: texts.pasteHere,
					onSelect: () => {
						session?.focus();
						void field
							.goTo()
							.then(() => session?.paste())
							.catch(() => undefined);
					},
				},
				{
					id: 'select-all',
					hint: shortcutLabel(keys.fieldSelectAll),
					icon: MENU_ICONS.selectAll,
					label: texts.selectAll,
					onSelect: () => {
						field.selectAll();
						session?.focus();
					},
				},
				{
					id: 'undo',
					hint: shortcutLabel(keys.fieldUndo),
					icon: MENU_ICONS.revert,
					label: texts.undo,
					onSelect: () => {
						field.undo();
						session?.focus();
					},
				},
				{ type: 'separator' },
				...ofPane,
			];

		const path = link ? undefined : session?.path;
		const ran = press && session?.commandAt(press.clientY)?.command;
		const wrote = ran && session?.outputOf(ran);
		const readable = wrote ? readableOf(wrote) : undefined;
		const ofPath: MenuItem[] = path
			? [
					...(path.isDir
						? []
						: ([
								{
									id: 'path-open',
									icon: MENU_ICONS.open,
									label: output.openFile,
									onSelect: () =>
										openPath({ isBeside: false, link: path }),
								},
								{
									id: 'path-beside',
									icon: MENU_ICONS.openBeside,
									label: output.openBeside,
									onSelect: () =>
										openPath({ isBeside: true, link: path }),
								},
							] satisfies MenuItem[])),
					{
						id: 'path-reveal',
						icon: MENU_ICONS.reveal,
						label: output.reveal,
						onSelect: () =>
							void ipc()
								.files.reveal(path.path)
								.catch(() => undefined),
					},
					{
						id: 'path-copy',
						icon: MENU_ICONS.copyLink,
						label: output.copyPath,
						onSelect: () =>
							void navigator.clipboard.writeText(path.path),
					},
					{ type: 'separator' },
				]
			: [];
		const ofCommand: MenuItem[] = ran
			? [
					{
						id: 'output-copy',
						disabled: !wrote,
						icon: MENU_ICONS.copyMessage,
						label: output.copy,
						onSelect: () =>
							void navigator.clipboard.writeText(wrote ?? ''),
					},
					{
						id: 'output-open',
						disabled: !wrote,
						icon: readable
							? { csv: MENU_ICONS.rows, json: MENU_ICONS.asJson }[
									readable.extension
								]
							: MENU_ICONS.open,
						label: readable
							? output.openAs[readable.extension]
							: output.openText,
						onSelect: () =>
							openOutput({
								command: ran.command,
								name: output.name,
								readable,
								text: wrote ?? '',
							}),
					},
					{
						id: 'command-copy',
						disabled: !ran.command,
						icon: MENU_ICONS.terminal,
						label: output.copyCommand,
						onSelect: () =>
							void navigator.clipboard.writeText(ran.command ?? ''),
					},
					{
						id: 'command-repeat',
						disabled: !ran.command,
						icon: MENU_ICONS.retry,
						label: output.repeatShort,
						onSelect: () => {
							if (ran.command && !session?.runAgain(ran.command))
								toast(output.busy, { tone: 'warning' });
							session?.focus();
						},
					},
					{ type: 'separator' },
				]
			: [];

		return [
			...ofPath,
			...(link
				? ([
						...linkItems(link, linkTexts),
						{ type: 'separator' },
					] satisfies MenuItem[])
				: []),
			{
				id: 'copy',
				disabled: !session?.hasSelection,
				hint: shortcutLabel(keys.copy),
				icon: MENU_ICONS.copy,
				label: texts.copy,
				onSelect: () => void session?.copy(),
			},
			{
				id: 'paste',
				hint: shortcutLabel(keys.paste),
				icon: MENU_ICONS.paste,
				label: texts.paste,
				onSelect: () => {
					void session?.paste().catch(() => undefined);
					session?.focus();
				},
			},
			{
				id: 'select-all',
				icon: MENU_ICONS.selectAll,
				label: texts.selectAll,
				onSelect: () => session?.selectAll(),
			},
			{
				id: 'clear',
				icon: MENU_ICONS.clear,
				label: texts.clear,
				onSelect: () => {
					session?.clear();
					session?.focus();
				},
			},
			{
				id: 'redraw',
				icon: MENU_ICONS.refresh,
				label: texts.redraw,
				onSelect: () => {
					void session?.redraw();
					session?.focus();
				},
			},
			{ type: 'separator' },
			...ofCommand,
			...ofPane,
		];
	};
};
