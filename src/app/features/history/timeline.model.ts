import { type IconName } from '#libs/ui-core';
import { type FileVersion, type VersionReason } from '../../ipc/ipc.model.ts';
import { type FileCommit } from '../git/git.model.ts';

/** The icon of each reason a version was kept for. */
export const VERSION_ICONS: Record<VersionReason, IconName> = {
	beforeClaude: 'bot',
	beforeUndo: 'undo',
	found: 'file',
	saved: 'save',
};

/** How many entries the timeline has, at the most. */
export const TIMELINE_MAX = 50;

/** What the timeline tells: all of it, what the app kept, or what git has. */
export type TimelineFilter = 'all' | 'commits' | 'local';

/** Something that happened to a file. */
export type TimelineEntry =
	| { at: number; commit: FileCommit; id: string; kind: 'commit' }
	| { at: number; id: string; kind: 'local'; version: FileVersion };

/**
 * What happened to a file, the last first: the versions the app kept and its commits.
 *
 * @param versions - the versions that were kept
 * @param commits - the commits that changed it
 * @param filter - which of them are told
 *
 * @returns the entries
 */
export const timelineOf = (
	versions: readonly FileVersion[],
	commits: readonly FileCommit[],
	filter: TimelineFilter,
): TimelineEntry[] =>
	[
		...(filter === 'commits'
			? []
			: versions.map((version): TimelineEntry => ({
					at: version.at,
					id: version.id,
					kind: 'local',
					version,
				}))),
		...(filter === 'local'
			? []
			: commits.map((commit): TimelineEntry => ({
					at: Date.parse(commit.date) || 0,
					commit,
					id: commit.hash,
					kind: 'commit',
				}))),
	]
		.toSorted((one, other) => other.at - one.at)
		.slice(0, TIMELINE_MAX);

/** The two sides of a comparison of versions the app kept. */
export interface LocalSides {
	/** The version before; none, nothing was there. */
	from: string | null;
	/** The version after; none, the file as it is now. */
	to: string | null;
}

/**
 * What an entry tells that happened: what a save changed, against the version before it;
 * or what came after a version that was kept before something was done to the file.
 *
 * @param versions - the versions of the file, the last first
 * @param id - the version
 *
 * @returns what is compared
 */
export const sidesOf = (
	versions: readonly FileVersion[],
	id: string,
): LocalSides => {
	const at = versions.findIndex((version) => version.id === id);
	const reason = versions[at]?.reason;

	return reason === 'beforeClaude' || reason === 'beforeUndo'
		? { from: id, to: versions[at - 1]?.id ?? null }
		: { from: versions[at + 1]?.id ?? null, to: id };
};

const LOCAL = 'local:';

/**
 * Where a comparison of kept versions is from, as the pane of changes names it.
 *
 * @param sides - what is compared
 *
 * @returns its source
 */
export const localSource = ({ from, to }: LocalSides) =>
	`${LOCAL}${from ?? ''}>${to ?? ''}`;

/**
 * Reads the source of a comparison.
 *
 * @param source - where a change is from
 *
 * @returns what is compared; nothing when it is of git
 */
export const localSidesOf = (source: string): LocalSides | null => {
	if (!source.startsWith(LOCAL)) return null;

	const [from = '', to = ''] = source.slice(LOCAL.length).split('>');

	return { from: from || null, to: to || null };
};

/** The days the entries are told by. */
export type TimelineDay = 'today' | 'week' | 'yesterday' | (string & {});

const DAY = 86_400_000;

/**
 * The part of the timeline a moment goes in: today, yesterday, the last days, or its
 * month.
 *
 * @param at - the moment
 * @param now - what time it is
 *
 * @returns a known part, or the month as `2026-12`
 */
export const dayOf = (at: number, now = Date.now()): TimelineDay => {
	const midnight = new Date(now).setHours(0, 0, 0, 0);
	const date = new Date(at);

	if (at >= midnight) return 'today';
	// a day may have an hour more or less
	if (date.setHours(0, 0, 0, 0) >= midnight - DAY * 1.1) return 'yesterday';
	if (at >= midnight - 6 * DAY) return 'week';

	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};
