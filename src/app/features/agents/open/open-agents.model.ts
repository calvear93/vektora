import { type Harness } from '../../../ipc/ipc.model.ts';
import { type Pane } from '../../workspace/tabs.model.ts';
import { type AgentStatus } from '../agents.model.ts';

/** An agent that is open: started from its harness, or a Claude opened in a terminal. */
export interface OpenAgent {
	/** What its stores know it by: the agent, or its terminal. */
	id: string;
	pane: Pane;
	status: AgentStatus;
	harness?: Harness;
	/** Since when it is at that, in milliseconds; when it was told. */
	since?: number;
}

/** What the agents are listed by: what they need of the person. */
export type AgentGroupId = 'ready' | 'waiting' | 'working';

const GROUPS: readonly AgentGroupId[] = ['waiting', 'working', 'ready'];

const GROUP_OF: Readonly<Record<AgentStatus, AgentGroupId>> = {
	ended: 'ready',
	error: 'waiting',
	idle: 'ready',
	running: 'working',
	starting: 'working',
	waiting: 'waiting',
	working: 'working',
};

/**
 * The agents by what they need of the person: first the ones that wait for them, then the
 * ones at work, then the ones that are done. Each keeps the order of the tabs.
 *
 * @param agents - the agents
 *
 * @returns the groups, none empty
 */
export const agentGroups = (agents: readonly OpenAgent[]) =>
	GROUPS.map((id) => ({
		id,
		agents: agents.filter(({ status }) => GROUP_OF[status] === id),
	})).filter((group) => group.agents.length > 0);

/**
 * The first thing an agent said in its answer, in a line and without its marks.
 *
 * @param said - the answer
 *
 * @returns the line
 */
export const firstLine = (said = '') =>
	(said.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '')
		.replaceAll(/\*\*|`/gu, '')
		.replace(/^\s*(?:#+|[*\->])\s+/u, '')
		.trim();
