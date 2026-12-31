import { toast } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { lastAgentPanesAtom } from '../git/git.store.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { mentionOf } from './agents.model.ts';
import { toldPanesAtom } from './agents.store.ts';

/** How many agents a menu lists at most. */
const LISTED = 6;

export interface Mentioned {
	/** The whole path of the file. */
	path: string;
	/** The lines that are chosen in it, from 1. */
	lines?: { from: number; to: number };
}

/**
 * Names a file to an agent: it is left written in its terminal, for the person to go
 * on with what they want of it. Nothing is sent.
 *
 * @returns what names a file, and the entries of a menu that do
 */
export const useTellAgent = () => {
	const texts = useAppTexts().agents;
	const panes = useAtomValue(toldPanesAtom);
	const last = useAtomValue(lastAgentPanesAtom);
	const goTo = useGoToPane();
	// the last one that was used is the one the person has in mind
	const usual =
		last.map((id) => panes.find((pane) => pane.id === id)).find(Boolean) ??
		panes.at(0);

	const mention = ({ lines, path }: Mentioned, pane = usual) => {
		const session = pane && getSession(pane.id);

		if (!session) return void toast(texts.noneOpen, { tone: 'warning' });

		session.insert(mentionOf(path, pane.cwd ?? pane.launch.cwd, lines));
		goTo(pane.id);
	};

	/** With one agent, the action itself; with several, a submenu that names them. */
	const menu = (what: Mentioned): MenuItem[] => {
		const entry = (pane: Pane, label: string): MenuItem => ({
			id: `mention:${pane.id}`,
			icon: MENU_ICONS.tellAgent,
			label,
			onSelect: () => mention(what, pane),
		});

		if (panes.length === 0) return [];
		if (panes.length === 1) return [entry(panes[0], texts.mention)];

		return [
			{
				icon: MENU_ICONS.tellAgent,
				label: texts.mention,
				type: 'submenu',
				items: panes
					.slice(0, LISTED)
					.map((pane) => entry(pane, pane.title)),
			},
		];
	};

	return { canTell: panes.length > 0, mention, menu, usual };
};
