import { formatRelative, toast, useLocale } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { type SyntheticEvent } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	canOpenAgentAtom,
	openClaudeAtom,
	orderedHarnessesAtom,
	startAgentAtom,
} from '../../agents/agents.store.ts';
import { HarnessMark } from '../../agents/HarnessMark.tsx';
import { useAccountItems } from '../../claude/accounts/account-items.hook.tsx';
import { flowsAtom, openFlowAtom } from '../../flows/flows.store.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { ProfileIcon } from '../../profile-icon/ProfileIcon.tsx';
import {
	browserAvailableAtom,
	openPageAtom,
} from '../../browser/browser.store.ts';
import { openRegexAtom } from '../../regex/regex.store.ts';
import { useAppActions } from '../../shortcuts/actions.hook.ts';
import { newDraftAtom } from '../../viewers/documents.store.ts';
import { NEW_REQUEST } from '../../viewers/http/environments.model.ts';
import {
	newNotebook,
	NOTEBOOK_LANGUAGES,
	type NotebookLanguage,
	writeNotebook,
} from '../../viewers/notebook/notebook.model.ts';
import { tabHistoryAtom } from '../tab-history.store.ts';
import { reopenTabAtom } from '../tab-reopen.store.ts';
import { tabTitle } from '../tabs.model.ts';
import {
	activePaneAtom,
	focusTabAtom,
	openDraftAtom,
	openTerminalAtom,
	setStarsAtom,
	shellsAtom,
	workspaceAtom,
} from '../workspace.store.ts';
import { ClosedIcon } from './ClosedIcon.tsx';
import { TabMark } from './TabMark.tsx';

/** How many agents and closed tabs are offered: the rest have a view of their own. */
const OFFERED = 12;

/**
 * What a right click on the button of a new tab offers: all there is to open, by its
 * kind, the tabs that were closed and the ones with a star.
 *
 * @returns what opens the menu, at a right click
 */
