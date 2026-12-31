import { type RegexAsk, runRegex } from './regex.run.ts';

/*
 * The engine of JavaScript in a thread of its own: an expression that never ends is ended
 * with it, and the window goes on.
 */
addEventListener('message', ({ data }: MessageEvent<RegexAsk>) =>
	postMessage(runRegex(data)),
);
