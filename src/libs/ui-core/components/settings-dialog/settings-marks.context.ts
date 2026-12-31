import { createContext } from 'react';
import { type SettingsWaiting } from './SettingsDialog.tsx';
import { type SettingsWords } from './settings-words.ts';

/**
 * The name of the part of the category on show: a group of the same name does not draw it
 * twice.
 */
export const SettingsPart = createContext<string | undefined>(undefined);

/** What the rows of the category on show tell of their options, by their name. */
export interface SettingsMarksValue {
	/** The ones that are not as they came. */
	changed: ReadonlySet<string>;
	/** The ones that wait to be applied, with what they are now. */
	waiting: ReadonlyMap<string, SettingsWaiting>;
	/** Puts one back as it came. */
	onReset?: (label: string) => void;
	words?: SettingsWords;
}

export const NO_MARKS: SettingsMarksValue = {
	changed: new Set(),
	waiting: new Map(),
};

export const SettingsMarks = createContext<SettingsMarksValue>(NO_MARKS);
