import { type NoteKind } from './markdown.html.ts';
import { headingId } from './markdown.model.ts';

/** What the parts of a page say that the page itself does not. */
export interface PageLabels {
	/** The name of the index of the page. */
	contents: string;
	/** Said over the code of a page of MDX that is not run. */
	moduleCode: string;
	/** The name of each kind of note. */
	notes: Record<NoteKind, string>;
}

/** Gives each block the line of the text it comes from, which was said before it. */
const placeLines = (root: HTMLElement) => {
	for (const mark of root.querySelectorAll<HTMLElement>(
		'span[data-line][hidden]',
	)) {
		const next = mark.nextElementSibling;

		if (next instanceof HTMLElement && !next.hidden)
			next.dataset.line = mark.dataset.line;
		mark.remove();
	}
};

/** Names each heading, so that a link can lead to it: no two have the same name. */
const nameHeadings = (root: HTMLElement) => {
	const seen = new Map<string, number>();
	const headings = [
		...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'),
	];

	for (const heading of headings) {
		const id = headingId(heading.textContent);
		const times = seen.get(id) ?? 0;

		seen.set(id, times + 1);
		heading.id = times > 0 ? `${id}-${times}` : id;
	}

	return headings;
};

/** The index of a page: a link to each of its headings, as deep as each one is. */
const indexOf = (headings: readonly HTMLElement[]) => {
	const list = document.createElement('ul');
	const levels = headings.map(({ tagName }) => Number(tagName.slice(1)));
	const top = Math.min(...levels);

	for (const [index, heading] of headings.entries()) {
		const item = document.createElement('li');
		const link = document.createElement('a');

		item.dataset.level = String(Math.min(levels[index] - top, 3));
		link.href = `#${heading.id}`;
		link.textContent = heading.textContent;
		item.append(link);
		list.append(item);
	}

	return list;
};

/** Turns the parts of a set of tabs into tabs: a row of buttons, and one part seen. */
const makeSet = (set: HTMLElement) => {
	// each in a box of its own: what is in it may still be changed by its drawing
	const parts = [...set.children].map((child) => {
		const panel = document.createElement('div');

		panel.dataset.tab =
			(child as HTMLElement).dataset.tab ??
			child.querySelector('figcaption > span')?.textContent ??
			'';
		child.replaceWith(panel);
		panel.append(child);

		return panel;
	});

	if (parts.length === 0) return;

	const row = document.createElement('div');
	const buttons = parts.map((part, index) => {
		const button = document.createElement('button');

		button.type = 'button';
		button.role = 'tab';
		button.textContent = part.dataset.tab || String(index + 1);

		return button;
	});
	const choose = (chosen: number) => {
		for (const [index, part] of parts.entries()) {
			part.hidden = index !== chosen;
			buttons[index].ariaSelected = String(index === chosen);
			buttons[index].tabIndex = index === chosen ? 0 : -1;
		}
	};

	for (const [index, button] of buttons.entries())
		button.addEventListener('click', () => choose(index));

	row.role = 'tablist';
	row.addEventListener('keydown', (event) => {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

		if (!step) return;

		const at = buttons.indexOf(event.target as HTMLButtonElement);
		const next = (at + step + buttons.length) % buttons.length;

		event.preventDefault();
		choose(next);
		buttons[next].focus();
	});
	row.append(...buttons);
	for (const part of parts) part.role = 'tabpanel';
	set.prepend(row);
	choose(0);
};

/**
 * Turns the sets of tabs of a page into tabs, once their blocks of code are framed.
 *
 * @param root - the element that has the page
 */
export const makeTabs = (root: HTMLElement) => {
	for (const set of root.querySelectorAll<HTMLElement>('[data-tabs]'))
		makeSet(set);
};

/**
 * Gives a clean page what it still needs: the names of its headings, its index and
 * what its notes are called.
 *
 * @param root - the element that has the page
 * @param labels - what its parts say
 *
 * @returns its index, to have it at hand; nothing when the page is short
 */
