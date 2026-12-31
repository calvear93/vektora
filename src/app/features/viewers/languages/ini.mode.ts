import { type StreamParser } from '@codemirror/language';

interface IniState {
	/** What is being read: the name of a line, or what it is given. */
	at: 'name' | 'value';
}

/** What is a value of its own, when nothing else is with it. */
const WORD = /^(?:false|no|none|null|off|on|true|yes)(?=\s*(?:$|[#;]))/iu;
const NUMBER = /^[+-]?(?:0x[\da-f]+|\d+(?:\.\d+)*)(?=\s*(?:$|[#,;]))/iu;
const TEXT = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/u;
const VARIABLE = /^(?:\$\{[^}]*\}|\$\w+|%[\w.]+%|%\([\w.]+\)s)/u;

/**
 * Settings written as names and values: `.ini`, `.cfg`, `.properties`, `.env` and the
 * like. Each program reads them its own way, so only what all of them share is told
 * apart: sections, names, values and comments.
 */
export const ini: StreamParser<IniState> = {
	languageData: { commentTokens: { line: '#' } },
	name: 'ini',
	startState: () => ({ at: 'name' }),
	token(stream, state) {
		if (stream.sol()) {
			// a line that is further in goes on with the value of the one before
			state.at =
				stream.eatSpace() && state.at === 'value' ? 'value' : 'name';

			if (stream.match(/^[#;]/u)) {
				stream.skipToEnd();

				return 'comment';
			}

			if (stream.match(/^\[[^\]]*\]/u)) {
				state.at = 'name';

				return 'heading';
			}

			if (stream.pos > 0) return null;
		}

		if (stream.eatSpace()) return null;

		if (state.at === 'name') {
			if (stream.match(/^export(?=\s)/u)) return 'keyword';
			if (stream.match(/^[:=]/u)) {
				state.at = 'value';

				return 'operator';
			}
			if (
				/[:=]/u.test(stream.string.slice(stream.pos)) &&
				stream.match(/^(?:"[^"]*"|[^\s:=]+)/u)
			)
				return 'propertyName';

			// a line with no value, as those of `.gitignore`
			stream.skipToEnd();

			return null;
		}

		// after a space only: a `#` may be part of an address or of a colour
		if (
			/\s/u.test(stream.string.charAt(stream.pos - 1)) &&
			stream.match(/^[#;]/u)
		) {
			stream.skipToEnd();

			return 'comment';
		}
		if (stream.match(TEXT)) return 'string';
		if (stream.match(VARIABLE)) return 'variableName.special';
		if (stream.match(WORD)) return 'atom';
		if (stream.match(NUMBER)) return 'number';

		if (!stream.match(/^[^\s"$%']+/u)) stream.next();

		return 'string';
	},
};
