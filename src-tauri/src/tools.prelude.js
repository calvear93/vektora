// What a tool of the person finds around it (see tools.rs). It is given JSON and leaves
// JSON; all it can do outside is ask for a request or for a file, and each is allowed
// or not where it is done.
(() => {
	const send = globalThis.__send;
	const given = JSON.parse(globalThis.__given);

	delete globalThis.__send;
	delete globalThis.__given;

	const LOGS = 200;
	const LONG = 4000;
	const left = { error: null, logs: [], tool: null, value: null };
	let run;

	const reason = (error) => {
		if (!(error instanceof Error)) return String(error);

		const at = /<anonymous>:(\d+)/.exec(error.stack ?? '');

		return at ? `${error.message} (line ${at[1] - 2})` : error.message;
	};
	const text = (value) => {
		if (typeof value === 'string') return value;

		try {
			return JSON.stringify(value) ?? String(value);
		} catch {
			return String(value);
		}
	};
	const ask = (kind, what) => {
		const answer = JSON.parse(send(JSON.stringify({ kind, ...what })));

		if (answer.error) throw new Error(answer.error);

		return answer.value;
	};
	const log = (...values) => {
		if (left.logs.length < LOGS)
			left.logs.push(values.map(text).join(' ').slice(0, LONG));
	};

	globalThis.console = Object.freeze({
		debug: log,
		error: log,
		info: log,
		log,
		warn: log,
	});

	const request = async ({ body, headers = {}, method = 'GET', url }) => {
		const isText = body === undefined || body === null || typeof body === 'string';
		const answer = ask('request', {
			body: isText ? (body ?? null) : JSON.stringify(body),
			headers: Object.entries({
				...(isText ? {} : { 'Content-Type': 'application/json' }),
				...headers,
			}).map(([name, value]) => [name, String(value)]),
			method: String(method).toUpperCase(),
			url: String(url),
		});
		const held = Object.fromEntries(
			answer.headers.map(([name, value]) => [name.toLowerCase(), value]),
		);

		return Object.freeze({
			body: answer.body,
			headers: held,
			json: () => JSON.parse(answer.body),
			ok: answer.status >= 200 && answer.status < 300,
			status: answer.status,
		});
	};
	const outside = Object.freeze({
		files: Object.freeze({
			list: async (path = '.') => ask('list', { path: String(path) }),
			read: async (path) => ask('read', { path: String(path) }),
		}),
		http: Object.freeze({
			get: (url, options) => request({ ...options, url }),
			post: (url, body, options) =>
				request({ ...options, body, method: 'POST', url }),
			request,
		}),
	});

	globalThis.tool = (made) => {
		if (left.tool) throw new Error('a file has one tool');
		if (typeof made?.run !== 'function')
			throw new Error('a tool has a `run` function');

		run = made.run;
		left.tool = {
			description: made.description ?? '',
			input: made.input ?? {},
			name: made.name ?? '',
			permissions: made.permissions ?? {},
		};
	};

	const fail = (error) => {
		left.error = reason(error).slice(0, LONG);
	};

	globalThis.__start = () => {
		const script = globalThis.__script;

		delete globalThis.__script;
		delete globalThis.__start;

		try {
			// on its own line: the lines of its errors are its own
			new Function(script)();
			if (!left.tool) throw new Error('the file calls `tool({ … })` with its tool');
			delete globalThis.tool;

			if (given.call)
				Promise.resolve(run(given.call.input, outside)).then((value) => {
					left.value =
						value === undefined || value === null
							? ''
							: typeof value === 'string'
								? value
								: JSON.stringify(value, null, 2);
				}, fail);
		} catch (error) {
			fail(error);
		}
	};

	globalThis.__finish = () => JSON.stringify(left);
})();
