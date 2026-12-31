import { describe, expect, test } from 'vitest';
import {
	draftsOf,
	placeOfDraft,
	quoteFromRows,
	quotesIn,
	unwrapped,
} from './drafts.model.ts';

const ANSWER = [
	'Here are both:',
	'',
	'> **Asunto:** Window of Thursday',
	'>',
	'> Hi Ana,',
	'>',
	'> - the [plan](https://example.com/plan) is ready',
	'> - thanks',
	'',
	'And in Teams:',
	'',
	'> Tomorrow at nine?',
	'',
	'```sh',
	'> not a quote',
	'npm run check',
	'```',
	'',
	'| Name | Age |',
	'|------|----:|',
	'| Ana  | 30  |',
	'',
	'Tell me, a | b.',
].join('\n');

describe('draftsOf', () => {
	const drafts = draftsOf(ANSWER, 'k');

	test('finds each thing to copy, with its name', () => {
		expect(drafts.map(({ id, kind, title }) => [id, kind, title])).toEqual([
			['k-0', 'quote', 'Window of Thursday'],
			['k-1', 'quote', 'Tomorrow at nine?'],
			['k-2', 'code', 'sh'],
			['k-3', 'table', 'Name'],
		]);
	});

	test('has them as they were written, without the marks of the quote', () => {
		expect(drafts[0]!.markdown).toBe(
			'**Asunto:** Window of Thursday\n\nHi Ana,\n\n- the [plan](https://example.com/plan) is ready\n- thanks',
		);
		expect(drafts[2]!.markdown).toBe('> not a quote\nnpm run check');
	});

	test('a code in a list loses the margin of the list, not its own', () => {
		expect(
			draftsOf('- so:\n  ```js\n  if (a)\n    b();\n  ```', 'k')[0]!
				.markdown,
		).toBe('if (a)\n  b();');
	});

	test('an answer with nothing to copy has none', () => {
		expect(draftsOf('Done: 3 > 2, `a | b`.', 'k')).toEqual([]);
		expect(draftsOf('>\n>', 'k')).toEqual([]);
	});
});

describe('placeOfDraft', () => {
	const [mail, message, code, table] = draftsOf(ANSWER, 'k');
	const screen = [
		'● Here are both:',
		'',
		'  ▎ Asunto: Window of',
		'  ▎ Thursday',
		'  ▎',
		'  ▎ Hi Ana,',
		'  ▎',
		'  ▎ - the plan is ready',
		'  ▎ - thanks',
		'',
		'  And in Teams:',
		'',
		'  ▎ Tomorrow at nine?',
		'',
		'  > not a quote',
		'  npm run check',
		'',
		'  ┌──────┬─────┐',
		'  │ Name │ Age │',
		'  │ Ana  │ 30  │',
		'  └──────┴─────┘',
	];

	test('finds each one, however it is wrapped', () => {
		expect(placeOfDraft(screen, mail!)).toEqual({
			column: 23,
			first: 2,
			last: 8,
		});
		expect(placeOfDraft(screen, message!)).toMatchObject({
			first: 12,
			last: 12,
		});
		expect(placeOfDraft(screen, code!)).toMatchObject({
			first: 14,
			last: 15,
		});
		expect(placeOfDraft(screen, table!)).toMatchObject({
			first: 17,
			last: 20,
		});
	});

	test('what goes past the edge is found by what is seen', () => {
		expect(placeOfDraft(screen.slice(7), mail!)).toMatchObject({
			first: 0,
			last: 1,
		});
	});

	test('the same words outside a quote are not the quote', () => {
		expect(placeOfDraft(['  Tomorrow at nine?'], message!)).toBeUndefined();
		expect(
			placeOfDraft(['top', '  ▎ Hi Ana,', 'other words'], mail!),
		).toBeUndefined();
	});
});

