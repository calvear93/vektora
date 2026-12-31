import { type AppTheme, readTheme } from './theme.model.ts';

/*
 * The themes the app brings: one file of data each (`builtin/`), taken from the
 * official theme of each project. The README says whose they are.
 */

const FILES = import.meta.glob<unknown>('./builtin/*.json', {
	eager: true,
	import: 'default',
});

/** The themes the app brings, by name. */
export const BUILTIN_THEMES: readonly AppTheme[] = Object.values(FILES)
	.flatMap((file) => {
		const theme = readTheme(file);

		return theme ? [theme] : [];
	})
	.toSorted((one, other) => one.name.localeCompare(other.name));