export const useNewTabMenu = () => {
	const texts = useAppTexts();
	const { locale } = useLocale();
	const store = useStore();
	const actions = useAppActions();
	const startAgent = useSetAtom(startAgentAtom);
	const openClaude = useSetAtom(openClaudeAtom);
	const openTerminal = useSetAtom(openTerminalAtom);
	const accountItems = useAccountItems();
	const openFlow = useSetAtom(openFlowAtom);
	const newDraft = useSetAtom(newDraftAtom);
	const openRegex = useSetAtom(openRegexAtom);
	const openPage = useSetAtom(openPageAtom);
	const hasPages = useAtomValue(browserAvailableAtom);
	const openDraft = useSetAtom(openDraftAtom);
	const setHistory = useSetAtom(tabHistoryAtom);
	const reopen = useSetAtom(reopenTabAtom);
	const focusTab = useSetAtom(focusTabAtom);
	const setStars = useSetAtom(setStarsAtom);
	const { tabs: t, titleBar } = texts;

	const history = (): MenuItem => {
		const closed = store.get(tabHistoryAtom);
		const now = Date.now();

		return {
			icon: MENU_ICONS.past,
			label: t.history,
			type: 'submenu',
			items:
				closed.length === 0
					? []
					: [
							...closed
								.slice(0, OFFERED)
								.map(({ at, id, tab, title }): MenuItem => ({
									id: `closed:${id}`,
									hint: formatRelative(at, now, locale),
									label: title,
									leading: <ClosedIcon tab={tab} />,
									onSelect: () => void reopen(id),
								})),
							{ type: 'separator' },
							{
								id: 'history:clear',
								icon: MENU_ICONS.remove,
								label: t.historyClear,
								tone: 'danger',
								onSelect: () => setHistory([]),
							},
						],
		};
	};

	const stars = (): MenuItem => {
		const starred = store
			.get(workspaceAtom)
			.tabs.filter(({ isStarred }) => isStarred);
		const ids = starred.map(({ id }) => id);

		return {
			icon: MENU_ICONS.star,
			label: t.starred,
			type: 'submenu',
			items:
				starred.length === 0
					? []
					: [
							...starred.map((tab): MenuItem => ({
								id: `star:${tab.id}`,
								label: tabTitle(tab),
								leading: <TabMark tab={tab} />,
								onSelect: () => focusTab(tab.id),
							})),
							{ type: 'separator' },
							{
								id: 'stars:clear',
								icon: MENU_ICONS.clear,
								label: t.clearStars(ids.length),
								onSelect: () => {
									setStars([]);
									toast(t.starsCleared, {
										action: {
											label: t.undo,
											onSelect: () => setStars(ids),
										},
										tone: 'success',
									});
								},
							},
						],
		};
	};

	const menu = (): MenuItem[] => {
		const harnesses = store.get(orderedHarnessesAtom) ?? [];
		const canOpen = store.get(canOpenAgentAtom);
		const at = store.get(activePaneAtom);
		const folder = at?.cwd ?? at?.launch.cwd;

		return [
			{
				icon: MENU_ICONS.terminal,
				label: texts.commands.groupTerminal,
				type: 'submenu',
				items: store.get(shellsAtom).map((shell) => ({
					id: `shell:${shell.id}`,
					label: shell.label,
					leading: <ProfileIcon profile={shell} />,
					onSelect: () => actions.newTab(shell),
				})),
			},
			{
				icon: MENU_ICONS.agent,
				label: titleBar.newAgent,
				type: 'submenu',
				items: [
					...harnesses.slice(0, OFFERED).map((harness): MenuItem => ({
						id: `harness:${harness.id}`,
						disabled: !canOpen,
						label: harness.name,
						leading: <HarnessMark harness={harness} />,
						onSelect: () => void startAgent({ harness }),
					})),
					...(harnesses.length > 0
						? [{ type: 'separator' } as const]
						: []),
					{
						id: 'agents',
						icon: MENU_ICONS.more,
						label: titleBar.moreAgents,
						onSelect: actions.newAgent,
					},
				],
			},
			...(folder
				? accountItems(texts.accounts.sessionWith, 'claude', (id) =>
						openClaude({ accountId: id, folder }),
					)
				: []),
			...accountItems(texts.accounts.terminalWith, 'terminal', (id) =>
				openTerminal(undefined, folder, undefined, id),
			),
			{
				icon: MENU_ICONS.flow,
				label: texts.flows.title,
				type: 'submenu',
				items: [
					...store.get(flowsAtom).map((flow): MenuItem => ({
						id: `flow:${flow.id}`,
						icon: MENU_ICONS.flow,
						label: flow.name,
						onSelect: () => openFlow(flow),
					})),
					...(store.get(flowsAtom).length > 0
						? [{ type: 'separator' } as const]
						: []),
					{
						id: 'flows',
						icon: MENU_ICONS.more,
						label: titleBar.moreFlows,
						onSelect: actions.flows,
					},
				],
			},
			{
				icon: MENU_ICONS.newFile,
				label: titleBar.create,
				type: 'submenu',
				items: [
					{
						id: 'document',
						icon: MENU_ICONS.newFile,
						label: titleBar.document,
						onSelect: () =>
							openDraft({ extension: 'md', name: 'document' }),
					},
					...(
						Object.keys(NOTEBOOK_LANGUAGES) as NotebookLanguage[]
					).map((language): MenuItem => ({
						id: `notebook:${language}`,
						icon: MENU_ICONS.notebook,
						label: titleBar.notebook(
							NOTEBOOK_LANGUAGES[language].label,
						),
						onSelect: () =>
							newDraft({
								extension: 'ipynb',
								name: 'notebook',
								text: writeNotebook(newNotebook(language)),
							}),
					})),
					{
						id: 'request',
						icon: MENU_ICONS.request,
						label: titleBar.request,
						onSelect: () =>
							newDraft({
								extension: 'http',
								name: 'request',
								text: NEW_REQUEST,
							}),
					},
					{
						id: 'regex',
						icon: MENU_ICONS.regex,
						label: texts.regex.title,
						onSelect: () => openRegex({ title: texts.regex.title }),
					},
					...(hasPages
						? [
								{
									id: 'browser',
									icon: MENU_ICONS.browseHere,
									label: texts.browser.page,
									onSelect: () =>
										void openPage(
											undefined,
											texts.browser.page,
										),
								},
							]
						: []),
				],
			},
			{ type: 'separator' },
			history(),
			stars(),
		];
	};

	return (event: SyntheticEvent & Parameters<typeof showMenu>[0]) =>
		showMenu(event, menu(), { label: titleBar.newTabMenu });
};
