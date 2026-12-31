import { describe, expect, test } from 'vitest';
import { detailBlocks, splitQuestion } from './question-text.model.ts';

const FINDINGS = [
	"PR #12 — 2 hallazgo(s) activo(s): ¿qué hago con cada uno? Una línea, por id: publicar · fp · deuda; 'resto <acción>' para los demás.",
	'',
	'🚦 Quality Gate: ❌ FAILED',
	'🟠 F-001 · Major — a.service.ts:165-178',
	'🔵 F-002 · Info — b.docs.ts:31',
	'',
	'📄 Detalle: reviews/PR-12/review.html',
].join('\n');

describe('what Claude asks', () => {
	// tests
	test('a long first line is cut after its question, and the rest is its detail', () => {
		const { detail, question } = splitQuestion(FINDINGS);

		expect(question).toBe(
			'PR #12 — 2 hallazgo(s) activo(s): ¿qué hago con cada uno?',
		);
		expect(detail).toMatch(/^Una línea, por id/u);
		expect(detail).toMatch(/review\.html$/u);
	});

	test('one with nothing more has no detail', () => {
		expect(splitQuestion('Which one? The first')).toStrictEqual({
			detail: '',
			question: 'Which one? The first',
		});
	});

	test('asked at the end, that is the question', () => {
		expect(
			splitQuestion('There are two ways.\n- a\n- b\n\nWhich one?'),
		).toStrictEqual({
			detail: 'There are two ways.\n- a\n- b',
			question: 'Which one?',
		});
	});

	test('its lines stay lines, with their marks apart', () => {
		const blocks = detailBlocks(splitQuestion(FINDINGS).detail);

		expect(blocks).toHaveLength(3);
		expect(blocks[1]).toStrictEqual({
			kind: 'lines',
			lines: [
				{ mark: '🚦', text: 'Quality Gate: ❌ FAILED' },
				{ mark: '🟠', text: 'F-001 · Major — a.service.ts:165-178' },
				{ mark: '🔵', text: 'F-002 · Info — b.docs.ts:31' },
			],
		});
	});

	test('a list, a table and code are read as a page, code with its blank lines', () => {
		expect(
			detailBlocks('One\nTwo\n\n- a\n- b\n\n```\nx\n\ny\n```'),
		).toStrictEqual([
			{
				kind: 'lines',
				lines: [
					{ mark: '', text: 'One' },
					{ mark: '', text: 'Two' },
				],
			},
			{ kind: 'page', text: '- a\n- b\n\n```\nx\n\ny\n```' },
		]);
	});
});
