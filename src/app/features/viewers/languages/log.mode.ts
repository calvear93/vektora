import { simpleMode } from '@codemirror/legacy-modes/mode/simple-mode';

/* eslint-disable regexp/no-super-linear-move, regexp/prefer-named-capture-group --
   simpleMode tries each expression at one position only, and takes its groups in order */

/**
 * What programs write while they run. There is no standard: what is looked for is what
 * most of them write (when, how bad, where from) and what a person looks for in them,
 * like an address, an error or the trace of one.
 */
export const log = simpleMode({
	languageData: {},
	start: [
		// the colours a terminal would have shown
		// eslint-disable-next-line no-control-regex, regexp/no-control-character
		{ regex: /\u001b\[[\d;]*[a-z]/i, token: 'comment' },
		// the trace of an error: where it went by is less than what it says
		{
			regex: /(\s+at\s+)([^\s(]+)(\s*\(.*\)|\s.*)?$/,
			sol: true,
			token: ['comment', 'variableName', 'comment'],
		},
		{
			regex: /(\s*File\s+)("[^"]+")(,\s+line\s+)(\d+)/,
			sol: true,
			token: ['comment', 'string', 'comment', 'number'],
		},
		{
			regex: /(?:Traceback \(most recent call last\)|Caused by|Suppressed)(?=:)/,
			sol: true,
			token: 'invalid',
		},
		// when: 2026-12-25T10:00:00.123Z, 25/Dec/2026:10:00:00 +0000, Dec 25 10:00:00
		{
			regex: /\[?\d{4}[-/]\d{2}[-/]\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:[,.]\d+)?)?(?:\s?(?:Z|[+-]\d{2}:?\d{2})\b)?)?\]?/,
			token: 'comment',
		},
		{
			regex: /\[?\d\d?[-/](?:\d\d?|[A-Z][a-z]{2})[-/]\d{4}(?:[ :]\d{2}:\d{2}:\d{2}(?:[,.]\d+)?(?:\s[+-]\d{4})?)?\]?/,
			token: 'comment',
		},
		{
			regex: /(?:Apr|Aug|Dec|Feb|Jan|Jul|Jun|Mar|May|Nov|Oct|Sep)\s+\d\d?\s\d{2}:\d{2}:\d{2}/,
			sol: true,
			token: 'comment',
		},
		{
			regex: /\[?\b\d{2}:\d{2}:\d{2}(?:[,.]\d+)?\b\]?/,
			token: 'comment',
		},
		// how bad it is
		{
			regex: /\b(?:ALERT|CRIT|CRITICAL|EMERG|ERR|ERROR|FAIL|FAILED|FATAL|PANIC|SEVERE|error|failed|fatal|panic)\b/,
			token: 'invalid',
		},
		{ regex: /\b(?:WARN|WARNING|warn|warning)\b/, token: 'labelName' },
		{
			regex: /\b(?:INFO|NOTICE|OK|SUCCESS|info|notice)\b/,
			token: 'keyword',
		},
		{
			regex: /\b(?:DEBUG|FINE|SILLY|TRACE|VERBOSE|debug|trace|verbose)\b/,
			token: 'comment',
		},
		// the name of an error, as a program writes it
		{
			regex: /(?:[\w$]+\.)*[A-Z]\w*(?:Error|Exception|Fault|Warning)\b/,
			token: 'invalid',
		},
		// where it can be looked at
		{ regex: /\b[a-z][\d+\-.a-z]*:\/\/[^\s"')<>\]}]+/i, token: 'link' },
		{
			regex: /\b(?:CONNECT|DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT)(?=\s+[/h])/,
			token: 'keyword',
		},
		// what tells one thing from others
		{
			regex: /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/i,
			token: 'atom',
		},
		{ regex: /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/, token: 'atom' },
		{ regex: /\b0x[\da-f]+\b/i, token: 'atom' },
		// who says it: [api.users], and key=value
		{ regex: /\[[a-z][\w#$\-./:@]*\]/i, token: 'typeName' },
		{ regex: /[a-z_][\w\-.]*(?==[^\s=])/i, token: 'propertyName' },
		{ regex: /"[^"\\]*(?:\\.[^"\\]*)*"/, token: 'string' },
		{ regex: /'[^\s'\\][^'\\]*'\B/, token: 'string' },
		{
			regex: /\b(?:False|None|True|false|nil|null|true|undefined)\b/,
			token: 'atom',
		},
		{
			regex: /\b\d+(?:[,.]\d+)*(?:%|[GKMT]?i?B\b|[mnuµ]?s\b|\b)/,
			token: 'number',
		},
		{ regex: /[\w$]+/, token: null },
	],
});
