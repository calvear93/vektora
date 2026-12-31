// @ts-check
/**
 * A server on this machine that answers as the API of Claude does, for the checks that
 * start the real Claude Code: it is told what to answer to each prompt, so nothing is
 * asked of a model and no tokens are spent.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

/** A key that opens nothing: Claude Code only wants to have one. */
export const KEY = 'sk-ant-api03-not-a-key-of-anyone-0000000000';

/** The text a person wrote last, without what the tool adds around it. */
const asked = (messages) => {
	const last = messages.findLast(({ role }) => role === 'user');
	const parts =
		typeof last?.content === 'string'
			? [{ text: last.content, type: 'text' }]
			: (last?.content ?? []);

	return {
		result: parts.find(({ type }) => type === 'tool_result'),
		text: parts
			.filter(
				({ text, type }) => type === 'text' && !text.startsWith('<'),
			)
			.map(({ text }) => text)
			.join('\n'),
	};
};

/**
 * Starts the server.
 *
 * @param {(turn: { request: any, result: any, text: string }) => ({ text: string } | { input: object, tool: string } | Promise<{ text: string }>)} reply -
 * what is answered: words, or a tool to use
 *
 * @returns {Promise<{ close: () => void, turns: any[], url: string }>} the server, and
 * what it was asked
 */
export const serveClaude = async (reply) => {
	const turns = [];
	let count = 0;
	const server = createServer(async (request, response) => {
		let body = '';

		for await (const part of request) body += part;

		if (!request.url.startsWith('/v1/messages')) {
			response.statusCode = 404;

			return response.end('{}');
		}
		if (request.url.includes('count_tokens')) {
			response.setHeader('Content-Type', 'application/json');

			return response.end('{"input_tokens":10}');
		}

		const given = JSON.parse(body);
		const said = asked(given.messages);
		const answer = given.tools?.length
			? await reply({ request: given, ...said })
			: { text: 'ok' };
		const id = `msg_${++count}`;
		const isTool = 'tool' in answer;

		turns.push({
			answer,
			effort: given.output_config?.effort,
			model: given.model,
			...said,
			tools: given.tools?.map(({ name }) => name),
		});

		const block = isTool
			? {
					id: `toolu_${count}`,
					input: {},
					name: answer.tool,
					type: 'tool_use',
				}
			: { text: '', type: 'text' };
		const delta = isTool
			? {
					partial_json: JSON.stringify(answer.input),
					type: 'input_json_delta',
				}
			: { text: answer.text, type: 'text_delta' };
		const usage = { input_tokens: 10, output_tokens: 5 };
		const stop = isTool ? 'tool_use' : 'end_turn';

		if (!given.stream) {
			response.setHeader('Content-Type', 'application/json');

			return response.end(
				JSON.stringify({
					content: [
						isTool
							? { ...block, input: answer.input }
							: { text: answer.text, type: 'text' },
					],
					id,
					model: given.model,
					role: 'assistant',
					stop_reason: stop,
					stop_sequence: null,
					type: 'message',
					usage,
				}),
			);
		}

		response.setHeader('Content-Type', 'text/event-stream');
		for (const [event, data] of [
			[
				'message_start',
				{
					message: {
						content: [],
						id,
						model: given.model,
						role: 'assistant',
						stop_reason: null,
						stop_sequence: null,
						type: 'message',
						usage,
					},
				},
			],
			['content_block_start', { content_block: block, index: 0 }],
			['content_block_delta', { delta, index: 0 }],
			['content_block_stop', { index: 0 }],
			[
				'message_delta',
				{ delta: { stop_reason: stop, stop_sequence: null }, usage },
			],
			['message_stop', {}],
		])
			response.write(
				`event: ${event}\ndata: ${JSON.stringify({ type: event, .../** @type {object} */ (data) })}\n\n`,
			);
		response.end();
	});

	await new Promise((done) =>
		server.listen(0, '127.0.0.1', () => done(undefined)),
	);

	const { port } = /** @type {import('node:net').AddressInfo} */ (
		server.address()
	);

	return {
		close: () => server.close(),
		turns,
		url: `http://127.0.0.1:${port}`,
	};
};

/**
 * Makes a folder of settings for Claude Code, apart from the one of the person, in which
 * its first questions are answered already.
 *
 * @param {string} dir - the folder
 * @param {string} project - the folder it will work in
 */
export const claudeHome = (dir, project) => {
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, '.claude.json'),
		JSON.stringify({
			customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] },
			hasCompletedOnboarding: true,
			lastOnboardingVersion: '9.9.9',
			projects: {
				[project.replaceAll('\\', '/')]: {
					hasCompletedProjectOnboarding: true,
					hasTrustDialogAccepted: true,
				},
			},
			theme: 'dark',
		}),
	);
	writeFileSync(
		join(dir, 'settings.json'),
		JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' } }),
	);
};

/** The variables that take Claude Code to the server and to its own folder. */
export const claudeEnv = (url, dir) => ({
	ANTHROPIC_API_KEY: KEY,
	ANTHROPIC_BASE_URL: url,
	CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
	CLAUDE_CONFIG_DIR: dir,
});
