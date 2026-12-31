import { describe, expect, test } from 'vitest';
import { type FileVersion, type VersionReason } from '../../ipc/ipc.model.ts';
import { type FileCommit } from '../git/git.model.ts';
import {
	dayOf,
	localSidesOf,
	localSource,
	sidesOf,
	TIMELINE_MAX,
	timelineOf,
} from './timeline.model.ts';

const version = (
	id: string,
	at: number,
	reason: VersionReason = 'saved',
): FileVersion => ({ id, at, bytes: 1, reason });
const commit = (hash: string, at: number): FileCommit => ({
	author: 'Ana',
	date: new Date(at).toISOString(),
	hash,
	originalPath: null,
	path: 'a.ts',
	subject: 'feat: a',
});
const ids = (list: { id: string }[]) => list.map(({ id }) => id);

describe('timelineOf', () => {
	const versions = [version('v2', 3000), version('v1', 1000)];
	const commits = [commit('c2', 4000), commit('c1', 2000)];

	test('mixes both by when they were, the last first', () => {
		expect(ids(timelineOf(versions, commits, 'all'))).toStrictEqual([
			'c2',
			'v2',
			'c1',
			'v1',
		]);
	});

	test('tells only one of them when it is asked', () => {
		expect(ids(timelineOf(versions, commits, 'local'))).toStrictEqual([
			'v2',
			'v1',
		]);
		expect(ids(timelineOf(versions, commits, 'commits'))).toStrictEqual([
			'c2',
			'c1',
		]);
	});

	test('has an end', () => {
		const many = Array.from({ length: 80 }, (_, at) =>
			version(`v${at}`, at),
		);

		expect(timelineOf(many, commits, 'all')).toHaveLength(TIMELINE_MAX);
	});
});

describe('sidesOf', () => {
	const versions = [
		version('d', 4, 'beforeClaude'),
		version('c', 3),
		version('b', 2, 'beforeUndo'),
		version('a', 1),
	];

	test('a save is told against the one before', () => {
		expect(sidesOf(versions, 'c')).toStrictEqual({ from: 'b', to: 'c' });
		expect(sidesOf(versions, 'a')).toStrictEqual({ from: null, to: 'a' });
	});

	test('what was kept before something, against what came of it', () => {
		expect(sidesOf(versions, 'b')).toStrictEqual({ from: 'b', to: 'c' });
		expect(sidesOf(versions, 'd')).toStrictEqual({ from: 'd', to: null });
	});
});

test('a source says what is compared, and one of git is not of here', () => {
	for (const sides of [
		{ from: '17-saved-ab', to: null },
		{ from: null, to: 'b' },
		{ from: 'a', to: 'b' },
	])
		expect(localSidesOf(localSource(sides))).toStrictEqual(sides);

	expect(localSidesOf('unstaged')).toBeNull();
	expect(localSidesOf('8f2c1d0')).toBeNull();
});

test('each moment goes in its day, and the old ones in their month', () => {
	const now = new Date(2026, 11, 29, 10).getTime();

	expect(dayOf(new Date(2026, 11, 29, 0, 1).getTime(), now)).toBe('today');
	expect(dayOf(new Date(2026, 11, 28, 0, 1).getTime(), now)).toBe(
		'yesterday',
	);
	expect(dayOf(new Date(2026, 11, 27, 23).getTime(), now)).toBe('week');
	expect(dayOf(new Date(2026, 11, 23, 1).getTime(), now)).toBe('week');
	expect(dayOf(new Date(2026, 11, 22, 23).getTime(), now)).toBe('2026-12');
	expect(dayOf(new Date(2026, 0, 2).getTime(), now)).toBe('2026-01');
});