export const dressPage = (root: HTMLElement, labels: PageLabels) => {
	placeLines(root);

	const headings = nameHeadings(root);

	for (const title of root.querySelectorAll<HTMLElement>(
		'[data-note-title]',
	)) {
		const kind = title.parentElement?.dataset.note as NoteKind | undefined;

		if (!title.textContent.trim() && kind)
			title.textContent = labels.notes[kind];
	}

	for (const summary of root.querySelectorAll(
		'details[data-module] > summary',
	))
		summary.textContent = labels.moduleCode;

	for (const place of root.querySelectorAll('[data-toc]')) {
		const nav = document.createElement('nav');

		nav.ariaLabel = labels.contents;
		nav.dataset.contents = '';
		nav.append(indexOf(headings));
		place.replaceWith(nav);
	}

	return headings.length > 2 ? indexOf(headings) : null;
};

/**
 * Draws the maths of a page. What draws them is brought only when a page has some.
 *
 * @param root - the element that has the page
 * @param isCurrent - whether the page is still the one it was
 */
export const drawMaths = async (
	root: HTMLElement,
	isCurrent: () => boolean,
) => {
	const places = [...root.querySelectorAll<HTMLElement>('[data-math]')];

	if (places.length === 0) return;

	const [{ default: katex }] = await Promise.all([
		import('katex'),
		import('katex/dist/katex.min.css'),
	]);

	if (!isCurrent()) return;

	for (const place of places)
		katex.render(place.textContent, place, {
			displayMode: place.dataset.math === 'block',
			errorColor: 'var(--ui-color-danger-text)',
			// a page is a stranger's: it cannot lead away, nor draw without end
			maxExpand: 500,
			maxSize: 40,
			strict: 'ignore',
			throwOnError: false,
			trust: false,
		});
};

/**
 * Puts the picture of each emoji a page names. A name that is of none stays as text.
 *
 * @param root - the element that has the page
 * @param isCurrent - whether the page is still the one it was
 */
export const drawEmoji = async (
	root: HTMLElement,
	isCurrent: () => boolean,
) => {
	const places = [...root.querySelectorAll<HTMLElement>('[data-emoji]')];

	if (places.length === 0) return;

	const { nameToEmoji } = await import('gemoji');

	if (!isCurrent()) return;

	for (const place of places) {
		const name = place.dataset.emoji ?? '';

		place.replaceWith(
			Object.hasOwn(nameToEmoji, name)
				? nameToEmoji[name]
				: place.textContent,
		);
	}
};

/** The blocks of a page that know their line, from its top. */
const placedBlocks = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>('[data-line]')].map((block) => ({
		line: Number(block.dataset.line),
		top: block.getBoundingClientRect().top,
	}));

/**
 * The line of the text that is at the top of what is seen of a page.
 *
 * @param root - the element that has the page
 * @param scroller - what scrolls it
 *
 * @returns the line; nothing when the page has none
 */
export const lineAtTop = (root: HTMLElement, scroller: HTMLElement) => {
	// at its start nothing is above, whatever the first block is
	if (scroller.scrollTop < 2) return 1;

	const top = scroller.getBoundingClientRect().top;
	const blocks = placedBlocks(root);
	const after = blocks.findIndex((block) => block.top > top + 1);
	const block = blocks.at(after === -1 ? -1 : Math.max(after - 1, 0));
	const next = after === -1 ? undefined : blocks[after];

	if (!block) return undefined;
	if (!next || next === block) return block.line;

	return (
		block.line +
		((top - block.top) / Math.max(next.top - block.top, 1)) *
			(next.line - block.line)
	);
};

/**
 * Puts a line of the text at the top of what is seen of a page.
 *
 * @param root - the element that has the page
 * @param scroller - what scrolls it
 * @param line - the line
 */
export const scrollToLine = (
	root: HTMLElement,
	scroller: HTMLElement,
	line: number,
) => {
	const blocks = placedBlocks(root);
	const after = blocks.findIndex((block) => block.line > line);
	const block = blocks.at(after === -1 ? -1 : after - 1);
	const next = after === -1 ? undefined : blocks[after];

	if (!block || after === 0) {
		scroller.scrollTop = 0;

		return;
	}

	const part = next ? (line - block.line) / (next.line - block.line) : 0;

	scroller.scrollTop +=
		block.top -
		scroller.getBoundingClientRect().top +
		part * ((next?.top ?? block.top) - block.top);
};
