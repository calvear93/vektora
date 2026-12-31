import { expect, test } from 'vitest';
import { keepView, keptView } from './kept-view.ts';

test('a view is found as it was last kept, and one with no name is not kept', () => {
	keepView('pane\na.csv', { top: 1 });
	keepView('pane\na.csv', { top: 2 });
	keepView(undefined, { top: 3 });

	expect(keptView('pane\na.csv')).toEqual({ top: 2 });
	expect(keptView('pane\nb.csv')).toBeUndefined();
	expect(keptView(undefined)).toBeUndefined();
});

test('past its room, the one kept longest ago is forgotten', () => {
	keepView('first', 1);
	keepView('second', 2);
	// kept again: it is not the oldest any more
	keepView('first', 1);
	for (let index = 0; index < 47; index++) keepView(`more ${index}`, index);

	expect(keptView('second')).toBeUndefined();
	expect(keptView('first')).toBe(1);
});
