/*
 * Shift+Enter: a new line in what is being written, without sending it. A terminal has
 * no key of its own for it, so each program is sent the one it takes.
 */

/** Alt+Enter: a new line for the AI tools and for most editors of a line. */
export const ALT_ENTER = '\u001B\r';

/**
 * Shift+Enter as a Windows console tells it, pressed and let go: its key, its scan
 * code, its character, down or up, the shift held, once.
 */
export const CONSOLE_SHIFT_ENTER =
	'\u001B[13;28;13;1;16;1_\u001B[13;28;13;0;16;1_';

const ENTER = '\r';

/** The shells of Windows that take a new line in a way of their own, at their prompt. */
type WindowsShell = 'cmd' | 'powershell';

/**
 * The shell of Windows a command runs, when it is one.
 *
 * @param command - what the terminal runs
 *
 * @returns the shell; nothing for another program
 */
export const windowsShellOf = (command: string): undefined | WindowsShell => {
	const { name } =
		/(?:^|[/\\])(?<name>cmd|powershell|pwsh)(?:\.exe)?$/iu.exec(
			command.trim(),
		)?.groups ?? {};

	if (!name) return undefined;

	return name.toLowerCase() === 'cmd' ? 'cmd' : 'powershell';
};

/**
 * What to send a terminal for a new line that does not send what is written.
 *
 * @param shell - the shell of Windows it runs, if it does
 * @param isBusy - whether something runs in that shell: the key is for it then
 *
 * @returns the keys
 */
export const newlineKeys = (
	shell: undefined | WindowsShell,
	isBusy: boolean,
) => {
	if (!shell || isBusy) return ALT_ENTER;

	// the prompt of cmd has one line, no more: there the key is Enter, as always
	return shell === 'cmd' ? ENTER : CONSOLE_SHIFT_ENTER;
};

/**
 * Whether a key asks for a new line: Enter with Shift and nothing else, and not the
 * one that ends the composing of a character.
 *
 * @param event - the key
 *
 * @returns true when it does
 */
export const isNewlineKey = (
	event: Pick<
		KeyboardEvent,
		'altKey' | 'ctrlKey' | 'isComposing' | 'key' | 'metaKey' | 'shiftKey'
	>,
) =>
	event.key === 'Enter' &&
	event.shiftKey &&
	!event.altKey &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.isComposing;
