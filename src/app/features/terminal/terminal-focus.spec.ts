import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { giveKeyboard, keepKeyboard } from './terminal-focus.ts';
import { acquireSession } from './terminal.registry.ts';
import { type TerminalSession } from './terminal.session.ts';

vi.mock('../../ipc/ipc.ts', () => ({
	ipc: () => ({ onPtyExit: () => Promise.resolve(() => undefined) }),
}));

const frame = () =>
	new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(resolve));
	});

/** A terminal of a pane, as the page sees it: an element with a field to type in. */
const terminal = (paneId: string) => {
	const element = document.createElement('div');
	const field = document.createElement('textarea');

	element.append(field);
	document.body.append(element);
	acquireSession(
		paneId,
		() =>
			({
				element,
				focus: () => field.focus(),
			}) as unknown as TerminalSession,
	);

	return field;
};

const add = <Name extends keyof HTMLElementTagNameMap>(
	name: Name,
	parent: Element = document.body,
) => {
	const element = document.createElement(name);

	parent.append(element);

	return element;
};

let stop: (() => void) | undefined;
let count = 0;
let paneId = '';

beforeEach(() => {
	paneId = `pane-${++count}`;
});

afterEach(() => {
	stop?.();
	document.body.replaceChildren();
});

describe('a terminal that opens', () => {
	test('takes the keyboard, even from a field that is on its way out', async () => {
		const field = terminal(paneId);

		add('input').focus();
		stop = giveKeyboard(paneId);
		await frame();

		expect(field).toHaveFocus();
	});

	test('takes it back from what a menu or a dialog gave it to', async () => {
		const field = terminal(paneId);
		const opener = add('button');

		stop = giveKeyboard(paneId);
		await frame();
		opener.focus();
		await frame();

		expect(field).toHaveFocus();
	});

	test('lets the person go elsewhere once they press something', async () => {
		terminal(paneId);

		const button = add('button');

		stop = giveKeyboard(paneId);
		await frame();
		globalThis.dispatchEvent(new Event('pointerdown'));
		button.focus();
		await frame();

		expect(button).toHaveFocus();
	});

	test('leaves alone the name being written and an open dialog', async () => {
		terminal(paneId);

		const name = add('input');

		name.dataset.rename = '';
		name.focus();
		stop = giveKeyboard(paneId);
		await frame();

		expect(name).toHaveFocus();

		const dialog = add('dialog');

		dialog.setAttribute('open', '');

		const inside = add('input', dialog);

		inside.focus();
		await frame();

		expect(inside).toHaveFocus();
	});

	test('takes it when the dialog closes', async () => {
		const field = terminal(paneId);
		const dialog = add('dialog');

		dialog.setAttribute('open', '');
		add('input', dialog).focus();
		stop = giveKeyboard(paneId);
		await frame();
		dialog.removeAttribute('open');
		dialog.dispatchEvent(new Event('close'));
		await frame();

		expect(field).toHaveFocus();
	});

	test('one terminal waits for the keyboard at a time', async () => {
		const first = terminal(paneId);
		const second = terminal(`${paneId}-b`);

		giveKeyboard(paneId);
		stop = giveKeyboard(`${paneId}-b`);
		await frame();

		expect(second).toHaveFocus();
		expect(first).not.toHaveFocus();
	});
});

describe('what is pressed around a terminal', () => {
	const press = (target: Element) => {
		const event = new MouseEvent('mousedown', { cancelable: true });

		Object.defineProperty(event, 'target', { value: target });
		keepKeyboard(event);

		return event.defaultPrevented;
	};

	test('leaves the keyboard where it is', () => {
		expect(press(add('button'))).toBe(true);
	});

	test('a field takes it: it is to write in', () => {
		expect(press(add('input'))).toBe(false);
	});

	test('a name being written is done with when something else is pressed', () => {
		const name = add('input');

		name.dataset.rename = '';
		name.focus();

		expect(press(add('button'))).toBe(false);
	});
});
