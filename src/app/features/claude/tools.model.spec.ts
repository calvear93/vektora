import { describe, expect, test } from 'vitest';
import { type OwnTool } from '../../ipc/ipc.model.ts';
import { canSendFiles, inputOf } from './tools.model.ts';

const tool = (
	input: OwnTool['declared']['input'],
	permissions: Partial<OwnTool['declared']['permissions']> = {},
): OwnTool => ({
	code: '',
	error: '',
	file: 'one.js',
	hash: '',
	path: '',
	tokens: 0,
	trust: 'approved',
	declared: {
		description: '',
		input,
		name: 'one',
		permissions: { files: false, hosts: [], secrets: [], ...permissions },
	},
});

describe('a tool of the person', () => {
	test('could send files when it reads them and asks a host', () => {
		expect(canSendFiles(tool({}, { files: true }))).toBe(false);
		expect(canSendFiles(tool({}, { hosts: ['a.example'] }))).toBe(false);
		expect(
			canSendFiles(tool({}, { files: true, hosts: ['a.example'] })),
		).toBe(true);
	});

	test('is given what was written as the types it takes', () => {
		const all = tool({
			count: { type: 'integer' },
			ids: { type: 'array' },
			isAll: { type: 'boolean' },
			name: { type: 'string' },
			rest: { type: 'object' },
		});

		expect(
			inputOf(all, {
				count: ' 3 ',
				ids: '[1, 2]',
				isAll: 'true',
				name: '7',
				rest: '',
			}),
		).toEqual({ count: 3, ids: [1, 2], isAll: true, name: '7' });
		expect(() => inputOf(all, { count: '1.5' })).toThrow('count');
		expect(() => inputOf(all, { ids: '{}' })).toThrow('ids');
		expect(() => inputOf(all, { rest: '{' })).toThrow('rest');
	});
});
