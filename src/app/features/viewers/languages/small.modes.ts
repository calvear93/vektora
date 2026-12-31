import { simpleMode } from '@codemirror/legacy-modes/mode/simple-mode';

/*
 * The grammars nobody packs for the editor, small enough to be read here: each is a
 * list of what a line may have next, the first one that fits.
 */

/* eslint-disable regexp/no-super-linear-move, regexp/prefer-named-capture-group --
   simpleMode tries each expression at one position only, and takes its groups in order */

/** The scripts of cmd.exe. */
export const batch = simpleMode({
	languageData: { commentTokens: { line: 'rem' } },
	start: [
		{ regex: /\s*(?:@\s*)?rem(?:\s.*|$)/i, sol: true, token: 'comment' },
		{ regex: /\s*::.*/, sol: true, token: 'comment' },
		{ regex: /\s*:[^\s:]+/, sol: true, token: 'labelName' },
		{ regex: /"(?:[^!"%]|%(?![\w*~])|!\B)*"?/, token: 'string' },
		{
			regex: /%%?~?[\w$:]*[\w*]%?|%[^\s%]+%|![^\s!]+!/,
			token: 'variable-2',
		},
		{
			regex: /\b(?:call|cmdextversion|defined|do|else|endlocal|equ|errorlevel|exist|exit|for|geq|goto|gtr|if|in|leq|lss|neq|not|setlocal)\b/i,
			token: 'keyword',
		},
		{
			regex: /\b(?:assoc|attrib|break|cd|chdir|cls|color|copy|date|del|dir|echo|erase|find|findstr|ftype|md|mkdir|mklink|more|move|path|pause|popd|prompt|pushd|rd|reg|ren|rename|rmdir|robocopy|sc|schtasks|set|shift|sort|start|taskkill|tasklist|time|timeout|title|type|ver|verify|vol|where|xcopy)\b/i,
			token: 'builtin',
		},
		{ regex: /\b\d+\b/, token: 'number' },
		{ regex: /[&()<=>@^|]+/, token: 'operator' },
		{ regex: /[\w\-.]+/, token: null },
	],
});

/** The rules of make. */
export const makefile = simpleMode({
	languageData: { commentTokens: { line: '#' } },
	start: [
		{ regex: /\s*#.*/, token: 'comment' },
		{
			regex: /\s*-?(?:define|else|endef|endif|export|ifdef|ifeq|ifndef|ifneq|include|override|private|sinclude|unexport|vpath)\b/,
			sol: true,
			token: 'keyword',
		},
		{
			regex: /([\w\-.]+)(\s*)([!+:?]?=)/,
			sol: true,
			token: ['def', '', 'operator'],
		},
		{ regex: /\.[A-Z_]+(?=\s*:)/, sol: true, token: 'keyword' },
		{
			regex: /[^\s#$:=][^#$:=]*(?=::?(?:[^=]|$))/,
			sol: true,
			token: 'labelName',
		},
		{
			regex: /\$[({](?:abspath|addprefix|addsuffix|and|basename|call|dir|error|eval|filter|filter-out|firstword|foreach|if|info|join|lastword|notdir|or|origin|patsubst|realpath|shell|sort|strip|subst|suffix|value|warning|wildcard|word|wordlist|words)(?=[\s)}])/,
			token: 'builtin',
		},
		{
			regex: /\$(?:\([^\s()]*\)|\{[^\s{}]*\}|\$?[\w%*+<?@^|])/,
			token: 'variable-2',
		},
		{ regex: /"(?:[^"$\\]|\\.)*"|'[^$']*'/, token: 'string' },
		{ regex: /^\t[+\-@]+/, token: 'operator' },
		{ regex: /[\w\-./]+/, token: null },
	],
});

/** The files of Terraform, Packer and Nomad. */
export const hcl = simpleMode({
	languageData: {
		commentTokens: { block: { close: '*/', open: '/*' }, line: '#' },
	},
	comment: [
		{ next: 'start', regex: /.*?\*\//, token: 'comment' },
		{ regex: /.*/, token: 'comment' },
	],
	start: [
		{ regex: /(?:#|\/\/).*/, token: 'comment' },
		{ next: 'comment', regex: /\/\*/, token: 'comment' },
		{ next: 'text', regex: /<<-?\s*\w+/, token: 'string' },
		{ regex: /"(?:[^"\\]|\\.)*"?/, token: 'string' },
		{
			regex: /\s*(?:backend|build|check|connection|data|dynamic|group|import|job|lifecycle|locals|module|moved|output|provider|provisioner|required_providers|resource|source|task|terraform|variable)\b(?=\s*[\w"{])/,
			sol: true,
			token: 'keyword',
		},
		{ regex: /\b(?:else|endfor|endif|for|if|in)\b/, token: 'keyword' },
		{ regex: /\b(?:false|null|true)\b/, token: 'atom' },
		{
			regex: /\b(?:any|bool|list|map|number|object|set|string|tuple)\b/,
			token: 'typeName',
		},
		{ regex: /\b\d+(?:\.\d+)?\b/, token: 'number' },
		{ regex: /[a-z_][\w-]*(?=\s*=(?!=))/i, token: 'propertyName' },
		{ regex: /[a-z_][\w-]*(?=\()/i, token: 'builtin' },
		{ regex: /[a-z_][\w-]*/i, token: 'variableName' },
		{ indent: true, regex: /[([{]/, token: 'bracket' },
		{ dedent: true, regex: /[)\]}]/, token: 'bracket' },
		{ regex: /[!%&*+\-/:<=>?|]+/, token: 'operator' },
	],
	text: [
		{ next: 'start', regex: /\s*[A-Z_]+$/, sol: true, token: 'string' },
		{ regex: /.*/, token: 'string' },
	],
});

/** GraphQL: its operations and its schemas. */
export const graphql = simpleMode({
	languageData: { commentTokens: { line: '#' } },
	description: [
		{ next: 'start', regex: /.*?"""/, token: 'string' },
		{ regex: /.*/, token: 'string' },
	],
	start: [
		{ regex: /#.*/, token: 'comment' },
		{ regex: /"""[^"]*"""/, token: 'string' },
		{ next: 'description', regex: /"""/, token: 'string' },
		{ regex: /"(?:[^"\\]|\\.)*"?/, token: 'string' },
		{
			regex: /(directive|enum|fragment|input|interface|mutation|query|scalar|subscription|type|union)(\s+@?)(\w+)/,
			token: ['keyword', '', 'typeName'],
		},
		{
			regex: /\b(?:extend|fragment|implements|mutation|on|query|repeatable|schema|subscription)\b/,
			token: 'keyword',
		},
		{ regex: /\b(?:false|null|true)\b/, token: 'atom' },
		{ regex: /\$\w+/, token: 'variable-2' },
		{ regex: /@\w+/, token: 'meta' },
		{ regex: /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i, token: 'number' },
		{ regex: /[A-Z]\w*/, token: 'typeName' },
		{ regex: /\w+(?=\s*[(:])/, token: 'propertyName' },
		{ regex: /\w+/, token: 'variableName' },
		{ indent: true, regex: /[([{]/, token: 'bracket' },
		{ dedent: true, regex: /[)\]}]/, token: 'bracket' },
		{ regex: /\.{3}|[!&:=|]/, token: 'operator' },
	],
});
