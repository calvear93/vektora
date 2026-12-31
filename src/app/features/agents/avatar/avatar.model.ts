/** The bots an agent can be drawn as: each is a role, with a colour and an outline. */
export const ROLES = [
	'orchestrator',
	'general',
	'developer',
	'explorer',
	'planner',
	'reviewer',
	'tester',
	'security',
	'devops',
	'data',
	'designer',
	'writer',
	'support',
	'clinical',
	'integration',
	'manager',
] as const;

export type Role = (typeof ROLES)[number];

/** More robots, which are no role: only for whom they are chosen. */
export const ROBOTS = [
	'television',
	'cube',
	'dome',
	'visor',
	'lens',
	'drone',
	'rover',
	'toaster',
	'beacon',
	'diver',
	'mecha',
	'samurai',
	'knight',
	'windup',
	'propeller',
	'gardener',
	'radio',
	'orbiter',
	'submarine',
	'lantern',
	'hexagon',
	'capsule',
	'hatchling',
	'cloudlet',
	'volt',
	'gamer',
	'pirate',
	'cowboy',
	'graduate',
	'partygoer',
	'angel',
	'imp',
	'builder',
	'firefighter',
	'miner',
	'magnet',
	'alarm',
	'dandy',
	'punk',
	'bunnybot',
	'catbot',
	'spider',
	'tank',
	'saucer',
	'printer',
	'rack',
	'chip',
	'battery',
	'phone',
	'camera',
	'speaker',
	'cassette',
	'robodog',
	'owlbot',
	'triclops',
	'bucket',
	'postbot',
	'mixer',
] as const;

export type RobotName = (typeof ROBOTS)[number];

/** The figures that are no bot, by family: the ones there were first, and the ones added to them. */
const FIRST = {
	animals: [
		'cat',
		'fox',
		'owl',
		'panda',
		'rabbit',
		'frog',
		'penguin',
		'bear',
	],
	creatures: ['ghost', 'octopus', 'martian', 'cyclops', 'slime', 'dragon'],
	people: ['doctor', 'astronaut', 'ninja', 'wizard', 'detective', 'chef'],
	pixel: ['invader', 'specter', 'feline', 'heart', 'skull', 'console'],
	objects: ['mug', 'cactus', 'bulb', 'rocket', 'book', 'floppy'],
} as const;

const MORE = {
	animals: [
		'dog',
		'lion',
		'tiger',
		'koala',
		'monkey',
		'pig',
		'cow',
		'mouse',
		'elephant',
		'chick',
		'duck',
		'wolf',
		'sheep',
		'hedgehog',
		'axolotl',
		'bee',
		'turtle',
		'shark',
		'crab',
		'crocodile',
	],
	creatures: [
		'unicorn',
		'yeti',
		'vampire',
		'mummy',
		'zombie',
		'jellyfish',
		'mushroom',
		'snowman',
		'pumpkin',
		'flamelet',
		'kraken',
	],
	people: [
		'nurse',
		'scientist',
		'king',
		'viking',
		'superhero',
		'pilot',
		'farmer',
		'painter',
		'rocker',
		'student',
		'guard',
		'elf',
	],
	pixel: [
		'automaton',
		'toadstool',
		'starlet',
		'potion',
		'coin',
		'starship',
		'sapling',
		'pup',
		'swordsman',
		'arcade',
	],
	objects: [
		'teapot',
		'alarmclock',
		'cloud',
		'moon',
		'sun',
		'pizza',
		'doughnut',
		'avocado',
		'present',
		'rucksack',
		'planet',
		'envelope',
	],
} as const;

export type FirstFigureName = (typeof FIRST)[keyof typeof FIRST][number];
export type MoreFigureName = (typeof MORE)[keyof typeof MORE][number];

/** Everything an agent can be drawn as, by family: the bots first, the rest to choose from. */
export const FIGURE_FAMILIES = {
	bots: ROLES,
	robots: ROBOTS,
	animals: [...FIRST.animals, ...MORE.animals],
	creatures: [...FIRST.creatures, ...MORE.creatures],
	people: [...FIRST.people, ...MORE.people],
	pixel: [...FIRST.pixel, ...MORE.pixel],
	objects: [...FIRST.objects, ...MORE.objects],
} as const;

export type FigureFamily = keyof typeof FIGURE_FAMILIES;

/** What an agent is drawn as: the bot of a role, or another figure the person chose. */
export type Figure = (typeof FIGURE_FAMILIES)[FigureFamily][number];

export const FIGURES: readonly Figure[] = Object.values(FIGURE_FAMILIES).flat();

/** What an avatar shows of its agent: the status of the agent, or that it failed. */
export type AvatarMood =
	'ended' | 'error' | 'idle' | 'running' | 'starting' | 'waiting' | 'working';

/** What a working agent is doing, as far as its tool tells. */
export type AvatarGesture =
	| 'code'
	| 'git'
	| 'lead'
	| 'read'
	| 'run'
	| 'search'
	| 'test'
	| 'think'
	| 'web'
	| 'write';

const GESTURES: Readonly<Record<string, AvatarGesture>> = {
	agent: 'lead',
	bash: 'run',
	bashoutput: 'run',
	edit: 'write',
	glob: 'search',
	grep: 'search',
	multiedit: 'write',
	notebookedit: 'code',
	powershell: 'run',
	read: 'read',
	task: 'lead',
	webfetch: 'web',
	websearch: 'web',
	write: 'write',
};

