import { describe, expect, test } from 'vitest';
import { type Tab } from '../../workspace/tabs.model.ts';
import {
	alertOf,
	alertsOf,
	answeredOf,
	isInSight,
	isUrgent,
	stillWanted,
	withoutAnswered,
	isHeard,
} from './attention.model.ts';

const tab = (id: string, agentId?: string): Tab =>
	({
		activePaneId: `${id}-pane`,
		id,
		panes: [
			{
				id: `${id}-pane`,
				kind: agentId ? 'agent' : 'terminal',
				launch: { args: [], command: 'x' },
				title: id,
				agent: agentId
					? {
							harnessId: 'h',
							id: agentId,
							providerId: 'claude',
							reportsState: true,
						}
					: undefined,
			},
		],
	}) as unknown as Tab;

describe('alertOf', () => {
	test('an agent that starts waiting for the person wants them', () => {
		expect(alertOf('working', 'waiting')).toBe('waiting');
		expect(alertOf('idle', 'waiting')).toBe('waiting');
	});

	test('an agent that was working and is done says so', () => {
		expect(alertOf('working', 'idle')).toBe('done');
	});

	test('an agent that only got ready has nothing to say', () => {
		expect(alertOf('starting', 'idle')).toBeNull();
		expect(alertOf('waiting', 'idle')).toBeNull();
	});

	test('an agent that failed wants the person', () => {
		expect(alertOf('working', 'error')).toBe('error');
	});

	test('an agent just seen, or one that did not change, is no news', () => {
		expect(alertOf(undefined, 'waiting')).toBeNull();
		expect(alertOf('waiting', 'waiting')).toBeNull();
		expect(alertOf('working', 'ended')).toBeNull();
	});
});

describe('isUrgent', () => {
	test('only an agent that finished can wait', () => {
		expect(isUrgent('waiting')).toBe(true);
		expect(isUrgent('error')).toBe(true);
		expect(isUrgent('done')).toBe(false);
	});
});

describe('alertsOf', () => {
	test('gives the tab of each agent that wants the person, with what it said', () => {
		const tabs = [tab('a', 'one'), tab('b', 'two'), tab('c')];

		expect(
			alertsOf(
				tabs,
				{ 'a-pane': 'working', 'b-pane': 'working' },
				{ 'a-pane': 'waiting', 'b-pane': 'idle' },
				{ one: 'May I run ls?', two: 'All set' },
			),
		).toEqual([
			{
				paneId: 'a-pane',
				tabId: 'a',
				kind: 'waiting',
				message: 'May I run ls?',
			},
			{
				paneId: 'b-pane',
				tabId: 'b',
				kind: 'done',
				message: 'All set',
			},
		]);
	});
});

describe('stillWanted', () => {
	const tabs = [tab('a'), tab('b')];

	test('the tab being looked at stops asking', () => {
		expect(stillWanted({ a: 'waiting', b: 'done' }, tabs, ['a'])).toEqual({
			b: 'done',
		});
	});

	test('a tab that is gone stops asking', () => {
		expect(stillWanted({ gone: 'error' }, tabs, [])).toEqual({});
	});

	test('nothing changed gives the same marks back', () => {
		const marked = { b: 'done' } as const;

		expect(stillWanted(marked, tabs, ['a'])).toBe(marked);
	});
});

describe('isInSight', () => {
	const split: Tab = {
		...tab('a'),
		panes: [...tab('a').panes, ...tab('b').panes],
	};

	test('a pane of a tab that is shown is in sight, and one of another tab is not', () => {
		expect(isInSight([split], ['a'], 'a-pane')).toBe(true);
		expect(isInSight([split], ['a'], 'b-pane')).toBe(true);
		expect(isInSight([split], [], 'a-pane')).toBe(false);
		expect(isInSight([split], ['a'], 'gone')).toBe(false);
	});

	test('behind the pane that fills its tab, it is not', () => {
		const zoomed = { ...split, zoomedPaneId: 'a-pane' };

		expect(isInSight([zoomed], ['a'], 'a-pane')).toBe(true);
		expect(isInSight([zoomed], ['a'], 'b-pane')).toBe(false);
	});
});

describe('an agent that was answered', () => {
	const split: Tab = {
		...tab('a'),
		panes: [...tab('a').panes, ...tab('b').panes],
	};

	test('is one that waited and does not any more', () => {
		expect(
			answeredOf(
				{
					'a-pane': 'waiting',
					'b-pane': 'waiting',
					'c-pane': 'working',
				},
				{ 'a-pane': 'working', 'b-pane': 'waiting', 'c-pane': 'idle' },
			),
		).toEqual(['a-pane']);
		// one whose pane is gone does not wait either
		expect(answeredOf({ 'a-pane': 'waiting' }, {})).toEqual(['a-pane']);
	});

	test('takes the mark of its tab, when it was for waiting and no other agent of it waits', () => {
		const marked = { a: 'waiting', z: 'waiting' } as const;

		expect(
			withoutAnswered(marked, [split, tab('z')], ['a-pane'], {
				'a-pane': 'working',
			}),
		).toEqual({ z: 'waiting' });
		expect(
			withoutAnswered(marked, [split, tab('z')], ['a-pane'], {
				'a-pane': 'working',
				'b-pane': 'waiting',
			}),
		).toBe(marked);

		const ended = { a: 'error' } as const;

		// what it says now is another thing: that one stays
		expect(withoutAnswered(ended, [split], ['a-pane'], {})).toBe(ended);
	});
});

describe('the sound of what subagents do', () => {
	const asks = { kind: 'waiting', paneId: 'one' } as const;
	const on = { sound: true, subagentSound: true };
	const off = { sound: true, subagentSound: false };

	test('off, one that asks is not heard; its agent is', () => {
		expect(isHeard(off, [asks], new Set(['one']))).toBe(false);
		expect(isHeard(off, [asks], new Set())).toBe(true);
		expect(
			isHeard(off, [{ ...asks, kind: 'done' }], new Set(['one'])),
		).toBe(true);
	});

	test('on, or with nothing said of it, it is heard as the rest', () => {
		expect(isHeard(on, [asks], new Set(['one']))).toBe(true);
		expect(isHeard({ ...on, sound: false }, [asks], new Set())).toBe(false);
	});
});
