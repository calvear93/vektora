import { useAtomValue } from 'jotai';
import { useEffect, useMemo, useState } from 'react';
import { type DbTableColumns } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { mentionOf } from '../agents/agents.model.ts';
import { connectionsAtom, namesAtom } from '../data/data.store.ts';
import { type GitBranch, type GitCommit } from '../git/git.model.ts';
import { DRAFT_ROOT } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import {
	fileMentions,
	type Mention,
	type MentionGroup,
	mentionsFor,
} from './mentions.model.ts';

/** How many commits can be named. */
const COMMITS = 30;

interface Held {
	branches: GitBranch[];
	commits: GitCommit[];
	files: string[];
	folder: string;
}

/** What a folder has to be named, read once each time something begins to be named. */
const useFolder = (
	folder: string | undefined,
	isWanted: boolean,
	hasGit: boolean,
) => {
	const [held, setHeld] = useState<Held>();

	useEffect(() => {
		if (!isWanted || !folder) return;

		let isGone = false;
		const none = () => [];

		void ipc()
			.files.walk(folder)
			.catch(none)
			.then((files: string[]) => {
				if (!isGone)
					setHeld((now) => ({
						branches: now?.folder === folder ? now.branches : [],
						commits: now?.folder === folder ? now.commits : [],
						files,
						folder,
					}));
			});

		if (hasGit)
			void Promise.all([
				ipc().git.branches(folder).catch(none),
				ipc().git.log(folder, COMMITS).catch(none),
			]).then(([branches, commits]: [GitBranch[], GitCommit[]]) => {
				if (!isGone)
					setHeld((now) => ({
						branches,
						commits,
						files: now?.folder === folder ? now.files : [],
						folder,
					}));
			});

		return () => {
			isGone = true;
		};
	}, [folder, hasGit, isWanted]);

	return held?.folder === folder ? held : undefined;
};

/** The panes of the window, and the name of the tab of the ones that are alone in it. */
const useTabs = () => {
	const workspace = useAtomValue(workspaceAtom);

	return useMemo(
		() => ({
			panes: workspace.tabs.flatMap(({ panes }) => panes),
			tabs: new Map(
				workspace.tabs.flatMap(({ name, panes }) =>
					name && panes.length === 1
						? [[panes[0]!.id, name] as const]
						: [],
				),
			),
		}),
		[workspace],
	);
};

const wholeName = ({ schema, table }: DbTableColumns) =>
	schema ? `${schema}.${table}` : table;

/**
 * What can be named with an `@`: the files and folders of where the agent works, what is
 * open, what Git has and the tables one is connected to, as the settings say.
 *
 * @param query - what is written after the `@`; nothing while nothing is being named
 * @param folder - the folder the agent works in
 *
 * @returns the ones that go with it, by groups
 */
export const useMentions = (
	query: string | undefined,
	folder: string | undefined,
): Mention[] => {
	const { data, suggest: texts } = useAppTexts();
	const config = useAtomValue(configOf('suggest'))?.suggest;
	const { panes, tabs } = useTabs();
	const names = useAtomValue(namesAtom);
	const connections = useAtomValue(connectionsAtom);
	const isOn = config?.mentions ?? true;
	const isWanted = query !== undefined && isOn;
	const hasGit = config?.mentionGit ?? true;
	const hasOpen = config?.mentionOpen ?? true;
	const hasTables = config?.mentionTables ?? true;
	const held = useFolder(folder, isWanted, hasGit);
	const files = useMemo(() => fileMentions(held?.files ?? []), [held?.files]);

	if (query === undefined || !isOn) return [];

	const { kinds, refs } = texts;
	const groups: Array<readonly [MentionGroup, readonly Mention[]]> = [
		['files', files],
	];

	if (hasOpen)
		groups.push([
			'open',
			panes.flatMap((pane): Mention[] => {
				const { document, id, kind, query: asked, title, url } = pane;
				const name = tabs.get(id) ?? title;

				if (document && !document.path.startsWith(DRAFT_ROOT)) {
					const insert = mentionOf(document.path, folder);

					return [
						{
							id: `open:${id}`,
							insert,
							kind: 'file',
							name: document.path.replaceAll('\\', '/').split('/').at(-1)!,
							origin: insert.replaceAll(/^@"?|"?\s$/gu, ''),
							path: document.path.replaceAll('\\', '/'),
						},
					];
				}
				if (url)
					return [
						{
							id: `open:${id}`,
							insert: `${url} `,
							kind: 'remote',
							name,
							origin: kinds.page,
						},
					];
				if (asked)
					return [
						{
							id: `open:${id}`,
							insert: `${refs.query(name)} `,
							kind: 'tab',
							name,
							origin: kinds.query,
						},
					];
				if (kind !== 'terminal') return [];

				return [
					{
						id: `open:${id}`,
						insert: `${refs.terminal(name)} `,
						kind: 'terminal',
						name,
						origin: kinds.terminal,
					},
				];
			}),
		]);
	if (hasGit)
		groups.push([
			'git',
			[
				...(held?.branches ?? []).map((one): Mention => ({
					id: `branch:${one.name}`,
					about: one.subject,
					insert: `${refs.branch(one.name)} `,
					kind: 'branch',
					name: one.name,
					origin: kinds.branch,
				})),
				...(held?.commits ?? []).map((one): Mention => ({
					id: `commit:${one.hash}`,
					insert: `${refs.commit(one.hash.slice(0, 8))} `,
					kind: 'commit',
					name: one.subject,
					origin: one.hash.slice(0, 8),
				})),
			],
		]);
	if (hasTables)
		groups.push([
			'tables',
			Object.entries(names).flatMap(([key, tables]) => {
				const [id] = key.split('\n');
				const connection =
					connections?.find((one) => one.id === id)?.name ?? data.title;

				return tables.map((table): Mention => {
					const name = wholeName(table);

					return {
						id: `table:${key}:${name}`,
						insert: `${refs.table(name, connection)} `,
						kind: 'table',
						name,
						origin: connection,
					};
				});
			}),
		]);

	return mentionsFor(groups, query, texts.groups);
};
