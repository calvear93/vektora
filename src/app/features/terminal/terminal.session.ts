import { openLink } from '../browser/browser.store.ts';
import { errorWords } from '../../ipc/error-words.ts';
import {
	createFieldControl,
	type FieldControl,
} from './claude-field.control.ts';
import { type FieldCell, readField } from './claude-field.model.ts';
import { eraseKeys } from './erase-selection.model.ts';
import { toast } from '#libs/ui-core';
import { FitAddon } from '@xterm/addon-fit';
import { SerializeAddon } from '@xterm/addon-serialize';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { type WebglAddon } from '@xterm/addon-webgl';
import { drawLineGlyphs } from './line-glyphs.ts';
import { type FontWeight, type ILink, type ITheme, Terminal } from '@xterm/xterm';
import {
	type AgentActivity,
	type TerminalConfig,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { noteTrouble } from '../system/trouble.ts';
import {
	activityOn,
	isSameWork,
	asksLeave,
	runsClaude,
} from '../agents/bar/claude-screen.model.ts';
import { ligatureRanges } from '../settings/fonts.model.ts';
import { type Launch } from '../workspace/tabs.model.ts';
import { isBoxBroken, isTypedOver, typedNow } from './broken-box.model.ts';
import {
	choiceOn,
	type ClaudeChoice,
	isSameChoice,
} from './claude-choice.model.ts';
import { jobsSaidOn } from './claude-jobs.model.ts';
import { type SessionsScreen } from './claude-sessions.keys.ts';
import { type OffersScreen } from './claude-offers.keys.ts';
import {
	type ClaudeOffers,
	isSameOffers,
	offersOn,
} from './claude-offers.model.ts';
import {
	type ClaudeSessions,
	isSameSessions,
	sessionsOn,
} from './claude-sessions.model.ts';
import {
	type ClaudeSurvey,
	isSameSurvey,
	surveyOn,
} from './claude-survey.model.ts';
import { blinkCursor } from './cursor-blink.model.ts';
import { folderOfNotice, folderOfTitle, folderOfUrl } from './cwd.model.ts';
import { emptyFill } from './fill.ts';
import { type Away, createFollow, movesHistory } from './follow.model.ts';
import { glideNow } from './glide.ts';
import { groundAnswer } from './ground-query.model.ts';
import { inOrder } from './in-order.ts';
import { insertedText } from './insert.model.ts';
import { type LastCommand } from './last-command.store.ts';
import { isNewlineKey, newlineKeys, windowsShellOf } from './newline.model.ts';
import { clipboardText } from './osc-clipboard.model.ts';
import {
	DROP_MAX,
	isPlainPath,
	quotedPath,
	shellKind,
} from '../drop/drop.model.ts';
import { imageTypeOf, pathForShell } from './paste-image.model.ts';
import { remeasureLetters } from './remeasure.ts';
import { createSeeThrough } from './see-through.model.ts';
import { createPromptReader, type PromptLine } from './complete/prompt.reader.ts';
import { createCommandReader, type RanCommand } from './output/commands.reader.ts';
import { createPathLinks, type PathLink } from './output/path-links.ts';
import { textOfRows } from './output/whole-line.ts';
import {
	commandAlert,
	cursorStyleOf,
	longCommandOf,
	noticeOf,
	type TerminalAlert,
} from './terminal-alert.model.ts';
import { findInRows, type TerminalMatch } from './terminal-search.model.ts';
import { resolveColor } from './terminal.theme.ts';

/** The event that tells the text selected in a terminal, as its detail. */
export const TERMINAL_SELECTION = 'vektora:terminal-selection';

/** What a terminal that comes from another window goes on from. */
export interface Adoption {
	ptyId: number;
	snapshot: string;
	/** How many lines over its last one it was being read. */
	linesUp?: number;
}

export interface SessionEvents {
	/** The person went up its history, came back, or something was printed meanwhile. */
	onAway?: (away: Away) => void;
	/** The process ended, with its exit code when the system gave one. */
	onExit: (code: number | null) => void;
	/** The program named its window: the title of its tab. */
	onTitle: (title: string) => void;
	/** What runs in it wants the person: a bell, a notice, a long command that ended. */
	onAlert?: (alert: TerminalAlert) => void;
	/**
	 * Several lines are about to be pasted into a program that takes each as sent
	 * (it has no way to know a pasted text): whether to go on.
	 */
	onManyLines?: (lines: number) => Promise<boolean>;
	/** What is chosen in the box of Claude is not all in sight: it was not copied. */
	onCut?: () => void;
	/** Claude was opened in the terminal, or ended. */
	onClaude?: (isOn: boolean) => void;
	/** What Claude is at, by its screen and its title. */
	onClaudeActivity?: (activity: AgentActivity, isLeave: boolean) => void;
	/** A command ended, for a shell that marks it. */
	onCommandEnd?: (command: LastCommand) => void;
	/** Claude asks how it is doing, on its screen, or it does not any more. */
	onSurvey?: (survey: ClaudeSurvey | undefined) => void;
	/** Claude Code asks something with a list, or does not any more. */
	onChoice?: (choice: ClaudeChoice | undefined) => void;
	/** Claude Code offers its conversations to go on with one, or does not any more. */
	onSessions?: (list: ClaudeSessions | undefined) => void;
	/** Claude Code offers files or commands to write, or does not any more. */
	onOffers?: (list: ClaudeOffers | undefined) => void;
	/** The shell said which folder it is in. */
	onCwd?: (path: string) => void;
	/** A line was sent to the program: it may have changed folder. */
	onEnter?: () => void;
	/** What the person typed, as the program is given it. */
	onKeys?: (data: string) => void;
	/**
	 * What is written at the prompt of its shell, for one that marks where it ends;
	 * nothing while something runs. `turn` tells one prompt from the next.
	 */
	onLine?: (line: PromptLine | undefined, turn: number) => void;
	/** The line that was sent from the prompt with Enter. */
	onRan?: (line: string) => void;
	/** The shell drew its prompt, for one that marks it: also the first one. */
	onPrompt?: () => void;
	/** Its process has its id. */
	onReady?: () => void;
}

export interface SessionOptions {
	/** The pane it is in. */
	paneId?: string;
	config: TerminalConfig;
	events: SessionEvents;
	launch: Launch;
	theme: ITheme;
	/** The process and the screen of a terminal that comes from another window. */
	adopt?: Adoption;
	/** What the terminal itself writes, in the language of the person. */
	texts?: {
		exited: (code: number | null) => string;
		/** Its program could not be started, with what the system said. */
		notStarted: (detail: string) => string;
	};
	/** Drops the grounds its program paints, for the one of the terminal to show. */
	isClear?: boolean;
	/** Whether it runs an agent: Claude, whatever its title says. */
	isAgent?: boolean;
	/**
	 * What a key is to the app: a shortcut of its own (`app`), copy, paste, or nothing.
	 * The terminal does not send those to the program.
	 */
	shortcut: (event: KeyboardEvent) => KeyRole;
	/** Takes a key for what is over the terminal: true when it is not for its program. */
	takesKey?: (event: KeyboardEvent) => boolean;
	/** What Claude says it has in the background was pressed: whether it can be seen. */
	jobs?: { hint: () => string | undefined; open: () => void };
	/** What the pointer over a link is told. */
	linkHint?: (uri: string, isOnClick?: boolean) => string;
	/** The files it names: what a press on one does, and what the pointer is told. */
	paths?: {
		hint: (link: PathLink & { isOnClick?: boolean }) => string;
		open: (link: PathLink, isBeside: boolean) => void;
	};
}

/** How long a list Claude draws again may be in pieces, in milliseconds. */
const MISSES = 250;

/** Whether a terminal paints no ground, for the material of the window to show. */
const isSeeThrough = ({ background }: ITheme) =>
	background?.length === 9 && background.endsWith('00');

/** What a key is to the app; the last two, only in the box of Claude. */
export type KeyRole =
	'app' | 'copy' | 'fieldSelectAll' | 'fieldUndo' | 'paste' | null;

/** How long after the button is let go its program still draws, in milliseconds. */
/** How much a terminal reads of what its process printed before it tells the core. */
const SHOWN_STEP = 256 * 1024;

const LET_GO = 300;

/** How many lines of what scrolled away go with a terminal to another window. */
const SNAPSHOT_LINES = 5000;

/** How many of its lines are looked through to go back to one that was found. */
const REVEAL_LINES = 1000;

/** What waits to be written: a text, or a new line whose keys are not known yet. */
const NEWLINE = Symbol('newline');

/** What waits its turn: keys, a new line, or something that is done with several. */
type Waiting = (() => Promise<void>) | string | typeof NEWLINE;

const DIM = '\u001B[2m';
const RESET = '\u001B[0m';

/**
 * One terminal: the screen (xterm) and the process behind it (a pseudo-terminal of
 * the core). It lives outside React: a tab that is hidden keeps its screen and its
 * process, and comes back as it was.
 *
 * Memory: a hidden terminal gives back its WebGL renderer, the heaviest part of it,
 * and takes a new one when it is shown again.
 */
/**
 * A font weight as the screen takes it; one it would not take gives the usual one.
 *
 * @param weight - `normal`, `bold` or `100` to `900`
 * @param usual - what to use for anything else
 *
 * @returns the weight
 */
const fontWeight = (weight: string, usual: 'bold' | 'normal') =>
	/^(?:[1-9]00|bold|normal)$/u.test(weight) ? (weight as FontWeight) : usual;

/**
 * How the text of a terminal is drawn, from the settings.
 *
 * @param config - the settings of terminals
 *
 * @returns the options of the screen
 */
const fontOptions = (config: TerminalConfig) => ({
	fontFamily: config.fontFamily,
	fontSize: config.fontSize,
	fontWeight: fontWeight(config.fontWeight, 'normal'),
	fontWeightBold: fontWeight(config.fontWeightBold, 'bold'),
	letterSpacing: config.letterSpacing,
	lineHeight: config.lineHeight,
});

/** How the colours and the wheel are taken; the contrast is the one reading asks for. */
const screenOptions = (config: TerminalConfig) => ({
	minimumContrastRatio: config.readableColors ? 4.5 : 1,
	scrollSensitivity: Math.min(Math.max(config.scrollSpeed, 1), 10),
});

/**
 * The console between a program and the terminal, in Windows: what scrolled off its screen
 * does not come back when it grows. Not told so, the terminal takes it back, and the two
 * are some rows apart from then on. The build is the first one that wraps by itself, as the
 * console that comes with the app does.
 */
const CONSOLE = { backend: 'conpty', buildNumber: 21_376 } as const;

const isWindows = () => navigator.userAgent.includes('Windows');

/** How long a program has printed nothing before its screen is looked at. */
const STILL = 400;

/** How long Claude rests before it is told that it does, in milliseconds. */
const RESTS = 1200;

/** How long a program is given to hear of a size before it is told the next one. */
const REDRAW_GAP = 120;

/** How many times in a row a box in pieces is drawn again. */
const REDRAWS = 2;

export class TerminalSession {
	/** Empties the screen and what scrolled off it. */
	clear() {
		this.terminal.clear();
		this.follow.follow();
	}
	/**
	 * Applies new settings to the screen.
	 *
	 * @param config - the settings of terminals
	 */
	configure(config: TerminalConfig) {
		this.options.config = config;
		Object.assign(this.terminal.options, {
			cursorBlink: config.cursorBlink,
			cursorStyle: cursorStyleOf(config.cursorStyle),
			...fontOptions(config),
			...screenOptions(config),
			scrollback: config.scrollback,
		});
		this.joinLigatures(config.fontLigatures);
		// its letters may be of another size now, and away they are not measured: back
		// on show they are. Not at every return: it would draw every tab again
		if (!this.isOnShow()) this.isMeasured = false;
		if (this.element.isConnected) this.loadRenderer();
		this.resize();
	}
	/** Copies what is selected, here or by its program; nothing selected, nothing happens. */
	async copy() {
		if (await this.field?.copy()) return;

		const selection = this.terminal.getSelection() || this.drawn;

		if (selection) await navigator.clipboard.writeText(selection);
	}
	/** Ends its process and frees its screen. */
	dispose() {
		if (this.isDisposed) return;

		this.isDisposed = true;
		if (this.ptyId !== undefined) void ipc().ptyKill(this.ptyId);
		this.ptyId = undefined;
		this.letGoOfAll();
	}
	/** Lets go of what it listens to and draws, whether it ends or goes to another window. */
	private letGoOfAll() {
		globalThis.removeEventListener('pointerup', this.letGo);
		clearTimeout(this.checking);
		clearTimeout(this.resting);
		this.field?.dispose();
		this.unmount();
		this.blink?.dispose();
		this.terminal.dispose();
	}
	exited(code: number | null) {
		this.ptyId = undefined;
		this.tellSurvey(undefined);
		this.tellChoice(undefined);
		this.tellSessions(undefined);
		const detail = code === null ? '' : ` with code ${code}`;
		const said =
			this.options.texts?.exited(code) ?? `process exited${detail}`;

		this.terminal.write(`\r\n${DIM}[${said}]${RESET}\r\n`);
		this.options.events.onExit(code);
	}
	/** Whether its process was asked for: it goes on with nothing showing it. */
	get isStarted() {
		return this.hasStarted;
	}
	/**
	 * The lines it holds that have a text, the last ones first.
	 *
	 * @param query - the text
	 * @param limit - how many lines to give
	 *
	 * @returns the lines, and where each is
	 */
	find(query: string, limit: number) {
		return findInRows(
			this.terminal.buffer.active,
			this.terminal.cols,
			query,
			limit,
		);
	}
	focus() {
		this.terminal.focus();
	}
	/**
	 * Writes a text where the person writes, as if they pasted it: it is not sent. A
	 * program that does not know a pasted text from a typed one gets it in one line, as
	 * each of its breaks would send what is before it.
	 *
	 * @param text - the text
	 */
	insert(text: string) {
		const { bracketedPasteMode } = this.terminal.modes;

		this.terminal.paste(insertedText(text, bracketedPasteMode));
	}
	/**
	 * Shows the terminal in an element of the page, and starts its process the first
	 * time.
	 *
	 * @param container - where it is drawn
	 */
	mount(container: HTMLElement) {
		if (this.isDisposed) return;

		container.append(this.element);

		if (!this.isOpen) {
			this.terminal.open(this.element);
			this.isOpen = true;
			this.blink = blinkCursor(this.element);
			this.terminal.onCursorMove(() => this.blink?.wake());
			this.joinLigatures(this.options.config.fontLigatures);
			this.field = this.createField();
		}

		this.loadRenderer();
		this.resize();
		this.follow.retry();
		void this.start();
	}
	/**
	 * Repaints the terminal in the colours of the app.
	 *
	 * @param theme - the colours
	 */
	paint(theme: ITheme) {
		this.terminal.options.allowTransparency = isSeeThrough(theme);
		this.terminal.options.theme = theme;
		if (!this.isOnShow()) this.isMeasured = false;
		if (this.element.isConnected) this.loadRenderer();
	}
	/**
	 * Types what the clipboard holds, as pasted text; an image, when it holds no
	 * text, is kept as a file and its path is what is typed.
	 */
	async paste() {
		if (this.options.config.pasteImages) {
			if (await this.pasteCopied()) return;

			try {
				for (const item of await navigator.clipboard.read()) {
					const type = imageTypeOf(item.types);

					if (type)
						return await this.pasteImage(await item.getType(type));
				}
			} catch {
				// a clipboard that cannot be read as more than text is read as text
			}
		}

		const text = await navigator.clipboard.readText();

		if (text) await this.pasteText(text);
	}
	/**
	 * Types where the files copied in the file manager are, as the shell takes a path.
	 *
	 * @returns whether there were any
	 */
	private async pasteCopied() {
		const paths = (
			await ipc()
				.clipboardFiles()
				.catch(() => [])
		)
			.filter(isPlainPath)
			.slice(0, DROP_MAX);
		const shell = shellKind(this.options.launch.command);

		if (paths.length > 0 && !this.isDisposed)
			this.terminal.paste(
				paths.map((path) => quotedPath(path, shell)).join(' '),
			);

		return paths.length > 0;
	}
	/**
	 * Pastes a text. Several lines, into a program that would run each as it comes,
	 * are asked about first.
	 *
	 * @param text - the text
	 */
	private async pasteText(text: string) {
		const lines = text.trimEnd().split(/\r\n|\r|\n/u).length;
		const isAsked =
			lines > 1 &&
			!this.terminal.modes.bracketedPasteMode &&
			this.options.events.onManyLines !== undefined;

		if (isAsked && !(await this.options.events.onManyLines?.(lines)))
			return;
		if (!this.isDisposed) this.terminal.paste(text);
	}
	/**
	 * Tells that its process ended. Called by the registry, which hears it from the
	 * core.
	 *
	 * @param code - the exit code, when the system gave one
	 */
	/**
	 * Lets go of its process without ending it, for another window to take: what it
	 * prints from now on is kept by the core.
	 *
	 * @returns its process and its screen; no process when it never ran or it ended
	 */
	async release(): Promise<Partial<Adoption> & { snapshot: string }> {
		const { ptyId } = this;
		let isHeld = false;

		if (ptyId !== undefined)
			isHeld = await ipc()
				.ptyDetach(ptyId)
				.then(
					() => true,
					() => false,
				);

		let snapshot = '';
		const { baseY, viewportY } = this.terminal.buffer.active;
		const linesUp = this.follow.isFollowing ? 0 : baseY - viewportY;

		if (this.isOpen) {
			const serialize = new SerializeAddon();

			this.terminal.loadAddon(serialize);
			snapshot = serialize.serialize({ scrollback: SNAPSHOT_LINES });
		}

		this.isDisposed = true;
		this.ptyId = undefined;
		this.letGoOfAll();

		return { linesUp, ptyId: isHeld ? ptyId : undefined, snapshot };
	}
	/** Whether it is on the page, with a size. */
	private isOnShow() {
		return this.element.isConnected && this.element.clientWidth > 0;
	}
	/** Makes its grid fill the element it is in. */
	resize() {
		// a hidden element has no size: fitting it would give a terminal of one column
		if (
			this.isOpen &&
			this.element.isConnected &&
			this.element.clientWidth > 0
		) {
			// what it measured while it was away is of no use: see remeasureLetters
			if (!this.isMeasured) {
				this.isMeasured = true;
				if (!this.webgl) remeasureLetters(this.terminal);
			}

			const next = this.fit.proposeDimensions();

			if (next) emptyFill(this.terminal, next.cols);
			this.fit.fit();
			this.follow.retry();
		}
	}
	/**
	 * Goes to a place that was found, and marks it. What was written since, or another
	 * width, may have moved it: it goes to the same line, the nearest one.
	 *
	 * @param query - the text that was looked for
	 * @param match - the place
	 */
	reveal(query: string, match: TerminalMatch) {
		const [place = match] = this.find(query, REVEAL_LINES)
			.filter(({ text }) => text === match.text)
			.toSorted(
				(one, other) =>
					Math.abs(one.row - match.row) -
					Math.abs(other.row - match.row),
			);

		// it is the person who goes there
		this.follow.touch();
		this.glide(0);
		// with some of its history over it, to be read in its place
		this.terminal.scrollToLine(
			Math.max(place.row - Math.floor(this.terminal.rows / 3), 0),
		);
		// it is marked, not chosen by the person: it is not copied
		this.isRevealing = true;
		this.terminal.select(place.column, place.row, place.length);
		this.isRevealing = false;
	}
	/**
	 * What is on the screen, row by row, and the title its program gave it.
	 *
	 * @returns the title and the rows
	 */
	screen() {
		const rows = this.cells().map((cells) => ({
			firm: cells
				.map(({ isDim, text }) => (isDim ? ' ' : text))
				.join('')
				.trimEnd(),
			text: cells
				.map(({ text }) => text)
				.join('')
				.trimEnd(),
		}));

		return { rows, title: this.title };
	}
	/**
	 * What is seen of the terminal now, wherever its history is at, and where on the page.
	 *
	 * @returns the rows and the place of the first one; nothing when it is not drawn
	 */
	place() {
		const box = this.element
			.querySelector('.xterm-screen')
			?.getBoundingClientRect();
		const { cols, rows } = this.terminal;

		if (!box || box.height === 0) return undefined;

		return {
			columnWidth: box.width / cols,
			left: box.left,
			rowHeight: box.height / rows,
			top: box.top,
		};
	}
	/** What is seen of it, row by row, and where each one is on the page. */
	viewed() {
		const place = this.place();
		const buffer = this.terminal.buffer.active;

		return place && {
			...place,
			rows: Array.from(
				{ length: this.terminal.rows },
				(_, index) =>
					buffer
						.getLine(buffer.viewportY + index)
						?.translateToString(true) ?? '',
			),
		};
	}
	/**
	 * The command that ended a point of the page is on, or on what it wrote.
	 *
	 * @param y - the point, from the top of the page
	 *
	 * @returns the command, with its first and its last row on the screen
	 */
	commandAt(y: number) {
		const place = this.place();

		if (!place) return undefined;

		const { viewportY } = this.terminal.buffer.active;
		const row = Math.floor((y - place.top) / place.rowHeight);

		if (row < 0 || row >= this.terminal.rows) return undefined;

		const command = this.commands.at(viewportY + row);

		return (
			command && {
				command,
				first: Math.max(0, command.first - viewportY),
				last: Math.min(this.terminal.rows - 1, command.last - viewportY),
			}
		);
	}
	/** What a command wrote. */
	outputOf({ last, wrote }: RanCommand) {
		return textOfRows(this.terminal, wrote, last);
	}
	/**
	 * Runs a line at the prompt, when it waits with nothing written.
	 *
	 * @param command - the line
	 *
	 * @returns whether it was sent
	 */
	runAgain(command: string) {
		const line = this.prompt.read();

		if (!line || line.text.trim() || line.isInside) return false;

		this.type(`${command}\r`);

		return true;
	}
	/**
	 * The rows around one of the screen that are as asked, the ones that are not seen too.
	 *
	 * @param row - the row of the screen, from 0
	 * @param isPart - whether a row goes with it
	 *
	 * @returns the rows, with what is bold between two asterisks, and how wide they may be
	 */
	rowsAround(row: number, isPart: (text: string) => boolean) {
		const buffer = this.terminal.buffer.active;
		const at = buffer.viewportY + row;
		const textOf = (y: number) =>
			buffer.getLine(y)?.translateToString(true) ?? '';
		let first = at;
		let last = at;

		while (first > 0 && isPart(textOf(first - 1))) first -= 1;
		while (last < buffer.length - 1 && isPart(textOf(last + 1))) last += 1;

		return {
			columns: this.terminal.cols,
			rows: Array.from({ length: last - first + 1 }, (_, index) =>
				this.boldText(first + index),
			),
		};
	}
	/** The text of a row, with what is bold as Markdown has it. */
	private boldText(y: number) {
		const line = this.terminal.buffer.active.getLine(y);
		let text = '';
		let bold = '';
		const close = () => {
			// the blanks at its ends are left out: with them it would not be bold
			const words = bold.trim();

			text += words ? bold.replace(words, () => `**${words}**`) : bold;
			bold = '';
		};

		for (let x = 0; x < (line?.length ?? 0); x += 1) {
			const cell = line!.getCell(x);

			// the second half of a wide letter: it was read with the first
			if (!cell || cell.getWidth() === 0) continue;

			const letter = cell.getChars() || ' ';

			if (cell.isBold()) bold += letter;
			else {
				close();
				text += letter;
			}
		}
		close();

		return text.trimEnd();
	}
	/** The cells of the screen, row by row. */
	private cells(): FieldCell[][] {
		const buffer = this.terminal.buffer.active;

		return Array.from({ length: this.terminal.rows }, (_, index) => {
			const line = buffer.getLine(buffer.baseY + index);

			return Array.from({ length: line?.length ?? 0 }, (__, x) => {
				const cell = line?.getCell(x);
				// the second half of a wide character: it was read with the first
				const isRest = cell?.getWidth() === 0;

				return {
					isDim: Boolean(cell?.isDim()),
					text: isRest ? '' : cell?.getChars() || ' ',
				};
			});
		});
	}
	selectAll() {
		this.terminal.selectAll();
	}
	/**
	 * What the terminal holds, as text: its history and its screen.
	 *
	 * @returns its lines, the empty ones at the end left out
	 */
	text() {
		return textOfRows(
			this.terminal,
			0,
			this.terminal.buffer.active.length - 1,
		);
	}
	/**
	 * Sends its process what a person would type.
	 *
	 * @param text - the text; a carriage return sends the line
	 */
	type(text: string) {
		this.follow.follow();
		this.write(text);
	}
	/** Goes down to its last line, and stays there. */
	toEnd() {
		this.follow.follow();
	}
	/** Takes the terminal off the page; its process goes on. */
	unmount(from?: HTMLElement) {
		// shown in two places (a flow, and its own tab), it is in the last one that took
		// it: the other one going away leaves it there
		if (from && this.element.parentElement !== from) return;

		this.element.remove();
		this.dropWebgl();
	}
	/**
	 * Decides what the terminal does with a key.
	 *
	 * @param event - the key
	 *
	 * @returns false when the terminal must leave it alone
	 */
	private handleKey(event: KeyboardEvent) {
		if (event.type !== 'keydown') return true;
		if (movesHistory(event)) this.follow.touch();

		const role = this.options.shortcut(event);

		if (role === 'copy') {
			event.preventDefault();
			void this.copy();

			return false;
		}
		// `app`: it goes on to the page. `paste`: the browser pastes into the terminal's
		// own field, which xterm reads; neither reaches the program as a key
		if (role === 'app' || role === 'paste') return false;
		if (this.options.takesKey?.(event)) {
			event.preventDefault();

			return false;
		}
		// out of the box of Claude these keys are of the program
		if (
			(role === 'fieldSelectAll' && this.field?.selectAll()) ||
			(role === 'fieldUndo' && this.field?.undo()) ||
			this.field?.key(event)
		) {
			event.preventDefault();

			return false;
		}

		// a new line in what is being written: Enter alone would send it. The browser is
		// stopped too, or xterm would send the Enter with the character of the key
		if (isNewlineKey(event)) {
			event.preventDefault();
			void this.newline();

			return false;
		}

		const isControl = event.ctrlKey && !event.altKey && !event.metaKey;
		const key = event.key.toLowerCase();

		// Ctrl+C copies while something is selected; otherwise it interrupts, as always
		if (isControl && key === 'c' && this.terminal.hasSelection()) {
			void this.copy();
			this.terminal.clearSelection();

			return false;
		}
		if (isControl && key === 'v') return false;

		// what is selected in the line being written goes with the key that erases:
		// selected anywhere else, the key is the program's, as always
		const isPlain =
			!event.ctrlKey &&
			!event.altKey &&
			!event.metaKey &&
			!event.shiftKey;

		if (isPlain && (key === 'delete' || key === 'backspace')) {
			const keys = this.eraseSelected();

			if (keys) {
				event.preventDefault();
				this.terminal.clearSelection();
				this.write(keys);

				return false;
			}
		}

		return true;
	}
	/** The keys that erase what is selected, when it is in the line being written. */
	private eraseSelected() {
		const { active } = this.terminal.buffer;
		const range = this.terminal.getSelectionPosition();

		// a program that draws its own screen (an editor) has its own selection
		if (!range || active.type !== 'normal') return undefined;

		const cursor = { x: active.cursorX, y: active.baseY + active.cursorY };
		/** Where the text of a row ends: what is after it is the empty screen. */
		const endOf = (row: number) => {
			const line = active.getLine(row);
			let end = line?.length ?? 0;

			while (
				end > 0 &&
				!line
					?.getCell(end - 1)
					?.getChars()
					.trim()
			)
				end -= 1;

			return row === cursor.y ? Math.max(end, cursor.x) : end;
		};

		return eraseKeys({
			appCursor: this.terminal.modes.applicationCursorKeysMode,
			columns: this.terminal.cols,
			cursor,
			// as xterm keeps them: from 0, and the end is the cell after the last one
			end: range.end,
			isWrapped: (row) => active.getLine(row)?.isWrapped ?? false,
			start: range.start,
			textOf: (row, from, to) => {
				const isLast = !(active.getLine(row + 1)?.isWrapped ?? false);

				return (
					active
						.getLine(row)
						?.translateToString(
							false,
							from,
							isLast ? Math.min(to, endOf(row)) : to,
						) ?? ''
				);
			},
		});
	}
	/**
	 * Has the screen draw the characters of a ligature together, or each in its cell.
	 *
	 * @param isOn - ligatures are wanted
	 */
	private joinLigatures(isOn: boolean) {
		// a screen takes a joiner once it is open; it is given its own then
		if (!this.isOpen || isOn === (this.ligatures !== undefined)) return;

		if (this.ligatures === undefined) {
			this.ligatures =
				this.terminal.registerCharacterJoiner(ligatureRanges);
		} else {
			this.terminal.deregisterCharacterJoiner(this.ligatures);
			this.ligatures = undefined;
		}
	}
	private loadRenderer() {
		const { fontLigatures, renderer } = this.options.config;

		// the DOM renderer spaces each character apart, which keeps a font from
		// joining them: ligatures are drawn by the GPU one. But that one paints a solid
		// ground under each dimmed letter, black where the terminal has none: the
		// material of the window is only let through by the DOM renderer
		if (
			(renderer !== 'webgl' && !fontLigatures) ||
			isSeeThrough(this.terminal.options.theme ?? {})
		) {
			this.dropWebgl();

			return;
		}
		if (this.webgl) return;

		void this.loadWebgl();
	}

	/** How long the screen takes to get where it is sent. */
	private glide(ms: number) {
		if (this.terminal.options.smoothScrollDuration !== ms)
			this.terminal.options.smoothScrollDuration = ms;
	}

	/**
	 * Gives back what the GPU draws it with. The context is let go of at once: left to be
	 * collected, going fast over many tabs would pile them up until the browser takes
	 * back one that is on show.
	 */
	private dropWebgl() {
		if (!this.webgl) return;

		// what draws it as text is made now: off the page, it measures nothing
		if (!this.isOnShow()) this.isMeasured = false;

		const drawn = [...this.element.querySelectorAll('canvas')];

		this.webgl.dispose();
		this.webgl = undefined;
		for (const canvas of drawn)
			canvas
				.getContext('webgl2')
				?.getExtension('WEBGL_lose_context')
				?.loseContext();
	}

	/** Has the GPU draw it. Who does not use it does not read its code. */
	private async loadWebgl() {
		const { WebglAddon } = await import('@xterm/addon-webgl');

		// it was hidden, closed or drawn by it meanwhile
		if (this.webgl || this.isDisposed || !this.element.isConnected) return;
		// or the window became see-through, which the GPU does not draw
		if (isSeeThrough(this.terminal.options.theme ?? {})) return;

		try {
			const webgl = new WebglAddon();

			this.terminal.loadAddon(webgl);
			this.webgl = webgl;
		} catch {
			// no WebGL here: the DOM renderer of xterm draws it
		}
	}

	/**
	 * Types a new line that does not send what is written. What a shell of Windows
	 * takes depends on whether something runs in it, which the core is asked: what is
	 * typed meanwhile waits, so it goes after.
	 */
	private newline() {
		if (this.held) return void this.held.push(NEWLINE);

		const shell = windowsShellOf(this.options.launch.command);

		if (!shell) return void this.send(newlineKeys(shell, false));

		void this.during(() => this.giveNewline());
	}

	private async giveNewline() {
		const shell = windowsShellOf(this.options.launch.command);
		const busy = shell
			? await ipc()
					.sessionsBusy()
					.catch((): number[] => [])
			: [];

		this.send(
			newlineKeys(
				shell,
				this.ptyId !== undefined && busy.includes(this.ptyId),
			),
		);
	}

	/**
	 * Keeps an image as a file and types where it is, as the shell takes a path.
	 * Nothing is run: the person sends the line.
	 *
	 * @param image - the image, as the clipboard gives it
	 */
	private async pasteImage(image: Blob) {
		try {
			const path = await ipc().pasteImage(
				new Uint8Array(await image.arrayBuffer()),
			);

			this.terminal.paste(
				pathForShell(path, this.options.launch.command),
			);
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});
		}
	}

	/** Has what is typed wait until something is done, and then goes on with it. */
	private async during(task: () => Promise<unknown>) {
		const { held } = this;

		// another one is being done: it goes after it, and after what was typed meanwhile
		if (held)
			return new Promise<void>((resolve) => {
				held.push(async () => {
					await task().catch(() => undefined);
					resolve();
				});
			});

		const waiting: Waiting[] = [];

		this.held = waiting;
		await task().catch(() => undefined);
		// what is typed while these are given waits too: it goes after them
		for (const next of waiting)
			if (next === NEWLINE) await this.giveNewline();
			else if (typeof next === 'string') this.give(next);
			else await next();
		this.held = undefined;
	}

	/** What edits the box a person writes to Claude in. */
	private createField() {
		return createFieldControl({
			color: () => this.terminal.options.theme?.selectionBackground ?? '',
			during: (task) => this.during(task),
			element: this.element,
			focus: () => {
				this.terminal.clearSelection();
				this.terminal.focus();
			},
			grid: () => {
				const { baseY, viewportY } = this.terminal.buffer.active;

				return {
					columns: this.terminal.cols,
					rows: this.terminal.rows,
					up: baseY - viewportY,
				};
			},
			isAppCursor: () => this.terminal.modes.applicationCursorKeysMode,
			isOn: () =>
				this.options.config.claudeField &&
				(this.isClaude || Boolean(this.options.isAgent)) &&
				this.ptyId !== undefined,
			onCut: () => this.options.events.onCut?.(),
			onSelect: (text, isDone) => {
				globalThis.dispatchEvent(
					new CustomEvent(TERMINAL_SELECTION, { detail: text }),
				);
				if (text && isDone && this.options.config.copyOnSelect)
					void this.field?.copy().catch(() => undefined);
			},
			read: () => {
				const { active } = this.terminal.buffer;

				return readField({
					columns: this.terminal.cols,
					cursor: { x: active.cursorX, y: active.cursorY },
					rows: this.cells(),
				});
			},
			send: (keys) => void this.send(keys),
		});
	}

	private print(bytes: Uint8Array) {
		const { length } = bytes;

		// the ground of what the person is selecting is the selection
		this.terminal.write(
			this.seeThrough?.(bytes, this.isPressed) ?? bytes,
			// read by the terminal: the core is told, and sends no more than it can take
			() => {
				this.tellShown(length);
				this.follow.wrote();
				this.checkBox();
				this.lookForOffers();
				this.field?.draw();
			},
		);
	}

	/**
	 * Looks, once its program stops printing, at the box a person writes to Claude in,
	 * and has it drawn again when it is in pieces.
	 */
	private checkBox() {
		if (!this.isClaude && !this.options.isAgent) return;

		clearTimeout(this.checking);
		this.checking = setTimeout(() => {
			if (this.isDisposed) return;

			const { rows } = this.screen();
			const texts = rows.map(({ text }) => text);
			const isBroken =
				isBoxBroken(texts) || isTypedOver(texts, this.typing);

			// a couple of times for each time it breaks: what does not put it right is
			// not repeated for ever
			if (!isBroken) this.redraws = 0;
			else if (this.redraws < REDRAWS) {
				this.redraws += 1;
				void this.redraw();
			}
			this.tellSurvey(surveyOn(rows));
			this.tellChoice(choiceOn(rows));
			this.lookForSessions();
			this.tellActivity();
		}, STILL);
	}

	/**
	 * Tells what Claude is at, by what it shows now. Its title rests for a moment between
	 * two things it does: that it rests is told when it still does a while after.
	 */
	private tellActivity(isSure = false) {
		if (!this.isClaude || this.isDisposed) return;

		const { rows, title } = this.screen();
		const activity = activityOn(title, rows);

		const isLeave = activity === 'waiting' && asksLeave(rows);

		// it goes on: what was going to be told of its rest is of before
		if (activity && activity !== 'idle') {
			clearTimeout(this.resting);
			this.resting = undefined;
		}
		if (
			!activity ||
			(activity === this.activity && isLeave === this.isLeave)
		)
			return;
		if (activity === 'idle' && this.activity !== undefined && !isSure) {
			this.resting ??= setTimeout(() => {
				this.resting = undefined;
				this.tellActivity(true);
			}, RESTS);

			return;
		}

		this.activity = activity;
		this.isLeave = isLeave;
		this.options.events.onClaudeActivity?.(activity, isLeave);
	}

	private tellSurvey(survey: ClaudeSurvey | undefined) {
		if (isSameSurvey(this.survey, survey)) return;

		this.survey = survey;
		this.options.events.onSurvey?.(survey);
	}

	/**
	 * Answers what Claude asks of itself, with one of the keys it says. The screen is read
	 * again first: with the question gone, or with something in the box, the key would be
	 * written in it.
	 *
	 * @param key - the key
	 *
	 * @returns whether it was answered
	 */
	answerSurvey(key: string) {
		const survey = surveyOn(this.screen().rows);

		if (!survey?.isFree || !survey.options.some((one) => one.key === key)) {
			this.tellSurvey(survey);

			return false;
		}
		if (survey.cursor === undefined) return this.send(key);

		void this.chooseInSurvey(
			survey,
			survey.options.find((one) => one.key === key)!.label,
		);

		return true;
	}

	/**
	 * Goes along the menu of a question to an answer, and takes it. One of them gives the
	 * session away: each step waits to be seen on the screen, and Enter is only sent with
	 * the cursor on the answer that was asked for.
	 */
	private async chooseInSurvey(asked: ClaudeSurvey, label: string) {
		if (this.isChoosing) return;

		this.isChoosing = true;
		try {
			for (let steps = 0; steps <= asked.options.length; steps++) {
				const survey = surveyOn(this.screen().rows);
				const at = survey?.options.findIndex(
					({ key }) => key === survey.cursor,
				);
				const to = survey?.options.findIndex(
					(one) => one.label === label,
				);

				if (
					this.isDisposed ||
					survey?.question !== asked.question ||
					at === undefined ||
					to === undefined ||
					to === -1
				)
					return;
				if (at === to) {
					this.send('\r');

					return;
				}
				this.send(at < to ? '\u001B[B' : '\u001B[A');
				if (!(await this.hasMoved(survey.cursor))) return;
			}
		} finally {
			this.isChoosing = false;
		}
	}

	/** Waits for the cursor of a menu to leave a place, for as long as it may take. */
	private async hasMoved(from: string | undefined) {
		for (let tries = 0; tries < 40; tries++) {
			await new Promise((resolve) => setTimeout(resolve, 50));
			if (surveyOn(this.screen().rows)?.cursor !== from) return true;
		}

		return false;
	}

	private tellChoice(choice: ClaudeChoice | undefined) {
		if (isSameChoice(this.choice, choice)) return;

		this.choice = choice;
		this.options.events.onChoice?.(choice);
	}

	/** The link over what Claude says it has in the background, in a row of its screen. */
	private jobsLink(y: number): ILink[] | undefined {
		const hint = this.options.jobs?.hint();
		const { baseY, viewportY } = this.terminal.buffer.active;

		if (!hint || viewportY !== baseY) return undefined;
		if (!this.isClaude && !this.options.isAgent) return undefined;

		const said = jobsSaidOn(this.cells(), y - 1 - baseY);

		return (
			said && [
				{
					// the press is taken before the terminal has it
					activate: () => undefined,
					hover: () => {
						this.isOverJobs = true;
						this.element.title = hint;
					},
					leave: () => {
						this.isOverJobs = false;
						this.links.leave();
					},
					range: {
						end: { x: said.to, y },
						start: { x: said.from + 1, y },
					},
					text: said.text,
				},
			]
		);
	}

	/** Looks now at whether Claude Code still asks: it may go on printing for long. */
	lookForChoice() {
		this.tellChoice(choiceOn(this.screen().rows));
	}

	/**
	 * Answers what Claude Code asks with a list. The screen is read again first: with
	 * another question there, or none, the number would answer something else.
	 *
	 * @param asked - the question that is answered
	 * @param key - the number of the option
	 *
	 * @returns whether it was answered
	 */
	answerChoice(asked: ClaudeChoice, key: string) {
		const choice = choiceOn(this.screen().rows);

		if (!isSameChoice(asked, choice)) {
			this.tellChoice(choice);

			return false;
		}

		return this.send(key);
	}

	private tellSessions(list: ClaudeSessions | undefined) {
		if (isSameSessions(this.sessions, list)) return;

		this.sessions = list;
		this.options.events.onSessions?.(list);
	}

	/**
	 * Looks now at the conversations Claude Code offers. While it draws them again they are
	 * not whole: they are gone when they still are not a moment after.
	 */
	lookForSessions() {
		const list = sessionsOn(this.screen().rows);

		if (list || !this.sessions) {
			clearTimeout(this.missing);
			this.missing = undefined;
			this.tellSessions(list);
		} else
			this.missing ??= setTimeout(() => {
				this.missing = undefined;
				if (!this.isDisposed)
					this.tellSessions(sessionsOn(this.screen().rows));
			}, MISSES);
	}

	/**
	 * Looks at what Claude Code offers, once for each frame: it goes with what is typed,
	 * and nothing is read while nothing is being named.
	 */
	private lookForOffers() {
		if (!this.isClaude && !this.options.isAgent) return;
		if (this.looking !== undefined) return;

		this.looking = requestAnimationFrame(() => {
			this.looking = undefined;
			if (!this.isDisposed) this.tellOffers(this.readOffers());
		});
	}

	private readOffers() {
		const { active } = this.terminal.buffer;

		if (
			this.options.config.claudeOffers === false ||
			active.viewportY !== active.baseY
		)
			return undefined;

		// only the row being written is read until it names something
		const line = active
			.getLine(active.baseY + active.cursorY)
			?.translateToString(true);

		if (!line || (!this.offers && !/[/@]/u.test(line))) return undefined;

		return offersOn({
			columns: this.terminal.cols,
			cursor: { x: active.cursorX, y: active.cursorY },
			rows: this.cells(),
		});
	}

	private tellOffers(list: ClaudeOffers | undefined) {
		if (isSameOffers(this.offers, list)) return;

		this.offers = list;
		this.options.events.onOffers?.(list);
	}

	/** What Claude Code offers is read from, and chosen with. */
	offersScreen(): OffersScreen {
		return {
			read: () => this.readOffers(),
			send: (keys) => void this.send(keys),
		};
	}

	/** Where the screen is on the page, and the size of a cell of it. */
	grid() {
		const box = this.element
			.querySelector('.xterm-screen')
			?.getBoundingClientRect();

		return box
			? {
					height: box.height / this.terminal.rows,
					left: box.left,
					top: box.top,
					width: box.width / this.terminal.cols,
				}
			: undefined;
	}

	/** What the list of conversations is read from, and gone through with. */
	sessionsScreen(): SessionsScreen {
		return {
			read: () => sessionsOn(this.screen().rows),
			send: (keys) => void this.send(keys),
		};
	}

	/** Has its program draw everything again: it does when its size changes. */
	async redraw() {
		const id = this.ptyId;
		const { cols, rows } = this.terminal;

		if (id === undefined || cols < 3) return;

		try {
			await ipc().ptyResize(id, cols - 1, rows);
			await new Promise((resolve) => setTimeout(resolve, REDRAW_GAP));
		} catch {
			// it ended meanwhile
		} finally {
			// the size it has now: it may have changed too
			if (this.ptyId === id)
				await ipc()
					.ptyResize(id, this.terminal.cols, this.terminal.rows)
					.catch(() => undefined);
		}
	}

	/**
	 * Counts what the terminal has read of what its process printed, and tells the core
	 * now and then.
	 *
	 * @param bytes - how much more was read
	 */
	private tellShown(bytes: number) {
		this.shown += bytes;

		if (this.shown < SHOWN_STEP || this.ptyId === undefined) return;

		void ipc()
			.ptyAck(this.ptyId, this.shown)
			.catch(() => undefined);
		this.shown = 0;
	}

	/**
	 * Gives its process some keys, or keeps them until it has one.
	 *
	 * @param data - the keys
	 *
	 * @returns whether the process was given them
	 */
	private send(data: string) {
		if (this.ptyId === undefined) {
			if (this.isStarting) this.pending.push(data);

			return false;
		}

		this.keys(data);

		return true;
	}

	private async start() {
		if (this.hasStarted) return;

		this.hasStarted = true;
		this.isStarting = true;

		const { adopt, launch } = this.options;

		try {
			// a terminal that comes from another window goes on where it was: its
			// screen first, then what its process printed on the way, then the rest
			if (adopt) {
				await new Promise<void>((resolve) => {
					this.terminal.write(adopt.snapshot, resolve);
				});
				if (adopt.linesUp) {
					this.follow.touch();
					this.terminal.scrollLines(-adopt.linesUp);
				}
				await ipc().ptyAttach(adopt.ptyId, (bytes) =>
					this.print(bytes),
				);
			}

			const id =
				adopt?.ptyId ??
				(await ipc().ptySpawn(
					{
						paneId: this.options.paneId,
						accountId: launch.accountId,
						args: launch.args,
						cols: this.terminal.cols,
						command: launch.command,
						cwd: launch.cwd,
						env: launch.env,
						rows: this.terminal.rows,
					},
					(bytes) => this.print(bytes),
				));

			// closed while it was starting: nothing is left to show it
			if (this.isDisposed) return void ipc().ptyKill(id);

			this.ptyId = id;
			this.onStarted?.(id);
			this.options.events.onReady?.();
			// the size may have changed while it started
			void ipc()
				.ptyResize(id, this.terminal.cols, this.terminal.rows)
				.catch(() => undefined);
			for (const data of this.pending.splice(0)) this.write(data);
		} catch (error) {
			// what the system said: a program that is not there, a folder that is gone
			const detail = errorWords(error);

			this.terminal.write(
				`\u001B[31m${this.options.texts?.notStarted(detail) ?? detail}${RESET}\r\n`,
			);
			this.options.events.onExit(null);
		} finally {
			this.isStarting = false;
			this.pending = [];
		}
	}
	private tellClaude(isOn: boolean) {
		if (isOn === this.isClaude) return;

		this.isClaude = isOn;
		this.activity = undefined;
		if (!isOn) {
			this.tellSurvey(undefined);
			this.tellChoice(undefined);
			this.tellSessions(undefined);
		}
		this.options.events.onClaude?.(isOn);
	}
	private tellFolder(folder: string | undefined) {
		if (!folder) return;

		this.tellsFolder = true;
		this.folder = folder;
		this.options.events.onCwd?.(folder);
	}
	private tellNotice(code: number, data: string) {
		const alert = noticeOf(code, data);

		if (alert) this.options.events.onAlert?.(alert);
	}
	/** Tells what is written at the prompt, once the screen has it. */
	private tellLine() {
		if (this.options.config.completion?.enabled)
			this.options.events.onLine?.(this.prompt.read(), this.prompt.turn);
	}
	private write(data: string) {
		if (this.held) this.held.push(data);
		else this.give(data);
	}
	private give(data: string) {
		// read before it goes: once it runs, what is on the screen is something else
		const at = data.endsWith('\r') ? this.prompt.read() : undefined;
		const line = data === '\r' ? at?.text : undefined;
		const given = data.slice(0, -1);

		// eslint-disable-next-line no-control-regex, regexp/no-control-character
		if (at && !/[\u0000-\u001f\u007f]/u.test(given))
			this.commands.began(at, given);
		if (this.send(data) && data.includes('\r')) {
			this.prompt.drop();
			this.tellLine();
			if (line?.trim()) this.options.events.onRan?.(line);
			// what runs is timed from the Enter that began it: the ones typed into it
			// (an installer that asks) do not begin it again
			this.sentAt ??= Date.now();
			this.options.events.onEnter?.();
		}
	}
	private readonly letGo = () =>
		setTimeout(() => {
			this.isPressed = false;
		}, LET_GO);

	constructor(options: SessionOptions) {
		this.options = options;
		if (options.isClear) this.seeThrough = createSeeThrough();
		this.element.style.blockSize = '100%';
		this.element.style.inlineSize = '100%';
		this.terminal = new Terminal({
			allowProposedApi: true,
			allowTransparency: isSeeThrough(options.theme),
			cursorBlink: options.config.cursorBlink,
			cursorStyle: cursorStyleOf(options.config.cursorStyle),
			...fontOptions(options.config),
			// a link its program marks as one; xterm would ask, with a dialog of the browser
			linkHandler: this.links,
			...screenOptions(options.config),
			scrollback: options.config.scrollback,
			theme: options.theme,
			...(isWindows() && { windowsPty: CONSOLE }),
		});
		this.prompt = createPromptReader(this.terminal);
		this.commands = createCommandReader(this.terminal);
		this.terminal.loadAddon(this.fit);
		// an emoji takes two columns, as the programs that print them count it: with one,
		// what they draw after it is out of its place
		this.terminal.loadAddon(new UnicodeGraphemesAddon());
		// and an address that is only written
		this.terminal.loadAddon(
			new WebLinksAddon(this.links.activate, {
				leave: this.links.leave,
				hover: (event, uri) => this.links.hover(event, uri),
			}),
		);
		// and what Claude says it has in the background
		this.terminal.registerLinkProvider({
			provideLinks: (y, tell) => {
				tell(this.jobsLink(y));
			},
		});
		// and the files that are named
		this.terminal.registerLinkProvider(
			createPathLinks(this.terminal, {
				ask: (words) =>
					this.ptyId === undefined
						? Promise.resolve([])
						: ipc().ptyPaths(this.ptyId, words, this.folder),
				isOn: () =>
					options.paths !== undefined &&
					this.options.config.linkPaths !== false,
				open: (link, isBeside) => options.paths?.open(link, isBeside),
				opens: this.opensLink,
				over: (link) => {
					this.path = link;
					if (link) this.element.title =
							options.paths?.hint({
								...link,
								isOnClick: this.options.config.linkOnClick,
							}) ?? '';
					else this.element.removeAttribute('title');
				},
			}),
		);
		this.element.addEventListener(
			'pointerdown',
			({ button }) => {
				if (button !== 0) return;

				this.drawn = '';
				this.isPressed = true;
			},
			true,
		);
		// Claude hears the pointer too, and would open its own list behind
		this.element.addEventListener(
			'mousedown',
			(event) => {
				if (!this.isOverJobs || event.button !== 0) return;

				event.preventDefault();
				event.stopImmediatePropagation();
				this.options.jobs?.open();
			},
			true,
		);
		globalThis.addEventListener('pointerup', this.letGo);
		// before xterm hears of it: an image pasted with the keys of the system
		this.element.addEventListener(
			'paste',
			(event) => {
				const pasted = event.clipboardData?.getData('text/plain') ?? '';

				// several lines into a program that runs each as it comes: asked first
				if (
					/[\n\r]./u.test(pasted) &&
					!this.terminal.modes.bracketedPasteMode &&
					this.options.events.onManyLines
				) {
					event.preventDefault();
					event.stopPropagation();

					return void this.pasteText(pasted);
				}
				if (!this.options.config.pasteImages) return;

				const items = [...(event.clipboardData?.items ?? [])];
				const type = imageTypeOf(items.map((item) => item.type));
				const image = items
					.find((item) => item.type === type)
					?.getAsFile();
				const hasFiles =
					pasted === '' && items.some(({ kind }) => kind === 'file');

				if (!image && !hasFiles) return;

				event.preventDefault();
				event.stopPropagation();
				void this.pasteCopied().then((isDone) => {
					if (!isDone && image) void this.pasteImage(image);
				});
			},
			true,
		);
		// the system took the GPU context back: the page draws it at once. The screen would
		// wait three seconds for it to come back, with nothing drawn
		this.element.addEventListener(
			'webglcontextlost',
			() => {
				noteTrouble({ kind: 'context' });
				// once the screen has heard of it too
				queueMicrotask(() => {
					this.webgl?.dispose();
					this.webgl = undefined;
				});
			},
			true,
		);
		// what moves it is the person: a wheel, its bar, or a selection that goes past it
		this.element.addEventListener(
			'wheel',
			() => {
				this.follow.touch();
				this.glide(glideNow());
			},
			{ capture: true, passive: true },
		);
		this.element.addEventListener(
			'pointermove',
			({ buttons }) => {
				if (buttons !== 0) this.follow.touch();
			},
			{ capture: true, passive: true },
		);
		this.element.addEventListener(
			'pointerdown',
			({ target }) => {
				if (target instanceof Element && target.closest('.scrollbar'))
					this.follow.touch();
			},
			true,
		);
		this.terminal.onScroll(() => {
			this.follow.settle();
			this.field?.draw();
		});
		this.terminal.onRender(({ end, start }) => {
			this.follow.settle();
			// the GPU draws them so by itself
			if (!this.webgl) drawLineGlyphs(this.element, start, end);
		});
		// its history is erased: the place that was being read is not there any more
		this.terminal.parser.registerCsiHandler({ final: 'J' }, ([what]) => {
			if (what === 3) this.follow.follow();
			// what its commands wrote is erased with it
			if (
				(what === 2 || what === 3) &&
				this.terminal.buffer.active.type === 'normal'
			)
				this.commands.forget();

			return false;
		});
		this.terminal.onData((data) => {
			this.options.events.onKeys?.(data);
			this.typing = typedNow(this.typing, data);
			this.field?.typed(data);
			this.write(data);
		});
		this.terminal.onResize(({ cols, rows }) => {
			this.checkBox();
			if (this.ptyId !== undefined)
				void ipc()
					.ptyResize(this.ptyId, cols, rows)
					.catch(() => undefined);
		});
		this.terminal.onTitleChange((title) => {
			const isSame = this.isClaude && isSameWork(this.title, title);

			this.title = title;
			// each turn of its spinner had every tab drawn again, and the screen read
			if (isSame && this.activity === 'working') return;

			this.tellClaude(runsClaude(title, this.isClaude));
			// it begins to work with its title: the screen does not stop moving then
			this.tellActivity();
			if (!title || isSame) return;

			options.events.onTitle(title);
			this.tellFolder(folderOfTitle(title));
		});
		// a shell whose prompt is set up to says where it is
		this.terminal.parser.registerOscHandler(7, (data) => {
			this.tellFolder(folderOfUrl(data));

			return true;
		});
		this.terminal.parser.registerOscHandler(9, (data) => {
			const folder = folderOfNotice(data);

			this.tellFolder(folder);
			if (folder === undefined) this.tellNotice(9, data);

			return true;
		});
		// a program that asks whether it is on light or on dark, as Claude does: a
		// terminal with no ground of its own says the one of the app, not black
		this.terminal.parser.registerOscHandler(11, (data) => {
			if (!isSeeThrough(this.terminal.options.theme ?? {})) return false;

			const answer = groundAnswer(
				data,
				resolveColor('var(--ui-color-background)', ''),
			);

			if (answer) this.write(answer);

			return answer !== undefined;
		});
		// a program that draws its own selection, as Claude does, copies it itself
		this.terminal.parser.registerOscHandler(52, (data) => {
			const text = clipboardText(data);

			if (text) {
				this.drawn = text;
				// refused while the window is not the one in front: it stays for the menu
				void navigator.clipboard.writeText(text).catch(() => undefined);
			}

			return true;
		});
		// what a program sends to be noticed, as other terminals read it
		for (const code of [99, 777])
			this.terminal.parser.registerOscHandler(code, (data) => {
				this.tellNotice(code, data);

				return true;
			});
		// the mark a shell leaves when a command ends
		this.terminal.parser.registerOscHandler(133, (data) => {
			const alert = commandAlert(
				data,
				this.sentAt === undefined
					? undefined
					: Date.now() - this.sentAt,
				longCommandOf(this.options.config.longCommandSeconds),
			);

			if (data.startsWith('D')) {
				const ended = Number.parseInt(data.split(';')[1] ?? '', 10);

				this.commands.ended(Number.isNaN(ended) ? undefined : ended);
				if (this.sentAt !== undefined) {
					const code = Number.parseInt(data.split(';')[1], 10);

					options.events.onCommandEnd?.({
						elapsed: Date.now() - this.sentAt,
						...(Number.isNaN(code) ? {} : { code }),
					});
				}
				this.sentAt = undefined;
				this.tellClaude(false);
				options.events.onPrompt?.();
			}
			// a new prompt: an Enter on an empty line ran nothing that is still timed
			if (data.startsWith('A')) this.sentAt = undefined;
			// what is written from here on is the line of the person
			if (/^B(?:;|$)/u.test(data)) {
				this.commands.prompted();
				this.prompt.mark();
			}
			if (alert) options.events.onAlert?.(alert);

			return true;
		});
		this.terminal.onWriteParsed(() => this.tellLine());
		this.terminal.onBell(() =>
			options.events.onAlert?.({ kind: 'waiting' }),
		);
		this.terminal.onSelectionChange(() => {
			// the status bar counts what is selected, here as in a document
			globalThis.dispatchEvent(
				new CustomEvent(TERMINAL_SELECTION, {
					detail: this.terminal.getSelection(),
				}),
			);
			if (this.options.config.copyOnSelect && !this.isRevealing)
				void this.copy();
		});
		this.terminal.attachCustomKeyEventHandler((event) =>
			this.handleKey(event),
		);
	}

	readonly element = document.createElement('div');

	/** Set by the registry: tells it which process is this terminal's. */
	onStarted: ((ptyId: number) => void) | undefined;

	/** Whether the shell itself says where it is: the system is not asked then. */
	tellsFolder = false;

	/** The folder the shell says it is in. */
	folder: string | undefined;

	private blink: ReturnType<typeof blinkCursor> | undefined;

	/** The look at the box of Claude that waits for its program to stop printing. */
	private checking: ReturnType<typeof setTimeout> | undefined;

	/** What its program said it copied of its own selection, until another press. */
	private drawn = '';
	/** What edits the box of Claude, once there is a screen. */
	field: FieldControl | undefined;
	private readonly fit = new FitAddon();
	/** What keeps it at its last line, unless the person went up. */
	private readonly follow = createFollow(
		{
			isAtEnd: () => {
				const { baseY, viewportY } = this.terminal.buffer.active;

				return viewportY >= baseY;
			},
			isScrolling: () => this.terminal.buffer.active.type === 'normal',
			toEnd: () => {
				// at once: what is printed meanwhile would leave a slow one behind
				this.glide(0);
				this.terminal.scrollToBottom();
			},
		},
		(away) => this.options.events.onAway?.(away),
	);
	/** A terminal runs one process: one that ended is not started again. */
	private hasStarted = false;
	/** What was typed while the keys of a new line are found out. */
	private held: Waiting[] | undefined;

	/** Whether the program that runs now is Claude, as its title says. */
	private activity?: AgentActivity;
	private isClaude = false;
	private isLeave = false;
	private resting?: ReturnType<typeof setTimeout>;

	private isDisposed = false;

	/** Whether its letters were measured while it was on show, with the font it has. */
	private isMeasured = false;
	private isOpen = false;

	/** Whether the person is selecting: the button is down, or was until a moment ago. */
	private isPressed = false;

	private isRevealing = false;

	private isStarting = false;

	/** The joiner of ligatures, while they are on. */
	private ligatures: number | undefined;

	/**
	 * Whether a press on a link opens it: with Ctrl, or alone when the settings say so. One
	 * that ends a selection is not for the link.
	 */
	private readonly opensLink = (event: MouseEvent) =>
		event.ctrlKey ||
		event.metaKey ||
		(this.options.config.linkOnClick &&
			event.button === 0 &&
			!this.terminal.hasSelection());

	/** What a link does. */
	private readonly links = {
		under: undefined as string | undefined,
		activate: (event: MouseEvent, uri: string) => {
			if (this.opensLink(event))
				// with Shift, in the other place
				openLink(uri, { isOther: event.shiftKey });
		},
		hover: (_event: MouseEvent, uri: string) => {
			this.links.under = uri;
			this.element.title =
				this.options.linkHint?.(uri, this.options.config.linkOnClick) ??
				uri;
		},
		leave: () => {
			this.links.under = undefined;
			this.element.removeAttribute('title');
		},
	};

	private readonly options: SessionOptions;

	/**
	 * What was typed, or answered by the screen, before the process had its id. A
	 * Windows console asks where the cursor is as it starts and waits for the answer:
	 * dropped, the shell would never draw its prompt.
	 */
	private pending: string[] = [];

	/** What gives its process the keys, one call after the other. */
	private readonly keys = inOrder((data) =>
		this.ptyId === undefined
			? Promise.resolve()
			: ipc().ptyWrite(this.ptyId, data),
	);

	private ptyId: number | undefined;

	/** What takes the grounds out of what is printed, when it is asked for. */
	private readonly seeThrough:
		ReturnType<typeof createSeeThrough> | undefined;

	/** When the person last sent a line: what a command that ends is timed from. */
	private sentAt: number | undefined;
	/** How much it has read of what its process printed, since the core was last told. */
	private shown = 0;

	private readonly terminal: Terminal;
	/** What reads the line that is written at the prompt of its shell. */
	private readonly prompt: ReturnType<typeof createPromptReader>;
	/** What was run in it, and where what each one wrote is. */
	private readonly commands: ReturnType<typeof createCommandReader>;
	/** The file under the pointer: what its menu opens and copies. */
	path: PathLink | undefined;
	/** The title its program gave it last. */
	private title = '';

	/** How many times in a row the box of Claude was drawn again. */
	private redraws = 0;
	/** What was typed since the last thing that was sent. */
	private typing = '';
	/** What Claude asks of itself, as it was told last. */
	private choice: ClaudeChoice | undefined;
	/** The conversations it offers, as they were told last. */
	private sessions: ClaudeSessions | undefined;
	private offers?: ClaudeOffers;
	/** The pointer is over what Claude says it has in the background. */
	private isOverJobs = false;
	private looking?: number;
	private missing: ReturnType<typeof setTimeout> | undefined;
	private survey: ClaudeSurvey | undefined;
	private isChoosing = false;
	private webgl: WebglAddon | undefined;

	/** Whether some of its text is selected, here or by its program. */
	get hasSelection() {
		return (
			this.terminal.hasSelection() ||
			this.drawn !== '' ||
			Boolean(this.field?.text())
		);
	}

	/** The link under the pointer: what its menu opens and copies. */
	get link() {
		return this.links.under;
	}

	/** The id of its process in the core, once it runs. */
	get pty() {
		return this.ptyId;
	}
}
