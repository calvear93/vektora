/** How many notices are kept: the oldest give way. */
export const NOTICES_KEPT = 500;

/** What a notice is about, which says how it is drawn. */
export type NoticeTone = 'danger' | 'info' | 'success' | 'warning';

const TONES: readonly unknown[] = ['danger', 'info', 'success', 'warning'];

/** Something that happened while the person looked elsewhere. */
export interface Notice {
	id: string;
	/** The run of a task it is about: opening it shows the runs. */
	runId?: string;
	/** The export it is about, and which of its ends: opening it shows them. */
	exportId?: string;
	/** The pane it is about: opening it goes there, or to its tab without it. */
	paneId?: string;
	/** The tab it is about: opening it goes there. */
	tabId?: string;
	/** The subagent that ended, by what it is called: it calls for nothing. */
	worker?: string;
	/** When it happened, in milliseconds. */
	at: number;
	title: string;
	tone: NoticeTone;
	body?: string;
	/** When its tab came back in a later run of the app, in milliseconds. */
	keptAt?: number;
	/** When the person saw it, in milliseconds; none while it is pending. */
	readAt?: number;
}

/** Whether a notice was not seen yet. */
export const isPending = ({ readAt }: Notice) => readAt === undefined;

/** Whether a notice calls for the person: a subagent that ended is only listed. */
export const isCalling = (notice: Notice) =>
	isPending(notice) && notice.worker === undefined;

/** A notice, or the ones of the subagents of an agent, together. */
export type NoticeRow =
	| { notice: Notice; workers?: undefined }
	| { notice: Notice; workers: Notice[] };

/**
 * Puts together the notices of the subagents of each tab, where the last one is.
 *
 * @param notices - the notices, the newest first
 *
 * @returns the rows to draw
 */
export const noticeRows = (notices: readonly Notice[]): NoticeRow[] => {
	const rows: NoticeRow[] = [];
	const groups = new Map<string | undefined, Notice[]>();

	for (const notice of notices) {
		if (notice.worker === undefined) {
			rows.push({ notice });
			continue;
		}

		const group = groups.get(notice.tabId);

		if (group) group.push(notice);
		else {
			const workers = [notice];

			groups.set(notice.tabId, workers);
			rows.push({ notice, workers });
		}
	}

	return rows;
};

/**
 * Marks as seen the pending notices that are chosen.
 *
 * @param notices - the notices kept
 * @param isSeen - whether a pending one was seen
 * @param now - the time it is, in milliseconds
 *
 * @returns the notices; the same ones when none changes
 */
export const seeNotices = (
	notices: Notice[],
	isSeen: (notice: Notice) => boolean,
	now: number,
): Notice[] => {
	const isNews = (notice: Notice) => isPending(notice) && isSeen(notice);

	return notices.some(isNews)
		? notices.map((notice) =>
				isNews(notice) ? { ...notice, readAt: now } : notice,
			)
		: notices;
};

/**
 * Adds a notice, the newest first. One about the same tab leaves the one before seen:
 * what waits is the last word on each. A run ends once, however many windows tell it.
 *
 * @param notices - the notices kept
 * @param notice - the new one
 *
 * @returns the notices with it
 */
export const addNotice = (notices: Notice[], notice: Notice): Notice[] => {
	const isTold =
		(notice.runId !== undefined &&
			notices.some(({ runId }) => runId === notice.runId)) ||
		(notice.exportId !== undefined &&
			notices.some(({ exportId }) => exportId === notice.exportId));

	return isTold
		? notices
		: [
				notice,
				...seeNotices(
					notices,
					// a subagent that ended is not the last word on its agent
					({ tabId }) =>
						tabId !== undefined &&
						tabId === notice.tabId &&
						notice.worker === undefined,
					notice.at,
				),
			].slice(0, NOTICES_KEPT);
};

/**
 * Takes the notices to the tabs of a new run of the app: each tab that came back has
 * another id. Its panes are other ones too.
 *
 * @param notices - the notices kept
 * @param ids - the id each tab has now, by the one it had
 * @param now - the time it is, in milliseconds
 *
 * @returns the notices; the same ones when no tab of theirs came back
 */
export const followTabs = (
	notices: Notice[],
	ids: ReadonlyMap<string, string>,
	now: number,
): Notice[] =>
	notices.some(({ tabId }) => tabId && ids.has(tabId))
		? notices.map((notice) => {
				const tabId = notice.tabId && ids.get(notice.tabId);

				return tabId
					? { ...notice, keptAt: now, paneId: undefined, tabId }
					: notice;
			})
		: notices;

/**
 * Leaves seen what waits for a tab of a run of the app that is over.
 *
 * @param notices - the notices kept
 * @param startedAt - when this run started, in milliseconds
 * @param now - the time it is, in milliseconds
 *
 * @returns the notices; the same ones when none changes
 */
export const settleNotices = (
	notices: Notice[],
	startedAt: number,
	now: number,
) =>
	seeNotices(
		notices,
		({ at, keptAt, tabId }) =>
			tabId !== undefined && Math.max(at, keptAt ?? 0) < startedAt,
		now,
	);

const text = (value: unknown) =>
	typeof value === 'string' && value ? value : undefined;
const time = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Reads the kept notices, trusting nothing of them.
 *
 * @param value - what was kept
 *
 * @returns the notices, the newest first
 */
export const readNotices = (value: unknown): Notice[] =>
	(Array.isArray(value) ? value : [])
		.slice(0, NOTICES_KEPT)
		.flatMap((entry: null | Record<string, unknown>): Notice[] => {
			const id = text(entry?.id);
			const at = time(entry?.at);
			const title = text(entry?.title);

			if (!entry || !id || at === undefined || !title) return [];

			return [
				{
					at,
					id,
					paneId: text(entry.paneId),
					runId: text(entry.runId),
					exportId: text(entry.exportId),
					tabId: text(entry.tabId),
					title,
					worker: text(entry.worker),
					body: text(entry.body),
					keptAt: time(entry.keptAt),
					readAt: time(entry.readAt),
					tone: TONES.includes(entry.tone)
						? (entry.tone as NoticeTone)
						: 'info',
				},
			];
		});

/** The notices of one day. */
export interface NoticeDay {
	/** When the day starts, in milliseconds. */
	day: number;
	notices: Notice[];
}

/**
 * Parts the notices by the day they happened, in the order they have.
 *
 * @param notices - the notices, the newest first
 *
 * @returns the days, each with its notices
 */
export const noticeDays = (notices: readonly Notice[]) => {
	const days: NoticeDay[] = [];

	for (const notice of notices) {
		const day = new Date(notice.at).setHours(0, 0, 0, 0);
		const last = days.at(-1);

		if (last?.day === day) last.notices.push(notice);
		else days.push({ day, notices: [notice] });
	}

	return days;
};

/**
 * How long ago something happened, in the unit that says it shortest.
 *
 * @param at - when it happened, in milliseconds
 * @param now - the time it is, in milliseconds
 *
 * @returns the amount and its unit, for `Intl.RelativeTimeFormat`
 */
export const elapsed = (
	at: number,
	now: number,
): [number, 'day' | 'hour' | 'minute' | 'second'] => {
	const seconds = Math.max(0, Math.round((now - at) / 1000));

	if (seconds < 60) return [-seconds, 'second'];
	if (seconds < 3600) return [-Math.round(seconds / 60), 'minute'];
	if (seconds < 86_400) return [-Math.round(seconds / 3600), 'hour'];

	return [-Math.round(seconds / 86_400), 'day'];
};
