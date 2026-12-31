/* eslint-disable testing-library/no-node-access -- what is checked is the SVG the diagram is made of */
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { DbmlDiagram } from './DbmlDiagram.tsx';

const DBML = `
Table users {
  id int [pk]
  email varchar(255) [not null]
}

Table orders {
  id int [pk]
  user_id int [ref: > users.id]
}

Table tags {
  id int [pk]
}
`;

const labels = {
	invalid: (reason: string) => `Invalid: ${reason}`,
	diagram: 'Diagram',
	empty: 'No tables',
	tools: {
		copied: 'Copied',
		copyName: 'Copy its name',
		copyPng: 'Copy as an image',
		copySvg: 'Copy as SVG',
		default: 'Default',
		export: 'Take it out',
		find: 'Find',
		findCount: (at: number, all: number) => `${at} of ${all}`,
		findNext: 'Next match',
		findPrevious: 'Previous match',
		flags: {
			AI: 'counts up',
			FK: 'points at another',
			IX: 'indexed',
			NN: 'never empty',
			PK: 'key',
			U: 'unique',
		},
		focus: 'Focus',
		fold: (name: string) => `Fold ${name}`,
		foldAll: 'Fold all',
		goToText: 'Go to its text',
		inactive: 'inactive',
		minimap: 'map',
		savePng: 'save png',
		saveSvg: 'save svg',
		saved: 'saved',
		kinds: {
			enum: 'enum',
			function: 'function',
			note: 'note',
			procedure: 'procedure',
			sequence: 'sequence',
			trigger: 'trigger',
			type: 'type',
			view: 'view',
		},
		noPicture: 'Not copied',
		onDelete: 'on delete',
		onUpdate: 'on update',
		reorder: 'Reorder',
		sql: { mssql: 'SQL Server', mysql: 'MySQL', postgres: 'PostgreSQL' },
		unfocus: 'Unfocus',
		unfold: (name: string) => `Unfold ${name}`,
		unfoldAll: 'Unfold all',
	},
};

// the parser is brought on demand, and a first import of it takes its time
const patiently = { timeout: 15_000 };

const show = async (
	text: string,
	more: Partial<Parameters<typeof DbmlDiagram>[0]> = {},
) => {
	const view = render(<DbmlDiagram labels={labels} text={text} {...more} />);
	const svg = screen.getByRole('img', { name: 'Diagram' });

	if (text.includes('Table'))
		await within(svg).findByText('users', undefined, patiently);

	return {
		...view,
		svg,
		layer: () => svg.querySelector(':scope > g'),
		table: (id: string) => svg.querySelector(`[data-table="${id}"]`),
		edit: (next: string) =>
			view.rerender(<DbmlDiagram labels={labels} text={next} />),
	};
};

afterEach(cleanup);

