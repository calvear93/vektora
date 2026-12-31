import { Button, Icon, Spinner, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type MouseEvent, useEffect, useMemo } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { methodLabel } from './method.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { nameOf } from '../../files/files.model.ts';
import {
	httpFilesAtom,
	loadHttpFilesAtom,
} from '../../http/http-files.store.ts';
import { NEW_REQUEST } from '../../viewers/http/environments.model.ts';
import { readHttpFile } from '../../viewers/http/http.model.ts';
import { HttpSource } from '../../viewers/http/HttpSource.tsx';
import { isDraft, type Pane } from '../../workspace/tabs.model.ts';
import {
	openRequestsAtom,
	openRunAtom,
} from '../../workspace/workspace.store.ts';
import { ToolButton } from '../../git/ToolButton.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { cookiesAskAtom, importAskAtom } from '../asks.store.ts';
import { RunPane } from '../run/RunPane.tsx';
import { apiFilesAtom, isChanged, loadApiFileAtom } from './api-files.store.ts';
import { newApiDraftAtom } from './api.store.ts';
import {
	activeTab,
	type ApiTab,
	NOTHING_OPEN,
	placeOf,
} from './api-tabs.model.ts';
import { ApiTabBar } from './ApiTabBar.tsx';
import { EnvironmentPicker } from './EnvironmentPicker.tsx';
import { useRequestActions } from './request-actions.hook.ts';
import { RequestPane } from './RequestPane.tsx';
import { PaneClose } from '../../workspace/pane-close/PaneClose.tsx';
import styles from './ApiClient.module.css';

/** How many requests of the folder are offered when nothing is open. */
const OFFERED = 6;

/**
 * The client of APIs: requests of any file, each in a tab of its own, written in a form
 * and sent, with what came back.
 *
 * @param props - the pane it is in
 * @param props.pane - the pane it is in
 *
 * @returns api client
 */
