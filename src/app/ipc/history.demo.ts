import {
	type AgentAnswer,
	type FilesBridge,
	type FileVersion,
	type HistoryBridge,
	type Prompt,
	type PromptsBridge,
	type SaidPrompt,
	type VersionReason,
} from './ipc.model.ts';

/** A version of the preview, with its text. */
interface DemoVersion extends FileVersion {
	text: string;
}

const MINUTE = 60_000;

/** The versions of each file of the preview, the last one first. */
const versions = new Map<string, DemoVersion[]>();

let count = 0;

/**
 * Keeps a version of a file of the preview, unless it is as the last one.
 *
 * @param path - the file
 * @param text - what it has
 * @param reason - why it is kept
 * @param at - when it was
 */
export const keepDemoVersion = (
	path: string,
	text: string,
	reason: VersionReason,
	at = Date.now(),
) => {
	const known = versions.get(path) ?? [];

	if (known.at(0)?.text === text) return;

	versions.set(path, [
		{ id: `v${++count}`, at, bytes: text.length, reason, text },
		...known,
	]);
};

const told = ({ text: _text, ...version }: DemoVersion): FileVersion => version;

/**
 * The versions of the files of the preview: some of before, and what is saved in it.
 *
 * @param files - the files of the preview
 *
 * @returns history of the preview
 */
export const createDemoHistory = (files: FilesBridge): HistoryBridge => {
	const routes = '~/projects/api/src/api/routes.ts';
	const line = "	{ path: '/users/:id', handler: readUser },\n";
	const seed = files.read(routes).then(({ text }) => {
		const now = Date.now();

		keepDemoVersion(
			routes,
			text.replace(line, '').replace(', readUser', ''),
			'saved',
			now - 95 * MINUTE,
		);
		keepDemoVersion(
			routes,
			text.replace(line, ''),
			'beforeClaude',
			now - 12 * MINUTE,
		);
		keepDemoVersion(
			'~/projects/api/src/api/old.ts',
			'export const old = true;\n',
			'beforeUndo',
			now - 26 * 60 * MINUTE,
		);
	});
	const textOf = (path: string, id: string) => {
		const found = versions.get(path)?.find((version) => version.id === id);

		if (!found) throw new Error('that version is not kept any more');

		return found.text;
	};

	return {
		clear: (path) => {
			if (path) versions.delete(path);
			else versions.clear();

			return Promise.resolve();
		},
		files: async (dir) => {
			await seed;

			return Promise.all(
				[...versions]
					.filter(([path]) => path.startsWith(`${dir}/`))
					.map(async ([path, kept]) => ({
						last: told(kept[0]!),
						path,
						versions: kept.length,
						exists: await files.read(path).then(
							() => true,
							() => false,
						),
					})),
			).then((all) =>
				all.toSorted((one, other) => other.last.at - one.last.at),
			);
		},
		restore: async (path, id) => {
			const text = textOf(path, id);
			const now = await files.read(path).catch(() => null);

			if (!now) await files.create(path, false);
			await files.write(path, text);
		},
		text: async (path, id) => {
			await seed;

			return textOf(path, id);
		},
		versions: async (path) => {
			await seed;

			return (versions.get(path) ?? []).map(told);
		},
	};
};

const handlers = new Set<(prompt: SaidPrompt) => void>();

let prompts: Prompt[] = [
	{
		at: 8 * MINUTE,
		cwd: '~/projects/api',
		session: 'demo-1',
		text: 'add a route to read one user, with its test',
	},
	{
		at: 31 * MINUTE,
		cwd: '~/projects/api',
		session: 'demo-1',
		text: 'the health check fails when the database is slow:\n- give it a limit of two seconds\n- say in the answer which part is late\n\nkeep the answer as it is for who already reads it',
	},
	{
		at: 27 * 60 * MINUTE,
		cwd: '~/projects/web',
		session: 'demo-2',
		text: '/review the last commit',
	},
	{
		at: 40 * MINUTE,
		cwd: '~/projects/api',
		session: 'demo-1',
		text: '<agent-message from="a6e25">\n[Subagent hand-back] The text below is the final report of a subagent. The report follows:\n  ## Uses of the old route\n  \n  **Six** are left, all in tests:\n  \n  - 4 in `orders.spec.ts`\n  - 2 in `rules.spec.ts`\n</agent-message>',
	},
	{
		at: 45 * MINUTE,
		cwd: '~/projects/api',
		session: 'demo-1',
		text: '!git status',
	},
	{
		at: 50 * MINUTE,
		cwd: '~/projects/api',
		session: 'demo-1',
		text: '[Request interrupted by user]',
	},
	{
		at: 28 * 60 * MINUTE,
		cwd: '~/projects/web',
		session: 'demo-2',
		text: 'why does the sign in page blink when it loads?',
	},
]
	.map((prompt) => ({ ...prompt, at: Date.now() - prompt.at }))
	.toSorted((one, other) => other.at - one.at);

/** What Claude answered in the preview. */
const REPLIES: Prompt[] = [
	{
		at: Date.now() - 6 * MINUTE,
		cwd: '~/projects/api',
		isReply: true,
		session: 'demo-1',
		text: 'The route is there, **with its test**:\n\n1. `GET /users/:id` gives one user\n2. One that is not there gives a 404',
	},
	{
		at: Date.now() - 27 * 60 * MINUTE + 1,
		cwd: '~/projects/web',
		isReply: true,
		session: 'demo-2',
		text: 'The last commit has nothing that breaks.',
	},
];

const answerHandlers = new Set<(answer: AgentAnswer) => void>();

// a check, or whoever looks at the preview, says what an agent answered
Object.assign(globalThis, {
	__vektoraAnswers: (answer: AgentAnswer) => {
		for (const handler of answerHandlers) handler(answer);
	},
});

/**
 * Follows what the agents of the preview answer.
 *
 * @param handler - told of each answer
 *
 * @returns what stops it
 */
export const onDemoAnswer = (handler: (answer: AgentAnswer) => void) => {
	answerHandlers.add(handler);

	return Promise.resolve(() => answerHandlers.delete(handler));
};

/**
 * What the person of the preview asks an agent.
 *
 * @param id - the agent
 * @param text - what was asked
 */
export const sayDemoPrompt = (id: string, text: string) => {
	const prompt = {
		at: Date.now(),
		cwd: '~/projects/api',
		session: `demo-${id}`,
		text,
	};

	prompts = [prompt, ...prompts];
	for (const handler of handlers) handler({ id, ...prompt });
};

/**
 * What was asked to the agents of the preview.
 *
 * @returns prompts of the preview
 */
export const createDemoPrompts = (): PromptsBridge => ({
	onSaid: (handler) => {
		handlers.add(handler);

		return Promise.resolve(() => handlers.delete(handler));
	},
	list: () => Promise.resolve(prompts),
	replies: (cwd) =>
		Promise.resolve(
			REPLIES.filter((reply) => !cwd || reply.cwd === cwd),
		),
	forget: (at) => {
		prompts =
			at.length === 0
				? []
				: prompts.filter((prompt) => !at.includes(prompt.at));

		return Promise.resolve();
	},
});
