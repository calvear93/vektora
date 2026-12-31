import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type AgentUsage, type UsageLimit } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { activeProviderAtom } from '../agents/agents.store.ts';
import { accountsAtom, currentAccountAtom } from '../claude/accounts/accounts.store.ts';
import {
	activePaneAtom,
	openPaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { reportedLimits, withReport } from './usage-report.model.ts';
import { mergeLimits } from './usage.model.ts';

/** The limits of the subscription, and when an agent last told them. */
interface KnownLimits {
	at: number;
	limits: UsageLimit[];
}

/**
 * How much of the subscription is used, kept for the next run: agents tell it with
 * each answer, and until the first one the last that was known is shown.
 */
export const usageAtom = atomWithStorage<KnownLimits>(
	'vektora.usage',
	{ at: 0, limits: [] },
	undefined,
	{ getOnInit: true },
);

const NOTHING: KnownLimits = { at: 0, limits: [] };

/** The same of the other accounts, by their id: the limits of each are its own. */
const otherUsagesAtom = atomWithStorage<Readonly<Record<string, KnownLimits>>>(
	'vektora.usage.accounts',
	{},
	undefined,
	{ getOnInit: true },
);

/** What is known of the usage of an account; the main one is the empty one. */
export const usageOfAtom = atom(
	(get) => {
		const main = get(usageAtom);
		const others = get(otherUsagesAtom);

		return (accountId: string) =>
			accountId ? (others[accountId] ?? NOTHING) : main;
	},
	(get, set, accountId: string, known: KnownLimits) => {
		if (accountId)
			set(otherUsagesAtom, {
				...get(otherUsagesAtom),
				[accountId]: known,
			});
		else set(usageAtom, known);
	},
);

/** The usage of the account of the pane at hand. */
export const currentUsageAtom = atom((get) =>
	get(usageOfAtom)(get(currentAccountAtom)),
);

/** Whether Claude is being asked for the usage, or could not say it the last time. */
export const usageAskAtom = atom<'asking' | 'idle' | 'silent'>('idle');

/** After this many answers with no limits in them, it is not asked by itself again. */
const SILENCES = 3;

const silences = new Map<string, number>();

/**
 * When Claude was last asked, in milliseconds, whatever came of it: after a time it
 * could not be asked (no network, a tool that was busy), the next one waits as long as
 * after one that went well.
 */
const triedAtom = atom<Readonly<Record<string, number>>>({});

/** When the account at hand was last asked. */
export const usageTriedAtom = atom(
	(get) => get(triedAtom)[get(currentAccountAtom)] ?? 0,
);

/** An answer that came, with no limits in it. */
class NoLimits extends Error {}

/** Whether two lists of limits say the same. */
const isSame = (one: readonly UsageLimit[], other: readonly UsageLimit[]) =>
	one.length === other.length &&
	one.every(
		(limit, index) =>
			JSON.stringify(limit) === JSON.stringify(other[index]),
	);

/** What an agent tells again and again is written, at most, this often. */
const TOLD_EVERY = 30_000;

/**
 * Has Claude say the usage as it is now. It is a command of its own: no model is asked. A
 * version, or an account, that says no limits is left alone after a few times; a time it
 * could not be asked at all (no network) is tried again, as often as the settings say.
 */
export const refreshUsageAtom = atom(
	null,
	async (get, set, isAsked = false) => {
		if (get(usageAskAtom) === 'asking') return;
		if (!get(activeProviderAtom)) return;
		const account = get(currentAccountAtom);
		const silent = silences.get(account) ?? 0;

		if (!isAsked && silent >= SILENCES) return;

		set(usageAskAtom, 'asking');
		set(triedAtom, { ...get(triedAtom), [account]: Date.now() });

		try {
			const report = await ipc().claude.usage(
				account || undefined,
			);
			const now = Date.now();
			const limits = reportedLimits(report, now);

			if (limits.length === 0) throw new NoLimits();

			silences.delete(account);
			set(usageOfAtom, account, {
				at: now,
				limits: mergeLimits(
					[],
					withReport(
						get(usageOfAtom)(account).limits,
						limits,
						now,
					),
					now,
				),
			});
			set(usageAskAtom, 'idle');
		} catch (error) {
			if (error instanceof NoLimits) silences.set(account, silent + 1);

			set(usageAskAtom, 'silent');
		}
	},
);

/** What the session of each agent told of itself, by the id of the agent. */
export const sessionUsageAtom = atom<
	Record<string, Omit<AgentUsage, 'id' | 'limits'>>
>({});

/** Keeps what an agent told of the usage. */
export const agentUsageAtom = atom(
	null,
	(get, set, { id, limits, ...session }: AgentUsage) => {
		const told = get(sessionUsageAtom)[id];

		// its status line tells it at every tick, mostly the same: nothing is drawn again
		if (!told || JSON.stringify(told) !== JSON.stringify(session))
			set(sessionUsageAtom, {
				...get(sessionUsageAtom),
				[id]: session,
			});

		if (limits.length === 0) return;

		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ agent }) => agent?.id === id);

		// it may be of any account when it is not of this window: the one that has it keeps it
		if (!pane && get(accountsAtom).length > 0) return;

		const account = pane?.launch.accountId ?? '';
		const now = Date.now();
		const known = get(usageOfAtom)(account);
		const merged = mergeLimits(known.limits, limits, now);

		// the same limits are still news of how fresh they are, but not at every tick:
		// each write goes to the storage of the window and to who reads the usage
		if (isSame(known.limits, merged) && now - known.at < TOLD_EVERY) return;

		set(usageOfAtom, account, { at: now, limits: merged });
	},
);

/**
 * Opens what Claude Code itself says of the usage, with the part of each model, in a
 * tab of its own. It is a command of the tool: nothing is asked of a model.
 */
export const openUsageDetailAtom = atom(null, (get, set, title: string) => {
	const provider = get(activeProviderAtom);

	if (!provider) return;

	const cwd = get(activePaneAtom)?.cwd;
	const accountId = get(currentAccountAtom);

	set(openPaneAtom, {
		id: crypto.randomUUID(),
		cwd,
		kind: 'terminal',
		launch: {
			...(accountId && { accountId }),
			args: ['/usage'],
			command: provider.path,
			cwd,
		},
		title,
	});
});
