import { type ReactNode } from 'react';
import { type AppTexts } from '../../../i18n/en.ts';
import {
	type AgentOpening,
	type Flow,
	type Harness,
	type HarnessCommand,
} from '../../../ipc/ipc.model.ts';
import { commandsFor } from '../../agents/agents.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

/** What agents are started from. */
export interface AgentSources {
	/** The AI tool agents start with; none when none is installed. */
	providerId?: string;
	flows: readonly Flow[];
	/** The harnesses, in the order of the person. */
	harnesses: readonly Harness[];
	/** The harnesses with an agent open. */
	open: ReadonlySet<string>;
	pinned: readonly string[];
	/** The flows that are under way. */
	running: ReadonlySet<string>;
	/** What opening one does when nothing else is said. */
	opening: AgentOpening;
	texts: AppTexts;
	draw?: (harness: Harness) => ReactNode;
}

export interface AgentHandlers {
	openFlow: (flow: Flow) => void;
	/** Opens a harness the other way: with only a terminal, or with Claude. */
	openAs: (harness: Harness, opening: AgentOpening) => void;
	startAgent: (harness: Harness, command?: HarnessCommand) => void;
}

/**
 * What puts agents to work: each harness, each of its commands, and the flows. A
 * harness with an agent open says that it starts another one.
 *
 * @param sources - the harnesses and the flows
 * @param handlers - what starts them
 *
 * @returns the harnesses with their commands after each, then the flows
 */
export const agentItems = (
	{
		providerId,
		draw,
		flows,
		harnesses,
		open,
		opening,
		pinned,
		running,
		texts,
	}: AgentSources,
	handlers: AgentHandlers,
): SearchItem[] => {
	const { agents, quick, search } = texts;
	const other = opening === 'claude' ? 'terminal' : 'claude';
	const canOpen = providerId !== undefined || opening === 'terminal';

	return [
		// agents need Claude, unless they open with only a terminal
		...(canOpen
			? harnesses.flatMap((harness): SearchItem[] => [
					{
						id: `agent:${harness.id}`,
						action: search.actions.start,
						detail: harness.description || undefined,
						icon: 'bot',
						keywords: [harness.path],
						kind: 'harness',
						leading: draw?.(harness),
						name: harness.name,
						scope: 'agents',
						label: open.has(harness.id)
							? search.startAnother(harness.name)
							: quick.startAgent(harness.name),
						state: pinned.includes(harness.id)
							? { label: search.states.pinned, tone: 'neutral' }
							: undefined,
						run: () => handlers.startAgent(harness),
						...((other === 'terminal' || providerId) && {
							alternative: {
								label:
									other === 'terminal'
										? agents.onlyTerminal
										: agents.startClaude,
								run: () => handlers.openAs(harness, other),
							},
						}),
					},
					...commandsFor(harness, providerId).map(
						(command): SearchItem => ({
							id: `agent:${harness.id}:${command.name}`,
							action: search.actions.start,
							color: 'purple',
							icon: 'play',
							kind: 'harness-command',
							label: `/${command.name}`,
							name: command.name,
							scope: 'agents',
							detail: [harness.name, command.description]
								.filter(Boolean)
								.join(' · '),
							run: () => handlers.startAgent(harness, command),
						}),
					),
				])
			: []),
		...flows.map((flow): SearchItem => ({
			id: `flow:${flow.id}`,
			action: search.actions.open,
			color: 'blue',
			detail: flow.folder || undefined,
			icon: 'workflow',
			kind: 'flow',
			label: flow.name,
			scope: 'agents',
			state: running.has(flow.id)
				? {
						isLive: true,
						label: search.states.running,
						tone: 'info',
					}
				: undefined,
			run: () => handlers.openFlow(flow),
		})),
	];
};
