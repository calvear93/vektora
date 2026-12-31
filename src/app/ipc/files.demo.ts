import { AppError } from './app-error.ts';
import { ORDER_PROCESS } from './order.demo.ts';
import { DEMO_ROUTES, tellDemoChange } from './git.demo.ts';
import { keepDemoVersion } from './history.demo.ts';
import { type FileEntry, type FilesBridge } from './ipc.model.ts';
import { NOTEBOOK } from './notebook.demo.ts';
import { CODE_SAMPLES } from './samples.demo.ts';

/** The folder the preview pretends to be in: the one its git and its shells name. */
const ROOT = '~/projects/api';
/** When the preview began: what its files are dated from. */
const STARTED = Date.now();

/** Where the harnesses of the preview are. */
const HARNESSES = '~/harnesses/';

const README = `# API

A small service, for the preview of **Vektora**.

## Run

\`\`\`sh
bun install
bun run dev
\`\`\`

| Route        | What it gives      |
| ------------ | ------------------ |
| \`/health\`    | whether it is up   |
| \`/users\`     | the users          |

- [x] list the users
- [ ] read one user

See [the routes](src/api/routes.ts) and [the docs](https://example.com/docs).
`;

/**
 * Files for the browser preview, where there is no disk: a small project held in
 * memory, that can be read, written, renamed and thrown away.
 *
 * @returns files of the preview
 */
const SCHEMA = `Table users {
  id int [pk, increment]
  name varchar [not null]
  email varchar [unique]
}

Table sessions [headercolor: #3d6fd9, note: 'One per sign-in'] {
  id int [pk]
  user_id int [ref: > users.id, not null]
  started_at timestamp [default: \`now()\`]
}

TableGroup people {
  users
}

Note todo {
  'Sessions are kept for ninety days, then a job removes them'
}
`;

const SALES = `// What the monthly close uses
Tag facturacion [color: #b9560a]

Table ventas.clientes [tags: [maestro]] {
  id bigint [pk]
  rut rut [not null, unique]
  nombre varchar(120) [not null]
  estado ventas.estado_cliente
}

Table ventas.facturas [tags: [facturacion]] {
  id bigint [pk]
  cliente_id bigint [not null, ref: > ventas.clientes.id]
  folio varchar(20) [unique]
  emitida date [not null]
  total decimal(12,2)
}

Table ventas.factura_lineas [tags: [facturacion]] {
  id bigint [pk]
  factura_id bigint [not null]
  producto varchar(80)
  monto decimal(12,2)
}

Ref: ventas.factura_lineas.factura_id > ventas.facturas.id

Enum ventas.estado_cliente {
  activo
  bloqueado
}

Type rut {
  base: varchar(12)
}

Procedure ventas.cerrar_mes [tags: [facturacion, nocturno], animate: true] {
  in periodo date
  out total decimal(12,2)
  uses: [ventas.facturas]
  body: \`\`\`sql
    UPDATE ventas.facturas
    SET cerrada = 1
    WHERE emitida < @periodo;
  \`\`\`
}

View ventas.v_resumen_mes [tags: [reportes]] {
  mes date
  total decimal(14,2)
  uses: [ventas.facturas]
  body: \`\`\`sql
    SELECT mes, SUM(total) FROM ventas.facturas GROUP BY mes
  \`\`\`
}

TableGroup Facturacion [color: #2e62c9] {
  ventas.facturas
  ventas.factura_lineas
}
`;

const PAGE = `<!doctype html>
<html>
	<head>
		<style>
			body { font-family: system-ui, sans-serif; margin: 2rem; }
			h1 { color: #2456c9; }
		</style>
	</head>
	<body>
		<h1>API status</h1>
		<p>Everything is <strong>up</strong>.</p>
		<script>document.body.dataset.ran = 'yes';</script>
	</body>
</html>
`;

