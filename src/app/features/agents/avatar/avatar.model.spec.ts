import { describe, expect, test } from 'vitest';
import {
	figureFor,
	gestureAtWork,
	gestureFor,
	isFigure,
	lookOf,
	roleFor,
} from './avatar.model.ts';

describe('avatar model', () => {
	test('one that leads others wears the crown, unless its bot was chosen', () => {
		expect(lookOf('', 'Tester', true)).toBe('orchestrator');
		expect(lookOf('', 'Tester', false)).toBe('tester');
		expect(lookOf('data', 'Tester', true)).toBe('data');
	});

	test.each([
		['AI.Harness.PrReview', 'reviewer'],
		['Revisor', 'reviewer'],
		['code-reviewer', 'reviewer'],
		['security_audit', 'reviewer'],
		['Seguridad', 'security'],
		['Tester', 'tester'],
		['qa-local', 'tester'],
		['Explore', 'explorer'],
		['Plan', 'planner'],
		['Arquitecto', 'planner'],
		['AI.Harness.DevOps', 'devops'],
		['Datos', 'data'],
		['sql-pro', 'data'],
		['UX', 'designer'],
		['docs-writer', 'writer'],
		['Soporte', 'support'],
		['Product owner', 'manager'],
		['Analista de negocio', 'manager'],
		['Orquestador', 'orchestrator'],
		['Enfermería', 'clinical'],
		['Pabellón quirúrgico', 'clinical'],
		['Asistente médico', 'clinical'],
		['AI.Harness.FichaClinica', 'clinical'],
		['HL7 interop', 'integration'],
		['Mensajes FHIR del paciente', 'integration'],
		['Desarrollador', 'developer'],
		['Developer', 'developer'],
		['general-purpose', 'general'],
		['AI.Harness.IrisTechnical', 'general'],
		['', 'general'],
	])('the name %s tells the role %s', (name, role) => {
		expect(roleFor(name)).toBe(role);
	});

	test('a chosen role wins over the one its name tells', () => {
		expect(figureFor('data', 'Tester')).toBe('data');
		expect(figureFor('fox', 'Tester')).toBe('fox');
		expect(lookOf('fox', 'Tester', true)).toBe('fox');
		expect(figureFor('', 'Tester')).toBe('tester');
		expect(figureFor(undefined, 'Tester')).toBe('tester');
	});

	// what an older version of the app left written in the settings
	test.each(['surgeon:skin-4:hair-bun:glasses', 'qa', 3])(
		'the avatar %s, that no longer exists, gives way to its name',
		(chosen) => {
			expect(isFigure(chosen)).toBe(false);
			expect(figureFor(chosen, 'Tester')).toBe('tester');
		},
	);

	test.each([
		['Read', 'read'],
		['WebFetch', 'web'],
		['Glob', 'search'],
		['Grep', 'search'],
		['WebSearch', 'web'],
		['Edit', 'write'],
		['Write', 'write'],
		['NotebookEdit', 'code'],
		['Bash', 'run'],
		['PowerShell', 'run'],
		['Task', 'lead'],
		['Agent', 'lead'],
		[' bash ', 'run'],
		['mcp__server__tool', 'think'],
	] as const)('the gesture of the tool %s is %s', (tool, gesture) => {
		expect(gestureFor(tool)).toBe(gesture);
	});

	test.each([
		['Bash:test', 'test'],
		['PowerShell:git', 'git'],
		['Edit:code', 'code'],
		['Write:text', 'write'],
		// one of a later version of the core
		['Bash:other', 'run'],
	])('%s is told by what it is used for', (tool, gesture) => {
		expect(gestureFor(tool)).toBe(gesture);
	});

	test('with no tool it leads, thinks, or is not known', () => {
		const at = (isLeading: boolean, tells: boolean) =>
			gestureAtWork(undefined, { isLeading, tells });

		expect(at(true, true)).toBe('lead');
		expect(at(false, true)).toBe('think');
		expect(at(false, false)).toBeUndefined();
		expect(gestureAtWork('Read', { isLeading: true, tells: true })).toBe(
			'read',
		);
	});

	test('no tool, no gesture', () => {
		expect(gestureFor(undefined)).toBeUndefined();
		expect(gestureFor('')).toBeUndefined();
		expect(gestureFor('  ')).toBeUndefined();
	});
});
