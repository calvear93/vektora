import { createFieldEditor } from './claude-field.editor.ts';
import {
	type ClaudeField,
	type FieldMove,
	type FieldPlace,
	lineAt,
	marksOf,
	moveStop,
	stopAt,
	textBetween,
	wordAt,
} from './claude-field.model.ts';
import styles from './claude-field.module.css';

/** What the control has of the terminal it is in. */
export interface FieldHost {
	/** What the terminal marks its selection with. */
	color: () => string;
	/** What the page draws it in: the presses of the pointer reach it first. */
	element: HTMLElement;
	/** Has what is typed wait until something is done. */
	during: (task: () => Promise<unknown>) => Promise<void>;
	focus: () => void;
	/** The size of the grid, and how many rows it is scrolled up. */
	grid: () => { columns: number; rows: number; up: number };
	isAppCursor: () => boolean;
	/** Whether it runs Claude, and the person wants its box to be edited so. */
	isOn: () => boolean;
	/** The box holds more than what is in sight: its text cannot be copied whole. */
	onCut: () => void;
	/** Text was selected, or none is any more. */
	onSelect: (text: string, isDone: boolean) => void;
	read: () => ClaudeField | undefined;
	send: (keys: string) => void;
}

/** How far the pointer goes before what it holds is dragged, in pixels. */
const HOLD = 4;

const MOVES: Partial<Record<string, FieldMove>> = {
	ArrowDown: 'down',
	ArrowLeft: 'left',
	ArrowRight: 'right',
	ArrowUp: 'up',
	End: 'end',
	Home: 'start',
};

const WORD_MOVES: Partial<Record<string, FieldMove>> = {
	ArrowLeft: 'wordLeft',
	ArrowRight: 'wordRight',
	End: 'last',
	Home: 'first',
};

/** What undoes the last change of the box, for Claude. */
const UNDO = '\u001F';

/**
 * Whether it is the terminal that tells its program something (where the pointer is, or
 * whether it has the focus), and not the person who types.
 */
const isReport = (data: string) =>
	data.startsWith('\u001B[') &&
	/^(?:[<?IMO]|\d+;\d+R)/u.test(data.slice(2));

const PASTED = '\u001B[200~';

/** What is selected, and the text it is in: with another text, it is of nothing. */
interface Selection {
	anchor: number;
	head: number;
	rows: string;
}

const isPlainPress = ({ altKey, ctrlKey, metaKey }: MouseEvent) =>
	!altKey && !ctrlKey && !metaKey;

/**
 * Edits the box a person writes to Claude in as any other field: the pointer puts the
 * cursor, selects and drags, and the usual keys select, cut and replace. Claude has none
 * of it; it is done here over what the screen shows, with the keys Claude takes.
 *
 * @param host - the terminal it is in
 *
 * @returns what the terminal asks it
 */
