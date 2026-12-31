import { describe, expect, test } from 'vitest';
import { PAGE_GAP, pageAt, pageTops, pdfScale } from './pdf-pages.model.ts';

const sizes = [
	{ height: 100, width: 80 },
	{ height: 200, width: 160 },
	{ height: 100, width: 80 },
];

describe('the pages of a document', () => {
	const tops = pageTops(sizes, 2);

	test('are one after the other, with room between them', () => {
		expect(tops).toStrictEqual([
			PAGE_GAP,
			PAGE_GAP * 2 + 200,
			PAGE_GAP * 3 + 600,
			PAGE_GAP * 4 + 800,
		]);
	});

	test('the one at a height is the last that starts before it', () => {
		expect(
			[0, 16, 230, 232, 647, 648, 99_999].map((at) => pageAt(tops, at)),
		).toStrictEqual([0, 0, 0, 1, 1, 2, 2]);
		expect(pageAt([PAGE_GAP], 50)).toBe(0);
	});
});

describe('pdfScale', () => {
	const page = { height: 1000, width: 800 };

	test('takes the width there is, and no more than is read well', () => {
		expect(pdfScale('width', { height: 500, width: 432 }, page)).toBe(0.5);
		expect(pdfScale('width', { height: 500, width: 5000 }, page)).toBe(1.4);
	});

	test('shows the whole page, or what the person chose', () => {
		expect(pdfScale('page', { height: 532, width: 900 }, page)).toBe(0.5);
		expect(pdfScale(2, { height: 532, width: 900 }, page)).toBe(2);
		expect(pdfScale('width', { height: 0, width: 0 }, page)).toBe(1);
	});
});
