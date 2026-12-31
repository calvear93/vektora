/**
 * What Claude asks the person, as a card tells it: what it wants to do, how much it is
 * worth a second look, and what the answers mean.
 */
import { type Ask } from '../../../ipc/ipc.model.ts';

/** What an ask is about: it decides what its card shows. */
export type AskKind =
	| 'app'
	| 'command'
	| 'edit'
	| 'fetch'
	| 'other'
	| 'plan'
	| 'question'
	| 'read'
	| 'write';

/** Why what is asked deserves a second look. */
export type Risk =
	| 'admin'
	| 'delete'
	| 'discard'
	| 'disk'
	| 'hidden'
	| 'history'
	| 'long'
	| 'private'
	| 'remote-code'
	| 'sandbox';

/** A question of Claude, with what it offers. */
export interface AskQuestion {
	header: string;
	isMultiple: boolean;
	options: Array<{ description: string; label: string }>;
	question: string;
}

/** A line of a change: added, removed, or as it was. */
export interface ChangeLine {
	kind: 'added' | 'removed' | 'same';
	text: string;
}

const KINDS: Record<string, AskKind> = {
	AskUserQuestion: 'question',
	Bash: 'command',
	Edit: 'edit',
	ExitPlanMode: 'plan',
	MultiEdit: 'edit',
	NotebookEdit: 'edit',
	PowerShell: 'command',
	Read: 'read',
	WebFetch: 'fetch',
	WebSearch: 'fetch',
	Write: 'write',
	// one that is looked at among the differences
	'vektora:proposal': 'edit',
};

/** What the app is asked for comes with this before its name. */
export const APP_PREFIX = 'vektora:';

/** A command this long is not read at a glance. */
const LONG_COMMAND = { chars: 480, lines: 8 };

/** The most lines compared one by one: past them, all that was goes and all that is comes. */
const COMPARED = 600;

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** A field of what a tool is given, as text. */
export const fieldOf = (ask: Ask, name: string) => textOf(ask.input[name]);

/**
 * What an ask is about.
 *
 * @param ask - the ask
 *
 * @returns its kind
 */
export const askKind = (ask: Ask): AskKind =>
	KINDS[ask.tool] ?? (ask.tool.startsWith(APP_PREFIX) ? 'app' : 'other');

/* what draws nothing, or turns around what is read: the person would allow something
   else than what they see */
const HIDDEN =
	// eslint-disable-next-line no-control-regex, regexp/letter-case, regexp/no-control-character, no-misleading-character-class -- they are what is looked for
	/[\u0000-\u0008\u000b-\u001f\u007F-\u009f\u00AD\u034f\u061C\u115f\u1160\u17b4\u17B5\u180e\u200B-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\uFEFF\uffa0\u{E0000}-\u{e0fff}]/gu;

/**
 * A text with what cannot be seen written out, so it is read as it is.
 *
 * @param text - the text
 *
 * @returns the text to show
 */
export const visibleText = (text: string) =>
	text
		.replaceAll('\r\n', '\n')
		.replaceAll(
			HIDDEN,
			(letter) =>
				String.raw`\u{${letter.codePointAt(0)!.toString(16).toUpperCase()}}`,
		);

