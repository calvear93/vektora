import { type IconName } from '#libs/ui-core';

/**
 * The icon of each thing a menu offers, by what it does: the same action carries the same
 * icon in every menu of the app. A menu takes its icons from here, never by name.
 *
 * In the order every menu follows: what opens or goes somewhere, what creates, what edits,
 * what organises, the tools, and what closes or removes.
 */
export const MENU_ICONS = {
	// open, go to
	/** The words left in the comments of a file. */
	anchors: 'bookmark',
	/** In the browser: a link, a page. */
	browse: 'external-link',
	/** In a pane of the app. */
	browseHere: 'globe',
	/** A text, in a page. */
	find: 'search',

	/** What changed in a file. */
	changes: 'file-diff',
	/** Into a folder, or to a branch. */
	goTo: 'arrow-right',
	/** The history git keeps. */
	history: 'history',
	/** The history the app keeps of a file. */
	localHistory: 'file-clock',
	open: 'file-text',
	openBeside: 'columns',
	/** A conflict, in the view that settles it. */
	openMerge: 'git-merge',
	/** What was done before: runs, scripts, answers, closed tabs. */
	past: 'history',
	/** A value whole, in a reader. */
	read: 'eye',
	/** In the file manager of the system. */
	reveal: 'folder-open',
	/** The rows of a table. */
	rows: 'table',
	/** The text something is written in. */
	source: 'code',
	/** How a table is defined. */
	structure: 'table-properties',

	// the places to go to
	placeDesktop: 'monitor',
	placeFolder: 'folder',
	placeHome: 'home',
	placePersonal: 'user',
	placeRepository: 'git-branch',

	// create
	add: 'plus',
	import: 'upload',
	/** A flow of agents. */
	flow: 'workflow',
	notebook: 'notebook-pen',
	request: 'globe',
	newBranch: 'git-branch',
	newFile: 'file-plus',
	newFolder: 'folder-plus',
	newTag: 'bookmark',
	terminal: 'terminal',

	// edit
	clear: 'eraser',
	cut: 'scissors',
	copy: 'copy',
	copyHash: 'git-commit',
	copyLink: 'link',
	copyMessage: 'message-square-text',
	/** A path or a name from where it hangs: of a folder, of a tree, of a schema. */
	copyRelative: 'list-tree',
	duplicate: 'copy-plus',
	edit: 'edit',
	regex: 'regex',
	format: 'wand-sparkles',
	paste: 'clipboard',
	rename: 'edit',
	save: 'save',
	selectAll: 'list-checks',
	sortKeys: 'sort',
	/** A word, for another. */
	spelling: 'spell-check',
	/** A cell, in two. */
	splitText: 'scissors',
	/** What is chosen, inside something. */
	surround: 'braces',
	/** A text, written in another way. */
	transform: 'case-sensitive',

	// the forms something is copied, exported or opened in
	asCode: 'file-code',
	asCsv: 'sheet',
	asCurl: 'terminal',
	asJson: 'braces',
	asSql: 'database',
	cellCode: 'code',
	cellRaw: 'file',
	cellText: 'file-text',
	/** Written in another way. */
	convert: 'wand-sparkles',

	// how a view shows what it has
	/** Who wrote each line. */
	authors: 'user',
	/** What both sides of a conflict come from. */
	base: 'git-fork',
	/** Lines with nothing in them. */
	emptyLines: 'rows-3',
	/** All of a file, what did not change included. */
	folded: 'chevrons-up-down',
	/** Only the rows that say something. */
	filter: 'filter',
	hidden: 'eye',
	hide: 'eye-off',
	hover: 'hand',
	spacesAll: 'eye-off',
	spacesEnds: 'scissors',
	spacesNone: 'eye',
	/** What a column has. */
	summary: 'sigma',

	// what a column holds
	date: 'calendar',
	number: 'binary',

	// where the tabs are
	tabsRail: 'menu',
	tabsSide: 'panel-left',
	tabsTop: 'columns',

	// organise
	collapse: 'chevron-up',
	collapseAll: 'chevrons-down-up',
	color: 'palette',
	expand: 'chevron-down',
	expandAll: 'chevrons-up-down',
	group: 'layers',
	icon: 'smile',
	maximize: 'maximize',
	/** A colour for each, by chance. */
	mix: 'shuffle',
	/** The rest of what there is to choose from, in a window of its own. */
	more: 'more',
	moveDown: 'arrow-down',
	moveLeft: 'arrow-left',
	moveRight: 'arrow-right',
	/** Somewhere else: a bar, a window, a tab of its own. */
	moveTo: 'arrow-up-right',
	moveToBottom: 'panel-bottom',
	moveToLeft: 'panel-left',
	moveToRight: 'panel-right',
	moveUp: 'arrow-up',
	newWindow: 'external-link',
	/** The choices of a view, under one name. */
	options: 'sliders-horizontal',
	pin: 'pin',
	restore: 'minimize',
	split: 'columns',
	/** What the person marks to find it at a glance. */
	star: 'star',
	splitDown: 'rows-3',
	/** Back to where it was: out of a bar, out of its tab. */
	takeOut: 'undo-2',
	ungroup: 'minus',
	unpin: 'pin-off',
	unstar: 'star',
	zoomIn: 'plus',
	zoomOut: 'minus',

	// tools
	/** What the requests of a file share. */
	access: 'key-round',
	agent: 'bot',
	/** An agent in a worktree of its own. */
	agentApart: 'git-fork',
	/** An agent that goes on with what it had. */
	agentContinue: 'history',
	askFirst: 'help',
	bookmark: 'bookmark',
	cherryPick: 'git-commit',
	configure: 'settings',
	/** How the window is laid out: where its tabs and its bars are. */
	layout: 'panel-left',
	connect: 'key',
	disconnect: 'power',
	export: 'download',
	fast: 'zap',
	fetch: 'cloud-download',
	fetchAll: 'layers',
	logout: 'logout',
	markResolved: 'check',
	merge: 'git-merge',
	prompts: 'message-square-text',
	publish: 'cloud-upload',
	pull: 'arrow-down',
	push: 'arrow-up',
	rebase: 'git-pull-request',
	refresh: 'refresh',
	/** Back to how it started. */
	reset: 'undo-2',
	/** A step that runs again. */
	retry: 'refresh',
	revert: 'undo-2',
	revoke: 'lock',
	run: 'play',
	/** Brings and sends. */
	sync: 'refresh',
	send: 'send',
	skip: 'chevrons-right',
	stage: 'plus',
	stash: 'inbox',
	stop: 'circle-stop',
	/** Both sides of a conflict, one after the other. */
	takeBoth: 'layers',
	/** Said to an agent: a file, some lines. */
	tellAgent: 'messages-square',
	unstage: 'minus',
	variable: 'variable',

	// close, remove
	close: 'close',
	closeOthers: 'x-circle',
	discard: 'trash',
	remove: 'trash',
} as const satisfies Record<string, IconName>;

/** Something a menu offers, by what it does. */
export type MenuVerb = keyof typeof MENU_ICONS;