/** A page with all a page may have. */
const GUIDE = `---
title: Guide
owner: clinic
---
# Guide

[TOC]

## Text

A ==mark==, a rocket :rocket:, a note[^1] and $e^{i\\pi} + 1 = 0$.

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

> [!TIP]
> Alerts, as GitHub writes them.

> Hello, about your **two** questions:
>
> 1. Core asks for it.
> 2. It is not kept:
>    - not the date
>
> Thank you,

:::warning Careful
Between points too.
:::

- [x] one
- [ ] two

Term
: what it means

## Code

\`\`\`ts title="health.ts" {2} showLineNumbers
const isUp = true;
export const health = () => (isUp ? 'ok' : 'down');
\`\`\`

\`\`\`diff
- const port = 80;
+ const port = 8080;
\`\`\`

## Diagrams

\`\`\`mermaid
flowchart LR
	A[Request] --> B{Known?}
	B -->|yes| C[Answer]
	B -->|no| D[Refuse]
\`\`\`

\`\`\`mermaid
flowchart LR
	A[Broken --> B
\`\`\`

## Tabs

::: code-group
\`\`\`sh title="bun"
bun install
\`\`\`
\`\`\`sh title="npm"
npm install
\`\`\`
:::

[^1]: Said at the end.
`;

/** A page of MDX: its components are drawn, and nothing of it is run. */
const WELCOME = `---
title: Welcome
---
import { Chart } from './chart';

export const version = '2.1';

# {frontmatter.title} {version}

<Callout type="info" title="Read me">
  A component with **Markdown** inside.
</Callout>

<Tabs>
  <TabItem label="Windows">PowerShell</TabItem>
  <TabItem label="Linux">bash</TabItem>
</Tabs>

<Steps>
  <Step title="Install">Get it.</Step>
  <Step title="Run">Open it.</Step>
</Steps>

<CardGroup>
  <Card title="Guide" href="./guide.md">All of it.</Card>
  <Card title="Routes" href="../src/api/routes.ts">The code.</Card>
</CardGroup>

<Chart data={rows} />
`;

/** A class whose lines are not where its braces say: something to format. */
const VISIT = `/// A visit of a patient.
Class Clinic.Visit Extends (%Persistent, %JSON.Adaptor)
{

Property Code As %String(MAXLEN = 20) [ Required ];

/// Closes the visit, and says how it went.
Method Close(pReason As %String = "done") As %Status
{
	set tSC = $$$OK
	try {
	s ^ClinicVisit(..Code) = pReason   ; what was said
			if ..Code = "" {
		set tSC = $$$ERROR($$$GeneralError, "no code")
			}
	&sql(SELECT Name INTO :name FROM Clinic.Patient WHERE ID = 1)
	} catch ex {
	set tSC = ex.AsStatus()
	}
	quit tSC
}

ClassMethod Today() As %Integer [ Language = python ]
{
    import iris
    return len("one")
}

}
`;

