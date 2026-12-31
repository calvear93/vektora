import {
	type HttpEntry,
	type HttpFile,
	parseHttpFile,
	wholeAuth,
	wholeHeaders,
} from '../features/viewers/http/http.model.ts';
import {
	type HttpBridge,
	type HttpConfig,
	type HttpSession,
	type HttpStep,
	type Secret,
} from './ipc.model.ts';
import { type DemoLive } from './live.demo.ts';

const SECRET = /\{\{\s*secret:\s*(?<name>[A-Z][0-9A-Z_]*)\s*\}\}/gu;
const NAMED = /\{\{\s*(?<name>[\w$\-.]+)\s*\}\}/gu;

/** How long the demo takes for an address that asks to wait. */
const SLOW = 8000;

export interface DemoHttpOptions {
	/** Follows an answer that is a stream of events: one to `/events`. */
	follow: DemoLive['follow'];
	/** The names of the cookies that go to an address. */
	cookiesOf: (environment: string, url: string) => string[];
	/** Whether somebody logged in for a token. */
	hasToken: (environment: string, name: string) => boolean;
	http: () => HttpConfig;
	secrets: () => ReadonlyMap<string, Secret>;
}

/** Whether the certificate of the site of an address is not looked at. */
const isUnchecked = (http: HttpConfig, url: string) =>
	URL.canParse(url) &&
	(http.network?.insecureSites ?? []).some((site) =>
		[new URL(url).host, new URL(url).hostname].includes(site),
	);

/**
 * The runner of the browser preview: each request is answered with what it asked, as an
 * echo would, with the secrets already out; one to `/token` gives a token. Scripts do
 * not run here: their tests are told as passed.
 *
 * @param options - the settings and the secrets of the preview
 *
 * @returns the bridge
 */
