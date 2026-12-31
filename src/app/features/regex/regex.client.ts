import { ipc } from '../../ipc/ipc.ts';
import { type RegexEngine } from './regex.model.ts';
import { type RegexAnswer, type RegexAsk, TIME_LIMIT } from './regex.run.ts';

/** The time a worker may take to be ready, over what the expression takes. */
const STARTING = 1500;

/** One that is ready for the next expression: starting one takes longer than a match. */
let ready: Worker | undefined;

const startWorker = () =>
	new Worker(new URL('regex.worker.ts', import.meta.url), { type: 'module' });

/**
 * Runs an expression in the engine of JavaScript, in a thread that is ended when it takes
 * too long.
 *
 * @param ask - the expression and the texts
 * @param signal - ends it before: another one was asked for
 *
 * @returns what it found
 */
export const runInWorker = (
	ask: RegexAsk,
	signal: AbortSignal,
): Promise<RegexAnswer> =>
	new Promise((resolve) => {
		const isNew = !ready;
		const worker = ready ?? startWorker();
		// all that is listened to goes at once, whatever ends it
		const over = new AbortController();

		ready = undefined;

		const finish = (answer: RegexAnswer, isWell = false) => {
			over.abort();

			if (isWell && !ready) ready = worker;
			else worker.terminate();

			resolve(answer);
		};
		const stop = () => finish({ kind: 'late' });
		const timer = setTimeout(stop, TIME_LIMIT + (isNew ? STARTING : 0));

		over.signal.addEventListener('abort', () => clearTimeout(timer));
		signal.addEventListener('abort', stop, { signal: over.signal });
		worker.addEventListener(
			'message',
			({ data }: MessageEvent<RegexAnswer>) => finish(data, true),
			{ signal: over.signal },
		);
		worker.addEventListener(
			'error',
			({ message }) => finish({ kind: 'error', message }),
			{ signal: over.signal },
		);
		worker.postMessage(ask);
	});

/**
 * Runs an expression in an engine.
 *
 * @param engine - the engine
 * @param ask - the expression and the texts
 * @param signal - ends it before: another one was asked for
 *
 * @returns what it found
 */
export const runIn = (
	engine: RegexEngine,
	ask: RegexAsk,
	signal: AbortSignal,
): Promise<RegexAnswer> =>
	engine === 'icu'
		? ipc()
				.regex.run(ask)
				.catch((error: { message?: string }) => ({
					kind: 'error' as const,
					message: error.message ?? String(error),
				}))
		: runInWorker(ask, signal);
