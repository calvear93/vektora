import { useAtomValue } from 'jotai';
import { type KeyboardEvent, type MouseEvent } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { isKeyOf, shortcutLabel } from '../../shortcuts/keybindings.ts';
import { askKind, fieldOf } from './ask.model.ts';

/** What is selected in a card, and nothing of what is around it. */
const selectedIn = (card: HTMLElement) => {
	const selection = document.getSelection();

	return selection?.rangeCount &&
		card.contains(selection.getRangeAt(0).commonAncestorContainer)
		? selection.toString()
		: '';
};

const copy = (text: string) =>
	void navigator.clipboard.writeText(text).catch(() => undefined);

/**
 * Copying from the card of what Claude asks. It is over a terminal, whose menu and keys
 * are of what the terminal says: the ones of the card are of what the card says.
 *
 * @param ask - the ask
 *
 * @returns what opens the menu of its card, and what copies with the keys
 */
export const useAskCopy = (ask: Ask) => {
	const { asks: texts, pane: paneTexts } = useAppTexts();
	const keys = useAtomValue(configOf('keybindings'))?.keybindings ?? {};

	return {
		/** Copies what is selected when the key is the one to copy. */
		copyWithKeys: (event: KeyboardEvent<HTMLElement>) => {
			if (!isKeyOf(keys, 'copy', event.nativeEvent)) return false;

			const selected = selectedIn(event.currentTarget);

			if (selected) copy(selected);

			return true;
		},
		/** Opens the menu of the card, with what is given first. */
		openMenu: (
			event: MouseEvent<HTMLElement>,
			first: readonly MenuItem[] = [],
		) => {
			const card =
				event.currentTarget.closest<HTMLElement>('[data-ask]') ??
				event.currentTarget;

			event.stopPropagation();
			// a field keeps the menu of the system, for its text
			if ((event.target as Element).closest('input, textarea')) return;

			const selected = selectedIn(card);
			const items: MenuItem[] = [
				...first,
				{
					id: 'copy',
					disabled: !selected,
					hint: shortcutLabel('mod+c'),
					icon: MENU_ICONS.copy,
					label: paneTexts.copy,
					onSelect: () => copy(selected),
				},
				...(askKind(ask) === 'plan'
					? ([
							{
								id: 'copy-plan',
								icon: MENU_ICONS.copyMessage,
								label: texts.copyPlan,
								onSelect: () => copy(fieldOf(ask, 'plan')),
							},
						] satisfies MenuItem[])
					: []),
				{
					id: 'select-all',
					icon: MENU_ICONS.selectAll,
					label: paneTexts.selectAll,
					onSelect: () => {
						const content =
							card.querySelector('[data-ask-content]');

						card.focus();
						if (content)
							document.getSelection()?.selectAllChildren(content);
					},
				},
			];

			showMenu(event, items, { label: texts.menu });
		},
	};
};
