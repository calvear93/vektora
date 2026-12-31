import { type ReactNode } from 'react';
import { type UiTexts } from '../../i18n/en.ts';
import { type IconName } from '../../icon/icon.registry.ts';
import { type IconTileColor } from '../icon-tile/IconTile.tsx';
import { useSettingsWindow } from './settings-dialog.hook.ts';
import { type SettingsLanguage } from './settings.languages.ts';

/**
 * The window where a person sets how the application looks and behaves: its
 * categories in a side bar, the options of the chosen one beside it, in groups of
 * rows. It brings two categories of its own, «Appearance» (theme, text size) and
 * «Accessibility» (contrast, underlined links, motion); `sections` adds the app's
 * after them, built with SettingsGroup and SettingsRow so they look the same.
 *
 * Every change applies at once and is remembered in the browser: there is nothing
 * to save. An app that keeps them until the person applies them says so with
 * `pending`, and the foot of the window applies them or takes them back. The categories are
 * tabs: the arrows move through them and choose;
 * below 640px they become a row above the options.
 *
 * Its window is loaded on demand: when it first opens, or ahead once the browser
 * is idle. `defaultSection` is read at that first opening.
 *
 * @example
 * ```tsx
 * <SettingsDialog
 *   open={isOpen}
 *   onOpenChange={setIsOpen}
 *   sections={[
 *     {
 *       id: 'notifications',
 *       label: 'Notifications',
 *       icon: 'mail',
 *       description: 'Which notices you get, and where.',
 *       content: (
 *         <SettingsGroup>
 *           <SettingsRow label='Weekly email' hint='A summary every Monday'>
 *             <Switch checked={weekly} onChange={toggleWeekly} />
 *           </SettingsRow>
 *         </SettingsGroup>
 *       ),
 *     },
 *   ]}
 * />
 * ```
 *
 * @returns settings dialog
 */
export const SettingsDialog = (props: SettingsDialogProps) => {
	const loaded = useSettingsWindow(props.open, props.onOpenChange);

	return loaded ? <loaded.SettingsWindow {...props} /> : null;
};

/** A category of a SettingsDialog. */
export interface SettingsSection {
	/** Identifies the category (`defaultSection`). */
	id: string;
	/** The options of the category: SettingsGroup and SettingsRow. With `tabs`, those. */
	content?: ReactNode;
	icon: IconName;
	/**
	 * The heading it goes under in the side bar: the ones in a row with the same one
	 * share it. One that adds to a category of the kit gives it to that category.
	 */
	group?: string;
	/** The name of the category, in the side bar and over its options. */
	label: string;
	/** One line under the name: what the category is about. */
	description?: string;
	/** Puts its icon on a tile of that color. */
	tile?: IconTileColor;
	/** Its parts, one at a time, when it has too many options for one list. */
	tabs?: readonly SettingsTab[];
	/** The names of its options that are not as they came: each wears a mark. */
	changed?: ReadonlySet<string>;
	/** The names of its options that wait to be applied, with what each is now. */
	waiting?: ReadonlyMap<string, SettingsWaiting>;
	/** Puts one of its options back as it came, by its name. */
	onResetOption?: (label: string) => void;
	/** Puts its options back as they came: offered while some is `changed`. */
	onReset?: () => void;
}

/** A part of a category of a SettingsDialog. */
export interface SettingsTab {
	/** Identifies the part in its category. */
	id: string;
	/** Its options: SettingsGroup and SettingsRow. */
	content: ReactNode;
	label: string;
}

/** An option of the settings, as their search finds it. */
export interface SettingsEntry {
	/** Its name: the `label` of its SettingsRow or the `title` of its SettingsGroup. */
	label: string;
	/** The id of its category. */
	section: string;
	/** The id of the part of its category it is in, when it has parts. */
	tab?: string;
	/** Other words for it. */
	keywords?: readonly string[];
}

/** A change that waits to be applied, as the list of them tells it. */
export interface SettingsChange {
	id: string;
	/** The name of the option. */
	label: string;
	/** What it will be. Told with the words of its control, when it is a choice. */
	after?: unknown;
	/** What it is until it is applied. */
	before?: unknown;
	/** What else is to be known of it. */
	detail?: ReactNode;
	/** Why it could not be applied. */
	problem?: string;
	/** The name of its category. */
	section?: string;
}

/** An option that waits to be applied. */
export interface SettingsWaiting {
	/** What it is now, until it is applied; nothing when it is not one value. */
	now?: unknown;
	/** The id of the part of its category it is in. */
	tab?: string;
}

/** The changes that wait to be applied, and what is done with them. */
export interface SettingsPending {
	changes: readonly SettingsChange[];
	/** Whether they are being applied. */
	isApplying?: boolean;
	/** How far they are, from 0 to 1. */
	progress?: number;
	/** Why some could not be applied, when it is of none alone. */
	problem?: string;
	/** Asked by its button and by Ctrl+S, which may find nothing to apply. */
	onApply: () => void;
	onDiscard: () => void;
	/** Takes one back, by its id. */
	onUndo?: (id: string) => void;
}

export interface SettingsDialogProps {
	open: boolean;
	className?: string;
	/** The category it opens on: `appearance`, `accessibility` or one of `sections`. */
	defaultSection?: string;
	/**
	 * The options there are, by category: with them, the settings can be searched. The
	 * rows of a category are drawn only while it is open, so they are told apart.
	 */
	entries?: readonly SettingsEntry[];
	labels?: Partial<UiTexts['settings']>;
	/**
	 * The languages a person can choose, each named in itself. Default: English and Spanish;
	 * with one alone, or none, the dialog offers no choice of language.
	 */
	languages?: readonly SettingsLanguage[];
	/** With it, the changes wait to be applied: the foot of the window tells of them. */
	pending?: SettingsPending;
	/**
	 * The categories of the app, after «Appearance» and «Accessibility». One whose `id`
	 * is `appearance` or `accessibility` is not listed: its content goes at the end of
	 * that category of the kit. With `tabs`, «Appearance» is told in parts: `theme` and
	 * `text`, of the kit, which take what the app has with the same id, and then the ones
	 * of the app.
	 */
	sections?: readonly SettingsSection[];
	/**
	 * The option to go to in the category it opens on, by its name (the `label` of a
	 * SettingsRow or the `title` of a SettingsGroup): it is brought in sight and marked
	 * for a moment. Read each time the window opens.
	 */
	target?: string;
	onOpenChange: (open: boolean) => void;
}
