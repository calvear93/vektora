// @ts-check
/**
 * Makes themes of the app (`src/app/features/themes/builtin`) of colour themes of VS Code
 * that tm-themes does not have. A theme that builds on others (`include`) is put
 * together first, as VS Code does it: the file that includes wins.
 *
 * It is used while developing: what it writes is looked at, and corrected by hand where
 * the contrast asks for it (`themes.spec.ts`). Nothing of it ships in the app.
 *
 *   node scripts/vscode-theme.mjs <theme.json> <id> <name> [<theme.json> <id> <name>…]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	importTheme,
	parseJsonc,
} from '../src/app/features/themes/theme-import.model.ts';

const BUILTIN = fileURLToPath(
	new URL('../src/app/features/themes/builtin', import.meta.url),
);

/** A theme with everything of the ones it includes. */
const whole = (path) => {
	const { include, ...theme } = parseJsonc(readFileSync(path, 'utf8'));

	if (!include) return theme;

	const base = whole(resolve(dirname(path), include));

	return {
		...base,
		...theme,
		colors: { ...base.colors, ...theme.colors },
		tokenColors: [
			...(base.tokenColors ?? []),
			...(theme.tokenColors ?? []),
		],
	};
};

const args = process.argv.slice(2);

if (args.length === 0 || args.length % 3 !== 0)
	throw new Error(
		'usage: node scripts/vscode-theme.mjs <theme.json> <id> <name>…',
	);

for (let at = 0; at < args.length; at += 3) {
	const [path, id, name] = args.slice(at, at + 3);
	const theme = importTheme(
		JSON.stringify({ ...whole(path), name }),
		`${id}.json`,
		() => id,
	);

	if (!theme) throw new Error(`${path} is not a theme`);

	writeFileSync(
		join(BUILTIN, `${id}.json`),
		`${JSON.stringify(theme, null, '\t')}\n`,
	);
	console.log(`${id}: ${name}`);
}
