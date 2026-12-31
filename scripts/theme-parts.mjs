// @ts-check
/**
 * Gives the themes the app brings (`src/app/features/themes/builtin`) the parts of code
 * a theme may say: tags, attributes, properties, constants, operators and the like. They
 * are read from the official theme of each project, as tm-themes gathers them, the way
 * a theme that is imported is read (`theme-import.model.ts`).
 *
 * It is used while developing. Nothing of it ships in the app, and tm-themes is not a
 * dependency of it: the package is brought to a folder of its own and named here.
 *
 *   npm pack tm-themes --pack-destination <dir>
 *   tar -xzf <dir>/tm-themes-<version>.tgz -C <dir>
 *   node scripts/theme-parts.mjs <dir>/package [--check]
 *
 * Only those parts are written: every other colour of a theme stays as it is. A part
 * whose colour is the one it would take anyway is left out. With `--check` nothing is
 * written, and it ends with an error when a file would change.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	SYNTAX_FALLBACK,
	SYNTAX_MORE_NAMES,
} from '../src/app/features/themes/theme.model.ts';
import { importTheme } from '../src/app/features/themes/theme-import.model.ts';

const BUILTIN = fileURLToPath(
	new URL('../src/app/features/themes/builtin', import.meta.url),
);

/** The theme of tm-themes each one comes from, by its id; the others are the same. */
const SOURCES = {
	'github-dark': 'github-dark-default',
	'github-light': 'github-light-default',
	'gruvbox-dark': 'gruvbox-dark-medium',
	'gruvbox-light': 'gruvbox-light-medium',
	material: 'material-theme',
	'one-dark': 'one-dark-pro',
};

/**
 * The themes tm-themes does not have, with what their own projects say: the colour
 * scheme of IntelliJ IDEA for Darcula, and the palette of Tokyo Night Light (the same
 * parts as Tokyo Night, each in the colour that stands for it in the light).
 */
const OWN = {
	darcula: {
		attribute: '#bababa',
		constant: '#cc7832',
		decorator: '#bbb529',
		operator: '#a9b7c6',
		property: '#9876aa',
		punctuation: '#a9b7c6',
		tag: '#e8bf6a',
	},
	'tokyo-night-day': {
		attribute: '#65359d',
		decorator: '#2959aa',
		property: '#0f4b6e',
		regexp: '#33635c',
		tag: '#8c4351',
		variable: '#343b58',
	},
};

const [folder, ...flags] = process.argv.slice(2);
const isCheck = flags.includes('--check');

if (!folder)
	throw new Error(
		'usage: node scripts/theme-parts.mjs <folder of tm-themes> [--check]',
	);

/** The parts the official theme says, as an import of it would give them. */
const partsOf = (id) => {
	if (id in OWN) return OWN[id];

	const path = join(folder, 'themes', `${SOURCES[id] ?? id}.json`);

	// made with all of its parts already (`vscode-theme.mjs`)
	if (!existsSync(path)) return null;

	const source = readFileSync(path, 'utf8');

	return importTheme(source, `${id}.json`, () => id)?.syntax ?? {};
};

let changed = 0;

for (const file of readdirSync(BUILTIN).filter((name) =>
	name.endsWith('.json'),
)) {
	const path = join(BUILTIN, file);
	const before = readFileSync(path, 'utf8');
	const theme = JSON.parse(before);
	const said = partsOf(theme.id);

	if (!said) continue;

	// the parts it always says, as they are; the others are said again from nothing
	const syntax = Object.fromEntries(
		Object.entries(theme.syntax).filter(
			([name]) => !SYNTAX_MORE_NAMES.includes(name),
		),
	);

	for (const name of SYNTAX_MORE_NAMES) {
		const color = said[name];

		// against the colours the theme has here, which were chosen by hand
		if (color && color !== syntax[SYNTAX_FALLBACK[name]])
			syntax[name] = color;
	}

	const after = `${JSON.stringify({ ...theme, syntax }, null, '\t')}\n`;

	if (after === before) continue;

	changed += 1;
	console.log(
		`${theme.id}: ${SYNTAX_MORE_NAMES.filter((name) => syntax[name]).join(', ') || 'nothing more'}`,
	);
	if (!isCheck) writeFileSync(path, after);
}

console.log(
	changed === 0
		? 'every theme has its parts already'
		: `${changed} themes ${isCheck ? 'would change' : 'were written'}`,
);
if (isCheck && changed > 0) process.exitCode = 1;