export const ApiClient = ({ pane }: { pane: Pane }) => {
	const app = useAppTexts();
	const texts = app.api;
	const actions = useRequestActions();
	const files = useAtomValue(apiFilesAtom);
	const load = useSetAtom(loadApiFileAtom);
	const newDraft = useSetAtom(newApiDraftAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const openRun = useSetAtom(openRunAtom);
	const askImport = useSetAtom(importAskAtom);
	const showCookies = useSetAtom(cookiesAskAtom);
	const listed = useAtomValue(httpFilesAtom);
	const loadListed = useSetAtom(loadHttpFilesAtom);
	const open = pane.api ?? NOTHING_OPEN;
	const active = activeTab(open);
	const paths = [
		...new Set(
			open.tabs.flatMap(({ kind, path }) =>
				kind === 'run' ? [] : [path],
			),
		),
	].join('\n');
	const parsed = useMemo(
		() =>
			new Map(
				Object.entries(files).flatMap(([path, file]) =>
					file ? [[path, readHttpFile(file.text)] as const] : [],
				),
			),
		[files],
	);

	// read when they are opened and when the window comes back: what an agent or a
	// terminal wrote is seen, unless the person has changes of their own
	useEffect(() => {
		const read = () => {
			for (const path of paths.split('\n').filter(Boolean))
				void load(path);
		};

		read();
		globalThis.addEventListener('focus', read);

		return () => globalThis.removeEventListener('focus', read);
	}, [load, paths]);

	useEffect(() => {
		if (listed === null) void loadListed();
	}, [listed, loadListed]);

	const requestOf = (tab: ApiTab) => {
		const requests = parsed.get(tab.path)?.requests ?? [];
		const index = tab.kind === 'request' ? placeOf(tab, requests) : -1;
		const entry = requests[index];

		return entry && { entry, index };
	};
	const isDirty = ({ path }: ApiTab) => isChanged(files[path]);
	const startDraft = () => {
		void newDraft({ name: 'requests', text: NEW_REQUEST });
	};

	/** What can be opened or added: in the file on show, in a new one, of the folder. */
	const addMenu = (event: MouseEvent<HTMLElement>) => {
		const items: MenuItem[] = [
			...(active && active.kind !== 'run'
				? ([
						{
							id: 'here',
							icon: MENU_ICONS.add,
							label: `${texts.newRequest}: ${nameOf(active.path)}`,
							onSelect: () => void actions.add(active.path),
						},
						{
							id: 'curl',
							icon: MENU_ICONS.paste,
							label: app.http.list.fromCurl,
							onSelect: () => void actions.pasteCurl(active.path),
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'draft',
				icon: MENU_ICONS.newFile,
				label: texts.newDraft,
				onSelect: startDraft,
			},
			{
				id: 'import',
				icon: MENU_ICONS.import,
				label: texts.import.title,
				onSelect: () => askImport({}),
			},
		];

		if (active && active.kind !== 'run' && !isDraft(active.path))
			items.push(
				{ type: 'separator' },
				{
					id: 'run',
					icon: MENU_ICONS.run,
					label: texts.run.startOf(nameOf(active.path)),
					onSelect: () => openRun({ path: active.path }),
				},
			);
		showMenu(event.currentTarget, items, { label: texts.newTab });
	};

	const file = active && files[active.path];
	const request = active && requestOf(active);
	const offered = (listed ?? [])
		.flatMap(({ name, path, requests }) =>
			requests.map((one, index) => ({ ...one, file: name, index, path })),
		)
		.slice(0, OFFERED);

	return (
		// the keys of the client are for the whole of it: its fields let them through

		<div
			className={styles.client}
			data-api-client=''
			onKeyDownCapture={(event) => {
				if (!active || (!event.ctrlKey && !event.metaKey)) return;

				// a message that is being written has that key for itself
				const isMessage =
					event.target instanceof Element &&
					event.target.closest('[data-composer]') !== null;

				if (event.key === 'Enter' && request && !isMessage) {
					event.preventDefault();
					event.stopPropagation();
					void actions.send({
						index: request.index,
						path: active.path,
						tabId: active.id,
					});
				}
				if (event.key.toLowerCase() === 's' && !event.shiftKey) {
					event.preventDefault();
					event.stopPropagation();
					void actions.save(active.path);
				}
			}}
		>
			<div className={styles.bar}>
				<ApiTabBar
					actions={actions}
					isDirty={isDirty}
					open={open}
					paneId={pane.id}
					requestOf={requestOf}
				/>
				<Tooltip content={texts.newTab} describes={false}>
					<Button
						className={styles.add}
						icon='plus'
						iconOnly
						onClick={addMenu}
						size='sm'
						variant='ghost'
					>
						{texts.newTab}
					</Button>
				</Tooltip>
				<div className={styles.end}>
					{active && (isDirty(active) || !file?.saved) && file && (
						<Button
							onClick={() => void actions.save(active.path)}
							size='sm'
							title={`${texts.saveOf(nameOf(active.path))} (Ctrl+S)`}
							variant='outlined'
						>
							{texts.save}
						</Button>
					)}
					<ToolButton
						icon='cookie'
						label={app.access.jar.title}
						onClick={() => showCookies(true)}
					/>
					<EnvironmentPicker
						file={active && parsed.get(active.path)?.variables}
					/>
					<PaneClose />
				</div>
			</div>

			{active?.kind === 'run' && <RunPane key={active.id} tab={active} />}
			{active &&
				active.kind !== 'run' &&
				(!file || file.status === 'loading') && (
					<div className={styles.empty}>
						<Spinner label={app.viewers.loading} />
					</div>
				)}
			{active && active.kind !== 'run' && file?.status === 'error' && (
				<div className={styles.empty}>
					<p role='alert'>{file.error}</p>
				</div>
			)}
			{active && file?.status === 'ready' && active.kind === 'text' && (
				<div className={styles.source}>
					<HttpSource
						labels={{
							editor: app.viewers.editorOf(nameOf(active.path)),
							loading: app.viewers.loading,
						}}
						onChange={(text) =>
							void actions.change(active.path, text)
						}
						onSave={() => void actions.save(active.path)}
						path={active.path}
						readOnly={Boolean(file.isTruncated)}
						text={file.text}
					/>
				</div>
			)}
			{active &&
				file?.status === 'ready' &&
				active.kind === 'request' &&
				(request ? (
					<RequestPane
						actions={actions}
						file={parsed.get(active.path)!}
						index={request.index}
						// each request keeps its own fields: undoing never brings another back
						key={active.id}
						readOnly={Boolean(file.isTruncated)}
						tab={active}
						text={file.text}
					/>
				) : (
					<div className={styles.empty}>
						<p>
							{parsed.get(active.path)?.requests.length
								? texts.gone
								: app.http.empty}
						</p>
						<Button
							icon='plus'
							onClick={() => void actions.add(active.path)}
							size='sm'
							variant='outlined'
						>
							{texts.newRequest}
						</Button>
					</div>
				))}
			{!active && (
				<div className={styles.empty}>
					<span className={styles.emptyIcon}>
						<Icon name='send' />
					</span>
					<h2>{texts.emptyTitle}</h2>
					<p>{texts.emptyText}</p>
					<div className={styles.starts}>
						<Button icon='plus' onClick={startDraft}>
							{texts.newRequest}
						</Button>
						<Button
							icon='upload'
							onClick={() => askImport({})}
							variant='outlined'
						>
							{texts.import.title}
						</Button>
					</div>
					{offered.length > 0 && (
						<section className={styles.offered}>
							<h3>{texts.pickFile}</h3>
							<ul>
								{offered.map((one) => (
									<li key={`${one.path}:${one.index}`}>
										<button
											onClick={() =>
												void openRequests({
													index: one.index,
													path: one.path,
												})
											}
											title={one.url}
											type='button'
										>
											<span
												className={styles.method}
												data-method={one.method}
											>
												{methodLabel(one.method)}
											</span>
											<span className={styles.cut}>
												{one.name}
											</span>
											<small>{one.file}</small>
										</button>
									</li>
								))}
							</ul>
						</section>
					)}
				</div>
			)}
		</div>
	);
};
