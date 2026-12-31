import { selectAtom } from 'jotai/utils';
import { programOf } from '../../profile-icon/profile-icon.model.ts';
import { namingPane, type Pane, type Tab } from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';
import { type Monogram, monogramsOf, placeName } from './monogram.model.ts';

type Held = ReadonlyMap<string, Monogram> | undefined;

/**
 * Whether a tab is told by two letters where its name does not fit: a terminal, alone
 * or among other panes, whose tab has no icon of its own.
 *
 * @param tab - the tab
 *
 * @returns whether it is
 */
const isLettered = (tab: Tab) =>
	!tab.icon && namingPane(tab).kind === 'terminal';

/** The programs whose own name would not be read as what they are. */
const SPOKEN: Readonly<Record<string, string>> = {
	powershell: 'PowerShell',
	pwsh: 'PowerShell',
};

/** What a terminal is called when its folder says nothing: the shell it runs. */
const shellName = ({ launch, title }: Pane) => {
	const program = programOf(launch);

	return program ? (SPOKEN[program] ?? program) : title;
};

/**
 * The letters of the tabs of the window: those of the name the person gave them, of the
 * folder they are in, or of their shell where the folder says nothing.
 */
export const tabMonogramsAtom = selectAtom(
	workspaceAtom,
	({ tabs }, held: Held) =>
		monogramsOf(
			tabs.filter(isLettered).map((tab) => {
				const pane = namingPane(tab);

				return {
					id: tab.id,
					name:
						tab.name ||
						placeName(pane.cwd ?? pane.launch.cwd) ||
						shellName(pane),
				};
			}),
			held,
		),
);

/** The letters of the groups of tabs. */
export const groupMonogramsAtom = selectAtom(
	workspaceAtom,
	({ groups }, held: Held) => monogramsOf(groups, held),
);
