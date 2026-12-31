import { atom } from 'jotai';
import { type Ask, type DoneToDo, type ToDo } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { isViewId } from '../../../layout/layout.model.ts';
import { showItemAtom, shownTabsAtom } from '../../../layout/layout.store.ts';
import { configAtom } from '../../../store/config.store.ts';
import { toldPanesAtom } from '../../agents/agents.store.ts';
import { DEFAULT_ALERTS } from '../../agents/attention/attention.model.ts';
import { attentionAtom } from '../../agents/attention/attention.store.ts';
import { isAsking, runsWith } from '../../agents/bar/claude-screen.model.ts';
import { readGitStatus } from '../../git/git-status.ts';
import { DIFF_PANE, shownDiffAtom } from '../../git/git.store.ts';
import { pushNoticeAtom } from '../../notifications/notifications.store.ts';
import { quietAtom } from '../../notifications/quiet.store.ts';
import { localFolder } from '../../terminal/cwd.model.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { typeOnceOpen } from '../../terminal/type-once-open.ts';
import {
	isTabColor,
	type NewPane,
	openBehind,
	openBeside,
	type Pane,
	type Tab,
	tabTitle,
	updatePane,
} from '../../workspace/tabs.model.ts';
import {
	defaultShellAtom,
	filePane,
	focusPaneAtom,
	refreshCwdAtom,
	revealLineAtom,
	styleTabAtom,
	terminalPane,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { APP_PREFIX, risksOf, visibleText } from '../asks/ask.model.ts';
import {
	changedFile,
	type Driven,
	lastLines,
	LINES,
	listOpen,
	logged,
	NAME_MAX,
	named,
	numberOf,
	shortId,
	textOf,
	whatOf,
	WRITING,
} from './drive.model.ts';

/** What Claude did from each terminal, the newest first. Kept while the app runs. */
export const drivenAtom = atom<Record<string, readonly Driven[]>>({});

/** When the person last pressed a key, in milliseconds. */
export const lastKeyAtom = atom(0);

/** The terminals Claude opened in a tab that is not on show: they start all the same. */
export const startedBehindAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The pane each terminal shows files in: the next one takes its place. */
const lookPanesAtom = atom<Record<string, string>>({});

/** How long a terminal is given to be there, and how often it is looked for. */
const START = { every: 50, most: 8000 };

/** How long after a line is written the key that sends it is. */
const SEND_DELAY = 150;

/** What is told of something in a tab the person is not at. */
export type Pointed = (tab: string, what: string) => string;

const wait = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

const panesOf = (tabs: readonly Tab[]) => tabs.flatMap(({ panes }) => panes);

const tabOf = (tabs: readonly Tab[], paneId: string) =>
	tabs.find(({ panes }) => panes.some(({ id }) => id === paneId));

/** The folder Claude works in, when it is one of this machine. */
const folderOf = (pane: Pane) => {
	const folder = localFolder(pane.cwd ?? pane.launch.cwd);

	if (!folder)
		throw new Error(
			'the folder of this terminal is not known, or is on another computer',
		);

	return folder;
};

/** Whether an agent runs in a terminal: told by its hooks, or seen on its screen. */
const hasAgent = (pane: Pane, told: ReadonlySet<string>) => {
	const rows = getSession(pane.id)?.screen().rows ?? [];

	return (
		pane.kind === 'agent' ||
		pane.agent !== undefined ||
		told.has(pane.id) ||
		isAsking(rows) ||
		runsWith(rows) !== undefined
	);
};

/**
 * Points something out in a tab the person is not at: its tab blinks, and it waits
 * among the notices. They go when they want.
 */
const pointOutAtom = atom(
	null,
	(get, set, { paneId, title }: { paneId: string; title: string }) => {
		const tab = tabOf(get(workspaceAtom).tabs, paneId);
		const alerts = get(configAtom)?.agents.alerts ?? DEFAULT_ALERTS;

		if (!tab) return;
		// asked not to be disturbed: it is listed, and nothing blinks
		if (alerts.flash && !get(quietAtom))
			set(attentionAtom, (before) => ({
				...before,
				[tab.id]: 'waiting',
			}));
		set(pushNoticeAtom, { paneId, tabId: tab.id, title, tone: 'info' });
	},
);

/**
 * Takes the person to a pane, when they are with the Claude that asks and are not
 * writing; it is pointed out otherwise.
 */
const goToAtom = atom(
	null,
	(
		get,
		set,
		{
			paneId,
			isHere,
			title,
		}: { paneId: string; isHere: boolean; title: string },
	) => {
		const isWriting =
			Date.now() - get(lastKeyAtom) < WRITING ||
			document.querySelector('dialog[open]') !== null;

		if (isHere && !isWriting) {
			set(focusPaneAtom, paneId);

			return true;
		}

		set(pointOutAtom, { paneId, title });

		return false;
	},
);

/** Puts a pane beside the one of Claude, or in a tab behind when there is no room. */
export const putAtom = atom(
	null,
	(
		get,
		set,
		{
			besideId,
			isUnder,
			pane,
		}: { besideId: string; isUnder: boolean; pane: NewPane },
	) => {
		const workspace = get(workspaceAtom);
		const beside = openBeside(workspace, besideId, pane);

		if (beside !== workspace) {
			set(workspaceAtom, beside);

			return true;
		}

		const tab = tabOf(workspace.tabs, besideId);

		set(
			workspaceAtom,
			openBehind(
				workspace,
				pane,
				isUnder && tab && !tab.dock
					? { parentId: tab.parentId ?? tab.id }
					: {},
			),
		);

		return false;
	},
);

/** Shows a file, with the keyboard where it was. */
const showFileAtom = atom(
	null,
	async (
		get,
		set,
		{
			isHere,
			pane,
			texts,
			todo,
		}: { isHere: boolean; pane: Pane; texts: Pointed; todo: ToDo },
	) => {
		const path = await ipc().drive.path(
			folderOf(pane),
			textOf(todo, 'path'),
		);
		const line = numberOf(todo, 'line');
		const { tabs } = get(workspaceAtom);
		const own = tabOf(tabs, pane.id);

		if (!own) throw new Error('this terminal is not open any more');

		const wanted = filePane(path);
		const title = texts(tabTitle(own), wanted.title);
		const isSame = (one: Pane) =>
			one.document?.path.toLowerCase() === path.toLowerCase();
		const here = own.panes.find(isSame);
		const elsewhere = here ?? panesOf(tabs).find(isSame);

		set(
			revealLineAtom,
			line === undefined
				? null
				: {
						endLine: numberOf(todo, 'end_line'),
						isQuiet: true,
						line,
						path,
					},
		);

		if (elsewhere && !here)
			return set(goToAtom, { paneId: elsewhere.id, isHere, title })
				? 'It was open in another tab: the person was taken there.'
				: 'It is open in another tab. It was pointed out to the person.';

		if (!here) {
			const look = own.panes.find(
				({ id, isDirty, kind }) =>
					id === get(lookPanesAtom)[pane.id] &&
					kind === 'document' &&
					!isDirty,
			);

			if (look && wanted.kind === 'document')
				set(
					workspaceAtom,
					updatePane(get(workspaceAtom), look.id, {
						cwd: wanted.cwd,
						document: wanted.document,
						title: wanted.title,
					}),
				);
			else {
				const isBeside = set(putAtom, {
					besideId: pane.id,
					isUnder: true,
					pane: wanted,
				});

				if (isBeside)
					set(lookPanesAtom, (before) => ({
						...before,
						[pane.id]: wanted.id,
					}));
				else {
					set(pointOutAtom, { paneId: wanted.id, title });

					return 'There was no room beside this terminal: it is in a tab of its own, pointed out to the person.';
				}
			}
		}

		if (isHere) return 'The person sees it beside this terminal.';

		set(pointOutAtom, { paneId: pane.id, title });

		return 'It is beside this terminal. The person is in another tab: it was pointed out to them.';
	},
);

/** Shows the changes that are not committed, or the ones of a file. */
const showChangesAtom = atom(
	null,
	async (
		get,
		set,
		{
			isHere,
			pane,
			texts,
			todo,
		}: { isHere: boolean; pane: Pane; texts: Pointed; todo: ToDo },
	) => {
		const folder = folderOf(pane);
		const status = await readGitStatus(folder);
		const path = textOf(todo, 'path');
		const { tabs } = get(workspaceAtom);
		const own = tabOf(tabs, pane.id);

		if (!status) throw new Error('this folder is in no git repository');
		if (!own) throw new Error('this terminal is not open any more');

		const count = status.files.length;

		if (!path) {
			if (count === 0) return 'Nothing changed.';
			if (!isHere) {
				set(pointOutAtom, {
					paneId: pane.id,
					title: texts(tabTitle(own), 'git'),
				});

				return 'The person is in another tab: it was pointed out to them.';
			}

			set(showItemAtom, 'git');

			return `The person sees the panel of git, with ${count} changed files.`;
		}

		const file = changedFile(status.files, {
			folder,
			path,
			root: status.root,
		});

		if (!file)
			throw new Error(`${path} has no changes that are not committed`);
		if (file.conflict)
			throw new Error(
				`${path} is in conflict: the person settles it in the panel of git`,
			);

		const title = texts(tabTitle(own), path);
		const at = tabOf(tabs, DIFF_PANE);

		// they may be reading other changes: those stay
		if (at && at !== own && !isHere) {
			set(pointOutAtom, { paneId: pane.id, title });

			return 'The person is in another tab: it was pointed out to them.';
		}

		set(shownDiffAtom, {
			dir: status.root,
			originalPath: file.originalPath,
			path: file.path,
			source: file.unstaged ? 'unstaged' : 'staged',
		});

		if (at && at !== own)
			return set(goToAtom, { paneId: DIFF_PANE, isHere, title })
				? 'The person was taken to the tab of the changes.'
				: 'It is in the tab of the changes. It was pointed out to the person.';
		if (!at)
			set(putAtom, {
				besideId: pane.id,
				isUnder: false,
				pane: {
					id: DIFF_PANE,
					kind: 'diff',
					title: 'Diff',
					launch: {
						args: [],
						command: '',
						cwd: status.root,
						env: {},
					},
				},
			});
		if (isHere) return 'The person sees the changes beside this terminal.';

		set(pointOutAtom, { paneId: pane.id, title });

		return 'The person is in another tab: it was pointed out to them.';
	},
);

/** Finds the terminal Claude names, when it may do that with it. */
const targetAtom = atom(
	null,
	(get, _set, { pane, todo }: { pane: Pane; todo: ToDo }) => {
		const { tabs } = get(workspaceAtom);
		const target = named(
			panesOf(tabs).filter(
				({ kind }) => kind === 'terminal' || kind === 'agent',
			),
			textOf(todo, 'terminal'),
		);

		if (!target)
			throw new Error(
				'there is no such terminal: list_open tells which there are',
			);
		if (target.id === pane.id)
			throw new Error('that is this very terminal');

		const session = getSession(target.id);

		if (!session) throw new Error('that terminal did not start yet');
		if (todo.name === 'write_in_terminal') {
			if (target.exitCode !== undefined)
				throw new Error('what ran in that terminal ended');
			// an answer written there would be the one of the person
			if (
				hasAgent(
					target,
					new Set(get(toldPanesAtom).map(({ id }) => id)),
				)
			)
				throw new Error(
					'an agent runs in that terminal: only the person writes to it',
				);
		}

		const tab = tabOf(tabs, target.id);

		return {
			place: tab ? tabTitle(tab) : target.title,
			session,
			target,
		};
	},
);

/** Opens a terminal and runs a command in it. */
const runAtom = atom(
	null,
	async (get, set, { pane, todo }: { pane: Pane; todo: ToDo }) => {
		const shell = get(defaultShellAtom);

		if (!shell) throw new Error('there is no shell to run it in');

		const opened = terminalPane(
			shell,
			textOf(todo, 'where') || folderOf(pane),
			pane.launch.accountId,
		);

		set(startedBehindAtom, (before) => new Set([...before, opened.id]));
		set(putAtom, { besideId: pane.id, isUnder: false, pane: opened });

		if (!(await typeOnceOpen(opened.id, `${textOf(todo, 'command')}\r`)))
			throw new Error('the terminal did not start');

		return {
			target: opened.id,
			text: `It runs in the terminal ${shortId(opened.id)}, that the person sees. read_terminal gives what it prints.`,
		};
	},
);

/**
 * Does what Claude asks from a terminal of this window, or tells whether it can be
 * done. What cannot is thrown, in the words Claude is told.
 */
export const driveAtom = atom(
	null,
	async (
		get,
		set,
		{ texts, todo }: { texts: Pointed; todo: ToDo },
	): Promise<DoneToDo> => {
		const find = () =>
			panesOf(get(workspaceAtom).tabs).find(
				({ id }) => id === todo.paneId,
			);
		const known = find();

		// a shell that does not say where it is: the system knows
		if (known && !known.cwd && !known.launch.cwd)
			await set(refreshCwdAtom, known.id);

		const pane = find();
		const { tabs } = get(workspaceAtom);
		const own = tabOf(tabs, todo.paneId);

		if (!pane || !own)
			throw new Error('this terminal is not open any more');

		const shown = get(shownTabsAtom);
		const isHere = shown.includes(own.id);
		const isTried = todo.step === 'check';

		switch (todo.name) {
			case 'go_to_tab': {
				const tab = named(tabs, textOf(todo, 'tab'));

				if (!tab)
					throw new Error(
						'there is no such tab: list_open tells which there are',
					);

				return {
					text: set(goToAtom, {
						paneId: tab.activePaneId,
						isHere,
						title: texts(tabTitle(own), tabTitle(tab)),
					})
						? 'The person is there now.'
						: 'It was pointed out to the person: they are busy.',
				};
			}
			case 'leave_notice': {
				const title = visibleText(textOf(todo, 'title')).slice(0, 200);
				const body = visibleText(textOf(todo, 'body')) || undefined;

				set(pushNoticeAtom, {
					paneId: pane.id,
					tabId: own.id,
					body,
					title,
					tone: 'info',
				});
				// the core tells the system only when the window is not in front, and
				// nothing does while the person asked not to be disturbed
				if (!get(quietAtom))
					void ipc()
						.agentAlert({
							paneId: pane.id,
							body: body ?? '',
							title,
							urgent: false,
						})
						.catch(() => undefined);

				return { text: 'It is among the notices of the person.' };
			}
			case 'list_open':
				return {
					text: listOpen(tabs, {
						ownId: pane.id,
						shown,
						told: new Set(get(toldPanesAtom).map(({ id }) => id)),
					}),
				};
			case 'name_tab': {
				const name = visibleText(textOf(todo, 'name'))
					.trim()
					.slice(0, NAME_MAX);
				const color = textOf(todo, 'color');

				if (!name && !color) throw new Error('give a name or a color');

				set(styleTabAtom, {
					tabId: own.id,
					look: {
						...(name && { name }),
						...(isTabColor(color) && { color }),
					},
				});

				return { text: 'Done.' };
			}
			case 'open_file':
				return {
					text: await set(showFileAtom, {
						isHere,
						pane,
						texts,
						todo,
					}),
				};
			case 'read_terminal': {
				const { place, session, target } = set(targetAtom, {
					pane,
					todo,
				});

				return {
					place,
					target: target.id,
					text: isTried
						? ''
						: lastLines(
								session.text(),
								numberOf(todo, 'lines') ?? LINES,
							),
				};
			}
			case 'run_in_terminal':
				return isTried
					? { place: folderOf(pane), text: '' }
					: set(runAtom, { pane, todo });
			case 'send_request':
				return { text: '' };
			case 'show_changes':
				return {
					text: await set(showChangesAtom, {
						isHere,
						pane,
						texts,
						todo,
					}),
				};
			case 'show_panel': {
				const panel = textOf(todo, 'panel');

				if (!isViewId(panel)) throw new Error('there is no such panel');
				if (!isHere) {
					set(pointOutAtom, {
						paneId: pane.id,
						title: texts(tabTitle(own), panel),
					});

					return {
						text: 'The person is in another tab: it was pointed out to them.',
					};
				}

				set(showItemAtom, panel);

				return { text: 'The person sees it.' };
			}
			case 'write_in_terminal': {
				const { place, session, target } = set(targetAtom, {
					pane,
					todo,
				});
				const about = {
					place,
					target: target.id,
					isRisky:
						risksOf({
							input: todo.input,
							tool: `${APP_PREFIX}${todo.name}`,
						} as unknown as Ask).length > 0,
				};

				if (isTried) return { ...about, text: '' };

				session.insert(textOf(todo, 'text'));

				if (todo.input.enter !== true)
					return { ...about, text: 'It is written, and not sent.' };

				await wait(SEND_DELAY);
				// an agent may have started there meanwhile: the key would answer it
				set(targetAtom, { pane, todo });
				session.type('\r');

				return {
					...about,
					text: 'It was sent. read_terminal gives what it prints.',
				};
			}
			default:
				throw new Error(`${todo.name} is not known here`);
		}
	},
);

/** Writes down what Claude did; what is of terminals that are gone is dropped. */
export const logDrivenAtom = atom(
	null,
	(get, set, { state, todo }: { state: Driven['state']; todo: ToDo }) => {
		const open = new Set(
			panesOf(get(workspaceAtom).tabs).map(({ id }) => id),
		);
		const kept = Object.entries(get(drivenAtom)).filter(([id]) =>
			open.has(id),
		);
		const log = Object.fromEntries(kept);

		set(drivenAtom, {
			...log,
			[todo.paneId]: logged(log[todo.paneId], {
				id: crypto.randomUUID(),
				at: Date.now(),
				name: todo.name,
				state,
				what: visibleText(whatOf(todo)),
			}),
		});
	},
);