describe('DbmlDiagram', () => {
	test('draws the tables of the text, with their columns and types', async () => {
		const { svg, table } = await show(DBML);

		expect(svg.querySelectorAll('[data-table]')).toHaveLength(3);

		const users = table('users');

		expect(users).toHaveTextContent('users');
		expect(users?.querySelector('[data-column="email"]')).toHaveTextContent(
			'emailvarchar(255)NN',
		);
		expect(
			table('orders')?.querySelector('[data-column="user_id"]'),
		).toHaveTextContent('user_idint');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	test('draws each relation with what it is at both ends', async () => {
		const { svg } = await show(DBML);
		const curves = svg.querySelectorAll('path[class*="curve"]');
		const feet = [...svg.querySelectorAll('[data-foot] > path')].map(
			(foot) => foot.getAttribute('d') ?? '',
		);

		expect(curves).toHaveLength(1);
		// a bar at the one, a foot of two strokes at the many
		expect(feet.map((d) => d.split('M').length - 1)).toStrictEqual([1, 2]);
	});

	test('marks the relations of the table under the pointer', async () => {
		const { svg, table } = await show(
			`${DBML}\nTable notes {\n  id int [pk]\n  tag_id int [ref: > tags.id]\n}`,
		);
		const states = () =>
			[...svg.querySelectorAll('g:has(> path[class*="curve"])')].map(
				(group) => group.getAttribute('data-state'),
			);
		const users = table('users');

		if (users === null) throw new Error('no table');

		expect(states()).toStrictEqual([null, null]);

		fireEvent.pointerEnter(users);

		expect(users).toHaveAttribute('data-active', 'true');
		expect(states().toSorted()).toStrictEqual(['active', 'dim']);

		fireEvent.pointerLeave(users);

		expect(states()).toStrictEqual([null, null]);
	});

	test('keeps the last diagram while the text cannot be read, and says why', async () => {
		const { edit, svg, table } = await show(DBML);

		edit(`${DBML}\nTable broken {\n  id\n`);

		const alert = await screen.findByRole('alert', undefined, patiently);

		expect(alert).toHaveTextContent(/^Invalid: \d+:\d+ \S/u);
		expect(svg.querySelectorAll('[data-table]')).toHaveLength(3);
		expect(table('users')).toHaveTextContent('email');

		edit(`${DBML}\nTable fixed {\n  id int\n}`);

		await within(svg).findByText('fixed', undefined, patiently);

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	test('says so when the text has no table', async () => {
		await show('');

		await expect(
			screen.findByText('No tables', undefined, patiently),
		).resolves.toBeInTheDocument();
	});

	test('zooms with its buttons and its keys, and shows everything again', async () => {
		const { layer, svg } = await show(DBML);
		const pane = svg.parentElement;

		if (pane === null) throw new Error('no pane');

		const fitted = layer()?.getAttribute('transform');

		expect(fitted).toContain('scale(1)');

		fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));

		expect(layer()?.getAttribute('transform')).toContain('scale(1.2)');

		fireEvent.keyDown(pane, { key: '-' });
		fireEvent.keyDown(pane, { key: '-' });

		await waitFor(() =>
			expect(layer()?.getAttribute('transform')).toMatch(
				/scale\(0\.83\d*\)/u,
			),
		);

		fireEvent.keyDown(pane, { key: '0' });

		expect(layer()?.getAttribute('transform')).toBe(fitted);

		fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
		fireEvent.click(screen.getByRole('button', { name: 'Show all of it' }));

		expect(layer()?.getAttribute('transform')).toBe(fitted);
	});

	test('moves with the pointer that drags it', async () => {
		const { layer, svg } = await show(DBML);

		fireEvent.pointerDown(svg, { button: 0, clientX: 10, clientY: 10 });
		fireEvent.pointerMove(svg, { clientX: 40, clientY: 25 });
		fireEvent.pointerUp(svg);
		// the pointer is up: it no longer drags
		fireEvent.pointerMove(svg, { clientX: 400, clientY: 400 });

		expect(layer()?.getAttribute('transform')).toBe(
			'translate(30 15) scale(1)',
		);
	});

	test('a table goes where it is dragged, and that is told', async () => {
		const kept: unknown[] = [];
		const { table } = await show(DBML, {
			onLayout: (layout) => kept.push(layout),
		});
		const users = table('users');

		if (users === null) throw new Error('no table');

		const before = users.getAttribute('transform');

		fireEvent.pointerDown(users, { button: 0, clientX: 10, clientY: 10 });
		fireEvent.pointerMove(users, { clientX: 60, clientY: 40 });
		fireEvent.pointerUp(users);

		expect(table('users')?.getAttribute('transform')).not.toBe(before);
		expect(kept).toStrictEqual([
			{ folded: [], tables: { users: { x: 82, y: 62 } } },
		]);
	});

	test('a table folds to its head, and its relations go to it', async () => {
		const { svg, table } = await show(DBML);

		fireEvent.click(screen.getByRole('button', { name: 'Fold users' }));

		expect(table('users')?.querySelector('[data-column]')).toBeNull();
		expect(svg.querySelectorAll('path[class*="curve"]')).toHaveLength(1);

		fireEvent.click(screen.getByRole('button', { name: 'Unfold users' }));

		expect(table('users')?.querySelectorAll('[data-column]')).toHaveLength(
			2,
		);
	});

	test('a double press on a column shows the line it is written on', async () => {
		const lines: number[] = [];
		const { table } = await show(DBML, {
			onShow: (line) => lines.push(line),
		});
		const email = table('users')?.querySelector('[data-column="email"]');

		if (!email) throw new Error('no column');

		fireEvent.doubleClick(email);
		fireEvent.doubleClick(table('orders')!.querySelector('text')!);

		expect(lines).toStrictEqual([4, 7]);
	});

	test('what is looked for is marked, and what the pointer is on is said whole', async () => {
		const { table } = await show(
			`${DBML}\nEnum kind {\n  a\n}\nTable notes {\n  kind kind [note: 'what it is', default: 'a']\n}`,
		);

		fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), {
			target: { value: 'user_' },
		});

		expect(screen.getByText('1 of 1')).toBeInTheDocument();
		expect(
			table('orders')?.querySelector('[data-column="user_id"]'),
		).toHaveAttribute('data-found');

		const kind = table('notes')?.querySelector('[data-column="kind"]');

		if (!kind) throw new Error('no column');

		fireEvent.pointerEnter(kind);

		expect(screen.getByText('what it is')).toBeInTheDocument();
		expect(screen.getByText("'a'")).toBeInTheDocument();
		// its enum is a box of its own
		expect(table('enum:kind')).toHaveTextContent('kind');
	});
});

describe('the designer', () => {
	const Designed = ({ onText }: { onText: (text: string) => void }) => {
		const [text, setText] = useState(DBML);

		return (
			<DbmlDiagram
				design={{
					ask: () => Promise.resolve(null),
					isExtended: false,
					name: 'schema',
					onPlain: vi.fn(),
					onVdbml: vi.fn(),
					texts: APP_TEXTS_EN.viewers.dbml.design,
					onText: (next) => {
						onText(next);
						setText(next);
					},
				}}
				labels={labels}
				text={text}
			/>
		);
	};
	const open = async () => {
		const onText = vi.fn();

		render(<Designed onText={onText} />);
		await within(screen.getByRole('img', { name: 'Diagram' })).findByText(
			'users',
			undefined,
			patiently,
		);

		return onText;
	};

	test('what is put with its bar is written, and undone', async () => {
		const onText = await open();

		fireEvent.click(screen.getByRole('button', { name: 'Add: Table' }));
		await waitFor(() => expect(onText).toHaveBeenCalledTimes(1), patiently);
		expect(onText.mock.lastCall?.[0]).toMatch(
			/^\nTable users \{[\s\S]*\nTable \w+ \{/u,
		);

		fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await waitFor(
			() => expect(onText.mock.lastCall?.[0]).toBe(DBML),
			patiently,
		);
	});

	test('a SQL that is brought is one step, and says what it did', async () => {
		const onText = await open();

		fireEvent.change(
			screen.getByLabelText('Bring from SQL…', { selector: 'input' }),
			{
				target: {
					files: [
						new File(
							[
								'CREATE TABLE fresh (id int REFERENCES users (id));',
							],
							'a.sql',
						),
					],
				},
			},
		);
		await waitFor(() => expect(onText).toHaveBeenCalled(), patiently);
		expect(onText.mock.lastCall?.[0]).toBe(
			`${DBML.trimEnd()}\n\nTable fresh {\n  id int\n}\n\nRef: fresh.id > users.id\n`,
		);
	});
});
