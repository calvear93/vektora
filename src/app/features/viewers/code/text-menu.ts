import { type AppTexts } from '../../../i18n/en.ts';
import { createElement } from 'react';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import {
	TEXT_ACTIONS,
	TEXT_FAMILIES,
	type TextAction,
} from '../../shortcuts/text-actions.ts';
import { FAMILY_ICONS } from '../../shortcuts/text-icons.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';
import styles from './CodeViewer.module.css';

/** What each looks like when it is done, in the place of an icon. */
const SIGNS: Readonly<Record<TextAction, string>> = {
	textUpper: 'AA',
	textLower: 'aa',
	textTitle: 'Aa',
	textSentence: 'A.',
	textCamel: 'aB',
	textPascal: 'AB',
	textSnake: 'a_b',
	textConstant: 'A_B',
	textKebab: 'a-b',
	textDot: 'a.b',
	textSwap: 'aA',
	textNormalize: 'an',
	textAccents: 'á→a',
	textAccentsButEnye: 'ñ',
	textQuotes: '’',
	textSymbols: '#!',
	textPlain: '“”',
	textSlug: '/a',
	textTrim: '|a|',
	textCollapse: '␣',
	textInvisible: '¶',
	textSort: 'a↓z',
	textSortDown: 'z↓a',
	textUnique: '1×',
	textNoEmpty: '≡',
	textJoin: '⤶',
	textNumber: '1.',
	textToBase64: '64',
	textFromBase64: '64',
	textToUrl: '%',
	textFromUrl: '%',
	textToHtml: '&;',
	textFromHtml: '&;',
	textToJson: '\\n',
	textFromJson: '\\n',
};

/** What the entries are made of. */
export interface TextMenuOf {
	texts: Pick<AppTexts, 'keyboard'> & { tools: AppTexts['viewers']['tools'] };
	/** Does one of them. */
	onText: (action: TextAction) => void;
	keys?: Partial<Record<string, string>>;
}

/**
 * What can be done to a text, as an entry that opens the families of it.
 *
 * @param of - what it is made of
 *
 * @returns the entry
 */
export const textItem = ({ keys, onText, texts }: TextMenuOf): MenuItem => ({
	type: 'submenu',
	icon: MENU_ICONS.transform,
	label: texts.tools.text.title,
	items: TEXT_FAMILIES.map((family) => ({
		type: 'submenu',
		icon: FAMILY_ICONS[family],
		label: texts.tools.text.families[family],
		items: TEXT_ACTIONS[family].map((action) => ({
			id: action,
			hint: shortcutLabel(keys?.[action]),
			label: texts.keyboard.actions[action],
			leading: createElement(
				'span',
				{ 'aria-hidden': true, className: styles.way },
				SIGNS[action],
			),
			onSelect: () => onText(action),
		})),
	})),
});