export const createDemoFiles = (): FilesBridge => {
	// each path, from the root, with its text; a folder ends with a slash
	const files = new Map<string, string>([
		['.gitignore', 'node_modules\ndist\n'],
		['docs/', ''],
		['docs/figure.svg', ''],
		['docs/guide.md', GUIDE],
		['docs/order.bpmn', ORDER_PROCESS],
		['docs/report.pdf', ''],
		['docs/schema.dbml', SCHEMA],
		['docs/ventas.vdbml', SALES],
		[
			'docs/intake.mmd',
			'flowchart LR\n    a([Request]) --> b{Complete?}\n    b -- Yes --> c[Review]\n    b -- No --> a\n    c --> d([Answer])\n',
		],
		[
			'docs/session.http',
			`### Log in
# @name login
# @save ACCESS_TOKEN = $.access_token secret api.example.com
POST https://auth.example.com/token
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials

### My user
# @depends login
GET https://api.example.com/{{version}}/me?full=true
Authorization: Bearer {{secret:ACCESS_TOKEN}}

> {%
pm.test('it answers', () => {
	pm.expect(pm.response.code).to.equal(200);
});
%}
`,
		],
		['docs/status.html', PAGE],
		[
			'docs/team.csv',
			'name,role,commits,city\nÁngela,Developer,128,"Viña del Mar, Chile"\nBruno,Tester,9,\nCarla,Reviewer,1045,Arica\n',
		],
		[
			'docs/users.http',
			'@host = api.example.com\n\n### List the users\nGET https://{{host}}/users\nAuthorization: Bearer {{secret:API_TOKEN}}\n\n### Add a user\nPOST https://{{host}}/users\nContent-Type: application/json\n\n{ "name": "Ana" }\n',
		],
		['docs/visits.ipynb', NOTEBOOK],
		['docs/welcome.mdx', WELCOME],
		['notes/', ''],
		['notes/todo.txt', 'read one user\n'],
		['package.json', '{\n\t"name": "api",\n\t"private": true\n}\n'],
		['README.md', README],
		['src/', ''],
		['src/api/', ''],
		['bun.lock', '{ "lockfileVersion": 1 }\n'],
		['debug.log', 'started\n'],
		['src/api/health.ts', "export const health = () => 'ok';\n"],
		[
			'src/api/health.spec.ts',
			"import { health } from './health.ts';\n\ntest('is up', () => expect(health()).toBe('ok'));\n",
		],
		['src/api/routes.ts', DEMO_ROUTES],
		[
			'src/api/users.ts',
			'export const listUsers = () => [];\nexport const readUser = (id: string) => ({ id });\n',
		],
		['src/clinic/', ''],
		['src/clinic/limits.json', '{"visits":500,"rooms":["a","b"]}\n'],
		['src/clinic/Visit.cls', VISIT],
		...CODE_SAMPLES,
	]);
	const inside = (path: string) => {
		const tidy = path.replaceAll('\\', '/').replace(/\/$/u, '');

		if (tidy === ROOT) return '';
		if (!tidy.startsWith(`${ROOT}/`))
			throw new Error(`${path} is not there`);

		return tidy.slice(ROOT.length + 1);
	};
	const text = (path: string) => {
		const found = files.get(inside(path));

		if (found === undefined) throw new Error(`${path} is not there`);

		return found;
	};
	// what tells a version of a file from another: here, what it holds
	const stampOf = (held: string) => {
		let sum = 0;

		for (const letter of held)
			sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 2_147_483_647;

		return `${held.length}-${sum}`;
	};

	// a check writes a file as an agent or another program would
	(
		globalThis as {
			__vektoraFilesRoot?: string;
			__vektoraWriteOutside?: (path: string, next: string) => void;
		}
	).__vektoraWriteOutside = (path, next) => {
		files.set(inside(path), next);
	};
	(globalThis as { __vektoraFilesRoot?: string }).__vektoraFilesRoot = ROOT;

	const answer = <T>(run: () => T) =>
		new Promise<T>((resolve, reject) => {
			try {
				resolve(run());
			} catch (error) {
				reject(error as Error);
			}
		});

	return {
		ignored: () => Promise.resolve([`${ROOT}/dist`]),
		vscode: () =>
			Promise.resolve({
				exclude: ['**/*.log'],
				folder: ROOT,
				nesting: true,
				nestingExpand: false,
				nestingPatterns: {
					'*.ts': '${capture}.spec.ts',
					'package.json': 'bun.lock',
				},
			}),
		vscodeTasks: () =>
			Promise.resolve({
				folder: ROOT,
				tasks: [
					{
						args: ['run', 'watch all'],
						command: 'bun',
						cwd: ROOT,
						env: { MODE: 'demo' },
						label: 'Watch',
					},
				],
			}),
		onChanged: () => Promise.resolve(() => undefined),
		places: () => Promise.resolve({ desktop: '~/Desktop', home: '~' }),
		watch: () => Promise.resolve(null),
		create: (path, isDir) =>
			answer(() => {
				const key = inside(path) + (isDir ? '/' : '');

				if (files.has(key)) throw new Error(`${path} already exists`);

				files.set(key, '');
				tellDemoChange();
			}),
		list: (dir) =>
			answer(() => {
				// one that was there once
				if (dir.endsWith('/gone'))
					throw new Error(`${dir} is not there`);
				// the folders of the agents of the preview hold what a harness does
				if (dir.startsWith(HARNESSES))
					return ['CLAUDE.md', 'README.md'].map(
						(name): FileEntry => ({
							hidden: false,
							kind: 'file',
							name,
							path: `${dir}/${name}`,
							size: 0,
						}),
					);

				const base = inside(dir);
				const prefix = base ? `${base}/` : '';
				const entries = [...files.keys()]
					.filter((key) => key.startsWith(prefix) && key !== prefix)
					.map((key) => key.slice(prefix.length))
					// its own children, not what is deeper
					.filter((rest) => /^[^/]+\/?$/u.test(rest))
					.map((rest): FileEntry => {
						const name = rest.replace(/\/$/u, '');

						return {
							hidden: name.startsWith('.'),
							kind: rest.endsWith('/') ? 'dir' : 'file',
							// each a while before the next, the first a moment ago
							modified:
								STARTED -
								(name.length % 7) * 3_600_000 -
								240_000,
							name,
							path: `${ROOT}/${prefix}${name}`,
							size: files.get(prefix + rest)?.length ?? 0,
						};
					});

				return entries.toSorted(
					(one, other) =>
						Number(other.kind === 'dir') -
							Number(one.kind === 'dir') ||
						one.name.localeCompare(other.name, undefined, {
							sensitivity: 'base',
						}),
				);
			}),
		openExternal: (url) => {
			// where the checks read what was opened
			const preview = globalThis as { __vektoraOpened?: string[] };

			(preview.__vektoraOpened ??= []).push(url);

			return Promise.resolve();
		},
		put: (from, to, { moves, replaces }) =>
			answer(() => {
				const goal = inside(to);
				const isThere = (key: string) =>
					key === goal || key.startsWith(`${goal}/`);

				if ([...files.keys()].some(isThere)) {
					if (!replaces)
						throw new AppError(
							'files.exists',
							`${to} already exists`,
							{ name: to },
						);

					for (const key of [...files.keys()].filter(isThere))
						files.delete(key);
				}

				// what comes from outside is not in the preview: a file of its name is
				if (!moves) {
					files.set(goal, '');
					tellDemoChange();

					return 0;
				}

				const old = inside(from);

				for (const [key, value] of [...files])
					if (key === old || key.startsWith(`${old}/`)) {
						files.delete(key);
						files.set(goal + key.slice(old.length), value);
					}

				tellDemoChange();

				return 0;
			}),
		read: (path) =>
			answer(() => ({
				binary: false,
				size: text(path).length,
				stamp: stampOf(text(path)),
				text: text(path),
				truncated: false,
			})),
		stamp: (path) => {
			try {
				return Promise.resolve(stampOf(text(path)));
			} catch {
				return Promise.resolve('');
			}
		},
		readImage: async (path) => {
			const { DEMO_FIGURE, demoDocument } =
				await import('./sheets.demo.ts');

			if (path.endsWith('.svg')) return DEMO_FIGURE;
			if (path.endsWith('.pdf')) return demoDocument();

			throw new Error('no images in the preview');
		},
		rename: (from, to) =>
			answer(() => {
				const [old, next] = [inside(from), inside(to)];

				for (const [key, value] of [...files])
					if (key === old || key.startsWith(`${old}/`)) {
						files.delete(key);
						files.set(next + key.slice(old.length), value);
					}
			}),
		reveal: (path) => {
			// where the checks read what was shown
			const preview = globalThis as { __vektoraRevealed?: string[] };

			(preview.__vektoraRevealed ??= []).push(path);

			return Promise.resolve();
		},
		root: (dir) =>
			Promise.resolve(`${dir}/`.startsWith(`${ROOT}/`) ? ROOT : dir),
		search: (_root, query) =>
			Promise.resolve({
				after: null,
				hits: [...files].flatMap(([path, held]) =>
					held
						.split('\n')
						.map((line, index) => ({
							line: index + 1,
							path,
							text: line.trim(),
						}))
						.filter(({ text: line }) =>
							line.toLowerCase().includes(query.toLowerCase()),
						),
				),
			}),
		trash: (path) =>
			answer(() => {
				const old = inside(path);

				for (const key of [...files.keys()])
					if (key === old || key.startsWith(`${old}/`))
						files.delete(key);
			}),
		walk: (root) =>
			answer(() => {
				const folder = inside(root);
				const from = folder === '' ? '' : `${folder}/`;

				return [...files.keys()]
					.filter((key) => key.startsWith(from) && !key.endsWith('/'))
					.map((key) => key.slice(from.length));
			}),
		write: (path, next, stamp) =>
			answer(() => {
				// as the core does: a file that is not there yet is made
				const before = files.has(inside(path)) ? text(path) : '';

				// and what changed since it was read is not written over
				if (stamp && stamp !== stampOf(before))
					throw new AppError(
						'files.changed_outside',
						`${path} changed on disk since it was read`,
						{ path: path.slice(path.lastIndexOf('/') + 1) },
					);

				keepDemoVersion(path, before, 'found');
				files.set(inside(path), next);
				keepDemoVersion(path, next, 'saved');
				tellDemoChange();

				return stampOf(next);
			}),
	};
};
