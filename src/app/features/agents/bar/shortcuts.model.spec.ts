import { describe, expect, test } from 'vitest';
import {
	iconOfShortcut,
	nameOfText,
	readShortcuts,
	roomFor,
	SHORTCUTS_MAX,
} from './shortcuts.model.ts';

describe('shortcuts of an agent', () => {
	test.each([
		['/git:sync main', 'Git sync'],
		['/review-pr', 'Review pr'],
		['resume lo último', 'Resume lo último'],
	])('%s is called %s when it has no name', (text, name) => {
		expect(nameOfText(text)).toBe(name);
	});

	test.each([
		[{ icon: 'star', label: 'Go', text: '/go' }, 'star'],
		[{ icon: '', label: '', text: '/git:sync' }, 'letters:GS'],
		[{ icon: '', label: 'Revisar', text: '/r' }, 'letters:RE'],
		[{ icon: '', label: '', text: '?' }, 'zap'],
	])('%o is told by %s', (shortcut, icon) => {
		expect(iconOfShortcut(shortcut)).toBe(icon);
	});

	test('one that writes nothing is not kept, and the rest are whole', () => {
		expect(
			readShortcuts(
				JSON.stringify([
					{ label: 'Nothing', text: '  ' },
					{ text: ' /review-pr ' },
					{ icon: 'star', isDraft: true, label: ' Go ', text: 'go' },
					{ asksFirst: true, text: '/ship' },
					{ asksFirst: true, isDraft: true, text: '/both' },
				]),
			),
		).toStrictEqual([
			{
				asksFirst: false,
				icon: '',
				isDraft: false,
				label: 'Review pr',
				text: '/review-pr',
			},
			{
				asksFirst: false,
				icon: 'star',
				isDraft: true,
				label: 'Go',
				text: 'go',
			},
			{
				asksFirst: true,
				icon: '',
				isDraft: false,
				label: 'Ship',
				text: '/ship',
			},
			{
				asksFirst: false,
				icon: '',
				isDraft: true,
				label: 'Both',
				text: '/both',
			},
		]);
	});

	test('there are only so many', () => {
		const many = Array.from({ length: 40 }, () => ({ text: '/a' }));

		expect(readShortcuts(JSON.stringify(many))).toHaveLength(SHORTCUTS_MAX);
	});

	test('a narrow bar has room for fewer', () => {
		expect([300, 400, 600, 900].map(roomFor)).toStrictEqual([0, 2, 4, 8]);
	});
});
