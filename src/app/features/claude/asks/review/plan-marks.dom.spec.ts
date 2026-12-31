// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import {
	blockOf,
	drawMarks,
	MARK,
	readRange,
	sectionOf,
} from './plan-marks.dom.ts';
import { type PlanMark } from './plan-review.model.ts';

const PAGE =
	'<h2>One</h2><p>Keep <b>sixty places</b> here</p><ol><li>First</li><li><p>Second</p></li></ol><h2>Two</h2><figure data-code-frame=""><figcaption>ts <button>Copy</button></figcaption><pre><code>const a = 1;</code></pre></figure>';
const root = document.createElement('article');
const rangeOf = (selector: string) => {
	const range = document.createRange();

	range.selectNodeContents(root.querySelector(selector)!);

	return range;
};
const markOf = (
	range: Range,
	kind: PlanMark['kind'],
	text = '',
	id = 1,
): PlanMark => ({ id, kind, text, ...readRange(root, range) });

beforeEach(() => {
	root.innerHTML = PAGE;
	document.body.replaceChildren(root);
});

describe('a correction on the page', () => {
	test('is found again once the page is drawn anew', () => {
		const range = document.createRange();

		range.setStart(root.querySelector('p')!.firstChild!, 2);
		range.setEnd(root.querySelector('b')!.firstChild!, 5);

		const mark = markOf(range, 'remove');

		expect(mark.quote).toBe('ep sixty');
		root.innerHTML = PAGE;
		drawMarks(root, [mark]);
		expect(
			[...root.querySelectorAll(MARK)].map((one) => one.textContent),
		).toStrictEqual(['ep ', 'sixty']);
	});

	test('leaves the page as it was when it is taken away', () => {
		drawMarks(root, [
			markOf(rangeOf('b'), 'replace', 'ten'),
			markOf(rangeOf('p'), 'comment', 'why?', 2),
		]);
		expect(root.querySelector('ins')?.textContent).toBe('ten');
		drawMarks(root, []);
		expect(root.innerHTML).toBe(PAGE);
	});

	test('what is put on the page does not move the ones after it', () => {
		const first = markOf(rangeOf('b'), 'replace', 'a long text');

		drawMarks(root, [first]);

		const after = document.createRange();

		after.setStart(root.querySelector('p')!.lastChild!, 1);
		after.setEnd(root.querySelector('p')!.lastChild!, 5);

		const second = markOf(after, 'remove', '', 2);

		drawMarks(root, [first, second]);
		expect(root.querySelector('[data-plan-mark="2"]')?.textContent).toBe(
			'here',
		);
	});

	test('a comment has its place under what it is about', () => {
		const slots = drawMarks(root, [
			markOf(rangeOf('li p'), 'comment', 'why?'),
			markOf(rangeOf('code'), 'comment', 'and this?', 2),
		]);

		expect(slots.get(1)?.parentElement?.localName).toBe('li');
		expect(slots.get(2)?.previousElementSibling?.localName).toBe('figure');
	});
});

describe('what is corrected', () => {
	test('is the whole step, not the paragraph in it', () => {
		expect(blockOf(root, root.querySelector('li p')!)?.localName).toBe(
			'li',
		);
		expect(blockOf(root, root)).toBeNull();
	});

	test('of a heading may be all its part', () => {
		expect(
			readRange(root, sectionOf(root.querySelector('h2')!)).quote,
		).toBe('One Keep sixty places here First Second');
		// the bar of a block of code is not of the plan
		expect(
			readRange(root, sectionOf(root.querySelectorAll('h2')[1]!)).quote,
		).toBe('Two const a = 1;');
	});
});
