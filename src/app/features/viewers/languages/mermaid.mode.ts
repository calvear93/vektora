import { simpleMode } from '@codemirror/legacy-modes/mode/simple-mode';

/* eslint-disable regexp/no-super-linear-move, regexp/prefer-named-capture-group --
   simpleMode tries each expression at one position only, and takes its groups in order */

/** The diagrams of Mermaid: what each kind of them shares, as they are written alike. */
export const mermaid = simpleMode({
	languageData: { commentTokens: { line: '%%' } },
	// what is set before the diagram, between two lines of dashes
	matter: [
		{ next: 'start', regex: /---\s*$/, sol: true, token: 'meta' },
		{
			regex: /(\s*)([\w-]+)(:)/,
			sol: true,
			token: ['', 'propertyName', 'operator'],
		},
		{ regex: /"(?:[^"\\]|\\.)*"?|'[^']*'?/, token: 'string' },
		{ regex: /\b(?:false|true)\b/, token: 'atom' },
		{ regex: /[\w\-.]+/, token: null },
	],
	start: [
		{ next: 'matter', regex: /---\s*$/, sol: true, token: 'meta' },
		{ regex: /%%.*/, token: 'comment' },
		{ regex: /"(?:[^"\\]|\\.)*"?/, token: 'string' },
		{
			regex: /\s*(?:architecture|block|C4\w+|classDiagram|erDiagram|flowchart|gantt|gitGraph|graph|journey|kanban|mindmap|packet|pie|quadrantChart|radar|requirementDiagram|sankey|sequenceDiagram|stateDiagram|timeline|treemap|xychart)(?:-(?:beta|v2))?\b/,
			sol: true,
			token: 'keyword',
		},
		{
			regex: /\s*(?:accdescr|acctitle|activate|actor|alt|and|as|autonumber|axisformat|box|branch|break|checkout|cherry-pick|class|classdef|click|commit|create|critical|dateformat|deactivate|destroy|direction|else|end|excludes|links?|linkstyle|loop|merge|namespace|note|opt|option|par|participant|rect|section|state|style|subgraph|tickinterval|title|todaymarker|x-axis|y-axis)\b/i,
			sol: true,
			token: 'keyword',
		},
		{
			regex: /\b(?:BT|LR|RL|TB|TD|as|left of|over|right of)\b/,
			token: 'atom',
		},
		// what ties one thing to another
		{
			regex: /[|}][o|](?:--|\.\.)[o|][{|]|[<ox]?(?:-{2,}|={2,}|-\.+-?|\.\.)[)>ox|]*|<\|(?:--|\.\.)|\*--/,
			token: 'operator',
		},
		{ regex: /#[\da-f]{3,8}\b/i, token: 'number' },
		{ regex: /\b\d+(?:\.\d+)?[dhmswy]?\b/, token: 'number' },
		{ regex: /[()[\]{}]+/, token: 'bracket' },
		{ regex: /[\p{L}\p{N}_]+/u, token: null },
	],
});
