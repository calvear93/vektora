import { type Trouble } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';

/** How long the interface stands still before it is worth telling, in milliseconds. */
export const LONG_STOP = 1500;

/** The least between two of the same, in milliseconds: ten terminals fail at once. */
const GAP = 5000;

const told = new Map<Trouble['kind'], number>();

/**
 * Keeps something that went wrong with how the app is drawn, with how much was open. It
 * holds no name and no text.
 *
 * @param trouble - what it was
 * @param now - the time, in milliseconds since 1970
 *
 * @returns whether it was kept; not when the same was told a moment before
 */
export const noteTrouble = (
	trouble: Omit<Trouble, 'at' | 'shown' | 'tabs'>,
	now = Date.now(),
) => {
	if (now - (told.get(trouble.kind) ?? -Infinity) < GAP) return false;

	told.set(trouble.kind, now);
	void ipc()
		.troubleNote({
			...trouble,
			at: now,
			shown: document.querySelectorAll('.xterm').length,
			tabs: document.querySelectorAll('[role="tab"]').length,
		})
		.catch(() => undefined);

	return true;
};

/**
 * Notices when the interface stands still for long, from now on. Nothing is measured: the
 * browser says it by itself.
 *
 * @returns what stops it
 */
export const watchStops = () => {
	// one that does not tell them has nothing to be listened to
	if (!PerformanceObserver.supportedEntryTypes?.includes('longtask'))
		return () => undefined;

	const observer = new PerformanceObserver((list) => {
		const longest = Math.max(
			...list.getEntries().map(({ duration }) => duration),
		);

		// out of sight nobody saw it
		if (longest >= LONG_STOP && document.visibilityState === 'visible')
			noteTrouble({ kind: 'stall', ms: Math.round(longest) });
	});

	observer.observe({ entryTypes: ['longtask'] });

	return () => observer.disconnect();
};
