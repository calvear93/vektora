import { type OwnTool, type ToolsBridge } from './ipc.model.ts';

const TICKET = `tool({
	name: 'ticket',
	description: 'Reads a ticket by its number: its title, its state and who has it.',
	input: {
		id: { type: 'string', description: 'The number of the ticket' },
	},
	permissions: { hosts: ['tickets.example.com'], secrets: ['TICKETS_TOKEN'] },
	async run({ id }, { http }) {
		const answer = await http.get(\`https://tickets.example.com/api/\${id}\`, {
			headers: { Authorization: 'Bearer {{secret:TICKETS_TOKEN}}' },
		});

		return answer.json();
	},
});
`;

const GLOSSARY = `tool({
	name: 'glossary',
	description: 'Says what a word of the project means, from docs/glossary.md.',
	input: { word: { type: 'string' } },
	permissions: { files: true, hosts: ['words.example.com'] },
	async run({ word }, { files }) {
		const text = await files.read('docs/glossary.md');

		return text.split('\\n').find((line) => line.startsWith(word)) ?? 'Unknown';
	},
});
`;

const tool = (
	name: string,
	code: string,
	declared: Partial<OwnTool['declared']>,
): Omit<OwnTool, 'trust'> => ({
	code,
	error: '',
	file: `${name}.js`,
	hash: `${name}-1`,
	path: `~/.config/vektora/tools/${name}.js`,
	tokens: 62,
	declared: {
		description: '',
		input: {},
		name,
		permissions: { files: false, hosts: [], secrets: [] },
		...declared,
	},
});

/**
 * The tools of the preview and the specs: two that wait for a yes, and one that is
 * broken.
 *
 * @param approved - what the person said yes to, by its file
 *
 * @returns tools bridge
 */
export const createDemoTools = (
	approved: () => Readonly<Record<string, string>>,
): ToolsBridge => {
	const tools = [
		tool('glossary', GLOSSARY, {
			input: { word: { type: 'string' } },
			description:
				'Says what a word of the project means, from docs/glossary.md.',
			permissions: {
				files: true,
				hosts: ['words.example.com'],
				secrets: [],
			},
		}),
		tool('ticket', TICKET, {
			description:
				'Reads a ticket by its number: its title, its state and who has it.',
			input: {
				id: {
					description: 'The number of the ticket',
					type: 'string',
				},
			},
			permissions: {
				files: false,
				hosts: ['tickets.example.com'],
				secrets: ['TICKETS_TOKEN'],
			},
		}),
		{
			...tool('draft', 'tool({ name: "draft" });\n', { name: '' }),
			error: 'a tool has a `run` function (line 1)',
			tokens: 0,
		},
	];

	return {
		call: (file, input) =>
			Promise.resolve({
				elapsedMs: 84,
				error: null,
				logs: ['reading'],
				output: JSON.stringify({ file, input, state: 'open' }, null, 2),
			}),
		create: (name) => {
			if (tools.some(({ file }) => file === `${name}.js`))
				return Promise.reject(new Error(`${name} is there already`));

			const made = tool(name, TICKET, {
				description: 'Reads a file of the harness.',
				permissions: { files: true, hosts: [], secrets: [] },
			});

			tools.push(made);

			return Promise.resolve(made.path);
		},
		list: () =>
			Promise.resolve(
				tools.map((held) => {
					const known = approved()[held.file];

					return {
						...held,
						trust: held.error
							? 'broken'
							: known === held.hash
								? 'approved'
								: known
									? 'changed'
									: 'new',
					};
				}),
			),
	};
};
