import { type IconName, type IconTileColor } from '#libs/ui-core';
import { KEY_GROUPS, type KeyGroup } from './keys.model.ts';

/** What a section of the settings is, before its texts. */
interface SectionShape {
	id: string;
	/** What it goes under in the side bar. */
	group: string;
	icon: IconName;
	/** Its parts, one at a time, in order; one with a short list has none. */
	parts?: readonly string[];
	tile?: IconTileColor;
}

const KEY_PARTS = Object.keys(KEY_GROUPS) as KeyGroup[];

/**
 * The sections of the settings, in order. «Appearance» and «Accessibility» are the ones of
 * the kit, which take what the app adds to them.
 */
export const SECTIONS = [
	{
		id: 'appearance',
		group: 'general',
		icon: 'sun',
		parts: ['theme', 'text', 'window'],
	},
	{ id: 'accessibility', group: 'general', icon: 'contrast', tile: 'blue' },
	{
		id: 'keyboard',
		group: 'general',
		icon: 'keyboard',
		tile: 'graphite',
		parts: KEY_PARTS,
	},
	{ id: 'notifications', group: 'general', icon: 'bell', tile: 'pink' },
	{ id: 'startup', group: 'general', icon: 'power', tile: 'teal' },
	{ id: 'vault', group: 'general', icon: 'folder-open', tile: 'green' },
	{ id: 'about', group: 'general', icon: 'info', tile: 'graphite' },
	{
		id: 'tabs',
		group: 'space',
		icon: 'layers',
		tile: 'teal',
		parts: ['layout', 'icons', 'switcher'],
	},
	{
		id: 'panels',
		group: 'space',
		icon: 'panel-left',
		tile: 'blue',
		parts: ['bars', 'status'],
	},
	{ id: 'links', group: 'space', icon: 'link', tile: 'green' },
	{ id: 'explorer', group: 'space', icon: 'monitor', tile: 'blue' },
	{
		id: 'terminal',
		group: 'terminal',
		icon: 'terminal',
		tile: 'graphite',
		parts: ['behavior', 'output', 'clipboard'],
	},
	{
		id: 'terminalFont',
		group: 'terminal',
		icon: 'code',
		tile: 'purple',
		parts: ['font', 'cursor'],
	},
	{
		id: 'shells',
		group: 'terminal',
		icon: 'sliders-horizontal',
		tile: 'graphite',
	},
	{
		id: 'editor',
		group: 'code',
		icon: 'file-code',
		tile: 'purple',
		parts: ['type', 'view', 'aids', 'saving'],
	},
	{
		id: 'completion',
		group: 'code',
		icon: 'lightbulb',
		tile: 'graphite',
		parts: ['look', 'terminal', 'editor', 'mentions'],
	},
	{ id: 'files', group: 'code', icon: 'folder', tile: 'blue' },
	{ id: 'history', group: 'code', icon: 'history', tile: 'teal' },
	{ id: 'spelling', group: 'code', icon: 'spell-check', tile: 'pink' },
	{
		id: 'git',
		group: 'code',
		icon: 'git-branch',
		tile: 'orange',
		parts: ['commits', 'branches', 'conflicts', 'trust'],
	},
	{
		id: 'agents',
		group: 'agents',
		icon: 'blocks',
		tile: 'purple',
		parts: ['folders', 'tools'],
	},
	{ id: 'agentWork', group: 'agents', icon: 'bot', tile: 'blue' },
	{
		id: 'agentMessages',
		group: 'agents',
		icon: 'message-square-text',
		tile: 'teal',
	},
	{
		id: 'claude',
		group: 'agents',
		icon: 'sparkles',
		tile: 'orange',
		parts: ['options', 'accounts', 'look', 'integration', 'access'],
	},
	{ id: 'tasks', group: 'agents', icon: 'clock', tile: 'blue' },
	{
		id: 'variables',
		group: 'connections',
		icon: 'key',
		tile: 'red',
		parts: ['environments', 'secrets'],
	},
	{
		id: 'data',
		group: 'connections',
		icon: 'database',
		tile: 'blue',
		parts: ['connections', 'drivers', 'objects', 'results', 'exports'],
	},
	{
		id: 'network',
		group: 'connections',
		icon: 'globe',
		tile: 'green',
		parts: ['sessions', 'proxy', 'certificates'],
	},
] as const satisfies readonly SectionShape[];

/** The sections of the settings, by their name. */
export type SectionId = (typeof SECTIONS)[number]['id'];

type SectionOf<Id extends SectionId> = Extract<
	(typeof SECTIONS)[number],
	{ id: Id }
>;

/** The parts of a section. */
export type PartOf<Id extends SectionId> =
	SectionOf<Id> extends { parts: ReadonlyArray<infer Part> } ? Part : never;

/** Whether a section is told in parts. */
export const partsOf = (id: SectionId): readonly string[] => {
	const section: SectionShape | undefined = SECTIONS.find(
		(one) => one.id === id,
	);

	return section?.parts ?? [];
};
