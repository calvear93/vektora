import { expect, test } from 'vitest';
import { pendingChanges } from './pending-changes.model.ts';

const entries = [
	{ keys: ['@accent'], label: 'Accent', section: 'appearance' as const },
	{
		keys: ['window.rail.autoHide', 'window.rail.collapsed'],
		label: 'Views',
		section: 'tabs' as const,
	},
	{ keys: ['agents.look'], label: 'Look', section: 'claude' as const },
];

test('each change goes by its option, once', () => {
	expect(
		pendingChanges(
			[
				'ui.accent',
				'window.rail.autoHide',
				'window.rail.collapsed',
				'agents.look.calm',
				'window.secret',
			],
			entries,
		).map(({ label }) => label),
	).toStrictEqual(['Accent', 'Views', 'Look', 'window.secret']);
});

test('a change says every place it is made of, and the part it is in', () => {
	const [views, shells] = pendingChanges(
		['window.rail.autoHide', 'shells', 'window.rail.collapsed'],
		[
			{ ...entries[1]!, tab: 'layout' },
			{ label: 'Profiles', places: ['shells'], section: 'shells' },
		],
	);

	expect(views).toMatchObject({
		places: ['window.rail.autoHide', 'window.rail.collapsed'],
		tab: 'layout',
	});
	expect(shells).toMatchObject({ label: 'Profiles', places: ['shells'] });
});
