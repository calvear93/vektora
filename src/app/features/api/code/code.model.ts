import { type WholeRequest } from '../auth/whole.model.ts';
import {
	type CodeRequest,
	type CodeWarning,
	hasFileLines,
	readCodeRequest,
	secretsIn,
	unknownIn,
} from './code-request.model.ts';
import { toCsharp } from './csharp.model.ts';
import { toCurlCommand } from './curl.model.ts';
import { toGo } from './go.model.ts';
import { toJava } from './java.model.ts';
import { toAxios, toFetch } from './javascript.model.ts';
import { toObjectscript } from './objectscript.model.ts';
import { toPhp } from './php.model.ts';
import { toPowershell } from './powershell.model.ts';
import { toPython } from './python.model.ts';

/** The languages a request is written in, in the order they are offered. */
export const CODE_LANGUAGES = [
	'curl',
	'fetch',
	'axios',
	'python',
	'csharp',
	'java',
	'go',
	'php',
	'powershell',
	'objectscript',
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

interface LanguageFacts {
	/** The name of a file of it: what its colours are told from. */
	file: string;
	/** Its own name, the same in every language of the app. */
	label: string;
	write: (request: CodeRequest) => string;
}

export const LANGUAGE_FACTS: Readonly<Record<CodeLanguage, LanguageFacts>> = {
	axios: { file: 'request.mjs', label: 'JavaScript · axios', write: toAxios },
	csharp: { file: 'Program.cs', label: 'C# · HttpClient', write: toCsharp },
	curl: { file: 'request.sh', label: 'curl', write: toCurlCommand },
	fetch: { file: 'request.mjs', label: 'JavaScript · fetch', write: toFetch },
	go: { file: 'main.go', label: 'Go · net/http', write: toGo },
	java: { file: 'Main.java', label: 'Java · HttpClient', write: toJava },
	php: { file: 'request.php', label: 'PHP · cURL', write: toPhp },
	python: { file: 'request.py', label: 'Python · requests', write: toPython },
	objectscript: {
		file: 'Request.mac',
		label: 'ObjectScript · %Net.HttpRequest',
		write: toObjectscript,
	},
	powershell: {
		file: 'request.ps1',
		label: 'PowerShell 7',
		write: toPowershell,
	},
};

/** The methods a program is written for: not the ones that hold a connection open. */
const HTTP = new Set([
	'DELETE',
	'GET',
	'HEAD',
	'OPTIONS',
	'PATCH',
	'POST',
	'PUT',
]);

export interface GeneratedCode {
	code: string;
	/** The variables of the environment it reads: one for each secret. */
	secrets: string[];
	/** The names left in it between braces, for who uses it to fill in. */
	unknown: string[];
	/** What the request has that it does not do. */
	warnings: CodeWarning[];
}

/**
 * Writes the program that makes a request, in a language. The value of a secret is never
 * in it, nor known here: it is read from a variable of the environment with its name.
 *
 * @param language - the language
 * @param whole - the request, with what its file gives it
 * @param variables - what each `{{name}}` stands for: the ones of the settings, of the
 * environment and of the file
 *
 * @returns the program and what to tell of it; nothing for a request that is not of HTTP
 */
export const generateCode = (
	language: CodeLanguage,
	whole: WholeRequest,
	variables: Readonly<Partial<Record<string, string>>>,
): GeneratedCode | null => {
	if (!HTTP.has(whole.entry.method)) return null;

	const request = readCodeRequest(whole, variables);
	const { body, method } = request;
	const warnings: CodeWarning[] = [];

	if (whole.auth && whole.auth.kind !== 'oauth2') warnings.push('auth');
	if (hasFileLines(body)) warnings.push('fileLines');
	if (
		language === 'fetch' &&
		body.kind !== 'none' &&
		(method === 'GET' || method === 'HEAD')
	)
		warnings.push('getBody');
	if (
		language === 'powershell' &&
		body.kind === 'multipart' &&
		body.parts.some(
			({ fileName, isFile, type }) =>
				type !== '' || (!isFile && fileName !== ''),
		)
	)
		warnings.push('partDetails');

	return {
		code: LANGUAGE_FACTS[language].write(request),
		secrets: secretsIn(request),
		unknown: unknownIn(request),
		warnings,
	};
};
