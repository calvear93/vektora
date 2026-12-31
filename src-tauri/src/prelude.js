// What a script finds around it (see http_script.rs). It is given JSON and leaves JSON;
// the only thing it can do outside is ask for a request.
(() => {
	const send = globalThis.__send;
	const given = JSON.parse(globalThis.__given);

	delete globalThis.__send;
	delete globalThis.__given;

	const LOGS = 200;
	const LONG = 4000;
	const left = {
		environment: {},
		error: null,
		logs: [],
		secrets: [],
		tests: [],
		variables: {},
	};
	const waiting = [];
	const values = { ...given.variables };

	const show = (value) => {
		if (typeof value === 'string') return value;
		if (value instanceof Error) return `${value.name}: ${value.message}`;
		if (typeof value === 'function' || value === undefined)
			return String(value);

		try {
			return JSON.stringify(value) ?? String(value);
		} catch {
			return String(value);
		}
	};
	const reason = (error) =>
		error instanceof Error ? error.message : show(error);
	const log = (...parts) => {
		if (left.logs.length < LOGS)
			left.logs.push(parts.map(show).join(' ').slice(0, LONG));
	};

	// ---- variables

	const scope = (changes) => ({
		clear: () => {
			for (const name of Object.keys(changes)) delete changes[name];
		},
		get: (name) => values[name],
		has: (name) => name in values,
		replaceIn: (text) =>
			String(text).replace(/\{\{([^{}]+)\}\}/g, (whole, name) =>
				name.trim() in values ? values[name.trim()] : whole,
			),
		set: (name, value) => {
			const text = show(value);

			values[name] = text;
			changes[name] = text;
		},
		toObject: () => ({ ...values }),
		unset: (name) => {
			delete values[name];
			changes[name] = null;
		},
	});

	// ---- the request and the answer

	const headerList = (pairs) => {
		const at = (name) =>
			pairs.findIndex(
				([other]) => other.toLowerCase() === String(name).toLowerCase(),
			);
		const pair = (header, value) =>
			typeof header === 'object'
				? [String(header.key), show(header.value)]
				: [String(header), show(value)];

		return {
			add: (header, value) => {
				pairs.push(pair(header, value));
			},
			all: () => pairs.map(([key, value]) => ({ key, value })),
			get: (name) => pairs[at(name)]?.[1],
			has: (name) => at(name) !== -1,
			remove: (name) => {
				for (let i = at(name); i !== -1; i = at(name))
					pairs.splice(i, 1);
			},
			toObject: () => Object.fromEntries(pairs),
			upsert: (header, value) => {
				const next = pair(header, value);
				const i = at(next[0]);

				if (i === -1) pairs.push(next);
				else pairs[i] = next;
			},
		};
	};

	const request = {
		body: given.request.body === null ? undefined : { raw: given.request.body },
		headers: headerList(given.request.headers),
		method: given.request.method,
		url: given.request.url,
	};
	const bodyText = (body) => {
		if (body === undefined || body === null) return null;
		if (typeof body === 'string') return body;
		if (body.mode === 'urlencoded')
			return (body.urlencoded ?? [])
				.map(
					({ key, value }) =>
						`${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
				)
				.join('&');

		return 'raw' in body || 'mode' in body
			? show(body.raw ?? '')
			: JSON.stringify(body);
	};

	const answer = (from) => {
		const headers = headerList(from.headers);
		const response = {
			code: from.code,
			headers,
			responseSize: from.body.length,
			responseTime: from.responseTime,
			status: from.code,
			json: () => JSON.parse(from.body),
			text: () => from.body,
		};

		response.to = {
			be: {
				get ok() {
					check(
						from.code >= 200 && from.code < 300,
						`expected ${from.code} to be a status of success`,
					);

					return true;
				},
			},
			have: {
				body: (text) =>
					check(from.body === text, 'expected another body'),
				header: (name, value) => {
					check(headers.has(name), `expected the header ${name}`);
					if (value !== undefined)
						check(
							headers.get(name) === value,
							`expected ${name} to be ${value}, it is ${headers.get(name)}`,
						);
				},
				jsonBody: () => {
					response.json();
				},
				status: (code) =>
					check(
						from.code === code,
						`expected the status ${code}, it is ${from.code}`,
					),
			},
		};

		return response;
	};

	// ---- tests

	const check = (isTrue, message) => {
		if (!isTrue) throw new Error(message);
	};

	const same = (one, other) => {
		if (Object.is(one, other)) return true;
		if (
			typeof one !== 'object' ||
			typeof other !== 'object' ||
			one === null ||
			other === null ||
			Array.isArray(one) !== Array.isArray(other)
		)
			return false;

		const keys = Object.keys(one);

		return (
			keys.length === Object.keys(other).length &&
			keys.every((key) => key in other && same(one[key], other[key]))
		);
	};
	const typeOf = (value) => {
		if (value === null) return 'null';
		if (Array.isArray(value)) return 'array';
		if (value instanceof RegExp) return 'regexp';

		return typeof value;
	};
	const sizeOf = (value) =>
		value === null || value === undefined
			? 0
			: (value.length ?? value.size ?? Object.keys(value).length);

	const expect = (value, isNot = false) => {
		const that = {};
		const is = (isTrue, words) => {
			check(
				Boolean(isTrue) !== isNot,
				`expected ${show(value)} ${isNot ? 'not ' : ''}to ${words}`,
			);

			return that;
		};
		const rules = {
			above: (low) => is(value > low, `be above ${low}`),
			a: (type) => is(typeOf(value) === type, `be of the type ${type}`),
			below: (high) => is(value < high, `be below ${high}`),
			eql: (other) => is(same(value, other), `equal ${show(other)}`),
			equal: (other) => is(value === other, `equal ${show(other)}`),
			include: (part) =>
				is(
					typeof value === 'string' || Array.isArray(value)
						? value.includes(part)
						: Object.entries(part).every(([key, own]) =>
								same(value?.[key], own),
							),
					`include ${show(part)}`,
				),
			keys: (...names) =>
				is(
					names.flat().every((name) => name in Object(value)),
					`have the keys ${names.flat().join(', ')}`,
				),
			least: (low) => is(value >= low, `be at least ${low}`),
			lengthOf: (size) =>
				is(sizeOf(value) === size, `have a length of ${size}`),
			match: (pattern) => is(pattern.test(value), `match ${pattern}`),
			most: (high) => is(value <= high, `be at most ${high}`),
			oneOf: (list) => is(list.includes(value), `be one of ${show(list)}`),
			property: (name, ...own) => {
				is(
					value !== null &&
						value !== undefined &&
						name in Object(value) &&
						(own.length === 0 || same(value[name], own[0])),
					`have the property ${name}${own.length > 0 ? ` as ${show(own[0])}` : ''}`,
				);

				return isNot ? that : expect(value[name]);
			},
			status: (code) =>
				is((value?.code ?? value) === code, `have the status ${code}`),
			throw: () => {
				let hasThrown = false;

				try {
					value();
				} catch {
					hasThrown = true;
				}

				return is(hasThrown, 'throw');
			},
			within: (low, high) =>
				is(value >= low && value <= high, `be within ${low} and ${high}`),
		};

		Object.assign(that, rules, {
			an: rules.a,
			contain: rules.include,
			contains: rules.include,
			eq: rules.equal,
			equals: rules.equal,
			greaterThan: rules.above,
			gt: rules.above,
			gte: rules.least,
			includes: rules.include,
			length: rules.lengthOf,
			lessThan: rules.below,
			lt: rules.below,
			lte: rules.most,
		});

		const states = {
			empty: [() => sizeOf(value) === 0, 'be empty'],
			exist: [() => value !== null && value !== undefined, 'exist'],
			false: [() => value === false, 'be false'],
			null: [() => value === null, 'be null'],
			ok: [() => value, 'be ok'],
			true: [() => value === true, 'be true'],
			undefined: [() => value === undefined, 'be undefined'],
		};

		for (const [name, [isTrue, words]] of Object.entries(states))
			Object.defineProperty(that, name, {
				get: () => is(isTrue(), words),
			});
		// words that only join the others
		for (const name of [
			'and',
			'at',
			'be',
			'been',
			'has',
			'have',
			'is',
			'of',
			'same',
			'that',
			'to',
			'which',
			'with',
		])
			Object.defineProperty(that, name, { get: () => that });

		// `deep` makes the equality after it look inside
		Object.defineProperty(that, 'deep', {
			get: () => ({ ...rules, equal: rules.eql }),
		});
		Object.defineProperty(that, 'not', {
			get: () => expect(value, !isNot),
		});
		return that;
	};

	const test = (name, run) => {
		const record = { error: '', name: String(name), passed: true };
		const fail = (error) => {
			record.passed = false;
			record.error = reason(error).slice(0, LONG);
		};

		left.tests.push(record);

		try {
			const result = run();

			if (typeof result?.then === 'function')
				waiting.push(result.then(undefined, fail));
		} catch (error) {
			fail(error);
		}
	};

	// ---- requests of its own

	const sendRequest = (asked, done) => {
		const options = typeof asked === 'string' ? { url: asked } : asked;
		const header = options.header ?? options.headers ?? {};
		const pairs = Array.isArray(header)
			? header.map((one) =>
					Array.isArray(one) ? one : [one.key, show(one.value)],
				)
			: Object.entries(header).map(([key, value]) => [key, show(value)]);
		const { error, response } = JSON.parse(
			send(
				JSON.stringify({
					body: bodyText(options.body),
					headers: pairs,
					method: options.method ?? 'GET',
					url: String(options.url),
				}),
			),
		);

		if (done) {
			if (error) done(new Error(error));
			else done(null, answer(response));

			return undefined;
		}

		return error
			? Promise.reject(new Error(error))
			: Promise.resolve(answer(response));
	};

	const console = { debug: log, error: log, info: log, log, warn: log };
	const environment = scope(left.environment);

	environment.name = given.environmentName;

	const pm = {
		collectionVariables: environment,
		environment,
		expect: (value) => expect(value),
		globals: environment,
		info: { requestName: given.name },
		request,
		response: given.response ? answer(given.response) : undefined,
		secrets: {
			/** Keeps a value nobody sees again, to be named `{{secret:NAME}}`. */
			set: (name, value, { hosts = [] } = {}) => {
				left.secrets.push({
					hosts: [hosts].flat().map(String),
					name: String(name),
					value: show(value),
				});
			},
		},
		sendRequest,
		test,
		variables: scope(left.variables),
	};
	const client = {
		assert: (isTrue, message = 'an assertion failed') =>
			check(isTrue, message),
		global: environment,
		log,
		test,
	};

	const LETTERS =
		'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

	Object.assign(globalThis, {
		client,
		console,
		pm,
		atob: (text) => {
			let bits = 0;
			let held = 0;
			let out = '';

			for (const letter of String(text).replace(/=+$/, '')) {
				held = (held << 6) | LETTERS.indexOf(letter);
				bits += 6;

				if (bits >= 8) {
					bits -= 8;
					out += String.fromCharCode((held >> bits) & 255);
				}
			}

			return out;
		},
		btoa: (text) => {
			let out = '';

			for (let i = 0; i < text.length; i += 3) {
				const group =
					(text.charCodeAt(i) << 16) |
					((text.charCodeAt(i + 1) || 0) << 8) |
					(text.charCodeAt(i + 2) || 0);

				for (let part = 0; part < 4; part += 1)
					out +=
						i + part > text.length
							? '='
							: LETTERS[(group >> (18 - part * 6)) & 63];
			}

			return out;
		},
	});

	if (given.response) {
		let body = given.response.body;

		try {
			body = JSON.parse(body);
		} catch {
			// not JSON: the text it is
		}
		globalThis.response = {
			body,
			headers: { valueOf: (name) => pm.response.headers.get(name) },
			status: given.response.code,
		};
	}

	globalThis.__start = () => {
		const script = globalThis.__script;

		delete globalThis.__script;
		delete globalThis.__start;

		const fail = (error) => {
			left.error = reason(error).slice(0, LONG);
		};
		const AsyncFunction = (async () => {}).constructor;

		try {
			// on its own line: the lines of its errors are its own
			new AsyncFunction(script)().then(undefined, fail);
		} catch (error) {
			fail(error);
		}
	};

	globalThis.__finish = () =>
		JSON.stringify({
			...left,
			request: {
				body: bodyText(request.body),
				headers: request.headers.all().map(({ key, value }) => [key, value]),
				method: String(request.method),
				url: String(request.url),
			},
		});
})();
