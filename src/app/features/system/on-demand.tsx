import { type ComponentType, Suspense, use, useState } from 'react';

/** What was not loaded yet, in the order it was declared. */
const waiting: Array<() => Promise<unknown>> = [];

/**
 * A part of the app whose code is read the first time it is shown, and not when the app
 * starts. It is read ahead once the app rests (`loadRest`), so who opens it does not
 * wait.
 *
 * @param load - imports the component
 * @param Meanwhile - shown in its place until it is there; nothing without it
 *
 * @returns the component, with the same props
 */
export const onDemand = <Props extends object>(
	load: () => Promise<ComponentType<Props>>,
	Meanwhile?: ComponentType<Props>,
): ComponentType<Props> => {
	let Ready: ComponentType<Props> | undefined;
	let loading: Promise<ComponentType<Props>> | undefined;
	const read = () => {
		loading ??= load().then(
			(component) => {
				Ready = component;

				return component;
			},
			(error: unknown) => {
				// asked again the next time
				loading = undefined;
				throw error;
			},
		);

		return loading;
	};
	const Loading = (props: Props) => {
		const Loaded = use(read());

		return <Loaded {...props} />;
	};

	waiting.push(read);

	// once it is there it is drawn at once: nothing blinks, and who looks for
	// something in it finds it
	return (props: Props) => {
		// what waited for it stays as it is: drawn the other way, it would start over
		const [First] = useState(() => Ready);

		return First ? (
			<First {...props} />
		) : (
			<Suspense fallback={Meanwhile ? <Meanwhile {...props} /> : null}>
				<Loading {...props} />
			</Suspense>
		);
	};
};

/** Waits for the window to be on show: hidden, nobody is about to open anything. */
const onShow = () =>
	new Promise<void>((done) => {
		if (document.visibilityState === 'visible') return done();

		const look = () => {
			if (document.visibilityState !== 'visible') return;

			document.removeEventListener('visibilitychange', look);
			done();
		};

		document.addEventListener('visibilitychange', look);
	});

/** Reads the parts that were not opened yet, one at a time while the app rests. */
export const loadRest = async () => {
	// a part that is read may have parts of its own, which wait too
	for (let read = waiting.shift(); read; read = waiting.shift()) {
		await onShow();
		await new Promise<void>((done) => {
			if ('requestIdleCallback' in globalThis)
				requestIdleCallback(() => done(), { timeout: 2000 });
			else setTimeout(done, 50);
		});
		await read().catch(() => undefined);
	}
};
