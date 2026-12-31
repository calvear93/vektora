import { toast } from '#libs/ui-core';
import { getDefaultStore } from 'jotai';
import { type AppTexts } from '../../i18n/en.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import { type Word } from './spelling.model.ts';
import {
	ignoreWordAtom,
	keepWordAtom,
	type Spelling,
} from './spelling.store.ts';

/** What the menu of a word that is wrong is made of. */
export interface SpellingMenuOf {
	spelling: Spelling;
	/** What is offered in its place; nothing while it is not known. */
	suggestions: readonly string[] | undefined;
	texts: Pick<AppTexts, 'spelling'>;
	word: Word;
	/** Whether it is of a file: a message is in none, and passes over nothing. */
	isFile?: boolean;
	/** Offers it again once it is known what to. */
	onLook?: () => void;
	/** Writes another in its place; nothing where it cannot be. */
	onReplace?: (text: string) => void;
}

/**
 * What can be done with a word that is wrong.
 *
 * @param of - what the menu is made of
 *
 * @returns its entries
 */
export const spellingItems = ({
	isFile = false,
	onLook,
	onReplace,
	spelling: { folder, path },
	suggestions,
	texts: { spelling: texts },
	word: { word },
}: SpellingMenuOf): MenuItem[] => {
	// the store of the app: a menu is of nobody once it is open
	const { set } = getDefaultStore();
	const keep = async (isProject: boolean) => {
		const of = { isProject, path, word };

		try {
			await set(keepWordAtom, { ...of, isKept: true });
			toast(isProject ? texts.addedProject(word) : texts.added(word), {
				tone: 'success',
				action: {
					label: texts.undo,
					onSelect: () =>
						void set(keepWordAtom, { ...of, isKept: false }),
				},
			});
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return [
		...(onReplace
			? (suggestions ?? []).map((one, index) => ({
					id: `spelling-${index}`,
					icon: MENU_ICONS.spelling,
					label: one,
					onSelect: () => onReplace(one),
				}))
			: []),
		...(onReplace && suggestions?.length === 0
			? [
					{
						id: 'spelling-none',
						disabled: true,
						icon: MENU_ICONS.spelling,
						label: texts.none,
						onSelect: () => undefined,
					},
				]
			: []),
		...(onReplace && !suggestions && onLook
			? [
					{
						id: 'spelling-look',
						icon: MENU_ICONS.spelling,
						label: texts.look,
						onSelect: onLook,
					},
				]
			: []),
		...(onReplace ? ([{ type: 'separator' }] satisfies MenuItem[]) : []),
		{
			id: 'spelling-own',
			icon: MENU_ICONS.add,
			label: texts.add(word),
			onSelect: () => void keep(false),
		},
		...(folder
			? [
					{
						id: 'spelling-project',
						icon: MENU_ICONS.newFolder,
						label: texts.addProject,
						onSelect: () => void keep(true),
					},
				]
			: []),
		...(isFile
			? [
					{
						id: 'spelling-ignore',
						icon: MENU_ICONS.hide,
						label: texts.ignore,
						onSelect: () =>
							set(ignoreWordAtom, {
								isIgnored: true,
								path,
								word,
							}),
					},
				]
			: []),
	];
};
