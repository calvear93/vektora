/** What this app sees wrong in a text; the rest is said by the parser of its language. */
export type FormatFault = 'unclosed' | 'unopened' | 'unsafe';

/** A text that cannot be formatted as it is: something in it is not closed, or not known. */
export class FormatError extends Error {
	readonly fault?: FormatFault;
	/** The line where it was seen, from 1. */
	readonly line: number;

	constructor(message: string, line: number, fault?: FormatFault) {
		super(message);
		this.name = 'FormatError';
		this.line = line;
		this.fault = fault;
	}
}
