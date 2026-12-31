import { describe, expect, test } from 'vitest';
import { isBoxBroken, isTypedOver, typedNow } from './broken-box.model.ts';

const rule = (length: number) => '─'.repeat(length);

describe(isBoxBroken, () => {
	test('what is written over the line, with its own row empty, is broken', () => {
		expect(
			isBoxBroken([
				'  ⎿  Plan file referenced',
				'',
				`──que─cosas─quedan─pendientes${rule(51)}`,
				'❯',
				rule(40),
				'  ⏵⏵ auto mode on',
			]),
		).toBe(true);
	});

	test('two rows, with the prompt under the second one, are broken', () => {
		expect(
			isBoxBroken([
				'✻ Crunched for 13s · done martes 5:43 p.m.',
				'',
				`──la PO me dice─"se─podría─sacar─el─ultimo─campo?${rule(40)}`,
				'      "patientSource": "mpi", me comentan que choca"',
				rule(89),
				'  ⏵⏵ auto mode on (shift+tab to cycle)',
			]),
		).toBe(true);
	});

	test.each([
		'⏸ plan mode on (shift+tab to cycle)',
		'⏵⏵ auto mode on (shift+tab to cycle)',
		'? for shortcuts',
	])(
		'what goes under the box in the row of its prompt is broken: %s',
		(foot) => {
			expect(
				isBoxBroken([
					'  me gusta la idea, sigue',
					`${rule(50)} fix-pr-95771-findings ─`,
					`❯ ${foot}`,
					rule(74),
					'',
				]),
			).toBe(true);
		},
	);

	test('a line cut in two rows is broken, over the box or under it', () => {
		expect(isBoxBroken([rule(60), rule(27), '❯ hola', rule(87)])).toBe(
			true,
		);
		expect(isBoxBroken([rule(60), '❯ hola', rule(60), rule(27)])).toBe(
			true,
		);
	});

	test.each([
		['a whole one', [rule(60), '❯ hola', rule(60), '  auto mode on']],
		['an empty one', [rule(60), '❯', rule(60)]],
		['one of several rows', [rule(60), '❯ uno', '  dos', rule(60)]],
		[
			'one whose line has a name',
			[`${rule(40)} fase 28 ${rule(11)}`, '❯', rule(60)],
		],
		[
			'one with a name at its start',
			[`── fase 28 ${rule(40)}`, '❯ uno', '  dos', rule(60)],
		],
		[
			'a line of an answer, over a whole one',
			[`──nota──${rule(20)}`, '● Texto', rule(60), '❯ hola', rule(60)],
		],
		[
			'one with a name and its foot in its place',
			[
				`${rule(50)} fix-pr-95771-findings ─`,
				'❯',
				rule(74),
				'  ⏸ plan mode on (shift+tab to cycle)',
			],
		],
		[
			'one where someone wrote what the foot says',
			[
				rule(60),
				'❯ ⏸ plan mode on',
				rule(60),
				'  ⏸ plan mode on (shift+tab to cycle)',
			],
		],
		[
			'one where someone wrote about a mode',
			[rule(60), '❯ plan mode on no aparece', rule(60)],
		],
		['none', ['PS D:\\> git log', rule(60), rule(20)]],
		['a prompt sent before', ['❯ hola', '', '● Listo', rule(20)]],
		['no rows', []],
	])('%s is not broken', (_, rows) => {
		expect(isBoxBroken(rows)).toBe(false);
	});
});

describe(isTypedOver, () => {
	const typed =
		'las animaciones del icono del avatar sigue con pocos frames';
	const screen = (over: string, written = '') => [
		'※ recap: Vektora fase 36 está terminada',
		'  estilo plano. (turn off recaps in /config)',
		over,
		rule(80),
		`❯${written}`,
		rule(80),
	];

	test('what was typed is over the box, and the box is empty', () => {
		expect(isTypedOver(screen(`  ${typed}`), typed)).toBe(true);
		// of one that takes two rows, the last one is there
		expect(isTypedOver(screen('  con pocos frames'), typed)).toBe(true);
	});

	test.each([
		['nothing was typed', screen(`  ${typed}`), ''],
		['it is in the box', screen(`  ${typed}`, ` ${typed}`), typed],
		['what is there is of an answer', screen('  Something else'), typed],
		['there is room over the box', screen(''), typed],
		['it is too short to be told apart', screen('  a'), 'a'],
	])('%s: it is whole', (_, rows, text) => {
		expect(isTypedOver(rows, text)).toBe(false);
	});
});

describe(typedNow, () => {
	test('follows what is typed, pasted and taken away', () => {
		expect(typedNow('ab', 'c')).toBe('abc');
		expect(typedNow('ab', '\u007F')).toBe('a');
		expect(typedNow('a', '\u001B[200~ b\u001B[201~')).toBe('a b');
	});

	test('knows nothing of it once it is sent, or changed in another way', () => {
		expect(typedNow('ab', '\r')).toBe('');
		expect(typedNow('ab', '\u001B[D')).toBe('');
	});
});
