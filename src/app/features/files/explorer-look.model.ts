import { type ExplorerConfig } from '../../ipc/ipc.model.ts';

/** What can be chosen for each part of the explorer; the first is the usual one. */
export const EXPLORER_OPTIONS = {
	arrows: ['chevron', 'triangle', 'plus', 'none'],
	folders: ['pack', 'plain', 'color', 'outline', 'none'],
	guides: ['hover', 'always', 'branches', 'none'],
	icons: ['symbols', 'material', 'catppuccin', 'vscode', 'line', 'none'],
	rows: ['roomy', 'normal', 'compact'],
	selection: ['card', 'full'],
	status: ['badge', 'letter', 'icon', 'dot'],
} as const;

export type ExplorerPart = keyof typeof EXPLORER_OPTIONS;

/** How the explorer is drawn, with nothing in it that cannot be. */
export type ExplorerLook = {
	[Part in ExplorerPart]: (typeof EXPLORER_OPTIONS)[Part][number];
} & {
	/** Whether a name takes the colour of what git says of it. */
	tint: boolean;
};

const PARTS = Object.keys(EXPLORER_OPTIONS) as ExplorerPart[];

/**
 * How the explorer is drawn, from the settings. What is not one of the options (written by
 * hand in the file) is the usual one.
 *
 * @param given - the settings of the explorer
 *
 * @returns its look
 */
export const readExplorer = (given?: Partial<ExplorerConfig>): ExplorerLook =>
	({
		...Object.fromEntries(
			PARTS.map((part) => {
				const options: readonly string[] = EXPLORER_OPTIONS[part];
				const value = given?.[part];

				return [
					part,
					value !== undefined && options.includes(value)
						? value
						: options[0],
				];
			}),
		),
		tint: given?.tint ?? true,
	}) as ExplorerLook;

/** The styles to start from. */
export const EXPLORER_STYLES = {
	vektora: readExplorer(),
	classic: {
		arrows: 'chevron',
		folders: 'pack',
		guides: 'always',
		icons: 'vscode',
		rows: 'compact',
		selection: 'full',
		status: 'letter',
		tint: true,
	},
	clear: {
		arrows: 'chevron',
		folders: 'pack',
		guides: 'hover',
		icons: 'material',
		rows: 'normal',
		selection: 'card',
		status: 'badge',
		tint: true,
	},
	plain: {
		arrows: 'chevron',
		folders: 'pack',
		guides: 'none',
		icons: 'symbols',
		rows: 'compact',
		selection: 'card',
		status: 'letter',
		tint: true,
	},
	soft: {
		arrows: 'triangle',
		folders: 'pack',
		guides: 'branches',
		icons: 'catppuccin',
		rows: 'roomy',
		selection: 'card',
		status: 'icon',
		tint: false,
	},
} as const satisfies Record<string, ExplorerLook>;

export type ExplorerStyle = keyof typeof EXPLORER_STYLES;

export const EXPLORER_STYLE_NAMES = Object.keys(
	EXPLORER_STYLES,
) as ExplorerStyle[];

/**
 * The style a look is, when nothing of it was changed.
 *
 * @param look - the look
 *
 * @returns the style; nothing for one of the person's own
 */
export const styleOf = (look: ExplorerLook) =>
	EXPLORER_STYLE_NAMES.find((name) =>
		([...PARTS, 'tint'] as const).every(
			(part) => EXPLORER_STYLES[name][part] === look[part],
		),
	);

/**
 * Which lines go on under each row, when the tree is drawn with branches: the line of a
 * level goes on while there is another one of that level further down.
 *
 * @param depths - how deep each row is, in order
 *
 * @returns for each row, whether the line of each level over it goes on
 */
export const branchesOf = (depths: readonly number[]) => {
	const lines: boolean[][] = [];
	/** Whether something of each depth comes under the row being looked at. */
	let below: boolean[] = [];

	for (let index = depths.length - 1; index >= 0; index -= 1) {
		const depth = depths[index]!;

		lines[index] = Array.from(
			{ length: depth },
			(_, level) => below[level + 1] ?? false,
		);
		// what is deeper than this row is inside it, and says nothing of the ones over it
		below = below.slice(0, depth);
		below[depth] = true;
	}

	return lines;
};
