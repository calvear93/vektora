import { expect, test } from 'vitest';
import { mergeTexts } from '../../diff-engine/merge.model.ts';
import { firstResult } from './merge-result.model.ts';
import { MergeView } from './merge.view.ts';

test('it goes away with its sides on show, and with them put away', () => {
	const merge = mergeTexts('one\ntwo', 'ONE\ntwo', 'uno\ntwo');
	const make = () =>
		new MergeView({
			classes: {
				fold: '',
				gap: '',
				head: '',
				letters: '',
				line: { auto: '', conflict: '', settled: '' },
			},
			host: document.createElement('div'),
			labels: { folded: String, ours: '', result: '', theirs: '' },
			merge,
			onChoose: () => {},
			onNow: () => {},
			onScroll: () => {},
			path: 'a.txt',
			start: firstResult(merge),
		});
	const narrow = make();
	const wide = make();

	wide.setSides({
		ours: document.createElement('div'),
		theirs: document.createElement('div'),
	});

	expect(() => narrow.destroy()).not.toThrow();
	expect(() => wide.destroy()).not.toThrow();
});
