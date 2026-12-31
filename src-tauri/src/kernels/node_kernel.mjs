/*
 * Runs the cells of a notebook, one after another, in one Node.
 *
 * Started by Vektora with `node --input-type=module -e`, in the folder of the notebook.
 * It reads a JSON object per line from its input, and writes one per line to its output,
 * after a mark that tells its lines from what a program started by a cell prints there.
 *
 * A cell runs in this thread, as the console of a browser runs a line: `const` can be
 * said again, and `await` needs no function around it. Another thread reads the input,
 * so that a loop with no end can be stopped, and what the cells left stays.
 */
import { Console } from 'node:console';
import { writeSync } from 'node:fs';
import { Session } from 'node:inspector';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { inspect } from 'node:util';
import { promiseHooks } from 'node:v8';
import { Worker } from 'node:worker_threads';

const MARK = process.argv[1];

const send = (type, fields) => {
	const text = JSON.stringify({ type, ...fields }, (_key, value) =>
		typeof value === 'string'
			? value.toWellFormed()
			: typeof value === 'bigint'
				? String(value)
				: value,
	);
	const bytes = Buffer.from(`${MARK}${text}\n`);

	for (let at = 0; at < bytes.length;)
		try {
			at += writeSync(1, bytes, at);
		} catch (error) {
			// whoever reads it is slower: it is tried again
			if (error.code !== 'EAGAIN') throw error;
		}
};

const printer = (name) =>
	new Writable({
		decodeStrings: false,
		write: (chunk, _encoding, done) => {
			send('stream', { name, text: String(chunk) });
			done();
		},
	});

const stdout = printer('stdout');
const stderr = printer('stderr');

// --- what a value looks like ---

const DISPLAY = Symbol.for('Jupyter.display');
const look = (value) =>
	inspect(value, { colors: true, depth: 4, maxArrayLength: 200 });

/** Whether an object says what it is in the ways of the web: `{ 'text/html': … }`. */
const isBundle = (value) => {
	const keys =
		value && Object.getPrototypeOf(value) === Object.prototype
			? Object.keys(value)
			: [];

	return (
		keys.length > 0 &&
		keys.every((key) => /^(?:application|image|text)\/[\w.+-]+$/.test(key))
	);
};

const encoded = (data) =>
	Object.fromEntries(
		Object.entries(data).map(([kind, said]) => [
			kind,
			ArrayBuffer.isView(said)
				? Buffer.from(
						said.buffer,
						said.byteOffset,
						said.byteLength,
					).toString('base64')
				: said,
		]),
	);

const bundle = async (value) => {
	if (typeof value?.[DISPLAY] === 'function')
		return encoded(await value[DISPLAY]());

	return isBundle(value)
		? encoded(value)
		: { 'text/plain': typeof value === 'string' ? value : look(value) };
};

const display = async (value) => send('display', { data: await bundle(value) });

for (const [name, kind] of Object.entries({
	html: 'text/html',
	latex: 'text/latex',
	markdown: 'text/markdown',
	png: 'image/png',
	svg: 'image/svg+xml',
}))
	display[name] = (value) => display({ [kind]: value });

display.clear = (wait = false) => send('clear', { wait });

// --- `import` in a cell ---

