import { type StreamParser } from '@codemirror/language';

/*
 * DBML, the language a database is drawn from. What a word is depends on where it is:
 * at the start of a line it opens a block (`Table`, `Enum`, `Ref`) or, inside one, it
 * is the name of a column and the word after it its type; between square brackets it is
 * a setting (`pk`, `not null`, `default: 0`).
 */

export interface DbmlState {
	/** How many square brackets are open: the settings of a column or a block. */
	brackets: number;
	/** How many braces are open. */
	depth: number;
	/** In a comment of several lines. */
	inComment: boolean;
	/** In the code of a routine, between fences. */
	inCode: boolean;
	/** In a text of several lines, between three quotes. */
	inText: boolean;
	/** Whether the next name is the one a block is given. */
	naming: boolean;
	/** Which word of its line comes next, from zero. */
	word: number;
}

const LONG_TEXT = "'''";

const BLOCKS = new Set([
	'diagramview',
	'enum',
	'note',
	'project',
	'records',
	'ref',
	'table',
	'tablegroup',
	'tablepartial',
]);

/** The blocks only a `.vdbml` has. */
const OWN_BLOCKS = new Set([
	'function',
	'procedure',
	'sequence',
	'tag',
	'trigger',
	'type',
	'view',
]);

/** What a line of one of them begins with that is no name. */
const OWN_WORDS = new Set(['in', 'inout', 'out', 'returns']);

const WORDS = new Set(['as', 'checks', 'indexes', 'null']);

const SETTINGS = new Set([
	'animate',
	'icon',
	'tags',
	'color',
	'default',
	'delete',
	'headercolor',
	'increment',
	'key',
	'name',
	'not',
	'note',
	'null',
	'pk',
	'primary',
	'ref',
	'type',
	'unique',
	'update',
]);

const VALUES = new Set([
	'action',
	'btree',
	'cascade',
	'false',
	'hash',
	'no',
	'restrict',
	'set',
	'true',
]);

// what a word is, by where it is written
const wordOf = (
	word: string,
	place: number,
	state: DbmlState,
	isExtended: boolean,
) => {
	if (state.brackets > 0) {
		if (SETTINGS.has(word)) return 'attributeName';

		return VALUES.has(word) ? 'atom' : 'variableName';
	}

	if (
		place === 0 &&
		(BLOCKS.has(word) ||
			(isExtended && state.depth === 0 && OWN_BLOCKS.has(word)))
	) {
		state.naming = true;

		return 'keyword';
	}

	if (WORDS.has(word)) return 'keyword';
	if (isExtended && place === 0 && state.depth > 0 && OWN_WORDS.has(word)) {
		// the name comes after it, and then its type
		state.word = 0;

		return 'keyword';
	}
	// `Table core.users as U`: every part of the name, until what opens the block
	if (state.naming) return 'variableName.definition';
	if (word.startsWith('~')) return 'meta';
	// in a block, a line is a column and its type
	if (state.depth > 0 && place === 0) return 'propertyName';

	return state.depth > 0 && place === 1 ? 'typeName' : 'variableName';
};

// a brace or a square bracket: how deep the text is after it
const bracketOf = (mark: string, state: DbmlState) => {
	state.naming = false;

	if (mark === '{' || mark === '}') {
		state.depth = Math.max(0, state.depth + (mark === '{' ? 1 : -1));

		return 'brace';
	}

	state.brackets = Math.max(0, state.brackets + (mark === '[' ? 1 : -1));

	return 'squareBracket';
};

const FENCE = '```';

const modeOf = (isExtended: boolean): StreamParser<DbmlState> => ({
	name: isExtended ? 'vdbml' : 'dbml',
	languageData: {
		closeBrackets: { brackets: ['(', '[', '{', "'", '"', '`'] },
		commentTokens: { block: { close: '*/', open: '/*' }, line: '//' },
	},
	startState: () => ({
		brackets: 0,
		depth: 0,
		inCode: false,
		inComment: false,
		inText: false,
		naming: false,
		word: 0,
	}),
	token: (stream, state) => {
		if (stream.sol()) state.word = 0;

		if (state.inComment || state.inText) {
			const end = state.inComment ? '*/' : LONG_TEXT;
			const kind = state.inComment ? 'comment' : 'string';

			if (stream.skipTo(end)) {
				stream.match(end);
				state.inComment = false;
				state.inText = false;
			} else stream.skipToEnd();

			return kind;
		}

		if (state.inCode) {
			if (stream.skipTo(FENCE)) {
				stream.match(FENCE);
				state.inCode = false;
			} else stream.skipToEnd();

			return 'string.special';
		}

		if (stream.eatSpace()) return null;

		if (isExtended && stream.match(FENCE)) {
			state.inCode = true;

			return 'string.special';
		}

		if (stream.match('//')) {
			stream.skipToEnd();

			return 'comment';
		}

		if (stream.match('/*')) {
			// to its end, on this line or on one that follows
			if (stream.skipTo('*/')) stream.match('*/');
			else {
				stream.skipToEnd();
				state.inComment = true;
			}

			return 'comment';
		}

		if (stream.match(LONG_TEXT)) {
			state.inText = true;

			return 'string';
		}

		if (stream.match(/^'(?:[^'\\]|\\.)*'?/u)) return 'string';

		if (stream.match(/^"(?:[^"\\]|\\.)*"?/u)) {
			// a name between quotes is still a name
			state.word += 1;

			return 'variableName';
		}

		if (stream.match(/^`[^`]*`?/u)) return 'string.special';
		if (stream.match(/^#[\dA-Fa-f]{3,8}\b/u)) return 'atom';
		if (stream.match(/^-?\d+(?:\.\d+)?/u)) return 'number';
		if (stream.match(/^(?:<>|[-<>])/u)) return 'operator';
		if (stream.match(/^[[\]{}]/u))
			return bracketOf(stream.current(), state);

		if (stream.match(/^~?[A-Z_a-z]\w*/u)) {
			const place = state.word;

			state.word += 1;

			return wordOf(
				stream.current().toLowerCase(),
				place,
				state,
				isExtended,
			);
		}

		stream.next();

		return null;
	},
});

/** The grammar of DBML, a line at a time. */
export const dbml = modeOf(false);

/** The one of `.vdbml`: DBML with routines, views, types and their code. */
export const vdbml = modeOf(true);