export const createFieldControl = (host: FieldHost) => {
	const { element, isOn, onSelect, read, send } = host;
	const editor = createFieldEditor({
		isAppCursor: host.isAppCursor,
		read,
		send,
	});
	const layer = document.createElement('div');
	const caret = document.createElement('div');
	let selection: Selection | undefined;
	/** Where the menu was asked for. */
	let asked: FieldPlace | undefined;
	let drag:
		| {
				kind: 'move' | 'press' | 'select';
				from: { x: number; y: number };
		  }
		| undefined;

	/** What hears the pointer while its button is down. */
	let held: AbortController | undefined;

	layer.className = styles.layer;
	layer.dataset.claudeField = '';
	layer.ariaHidden = 'true';
	caret.className = styles.caret;

	const now = () => (isOn() ? read() : undefined);

	const rowsOf = ({ rows }: ClaudeField) => rows.join('\n');

	/** What is selected in the box as it is now. */
	const chosen = (field: ClaudeField | undefined) => {
		if (!field || !selection || selection.rows !== rowsOf(field))
			return undefined;

		const { anchor, head } = selection;

		return anchor === head
			? undefined
			: { from: Math.min(anchor, head), to: Math.max(anchor, head) };
	};

	/** The size of a cell, and where the first one is in the layer. */
	const cell = () => {
		const { columns, rows } = host.grid();
		const screen = element.querySelector<HTMLElement>('.xterm-screen');
		const box = screen?.getBoundingClientRect();

		return {
			box,
			height: (box?.height ?? 0) / rows,
			screen,
			width: (box?.width ?? 0) / columns,
		};
	};

	const draw = () => {
		const field = now();
		const range = chosen(field);

		// what was selected is not there as it was
		if (selection && !(field && selection.rows === rowsOf(field)))
			selection = undefined;

		if (!field || !range) {
			layer.replaceChildren(...(drag?.kind === 'move' ? [caret] : []));

			return;
		}

		const { height, screen, width } = cell();
		const { rows, up } = host.grid();

		if (screen && layer.parentElement !== screen) screen.append(layer);
		layer.style.setProperty('--field-mark', host.color());
		layer.replaceChildren(
			...marksOf(field, range.from, range.to)
				.map((mark) => ({ ...mark, y: field.top + mark.row + up }))
				.filter(({ y }) => y < rows)
				.map(({ from, to, y }) => {
					const mark = document.createElement('div');

					mark.className = styles.mark;
					Object.assign(mark.style, {
						blockSize: `${height}px`,
						inlineSize: `${(to - from) * width}px`,
						transform: `translate(${from * width}px, ${y * height}px)`,
					});

					return mark;
				}),
			...(drag?.kind === 'move' ? [caret] : []),
		);
	};

	const select = (
		next: Pick<Selection, 'anchor' | 'head'> | undefined,
		isDone = true,
	) => {
		const field = now();

		selection = next && field && { ...next, rows: rowsOf(field) };
		draw();

		const range = chosen(field);

		onSelect(
			field && range ? textBetween(field, range.from, range.to) : '',
			isDone,
		);
	};

	/** The place of the box a point of the page is over. */
	const placeAt = (
		{ clientX, clientY }: { clientX: number; clientY: number },
		field: ClaudeField,
		isNear = false,
	): FieldPlace | undefined => {
		const { box, height, width } = cell();

		if (!box || !width || !height) return undefined;

		const last = field.stops.at(-1)!.row;
		const row =
			Math.floor((clientY - box.top) / height) -
			host.grid().up -
			field.top;

		if (!isNear && (row < 0 || row > last)) return undefined;

		return {
			row: Math.min(Math.max(row, 0), last),
			// the nearest side of the letter, as any field does
			x:
				row < 0
					? 0
					: row > last
						? Infinity
						: Math.max(Math.round((clientX - box.left) / width), 0),
		};
	};

	const letGo = () => {
		drag = undefined;
		held?.abort();
		held = undefined;
		draw();
	};

	const edit = (task: () => Promise<unknown>) => host.during(task);

	const erase = () => {
		const field = now();
		const range = chosen(field);

		if (!field || !range) return Promise.resolve(false);

		const isAll = range.from === 0 && range.to === field.stops.length - 1;

		select(undefined);

		// more than what is in sight was chosen with it
		if (isAll && field.isCut) return editor.clear();

		return editor.erase(field.stops[range.from], field.stops[range.to]);
	};

	/** What is selected, as text. */
	const text = () => {
		const field = now();
		const range = chosen(field);

		return field && range
			? textBetween(field, range.from, range.to)
			: undefined;
	};

	/** Whether what is selected is not all in sight: it cannot be taken elsewhere. */
	const isHidden = () => {
		const field = now();

		return Boolean(field?.isCut && chosen(field)?.from === 0);
	};

	const copy = async () => {
		const copied = text();

		if (!copied) return false;
		if (isHidden()) {
			host.onCut();

			return false;
		}

		await navigator.clipboard.writeText(copied);

		return true;
	};

	const cut = () =>
		edit(async () => {
			// what could not be copied would be lost
			if (await copy().catch(() => false)) await erase();
		});

	const selectAll = () => {
		const field = now();

		if (!field || field.stops.length === 1) return false;

		select({ anchor: 0, head: field.stops.length - 1 });

		return true;
	};

	/** Leaves the cursor at an end of what was selected. */
	const collapse = (isStart: boolean) => {
		const field = now();
		const range = chosen(field);

		if (!field || !range) return;

		const place = field.stops[isStart ? range.from : range.to];

		select(undefined);
		void edit(() => editor.goTo(place));
	};

	/**
	 * What the box does with a key.
	 *
	 * @param event - the key
	 *
	 * @returns whether it took it; the terminal goes on with the rest
	 */
	const key = (event: KeyboardEvent) => {
		const field = now();

		if (!field) return false;

		const isWord = event.ctrlKey || event.metaKey;
		const range = chosen(field);

		if (event.shiftKey && !event.altKey) {
			const move = (isWord ? WORD_MOVES : MOVES)[event.key];

			// with nothing written, the key is for Claude
			if (move && field.stops.length > 1) {
				const head = range ? selection!.head : field.cursor;

				select({
					anchor: range ? selection!.anchor : head,
					head: moveStop(field, head, move),
				});

				return true;
			}
		}
		if (!range) return false;

		if (isWord && !event.altKey && !event.shiftKey) {
			const letter = event.key.toLowerCase();

			if (letter === 'x') {
				void cut();

				return true;
			}
			if (letter === 'c') {
				void copy()
					.catch(() => undefined)
					.then(() => select(undefined));

				return true;
			}
		}
		if (isWord || event.altKey || event.shiftKey) return false;

		switch (event.key) {
			case 'ArrowLeft':
			case 'ArrowRight': {
				collapse(event.key === 'ArrowLeft');

				return true;
			}
			case 'Backspace':
			case 'Delete': {
				void edit(erase);

				return true;
			}
			case 'Escape': {
				select(undefined);

				return true;
			}
			default:
				return false;
		}
	};

	/**
	 * What is typed or pasted takes the place of what is selected.
	 *
	 * @param data - what goes to the program
	 */
	const typed = (data: string) => {
		if (!selection || isReport(data)) return;
		if (/^\P{Cc}/u.test(data) || data.startsWith(PASTED)) void edit(erase);
		else select(undefined);
	};

	const onMove = (event: MouseEvent) => {
		const field = now();

		if (!drag || !field) return;

		event.preventDefault();

		const isFar =
			Math.hypot(
				event.clientX - drag.from.x,
				event.clientY - drag.from.y,
			) > HOLD;
		const place = placeAt(event, field, true);

		if (!place) return;
		if (drag.kind === 'press' && isFar) drag.kind = 'move';
		if (drag.kind === 'select' && selection)
			select(
				{
					anchor: selection.anchor,
					head: stopAt(field.stops, place),
				},
				false,
			);
		if (drag.kind === 'move') {
			const { height, width } = cell();
			const stop = field.stops[stopAt(field.stops, place)];

			caret.dataset.copies = String(event.ctrlKey || event.metaKey);
			Object.assign(caret.style, {
				blockSize: `${height}px`,
				transform: `translate(${stop.x * width}px, ${(field.top + stop.row + host.grid().up) * height}px)`,
			});
			draw();
		}
	};

	const onUp = (event: MouseEvent) => {
		const { kind } = drag ?? {};
		const field = now();
		const range = chosen(field);

		letGo();
		if (!field || !kind) return;

		const place = placeAt(event, field, true);

		if (kind === 'select' && range)
			return onSelect(textBetween(field, range.from, range.to), true);
		if (!place) return;
		if (kind !== 'move' || !range) {
			// a press that selected nothing puts the cursor there
			select(undefined);

			return void edit(() => editor.goTo(place));
		}

		// out of the box, nothing is moved
		if (!placeAt(event, field)) return;

		const from = field.stops[range.from];
		const to = field.stops[range.to];

		if (isHidden()) return host.onCut();

		const moved = textBetween(field, range.from, range.to);

		select(undefined);
		if (event.ctrlKey || event.metaKey)
			return void edit(async () => {
				if (await editor.goTo(place)) editor.type(moved);
			});

		void edit(() => editor.move(from, to, place));
	};

	const onDown = (event: MouseEvent) => {
		const field = now();
		const place = field && placeAt(event, field);

		if (!field || !place) {
			if (event.button === 0 && selection) select(undefined);

			return;
		}
		if (event.button === 2) {
			asked = place;
			// the program is not told of a press that opens a menu of the app
			event.stopImmediatePropagation();

			return;
		}
		// with a key held it is for a link, or for the selection of the terminal
		if (event.button !== 0 || !isPlainPress(event)) return;

		event.preventDefault();
		event.stopImmediatePropagation();
		host.focus();

		const at = stopAt(field.stops, place);
		const range = chosen(field);

		if (event.shiftKey)
			select({
				anchor: range ? selection!.anchor : field.cursor,
				head: at,
			});
		else if (event.detail > 1) {
			const [anchor, head] = (event.detail === 2 ? wordAt : lineAt)(
				field,
				at,
			);

			select({ anchor, head });

			return;
		} else if (range && at >= range.from && at <= range.to) {
			drag = {
				from: { x: event.clientX, y: event.clientY },
				kind: 'press',
			};
		} else select({ anchor: at, head: at }, false);

		drag ??= {
			from: { x: event.clientX, y: event.clientY },
			kind: 'select',
		};
		held?.abort();
		held = new AbortController();

		const { signal } = held;

		globalThis.addEventListener('mousemove', onMove, {
			capture: true,
			signal,
		});
		globalThis.addEventListener('mouseup', onUp, { capture: true, signal });
	};

	element.addEventListener('mousedown', onDown, true);

	return {
		copy,
		cut,
		draw,
		key,
		selectAll,
		text,
		typed,
		/** Forgets what is selected. */
		clear: () => {
			if (selection) select(undefined);
		},
		dispose: () => {
			letGo();
			element.removeEventListener('mousedown', onDown, true);
			layer.remove();
		},
		/**
		 * Puts the cursor where something is let go or pasted, before it is written.
		 *
		 * @param point - the point of the page; where the menu was asked for, when not said
		 */
		goTo: async (point?: { clientX: number; clientY: number }) => {
			const field = now();
			const place = point && field ? placeAt(point, field) : asked;

			if (!field || !place) return;

			const range = chosen(field);
			const at = stopAt(field.stops, place);

			// over what is selected, what is pasted takes its place
			if (range && at >= range.from && at <= range.to) return;

			select(undefined);
			await edit(() => editor.goTo(place));
		},
		/** Whether a point of the page is over the box. */
		isAt: (point: { clientX: number; clientY: number }) => {
			const field = now();

			return Boolean(field && placeAt(point, field));
		},
		/** Undoes the last change, when there is a box to undo it in. */
		undo: () => {
			if (!now()) return false;

			select(undefined);
			send(UNDO);

			return true;
		},
	};
};

export type FieldControl = ReturnType<typeof createFieldControl>;
