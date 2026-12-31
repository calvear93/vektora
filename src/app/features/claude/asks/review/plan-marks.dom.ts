import { type PlanMark, type Span } from './plan-review.model.ts';

/*
 * The corrections of a plan on its page: where a selection is, told so that it is found
 * again once the page is drawn anew, and the drawing of each correction over the text.
 */

/** What holds text of its own. */
const BLOCKS =
	'h1, h2, h3, h4, h5, h6, p, li, pre, td, th, dt, dd, summary, blockquote';

/** What is of the page and not of the plan: buttons, drawings, and what is put here. */
const APART = 'button, figcaption, svg, math, [data-plan-put]';

/** What is corrected whole when nothing is selected. */
const WHOLE = 'h1, h2, h3, h4, h5, h6, li, tr, pre, blockquote, p';

/** Where a correction is drawn. */
export const MARK = 'mark[data-plan-mark]';

interface Piece {
	block: number;
	from: number;
	node: Text;
}

/** The texts of the plan, each with its block and its place in it. */
const piecesOf = (root: HTMLElement): Piece[] => {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const blocks = new Map<Element, { at: number; length: number }>();
	const pieces: Piece[] = [];

	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		const holder = node.parentElement;
		const block = holder?.closest(BLOCKS);

		if (!block || !root.contains(block) || holder?.closest(APART)) continue;

		const known = blocks.get(block) ?? { at: blocks.size, length: 0 };

		blocks.set(block, known);
		pieces.push({ block: known.at, from: known.length, node });
		known.length += node.length;
	}

	return pieces;
};

/**
 * Where a range of the page is, and what it says.
 *
 * @param root - the page
 * @param range - the range
 *
 * @returns its spans, one for each block; none when it holds no text of the plan
 */
export const readRange = (root: HTMLElement, range: Range) => {
	const spans: Span[] = [];
	const said: string[] = [];

	for (const { block, from, node } of piecesOf(root)) {
		if (!range.intersectsNode(node)) continue;

		const start = node === range.startContainer ? range.startOffset : 0;
		const end = node === range.endContainer ? range.endOffset : node.length;
		const text = node.data.slice(start, end);
		const last = spans.at(-1);

		if (end <= start) continue;

		if (last?.block === block) {
			last.to = from + end;
			said[said.length - 1] += text;
		} else if (text.trim()) {
			spans.push({ block, from: from + start, to: from + end });
			said.push(text);
		}
	}

	return { quote: said.map((text) => text.trim()).join(' '), spans };
};

/** What is selected of the page; nothing when nothing is. */
export const selectionIn = (root: HTMLElement) => {
	const selection = document.getSelection();

	if (!selection?.rangeCount || selection.isCollapsed) return null;

	const range = selection.getRangeAt(0);

	return root.contains(range.commonAncestorContainer) &&
		range.toString().trim()
		? range
		: null;
};

/** Whether a point is over what a range holds. */
export const isOver = (range: Range, x: number, y: number) =>
	[...range.getClientRects()].some(
		(box) =>
			x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
	);

/**
 * The whole block something of the page is in: a step, a row, a paragraph.
 *
 * @param root - the page
 * @param target - what was pressed
 *
 * @returns the block; nothing out of them
 */
export const blockOf = (root: HTMLElement, target: Element) => {
	const own = target.closest(WHOLE);
	const block =
		own?.localName === 'p' ? (own.closest('li, blockquote') ?? own) : own;

	return block && root.contains(block) ? block : null;
};

/** Whether a block is a heading: it has a part of the plan under it. */
export const isHeading = (block: Element) => /^h[1-6]$/u.test(block.localName);

/**
 * All that is under a heading, itself included.
 *
 * @param heading - the heading
 *
 * @returns the range of its part
 */
export const sectionOf = (heading: Element) => {
	const range = document.createRange();
	const level = heading.localName;
	let last = heading;

	while (
		last.nextElementSibling &&
		!(
			isHeading(last.nextElementSibling) &&
			last.nextElementSibling.localName <= level
		)
	)
		last = last.nextElementSibling;

	range.setStartBefore(heading);
	range.setEndAfter(last);

	return range;
};

/** Takes away all that was drawn over the page. */
const clearMarks = (root: HTMLElement) => {
	for (const put of root.querySelectorAll('[data-plan-put]')) put.remove();
	for (const mark of root.querySelectorAll(MARK)) {
		const parent = mark.parentNode;

		mark.replaceWith(...mark.childNodes);
		parent?.normalize();
	}
};

const wrap = (node: Text, from: number, to: number, mark: PlanMark) => {
	const piece = from > 0 ? node.splitText(from) : node;
	const element = document.createElement('mark');

	if (to - from < piece.length) piece.splitText(to - from);

	element.dataset.planMark = String(mark.id);
	element.dataset.kind = mark.kind;
	piece.replaceWith(element);
	element.append(piece);

	return element;
};

/**
 * Draws the corrections over the page, in place of the ones that were there: what goes
 * away struck, what takes its place after it, and what has a comment underlined.
 *
 * @param root - the page
 * @param marks - the corrections
 *
 * @returns where the comment of each may be put, under what it is about
 */
export const drawMarks = (root: HTMLElement, marks: readonly PlanMark[]) => {
	const slots = new Map<number, HTMLElement>();

	clearMarks(root);

	for (const mark of marks) {
		let last: HTMLElement | undefined;

		for (const { block, from, node } of piecesOf(root)) {
			const span = mark.spans.find((one) => one.block === block);

			if (!span || !node.data.trim()) continue;

			const start = Math.max(0, span.from - from);
			const end = Math.min(node.length, span.to - from);

			if (start < end) last = wrap(node, start, end, mark);
		}

		if (!last) continue;

		if (mark.kind === 'replace') {
			const written = document.createElement('ins');

			written.dataset.planPut = '';
			written.textContent = mark.text;
			last.after(written);
		}
		if (mark.kind === 'comment') {
			const slot = document.createElement('div');
			const block = blockOf(root, last) ?? last;
			const table = block.closest('table');

			slot.dataset.planPut = '';
			slot.dataset.planSlot = '';
			if (block.localName === 'li') block.append(slot);
			else
				(
					table ??
					block.closest('[data-code-frame], blockquote') ??
					block
				).after(slot);
			slots.set(mark.id, slot);
		}
	}

	return slots;
};