const NAME = /[\p{ID_Continue}$\u200C\u200D]+/uy;
const CLAUSE =
	/import\s*(?:(?<what>[\p{ID_Start}$_{*][^;'"]*?)\s*from\s*)?(?<from>'[^'\n]*'|"[^"\n]*")(?:\s*with\s*(?<how>\{[^}]*\}))?[\t ]*;?/uy;

/** After these a `/` starts an expression, and does not divide. */
const BEFORE_VALUE =
	/(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|new|do|else|await|yield))\s*$/;

const asked = (what, from, how) => {
	const call = `await __import__(${from}${how ? `, { with: ${how} }` : ''})`;

	if (!what) return `${call};`;

	const whole = /\*\s*as\s+(?<name>[\p{ID_Continue}$]+)/u.exec(what)?.groups
		.name;
	const names = /\{(?<names>[^}]*)\}/
		.exec(what)
		?.groups.names.replaceAll(/\s+as\s+/g, ': ');
	const own = /^(?<name>[\p{ID_Start}$_][\p{ID_Continue}$]*)/u.exec(what)
		?.groups.name;
	const parts = [own && `default: ${own}`, names].filter(Boolean).join(', ');

	return whole
		? `const ${whole} = ${call};${own ? ` const { default: ${own} } = ${whole};` : ''}`
		: `const { ${parts} } = ${call};`;
};

/**
 * Writes each `import` as something a cell can run: a line of a module is not. What is
 * said inside a text or a comment is left as it is, and no line changes its place.
 */
const withImports = (code) => {
	let made = '';
	let at = 0;
	/** How deep the braces are inside each `${` that is open. */
	const templates = [];

	const take = (end) => {
		made += code.slice(at, end);
		at = end;
	};
	const takeText = (quote) => {
		let end = at + 1;

		while (end < code.length && code[end] !== quote)
			end += code[end] === '\\' ? 2 : 1;
		take(Math.min(end + 1, code.length));
	};
	const takeTemplate = () => {
		let end = at;

		while (end < code.length) {
			if (code[end] === '\\') end += 2;
			else if (code[end] === '`') return take(end + 1);
			else if (code.startsWith('${', end)) {
				templates.push(0);

				return take(end + 2);
			} else end += 1;
		}
		take(code.length);
	};

	while (at < code.length) {
		const letter = code[at];

		if (letter === '"' || letter === "'") takeText(letter);
		else if (letter === '`') {
			take(at + 1);
			takeTemplate();
		} else if (code.startsWith('//', at)) {
			const end = code.indexOf('\n', at);

			take(end === -1 ? code.length : end);
		} else if (code.startsWith('/*', at)) {
			const end = code.indexOf('*/', at);

			take(end === -1 ? code.length : end + 2);
		} else if (letter === '/' && BEFORE_VALUE.test(made.slice(-40))) {
			let isSet = false;
			let end = at + 1;

			for (; end < code.length && code[end] !== '\n'; end += 1) {
				if (code[end] === '\\') end += 1;
				else if (code[end] === '[') isSet = true;
				else if (code[end] === ']') isSet = false;
				else if (code[end] === '/' && !isSet) break;
			}
			take(end + 1);
		} else if (letter === '{' && templates.length > 0) {
			templates[templates.length - 1] += 1;
			take(at + 1);
		} else if (letter === '}' && templates.length > 0) {
			take(at + 1);
			if (templates.at(-1) === 0) {
				templates.pop();
				takeTemplate();
			} else templates[templates.length - 1] -= 1;
		} else {
			NAME.lastIndex = at;

			const word = NAME.exec(code)?.[0];

			if (word !== 'import' || made.at(-1) === '.') {
				take(at + (word?.length ?? 1));
				continue;
			}

			CLAUSE.lastIndex = at;

			const found = CLAUSE.exec(code);

			if (found) {
				const { from, how, what } = found.groups;
				const lines = found[0].split('\n').length - 1;

				made += asked(what, from, how) + '\n'.repeat(lines);
				at += found[0].length;
			} else if (/^\s*\(/.test(code.slice(at + 6))) {
				made += '__import__';
				at += 6;
			} else if (/^\s*\.\s*meta\b/.test(code.slice(at + 6))) {
				made += '__meta__';
				at += /^import\s*\.\s*meta/.exec(code.slice(at))[0].length;
			} else take(at + 6);
		}
	}

	return made;
};

// --- cells ---

const folder = process.cwd();
const require = createRequire(join(folder, 'notebook.js'));
const own = {
	__dirname: folder,
	__vektora__: (value) => {
		given = value;
	},
	__import__: (from, how) => import(from, how),
	__meta__: {
		dirname: folder,
		filename: join(folder, 'notebook.js'),
		resolve: (from) => import.meta.resolve(from),
		url: import.meta.url,
	},
	console: new Console({ colorMode: true, stderr, stdout }),
	display,
	require,
};

for (const [name, value] of Object.entries(own))
	Object.defineProperty(globalThis, name, {
		configurable: true,
		enumerable: false,
		value,
		writable: true,
	});
Object.defineProperty(process, 'stdout', { configurable: true, value: stdout });
Object.defineProperty(process, 'stderr', { configurable: true, value: stderr });
process.argv.length = 1;

const session = new Session();

session.connect();

const post = (method, fields) =>
	new Promise((resolve, reject) => {
		session.post(method, fields, (error, answer) =>
			error ? reject(error) : resolve(answer),
		);
	});

/** The lines that say where something failed, up to the ones of this program. */
const ownLines = (text) => {
	const lines = text.split('\n');
	const end = lines.findIndex((line) =>
		/^\s+at .*(?:node:inspector|\[eval\d*\])/.test(line),
	);

	return end === -1 ? lines : lines.slice(0, end);
};

const explain = (name, message, lines) =>
	send('error', {
		ename: name,
		evalue: message,
		traceback: lines.map((line, index) =>
			index === 0 && line.startsWith(name)
				? `\u001B[31m${name}\u001B[0m${line.slice(name.length)}`
				: line,
		),
	});

const explainDetails = (
	{ columnNumber, exception, lineNumber, text },
	name,
) => {
	const said = exception?.description ?? String(exception?.value ?? text);
	const lines = ownLines(said);
	const kind = exception?.className ?? 'Error';

	// a text that cannot be read says no place by itself
	if (kind === 'SyntaxError' && lines.length === 1)
		lines.push(`    at ${name}:${lineNumber + 1}:${columnNumber + 1}`);

	explain(kind, lines[0].replace(`${kind}: `, ''), lines);
};

/** What the last cell gave. */
let given;

let isStopped = false;
/** Ends the wait of a cell that waits for something that does not come. */
let leave;
/**
 * The promises of the cells that were left waiting. The inspector answers for one when
 * its memory is taken back, and Node ends there: that never comes for these.
 */
const held = new Set();

const evaluate = (expression) => {
	const { promise, reject, resolve } = Promise.withResolvers();
	let own;

	leave = reject;

	// the first promise there is once it starts is the one of the cell
	const unhook = promiseHooks.onInit((made) => {
		own ??= made;
		held.add(own);
	});

	session.post(
		'Runtime.evaluate',
		{
			awaitPromise: true,
			expression,
			objectGroup: 'cell',
			replMode: true,
		},
		(error, answer) => {
			held.delete(own);
			if (error) reject(error);
			else resolve(answer);
		},
	);
	unhook();

	return promise;
};

const run = async ({ code, name, typescript }) => {
	const text = withImports(typescript ? stripTypeScriptTypes(code) : code);
	const { exceptionDetails, result } = await evaluate(
		`${text}\n//# sourceURL=${name}`,
	);

	if (exceptionDetails) {
		explainDetails(exceptionDetails, name);

		return false;
	}

	// what ends in `;` is shown too: in this language every line may
	if (result.type !== 'undefined') {
		const { result: page } = await post('Runtime.evaluate', {
			expression: 'globalThis',
			objectGroup: 'cell',
		});

		await post('Runtime.callFunctionOn', {
			arguments: [
				result.objectId
					? { objectId: result.objectId }
					: 'unserializableValue' in result
						? { unserializableValue: result.unserializableValue }
						: { value: result.value },
			],
			functionDeclaration: 'function (value) { __vektora__(value); }',
			objectId: page.objectId,
		});
		send('result', { data: await bundle(given) });
	}

	return true;
};

/** A moment for the order to stop to arrive: the loop it ended let nothing in. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const runCell = async (cell) => {
	let ok = false;

	isStopped = false;

	try {
		ok = await run(cell);
	} catch (error) {
		await settle();

		if (isStopped)
			explain('Interrupted', 'the cell was stopped', [
				'Interrupted: the cell was stopped',
			]);
		else
			explain(
				error.name,
				error.message,
				ownLines(`${error.name}: ${error.message}`),
			);
	}

	await post('Runtime.releaseObjectGroup', { objectGroup: 'cell' }).catch(
		() => undefined,
	);
	send('done', { ok });
};

// what fails after its cell is done does not end the notebook
for (const event of ['uncaughtException', 'unhandledRejection'])
	process.on(event, (error) =>
		send('stream', {
			name: 'stderr',
			text: `${ownLines(String(error?.stack ?? error)).join('\n')}\n`,
		}),
	);

/** Whether this thread heard the last order: it says so, unless a cell keeps it busy. */
const heard = new Int32Array(new SharedArrayBuffer(4));
const reader = new Worker(
	`import { Session } from 'node:inspector';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { parentPort, workerData as heard } from 'node:worker_threads';

const session = new Session();
const lines = createInterface({ input: createReadStream(null, { fd: 0 }) });

session.connectToMainThread();
lines.on('line', (line) => {
	const order = JSON.parse(line);

	Atomics.store(heard, 0, 0);
	parentPort.postMessage(order);

	// a loop with no end hears nothing: it is ended from here
	if (order.stop && Atomics.wait(heard, 0, 0, 100) === 'timed-out')
		session.post('Runtime.terminateExecution', () => undefined);
});
// the app is gone
lines.on('close', () => process.kill(process.pid));
`,
	{ eval: true, workerData: heard },
);

reader.on('message', (order) => {
	Atomics.store(heard, 0, 1);
	Atomics.notify(heard, 0);

	if (order.run) void runCell(order.run);
	else {
		isStopped = true;
		leave?.(new Error('stopped'));
	}
});

send('ready', { version: process.versions.node });
