import { type AgentShortcut } from '../../../ipc/ipc.model.ts';
import { iconOfLetters } from '../../look/letters.model.ts';

/** The most shortcuts a harness has: the rest would not be found among them. */
export const SHORTCUTS_MAX = 12;

/**
 * The name of a shortcut that was given none: its command as words (`/git:sync main` is
 * "Git sync"), or the start of what it writes.
 *
 * @param text - what it writes
 *
 * @returns its name
 */
export const nameOfText = (text: string) => {
	const said = text.trim();
	const words = said.startsWith('/')
		? said
				.slice(1)
				.split(/\s/u)[0]!
				.replaceAll(/[-:_]+/gu, ' ')
		: said.slice(0, 32);

	return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The icon of a shortcut: the one it was given, or the initials of its name, as buttons
 * with no more than an icon have to be told apart.
 *
 * @param shortcut - the shortcut
 *
 * @returns its icon, or its letters
 */
export const iconOfShortcut = ({
	icon,
	label,
	text,
}: Pick<AgentShortcut, 'icon' | 'label' | 'text'>) => {
	if (icon) return icon;

	const words = (label.trim() || nameOfText(text)).match(/[\p{L}\p{N}]+/gu);

	const initials = words?.[1]
		? words[0].slice(0, 1) + words[1].slice(0, 1)
		: words?.[0].slice(0, 2);

	return iconOfLetters(initials?.toUpperCase() ?? '') ?? 'zap';
};

/** What pressing a shortcut does: it is sent, sent after asking, or left written. */
export type ShortcutUse = 'ask' | 'draft' | 'send';

/**
 * What pressing a shortcut does.
 *
 * @param shortcut - the shortcut
 *
 * @returns its use
 */
export const shortcutUse = ({
	asksFirst,
	isDraft,
}: Pick<AgentShortcut, 'asksFirst' | 'isDraft'>): ShortcutUse =>
	isDraft ? 'draft' : asksFirst ? 'ask' : 'send';

/**
 * How what pressing a shortcut does is kept in it.
 *
 * @param use - its use
 *
 * @returns the part of the shortcut that says it
 */
export const withUse = (use: ShortcutUse) => ({
	asksFirst: use === 'ask',
	isDraft: use === 'draft',
});

const isText = (value: unknown) => typeof value === 'string';

/**
 * The shortcuts a form gives, as they are kept: one that writes nothing is none.
 *
 * @param written - the shortcuts, as JSON
 *
 * @returns the shortcuts
 */
export const readShortcuts = (written: string): AgentShortcut[] => {
	const all = JSON.parse(written) as Array<Partial<AgentShortcut>>;

	return all
		.filter(({ text }) => isText(text) && text!.trim() !== '')
		.slice(0, SHORTCUTS_MAX)
		.map(
			({
				asksFirst = false,
				icon = '',
				isDraft = false,
				label = '',
				text = '',
			}) => ({
				// what is left written is not sent: there is nothing to ask
				asksFirst: asksFirst && !isDraft,
				icon,
				isDraft,
				label: label.trim() || nameOfText(text),
				text: text.trim(),
			}),
		);
};

/**
 * How many shortcuts have room in the bar of an agent; the rest are behind a button.
 *
 * @param width - how wide the bar is, in pixels
 *
 * @returns how many
 */
export const roomFor = (width: number) => {
	if (width < 380) return 0;
	if (width < 480) return 2;
	if (width < 640) return 4;

	return 8;
};
