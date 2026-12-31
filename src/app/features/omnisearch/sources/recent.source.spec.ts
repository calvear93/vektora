import { describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { type Harness } from '../../../ipc/ipc.model.ts';
import { type RecentSources, recentItems } from './recent.source.ts';

const HARNESS = { id: 'D:/h', name: 'Reviews', path: 'D:/h' } as Harness;

const items = (more: Partial<RecentSources> = {}) => {
	const handlers = { forget: vi.fn<() => void>(), open: vi.fn<() => void>() };

	return {
		handlers,
		list: recentItems(
			{
				harnesses: [HARNESS],
				hasClaude: true,
				looks: [],
				open: new Set(['d:/api']),
				places: [
					{ kind: 'terminal', path: 'D:/Api' },
					{ kind: 'agent', path: 'D:/h' },
				],
				texts: APP_TEXTS_EN,
				...more,
			},
			handlers,
		),
	};
};

describe(recentItems, () => {
	test('each opens as the last time, or the other way', () => {
		const { handlers, list } = items();
		const [api, reviews] = list;

		expect(api).toMatchObject({ kind: 'terminal', label: 'Api' });
		expect(api.state?.label).toBe('Open');
		expect(reviews).toMatchObject({ kind: 'agent', label: 'Reviews' });
		expect(reviews.state).toBeUndefined();

		api.run();
		api.alternative!.run();
		reviews.run();
		reviews.remove!.run();
		expect(handlers.open.mock.calls).toEqual([
			[{ kind: 'terminal', path: 'D:/Api' }],
			[{ kind: 'agent', path: 'D:/Api' }],
			[{ kind: 'agent', path: 'D:/h' }],
		]);
		expect(handlers.forget.mock.calls).toEqual([['D:/h']]);
	});

	test('without Claude there are only terminals', () => {
		const { list } = items({ hasClaude: false });

		expect(list.map(({ kind }) => kind)).toEqual(['terminal', 'terminal']);
		expect(list.every(({ alternative }) => !alternative)).toBe(true);
	});
});
