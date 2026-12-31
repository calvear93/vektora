import { atom } from 'jotai';
import { type OpenPort } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	addSample,
	type Measure,
	type Sample,
	sampleOf,
	sessionSamples,
} from '../../layout/status-bar/performance.model.ts';

/** How often everything is measured while something shows it, in milliseconds. */
const INTERVAL = 3000;

/** The same while its charts are looked at. */
const LIVE_INTERVAL = 1000;

/** The ports are looked for once in so many milliseconds, along with a measure. */
const PORTS_GAP = 6000;

/** What the app and its terminals take, and took in the last minutes. */
export interface PerformanceView {
	/** All of it together, the oldest first. */
	samples: Sample[];
	/** Each terminal, by the id the core gives it. */
	sessions: Record<number, Sample[]>;
	before?: Measure;
	now?: Measure;
}

const viewAtom = atom<PerformanceView>({ samples: [], sessions: {} });
const portsFoundAtom = atom<OpenPort[]>([]);

/** How many look at the charts, show what it takes, and show the ports. */
let live = 0;
let meters = 0;
let ports = 0;

/**
 * Measures everything while something shows it and the window is on show. There is one
 * clock for all of them: reading the processes of the system is what it costs.
 */
const measuredAtom = atom(null, (get, set, _isMounted: boolean) => {
	let isOn = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let portsAt = -PORTS_GAP;
	const measure = async () => {
		if (document.visibilityState !== 'visible') return;

		// with only the ports on show, the processes are not read
		const taken =
			meters > 0
				? await ipc()
						.performance()
						.catch(() => null)
				: null;

		if (!isOn) return;
		if (taken) {
			const next = { at: performance.now(), taken };
			const { now, samples, sessions } = get(viewAtom);
			// what was measured before a long while hidden is not next to this
			const before =
				now && next.at - now.at < 4 * INTERVAL ? now : undefined;

			set(viewAtom, {
				before,
				now: next,
				samples: before
					? addSample(samples, sampleOf(before, next))
					: samples,
				sessions: before
					? sessionSamples(sessions, before, next)
					: sessions,
			});
		}
		if (ports > 0 && performance.now() - portsAt >= PORTS_GAP) {
			portsAt = performance.now();

			const found = await ipc()
				.portsList()
				.catch(() => []);

			if (
				isOn &&
				JSON.stringify(found) !== JSON.stringify(get(portsFoundAtom))
			)
				set(portsFoundAtom, found);
		}
	};
	const turn = async () => {
		await measure();
		if (isOn)
			timer = setTimeout(
				() => void turn(),
				live > 0 ? LIVE_INTERVAL : INTERVAL,
			);
	};

	void turn();

	return () => {
		isOn = false;
		clearTimeout(timer);
	};
});

measuredAtom.onMount = (start) => start(true);

const metersAtom = atom(0);

metersAtom.onMount = () => {
	meters += 1;

	return () => {
		meters -= 1;
	};
};

/** What everything takes. While it is read, it is measured. */
export const performanceAtom = atom((get) => {
	get(metersAtom);
	get(measuredAtom);

	return get(viewAtom);
});

const liveAtom = atom(0);

liveAtom.onMount = () => {
	live += 1;

	return () => {
		live -= 1;
	};
};

/** The same for who looks at its charts: it is measured each second. */
export const livePerformanceAtom = atom((get) => {
	get(liveAtom);

	return get(performanceAtom);
});

const portsWantedAtom = atom(0);

portsWantedAtom.onMount = () => {
	ports += 1;

	return () => {
		ports -= 1;
	};
};

/** The ports the terminals listen on, looked for along with the measures. */
export const portsAtom = atom((get) => {
	get(portsWantedAtom);
	get(measuredAtom);

	return get(portsFoundAtom);
});