export const createDemoHttp = ({
	cookiesOf,
	follow,
	hasToken,
	http,
	secrets,
}: DemoHttpOptions): HttpBridge => {
	const sessions = new Map<string, HttpSession>();
	const waiting = new Map<string, () => void>();
	const sessionOf = (environment: string) => {
		const held = sessions.get(environment) ?? {
			secrets: [],
			variables: {},
		};

		sessions.set(environment, held);

		return held;
	};

	const step = (
		entry: HttpEntry,
		index: number,
		whole: HttpFile,
	): HttpStep => {
		const settings = http();
		const session = sessionOf(settings.activeEnvironment);
		const values: Partial<Record<string, string>> = {
			...settings.variables,
			...settings.environments.find(
				({ name }) => name === settings.activeEnvironment,
			)?.variables,
			...whole.variables,
			...session.variables,
		};
		const named: string[] = [];
		const fill = (text: string) => {
			let filled = text;

			for (let depth = 0; depth < 3; depth += 1)
				filled = filled.replaceAll(
					NAMED,
					(whole: string, name: string) => values[name] ?? whole,
				);

			return filled.replaceAll(SECRET, (_whole, name: string) => {
				named.push(name);

				return `[secret:${name}]`;
			});
		};
		const sent = {
			method: entry.method,
			url: fill(entry.url),
			headers: wholeHeaders(whole, entry)
				.filter(({ name }) => name !== '')
				.map(({ name, value }): [string, string] => [
					name,
					fill(value),
				]),
		};
		const auth = wholeAuth(whole, entry)?.auth;

		// the others are signed as they go: they are not among what is told
		if (auth?.kind === 'bearer')
			sent.headers.push(['Authorization', `Bearer ${fill(auth.token)}`]);
		if (auth?.kind === 'basic') {
			const pair = `${fill(auth.user)}:${fill(auth.password)}`;

			sent.headers.push([
				'Authorization',
				`Basic ${pair.includes('[secret:') ? '[secret]' : btoa(pair)}`,
			]);
		}
		if (auth?.kind === 'oauth2')
			sent.headers.push(['Authorization', 'Bearer [secret:OAUTH]']);

		const asked = entry.body === null ? null : fill(entry.body);
		const base = {
			index,
			logs: [],
			name: entry.name,
			reused: false,
			saved: [],
			tests: [],
		};
		const unknown = named.find(
			(name) =>
				!secrets().has(name) &&
				!session.secrets.some((secret) => secret.name === name),
		);

		if (unknown)
			return {
				...base,
				error: `there is no secret called ${unknown}`,
				response: null,
				sent: null,
			};

		if (
			auth?.kind === 'oauth2' &&
			!hasToken(settings.activeEnvironment, auth.name)
		)
			return {
				...base,
				error: `log in to get the token ${auth.name}: there is none, or its settings changed`,
				needsLogin: auth.name,
				response: null,
				sent: null,
			};

		const cookiesSent = entry.noCookies
			? []
			: cookiesOf(settings.activeEnvironment, sent.url);
		const isToken = /\/token\b/u.test(sent.url);
		const isMissing = /\/missing\b/u.test(sent.url);
		const isList = /\/wards\b/u.test(sent.url);
		const body = isToken
			? {
					access_token: '[secret]',
					expires_in: 3600,
					token_type: 'Bearer',
				}
			: isList
				? [
						{ id: 9_007_199_254_740_993n, beds: 24, name: 'North' },
						{ id: 2n, beds: 18, name: 'South' },
						{ id: 3n, beds: 0, name: 'Day care' },
					]
				: {
						body: asked,
						headers: Object.fromEntries(sent.headers),
						method: sent.method,
						url: sent.url,
					};
		// a number longer than what a script holds comes whole, as a server writes it
		const text = JSON.stringify(body, (_key, value: unknown) =>
			typeof value === 'bigint' ? `#${value}#` : value,
		).replaceAll(/"#(?<digits>\d+)#"/gu, '$<digits>');

		for (const save of isMissing ? [] : entry.saves)
			if (save.isSecret)
				session.secrets = [
					...session.secrets.filter(({ name }) => name !== save.name),
					{
						allowedHosts: save.hosts,
						allowRun: false,
						name: save.name,
						note: '',
					},
				];
			else
				session.variables = {
					...session.variables,
					[save.name]: 'demo',
				};

		return {
			...base,
			error: null,
			saved: entry.saves.map(({ name }) => name),
			sent,
			response: {
				body: text,
				elapsedMs: 42,
				firstByteMs: 30,
				headers: [['content-type', 'application/json']],
				redacted: named.length + Number(isToken),
				size: text.length,
				status: isMissing ? 404 : 200,
				truncated: false,
				...(cookiesSent.length > 0 && { cookiesSent }),
				...(isUnchecked(settings, sent.url) && { isInsecure: true }),
				timings: {
					connectMs: 8.1,
					downloadMs: 1.2,
					lookupMs: 3.4,
					sendMs: 0.1,
					tlsMs: 11.6,
					waitMs: 17.6,
				},
			},
			tests: [
				...entry.after.matchAll(
					/\btest\(\s*(?<quote>["'`])(?<name>.*?)\k<quote>/gu,
				),
			].map((match) => ({
				error: '',
				name: match.groups?.name ?? '',
				passed: true,
			})),
		};
	};

	return {
		cancel: (id) => {
			waiting.get(id)?.();

			return Promise.resolve();
		},
		forgetSession: (environment) => {
			sessions.delete(environment);

			return Promise.resolve();
		},
		run: async (run, onLive) => {
			const { id, index, text } = run;
			const whole = parseHttpFile(text);
			const { requests } = whole;
			const steps: HttpStep[] = [];
			const visit = (at: number, path: number[]) => {
				const entry = requests[at];

				if (!entry || steps.some((one) => one.index === at)) return;
				if (path.includes(at))
					throw new Error('these requests depend on each other');

				for (const name of entry.depends) {
					const other = requests.findIndex(
						(one) => one.id === name || one.name === name,
					);

					if (other === -1)
						throw new Error(
							`${entry.name} depends on ${name}, which is not in the file`,
						);

					visit(other, [...path, at]);
				}

				steps.push(step(entry, at, whole));
			};

			if (/\/slow\b/u.test(requests[index]?.url ?? ''))
				await new Promise<void>((resolve, reject) => {
					const timer = setTimeout(resolve, SLOW);

					waiting.set(id, () => {
						clearTimeout(timer);
						reject(new Error('it was cancelled'));
					});
				});

			visit(index, []);

			const last = steps.at(-1);

			if (onLive && last?.sent && /\/events\b/u.test(last.sent.url)) {
				if (last.response)
					last.response = {
						...last.response,
						body: '',
						headers: [['content-type', 'text/event-stream']],
						isStream: true,
						size: 0,
					};
				follow(run, last.sent.url, onLive);
			}

			return steps;
		},
		session: (environment) =>
			Promise.resolve(structuredClone(sessionOf(environment))),
	};
};