/** A plan as Claude writes it, with its lines broken to fit, and as a terminal draws it. */
const PLAN = [
	'**Texto del PR** (título: el del primer commit):',
	'',
	'> **Qué cambia:** en «Horas reales», Inicio anestesia y Fin anestesia van en azul.',
	'> Lo pidió la PO. Solo cambia la web.',
	'>',
	'> **Pruebas:** `iris:test`, `web:test` y [la guía](https://example.com/guia).',
	'',
	'## Mensaje',
	'',
	'> Cony, ¡qué buena noticia! 🙌 Y no es ningún atado.',
	'>',
	'> Voy a dejar en azul esos cuatro tiempos. Elegí azul porque el verde ya lo usamos para las',
	'> confirmadas y las adelantadas.',
].join('\n');
const DRAWN = [
	'  Texto del PR (título: el del primer commit):',
	'',
	'  ▎ Qué cambia: en «Horas reales», Inicio anestesia y',
	'  ▎ Fin anestesia van en azul.',
	'  ▎ Lo pidió la PO. Solo cambia la web.',
	'  ▎',
	'  ▎ Pruebas: iris:test, web:test y la guía',
	'  ▎ (https://example.com/guia).',
	'',
	'  Mensaje',
	'',
	'  ▎ Cony, ¡qué buena noticia! 🙌 Y no es ningún atado.',
	'  ▎',
	'  ▎ Voy a dejar en azul esos cuatro tiempos. Elegí',
	'  ▎ azul porque el verde ya lo usamos para las',
	'  ▎ confirmadas y las adelantadas.',
	'  ⎿  Allowed by PermissionRequest hook',
];

describe('the quotes of a plan', () => {
	const [pull, message] = draftsOf(PLAN, 'p');

	test('are found though a link is drawn with its address', () => {
		expect(placeOfDraft(DRAWN, pull!)).toMatchObject({
			first: 2,
			last: 7,
		});
		expect(placeOfDraft(DRAWN, message!)).toMatchObject({
			first: 11,
			last: 15,
		});
	});

	test('lose the breaks that were only to fit, and keep the others', () => {
		expect(message!.markdown).toBe(
			'Cony, ¡qué buena noticia! 🙌 Y no es ningún atado.\n\nVoy a dejar en azul esos cuatro tiempos. Elegí azul porque el verde ya lo usamos para las confirmadas y las adelantadas.',
		);
		expect(pull!.markdown).toContain('van en azul.\nLo pidió la PO.');
	});

	test('are read from the screen when nobody told them', () => {
		expect(quotesIn(DRAWN)).toStrictEqual([
			{ first: 2, last: 7 },
			{ first: 11, last: 15 },
		]);

		const seen = quoteFromRows(
			[
				'  ▎ **Voy a dejar en**',
				'  ▎ **azul** esos cuatro',
				'  ▎ tiempos.',
				'  ▎',
				'  ▎ - uno',
				'  ▎ - dos',
			],
			24,
		);

		expect(seen.markdown).toBe(
			'**Voy a dejar en azul** esos cuatro tiempos.\n\n- uno\n- dos',
		);
	});
});

test('a quote that goes on in a line with no mark is copied whole', () => {
	expect(
		draftsOf('> Hi Ana,\nit is ready\n\nTell me.', 'k')[0]!.markdown,
	).toBe('Hi Ana,\nit is ready');
	// what begins something of its own is not of it
	expect(draftsOf('> Hi Ana,\n- one', 'k')[0]!.markdown).toBe('Hi Ana,');
	expect(draftsOf('> - one\n> ```\nafter', 'k')[0]!.markdown).toBe(
		'- one\n```',
	);
});

test('a table of the terminal is not a quote', () => {
	expect(quotesIn(['│ Name │ Age │', '│ a quote'])).toStrictEqual([
		{ first: 1, last: 1 },
	]);
});

test('code, lists and short lines are left as they were', () => {
	const long = 'x '.repeat(40).trim();

	expect(unwrapped(['```', long, 'b', '```'])).toStrictEqual([
		'```',
		long,
		'b',
		'```',
	]);
	expect(unwrapped([long, '- b'])).toStrictEqual([long, '- b']);
	expect(unwrapped(['Ana', 'and Eva'])).toStrictEqual(['Ana', 'and Eva']);
	expect(unwrapped([`${long}  `, 'b'])).toHaveLength(2);
	expect(unwrapped([long, 'b'])).toStrictEqual([`${long} b`]);
});

test('a quote of one short word has its place', () => {
	const [draft] = draftsOf('> Ok', 'k');

	expect(placeOfDraft(['', '  ▎ Ok', ''], draft!)).toMatchObject({
		first: 1,
		last: 1,
	});
});