/** What a command does that is hard to undo, or runs what nobody read. */
const DANGERS: ReadonlyArray<[Risk, RegExp]> = [
	[
		'history',
		/\bgit\b[^\n&;|]+\bpush\b[^\n&;|]*(?:\s--force(?:-with-lease)?\b|\s-[a-z]*f\b|\s--delete\b|\s\+\S)|\bgit\b[^\n&;|]+\b(?:filter-branch|filter-repo|reflog\s+expire)\b/iu,
	],
	[
		'discard',
		/\bgit\b[^\n&;|]+\b(?:reset\s[^\n&;|]*--hard|clean\s[^\n&;|]*-[a-z]*f|checkout\s+(?:--\s|\.)|restore\s|stash\s+(?:clear|drop)|branch\s+-D)/u,
	],
	[
		'remote-code',
		/\b(?:curl|invoke-restmethod|invoke-webrequest|irm|iwr|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|da|fi|z)?(?:sh|iex|python\d?|node|powershell|pwsh)\b|\b(?:iex|invoke-expression)\b|\bbase64\s[^\n|]*(?:--decode|-d)[^\n]*\|/iu,
	],
	[
		'disk',
		/\b(?:mkfs(?:\.\w+)?|diskpart|fdisk|format\s+[a-z]:|clear-disk|format-volume)\b|\bdd\s[^\n]*\bof=/iu,
	],
	[
		'delete',
		/(?:^|[\s"&'(;`|])(?:del|erase|rd|remove-item|ri|rm|rmdir|shred|unlink)\s|\bfind\s[^\n]*-delete\b|\b(?:drop|truncate)\s+(?:database|schema|table)\b|\bdelete\s+from\b/iu,
	],
	[
		'admin',
		/(?:^|[\s&(;|])(?:doas|runas|su|sudo)\s|\b(?:chmod\s+(?:-r\s+)?777|icacls|takeown|reg\s+(?:add|delete)|crontab|restart-computer|schtasks|set-executionpolicy|shutdown)\b|--dangerously-skip-permissions/iu,
	],
];

/** How much of a command is gone through: what is longer is told to be long. */
const LOOKED = 2000;

/** Files with what only the person should know, or that change what Claude may do. */
const PRIVATE =
	/(?:^|[\s"'/:=\\])(?:\.env(?:\.[\w-]+)?|\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.npmrc|\.netrc|id_(?:ecdsa|ed25519|rsa)|[\w\-.]+\.(?:key|p12|pem|pfx)|credentials(?:\.json)?|\.claude[/\\]settings(?:\.local)?\.json|\.claude\.json)(?=$|[\s"&')/:;\\|])/iu;

/** The files a tool is given, by the names tools give them. */
const pathOf = (ask: Ask) =>
	fieldOf(ask, 'file_path') ||
	fieldOf(ask, 'notebook_path') ||
	fieldOf(ask, 'path');

/** A request Claude wants to send, whole, as it is written in a file of requests. */
const requestOf = (ask: Ask) => {
	const { headers } = ask.input;
	const url = fieldOf(ask, 'url');

	if (ask.tool !== `${APP_PREFIX}send_request`) return '';

	return [
		`${fieldOf(ask, 'method')} ${url}`,
		...Object.entries(
			headers && typeof headers === 'object' ? headers : {},
		).map(([name, value]) => `${name}: ${String(value)}`),
		...(fieldOf(ask, 'body') ? ['', fieldOf(ask, 'body')] : []),
	].join('\n');
};

/** The command of an ask, when it is one, or the request it sends. */
export const commandOf = (ask: Ask) =>
	fieldOf(ask, 'command') || fieldOf(ask, 'text') || requestOf(ask);

/**
 * Why what is asked deserves a second look: such an ask is not allowed with one press.
 * It is a help to who reads, not a defence: what it does not know it does not tell.
 *
 * @param ask - the ask
 *
 * @returns the reasons, the most serious first
 */
export const risksOf = (ask: Ask): Risk[] => {
	const command =
		askKind(ask) === 'other' ? JSON.stringify(ask.input) : commandOf(ask);
	const all = `${command}\n${pathOf(ask)}`;
	const start = command.slice(0, LOOKED);
	const risks = DANGERS.filter(([, seen]) => seen.test(start)).map(
		([risk]) => risk,
	);

	if (
		ask.tool === `${APP_PREFIX}send_request` &&
		fieldOf(ask, 'method') === 'DELETE' &&
		!risks.includes('delete')
	)
		risks.push('delete');
	if (PRIVATE.test(all.slice(0, LOOKED)) || PRIVATE.test(pathOf(ask)))
		risks.push('private');
	if (visibleText(all) !== all.replaceAll('\r\n', '\n')) risks.push('hidden');
	if (
		command.length > LONG_COMMAND.chars ||
		command.split('\n').length > LONG_COMMAND.lines
	)
		risks.push('long');
	if (ask.input.dangerouslyDisableSandbox === true) risks.push('sandbox');

	return risks;
};

/**
 * The questions of an ask, read with care: they are written by a model.
 *
 * @param ask - the ask
 *
 * @returns the questions
 */
export const questionsOf = (ask: Ask): AskQuestion[] => {
	const { questions } = ask.input;

	if (!Array.isArray(questions)) return [];

	return questions.flatMap((given: Record<string, unknown>) => {
		const question = textOf(given?.question);

		return question
			? [
					{
						header: textOf(given.header),
						isMultiple: given.multiSelect === true,
						question,
						options: (Array.isArray(given.options)
							? given.options
							: []
						).flatMap((option: Record<string, unknown>) => {
							const label = textOf(option?.label);

							return label
								? [
										{
											label,
											description: textOf(
												option.description,
											),
										},
									]
								: [];
						}),
					},
				]
			: [];
	});
};

/** The lines of two texts, side by side: what stays, what goes and what comes. */
const compareLines = (before: string, after: string): ChangeLine[] => {
	const was = before === '' ? [] : before.split('\n');
	const is = after === '' ? [] : after.split('\n');
	const line =
		(kind: ChangeLine['kind']) =>
		(text: string): ChangeLine => ({ kind, text });

	if (was.length > COMPARED || is.length > COMPARED)
		return [...was.map(line('removed')), ...is.map(line('added'))];

	// how many lines both share from each place on
	const shared = Array.from({ length: was.length + 1 }, () =>
		Array.from({ length: is.length + 1 }, () => 0),
	);

	for (let i = was.length - 1; i >= 0; i--)
		for (let j = is.length - 1; j >= 0; j--)
			shared[i]![j] =
				was[i] === is[j]
					? shared[i + 1]![j + 1]! + 1
					: Math.max(shared[i + 1]![j]!, shared[i]![j + 1]!);

	const lines: ChangeLine[] = [];
	let i = 0;
	let j = 0;

	while (i < was.length || j < is.length)
		if (i < was.length && j < is.length && was[i] === is[j]) {
			lines.push(line('same')(was[i]!));
			i++;
			j++;
		} else if (
			i < was.length &&
			(j >= is.length || shared[i + 1]![j]! >= shared[i]![j + 1]!)
		)
			lines.push(line('removed')(was[i++]!));
		else lines.push(line('added')(is[j++]!));

	return lines;
};

/**
 * What an edit changes, a group of lines for each piece it touches.
 *
 * @param ask - the ask of an edit, or of a file to write
 *
 * @returns the pieces
 */
export const changesOf = (ask: Ask): ChangeLine[][] => {
	const { edits } = ask.input;
	const pieces: unknown[] = Array.isArray(edits) ? edits : [ask.input];

	return pieces.map((given) => {
		const piece = (given ?? {}) as Record<string, unknown>;

		return compareLines(
			visibleText(textOf(piece.old_string)),
			visibleText(
				textOf(piece.new_string) ||
					textOf(piece.content) ||
					textOf(piece.new_source),
			),
		);
	});
};

/** Two texts without the lines they share at their start and at their end. */
const withoutEnds = (before: string, after: string): [string, string] => {
	const linesOf = (text: string) =>
		text === '' ? [] : text.replace(/\r?\n$/u, '').split(/\r?\n/u);
	const was = linesOf(before);
	const is = linesOf(after);
	let start = 0;
	let end = 0;

	while (start < Math.min(was.length, is.length) && was[start] === is[start])
		start++;
	while (
		end < Math.min(was.length, is.length) - start &&
		was.at(-1 - end) === is.at(-1 - end)
	)
		end++;

	return [
		was.slice(start, was.length - end).join('\n'),
		is.slice(start, is.length - end).join('\n'),
	];
};

/**
 * How many lines an edit adds and takes away.
 *
 * @param ask - the ask
 * @param whole - the file before and after it, when that is known: what is written over a
 * file does not say what it had
 *
 * @returns the lines
 */
export const countChanges = (
	ask: Ask,
	whole?: { after: string; before: string },
) => {
	const { content } = ask.input;
	const isWhole = typeof content === 'string';
	const lines = isWhole
		? compareLines(
				...withoutEnds(whole?.before ?? '', whole?.after ?? content),
			)
		: changesOf(ask).flat();
	const count = (what: ChangeLine['kind']) =>
		lines.filter(({ kind }) => kind === what).length;

	return { added: count('added'), removed: count('removed') };
};

/** The name of a file, without its folders. */
const nameOf = (path: string) => path.split(/[/\\]/u).at(-1) ?? path;

/** The file an ask is about, by its name and its whole path. */
export const fileOf = (ask: Ask) => {
	const path = visibleText(pathOf(ask));

	return { name: nameOf(path), path };
};

/** What the card of each tool draws of what it is given. */
const DRAWN: Record<string, readonly string[]> = {
	Bash: ['command', 'description', 'timeout'],
	Edit: ['file_path', 'new_string', 'old_string'],
	ExitPlanMode: ['plan', 'planFilePath'],
	MultiEdit: ['edits', 'file_path'],
	NotebookEdit: ['new_source', 'notebook_path'],
	PowerShell: ['command', 'description', 'timeout'],
	Read: ['file_path'],
	WebFetch: ['prompt', 'url'],
	WebSearch: ['query'],
	Write: ['content', 'file_path'],
};

/**
 * The rest of what a tool is given: what its card does not draw, for the person to know
 * all of what they allow. A tool that is not known here is told whole instead.
 *
 * @param ask - the ask
 *
 * @returns a line for each
 */
export const extrasOf = (ask: Ask): string[] => {
	const drawn = DRAWN[ask.tool];
	const { edits } = ask.input;

	if (!drawn) return [];

	const rest: Record<string, unknown> = {
		...(Array.isArray(edits) &&
			edits.some((piece) => piece?.replace_all === true) && {
				replace_all: true,
			}),
		...Object.fromEntries(
			Object.entries(ask.input).filter(([name]) => !drawn.includes(name)),
		),
	};

	return Object.entries(rest)
		.filter(
			([, value]) =>
				value !== undefined &&
				value !== null &&
				value !== false &&
				value !== '',
		)
		.map(([name, value]) =>
			visibleText(
				`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
			),
		);
};

/** The input of a tool that is not known here, for the person to read it whole. */
export const rawInput = (ask: Ask) =>
	visibleText(JSON.stringify(ask.input, undefined, 2));

/**
 * What an ask is in one line, for a list or a notice.
 *
 * @param ask - the ask
 *
 * @returns the line
 */
export const askLine = (ask: Ask) => {
	const text = {
		app: commandOf(ask) || fieldOf(ask, 'where'),
		command: commandOf(ask),
		edit: fileOf(ask).name,
		fetch: fieldOf(ask, 'url') || fieldOf(ask, 'query'),
		other: ask.tool,
		plan: fieldOf(ask, 'plan').replace(/^#+\s*/u, ''),
		question: questionsOf(ask)[0]?.question ?? '',
		read: fileOf(ask).name,
		write: fileOf(ask).name,
	}[askKind(ask)];

	return visibleText(text).trim().split('\n')[0]!.slice(0, 200);
};

/** What Claude offers to allow from now on, as the person reads it. */
export interface Suggestion {
	/** Its place among what was suggested: what the core is told. */
	index: number;
	/** How long it lasts: this session, or written in the settings of Claude. */
	isKept: boolean;
	kind: 'folder' | 'mode' | 'rule';
	/** The rule, the folder or the mode. */
	what: string;
}

/**
 * What can be allowed from now on: only what Claude itself offers.
 *
 * @param ask - the ask
 *
 * @returns the offers that can be told in a line
 */
export const suggestionsOf = (ask: Ask): Suggestion[] =>
	ask.suggestions.flatMap((given, index): Suggestion[] => {
		const isKept = given.destination !== 'session';
		const list = (value: unknown) => (Array.isArray(value) ? value : []);

		if (given.type === 'addRules' && given.behavior !== 'deny') {
			const rules = list(given.rules).map(
				(rule: Record<string, unknown>) => {
					const content = textOf(rule?.ruleContent);

					return content
						? `${textOf(rule.toolName)}(${content})`
						: textOf(rule?.toolName);
				},
			);

			return rules.length > 0
				? [
						{
							index,
							isKept,
							kind: 'rule',
							what: visibleText(rules.join(', ')),
						},
					]
				: [];
		}
		// a mode that asks for nothing is not offered here
		if (given.type === 'setMode' && given.mode === 'acceptEdits')
			return [{ index, isKept, kind: 'mode', what: given.mode }];
		if (given.type === 'addDirectories') {
			const folders = list(given.directories).map(textOf);

			return folders.length > 0
				? [
						{
							index,
							isKept,
							kind: 'folder',
							what: visibleText(folders.join(', ')),
						},
					]
				: [];
		}

		return [];
	});

/** What answers a question of Claude in its terminal: Enter, Escape, Ctrl+C, a number. */
const ANSWERS =
	// eslint-disable-next-line no-control-regex, regexp/letter-case, regexp/no-control-character -- the keys as a terminal is given them
	/^(?:[\d\u0003\r\u001b]|\u001b\[Z)$/u;

/**
 * Whether a key typed in the terminal answers what Claude asks there: the card is not
 * needed then. Moving through the answers is not answering.
 *
 * @param data - what the terminal sent
 *
 * @returns true when it answers
 */
export const answersInTerminal = (data: string) => ANSWERS.test(data);
