import { expect, test } from 'vitest';
import { type AgentStatus } from '../agents.model.ts';
import { agentGroups, firstLine, type OpenAgent } from './open-agents.model.ts';

const of = (id: string, status: AgentStatus) => ({ id, status }) as OpenAgent;

test('who needs the person goes first, and each group keeps its order', () => {
	const groups = agentGroups([
		of('a', 'idle'),
		of('b', 'working'),
		of('c', 'waiting'),
		of('d', 'starting'),
		of('e', 'error'),
	]);

	expect(
		groups.map(({ agents, id }) => [id, agents.map((one) => one.id)]),
	).toEqual([
		['waiting', ['c', 'e']],
		['working', ['b', 'd']],
		['ready', ['a']],
	]);
	expect(agentGroups([])).toEqual([]);
});

test('what it answered is told by its first line', () => {
	expect(firstLine('\n---\n## **Done**: `a.ts`\n\nmore')).toBe('Done: a.ts');
	expect(firstLine()).toBe('');
});
