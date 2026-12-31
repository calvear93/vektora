import { describe, expect, test } from 'vitest';
import { monogram, monogramsOf, placeName } from './monogram.model.ts';

const lettersOf = (names: string[], held?: Parameters<typeof monogramsOf>[1]) =>
	[
		...monogramsOf(
			names.map((name, index) => ({ id: String(index), name })),
			held,
		).values(),
	].map(({ letters }) => letters);

describe('monogram', () => {
	test.each([
		['vektora', 'Ve'],
		['frontend', 'Fe'],
		['github', 'Gh'],
		['PowerShell', 'Ps'],
		['git-bash', 'Gb'],
		['terminal', 'Te'],
		['ficha-clinica', 'Fc'],
		['Ficha de la clínica', 'Fc'],
		['myProject', 'Mp'],
		['HTTPServer', 'Hs'],
		['AI.Harness.Incidents', 'In'],
		['AI.Harness.PrReview', 'Pr'],
		['AI.Harness', 'Ah'],
		['ai-hub', 'Ah'],
		['api-v2', 'A2'],
		['Fase 23', 'F3'],
		['QA', 'QA'],
		['x', 'X'],
		['ñandú azul', 'Ña'],
		['🚀 deploy', 'De'],
		['--', ''],
		['', ''],
	])('%s is told by %s', (name, letters) => {
		expect(monogram(name)).toBe(letters);
	});
});

describe('the name of a folder', () => {
	test.each([
		['D:/repos/vektora', 'vektora'],
		[String.raw`D:\repos\vektora\src`, 'vektora src'],
		['/home/ana/api/docs', 'api docs'],
		['/src', '/src'],
		['~/projects/api', 'api'],
		['~/projects/docs', 'docs'],
		['D:/src', 'src'],
		['~', ''],
		['C:/Users/ana', ''],
		['/home/ana/', ''],
		['D:/', 'D:/'],
		[undefined, ''],
	])('%s is called %s', (path, name) => {
		expect(placeName(path)).toBe(name);
	});
});

describe('the letters of several things', () => {
	test('no two are alike', () => {
		expect(lettersOf(['terminal', 'tests', 'tesla', 'temporal'])).toEqual([
			'Te',
			'Ts',
			'Tl',
			'Tm',
		]);
	});

	test('the same name again is numbered', () => {
		expect(lettersOf(['vektora', 'vektora', 'api', 'vektora'])).toEqual([
			'Ve',
			'V2',
			'Ap',
			'V3',
		]);
	});

	test('what had letters keeps them when another goes, comes or moves', () => {
		const first = monogramsOf([
			{ id: 'a', name: 'vektora' },
			{ id: 'b', name: 'vektora' },
		]);
		const next = monogramsOf(
			[
				{ id: 'c', name: 'vektora' },
				{ id: 'b', name: 'vektora' },
			],
			first,
		);

		expect(next.get('b')?.letters).toBe('V2');
		expect(next.get('c')?.letters).toBe('V3');
	});

	test('a new name gives new letters', () => {
		const first = monogramsOf([{ id: 'a', name: 'vektora' }]);

		expect(
			monogramsOf([{ id: 'a', name: 'api' }], first).get('a')?.letters,
		).toBe('Ap');
	});

	test('nothing changed, nothing is made again', () => {
		const items = [
			{ id: 'a', name: 'api' },
			{ id: 'b', name: '' },
			{ id: 'c', name: '' },
		];
		const first = monogramsOf(items);

		expect(monogramsOf([...items].reverse(), first)).toBe(first);
	});

	test('more of the same than there are figures still get letters', () => {
		const many = lettersOf(Array.from({ length: 30 }, () => 'api'));

		expect(many.every((letters) => letters.length === 2)).toBe(true);
	});
});