/** What a tool is used for, as the core tells it: its name alone does not. */
const WORKS: Readonly<Record<string, AvatarGesture>> = {
	code: 'code',
	git: 'git',
	test: 'test',
	text: 'write',
};

/**
 * Whether a value names a figure (a setting, a manifest: anything may be written there).
 *
 * @param value - the value
 *
 * @returns whether it is a figure
 */
export const isFigure = (value: unknown): value is Figure =>
	FIGURES.includes(value as Figure);

/* the words that tell a role, in English and in Spanish; the first that is found wins */
const ROLE_WORDS: ReadonlyArray<readonly [Role, RegExp]> = [
	['orchestrator', /coordina|orchest|orquest/u],
	// before the words of health: what connects its systems is another work
	[
		'integration',
		/\bapi\b|\bapis\b|\bfhir\b|\bhl7\b|integra|interfac|interop|webhook/u,
	],
	[
		'clinical',
		/ambulan|anest|cardio|cirug|ciruj|clinic|dental|dermat|doctor|\behr\b|emergenc|enferm|farmac|ficha|\bhce\b|kinesi|laborator|matron|medic|neuro|nurs|nutri|odonto|oftalm|pabell|pacient|paramed|patient|pediat|pharma|physic|psicol|psiqui|psych|quirurg|radiol|salud|surg|\btens\b|terapeut|traumat|urgenc/u,
	],
	['reviewer', /audit|\bpr\b|pull.?request|review|revis/u],
	['security', /pentest|\bsec\b|secur|segur|threat|vuln/u],
	['tester', /calidad|probad|prueb|\bqa\b|quality|test|valid|verif/u],
	['explorer', /busc|explor|investig|research|search/u],
	['planner', /archit|arquitect|\bplan/u],
	[
		'manager',
		/anali|analy|backlog|business|gestion|jefat|manager|negocio|owner|\bpm\b|\bpo\b|product|requer|requir/u,
	],
	[
		'devops',
		/deploy|desplieg|devops|infra|\bops\b|pipeline|plataforma|platform|release/u,
	],
	['data', /\bbi\b|\bdata|\bdatos\b|\betl\b|\bsql\b/u],
	['designer', /design|disen|\bui\b|\bux\b/u],
	['writer', /\bdocs?\b|document|redac|\bwriter\b|writing/u],
	['support', /ayuda|\bhelp|soporte|support/u],
	[
		'developer',
		/backend|code|codig|desarroll|\bdev\b|develop|engineer|frontend|implement|ingenier|program|refactor/u,
	],
];

/**
 * The role the name of something tells: of a harness, of the step of a flow, of a kind of
 * subagent.
 *
 * @param name - the name
 *
 * @returns its role; a general one when the name tells none
 */
export const roleFor = (name: string): Role => {
	// `AI.Harness.PrReview` and `pr_review` are read as their words
	const words = name
		.replaceAll(/(?<=[a-z])(?=[A-Z])/gu, ' ')
		.replaceAll(/[-./\\_]+/gu, ' ')
		.toLowerCase()
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '');

	return (
		ROLE_WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? 'general'
	);
};

/**
 * The figure something is drawn as: the one that was chosen for it; without one, or when it
 * names none that exists, the role its name tells.
 *
 * @param chosen - the figure that was chosen, if any
 * @param name - its name, which tells its role
 *
 * @returns its figure
 */
export const figureFor = (chosen: unknown, name: string): Figure =>
	isFigure(chosen) ? chosen : roleFor(name);

/**
 * The figure of an agent as it works: one that has others at work leads them, unless the
 * person chose what it is.
 *
 * @param chosen - the figure that was chosen, if any
 * @param name - its name, which tells its role
 * @param isLeading - whether it has subagents at work
 *
 * @returns its figure
 */
export const lookOf = (
	chosen: unknown,
	name: string,
	isLeading: boolean,
): Figure =>
	isLeading && !isFigure(chosen) ? 'orchestrator' : figureFor(chosen, name);

/**
 * The gesture for the tool an agent is using.
 *
 * @param toolName - the name of the tool, as the AI tool gives it (`Read`, `Bash`), with
 * what it is used for when the app knows it (`Bash:test`, `Edit:code`)
 *
 * @returns its gesture: thinking for a tool that is not known, none without a tool
 */
export const gestureFor = (
	toolName: string | undefined,
): AvatarGesture | undefined => {
	const [name, work] = toolName?.trim().toLowerCase().split(':') ?? [];

	if (!name) return undefined;

	return WORKS[work ?? ''] ?? GESTURES[name] ?? 'think';
};

/**
 * The gesture of an agent at work, with a tool or between two of them.
 *
 * @param toolName - the tool it uses, if any
 * @param options - what else is known of it
 * @param options.isLeading - whether it has subagents at work
 * @param options.tells - whether it says itself what it does: with no tool it thinks, or
 * writes its answer, and the two are not told apart
 *
 * @returns its gesture; nothing when it is not known
 */
export const gestureAtWork = (
	toolName: string | undefined,
	{ isLeading, tells }: { isLeading: boolean; tells: boolean },
): AvatarGesture | undefined =>
	gestureFor(toolName) ?? (isLeading ? 'lead' : tells ? 'think' : undefined);
