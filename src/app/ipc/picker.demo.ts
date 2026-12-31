/*
 * The lists of Claude Code that change its model and its effort, as its terminal draws
 * them, for the preview: they go along with the arrows, and say what was chosen.
 */

const MODELS = [
	['Default (recommended)', 'Use the default model'],
	['Opus', 'Opus 5.6'],
	['Fable', 'Fable 5.2'],
	['Sonnet', 'Sonnet 5.6'],
	['Haiku', 'Haiku 5.5'],
] as const;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const RULE = '▔'.repeat(60);
const CLEAR = '\u001B[2J\u001B[H';

/** A list that is open: what a key does to it, and what is drawn after. */
export interface DemoPicker {
	/** Takes a key; it gives what is said once something is chosen, or the list is left. */
	take: (key: string) => { said?: string; isOver: boolean };
	draw: () => string;
}

const modelRows = (at: number) => [
	RULE,
	'  Select model',
	'  Your pick is the default for new sessions.',
	'',
	...MODELS.map(
		([name, what], index) =>
			`  ${index === at ? '❯' : ' '} ${index + 1}. ${name.padEnd(24)} ${what}`,
	),
	'',
	'  s to use this session only · enter to save · esc to cancel',
];

const effortRows = (at: number) => {
	const names = EFFORTS.join('     ');
	const point =
		names.indexOf(EFFORTS[at]!) + Math.floor(EFFORTS[at]!.length / 2);
	const line = '─'.repeat(names.length);

	return [
		RULE,
		'  Effort',
		'',
		`     ${line.slice(0, point)}▲${line.slice(point + 1)}`,
		`     ${names}`,
		'',
		at === EFFORTS.length - 1
			? '  ←/→ to adjust · enter to use this session only · esc to cancel'
			: '  ←/→ to adjust · s to use this session only · enter to save · esc to cancel',
	];
};

/**
 * Opens one of the lists.
 *
 * @param command - what was sent to the terminal
 *
 * @returns the list; nothing for any other command
 */
export const demoPicker = (command: string): DemoPicker | undefined => {
	if (command !== '/model' && command !== '/effort') return undefined;

	const isModel = command === '/model';
	const last = (isModel ? MODELS : EFFORTS).length - 1;
	let at = isModel ? 0 : 1;
	/** What came of an arrow: its keys arrive one by one. */
	let sequence = '';

	return {
		draw: () =>
			CLEAR + (isModel ? modelRows(at) : effortRows(at)).join('\r\n'),
		take: (key) => {
			if (key === '\u001B' || sequence) {
				sequence += key;
				if (sequence.length < 3) return { isOver: false };

				const step = /[BC]$/u.test(sequence) ? 1 : -1;

				at = Math.min(last, Math.max(0, at + step));
				sequence = '';

				return { isOver: false };
			}
			if (key !== 's' && key !== '\r') return { isOver: false };

			const here = key === 's' || (!isModel && at === last);
			const scope = here
				? 'for this session only'
				: 'and saved as your default for new sessions';

			return {
				isOver: true,
				said: isModel
					? `❯ /model\r\n  ⎿  Set model to ${MODELS[at]![1]} ${scope}`
					: `❯ /effort\r\n  ⎿  Set effort level to ${EFFORTS[at]} ${scope}`,
			};
		},
	};
};
