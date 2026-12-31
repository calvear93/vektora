import { Button, type IconName, SegmentedControl, Select } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type ReactNode, useEffect } from 'react';
import { importAskAtom } from '../api/asks.store.ts';
import { openRunAtom } from '../workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { secretsAtom } from '../secrets/secrets.store.ts';
import {
	NEW_SECRET,
	secretAskAtom,
	variablesAskAtom,
} from '../variables/variables.store.ts';
import { newDraftAtom } from '../viewers/documents.store.ts';
import {
	environmentSecrets,
	NEW_REQUEST,
} from '../viewers/http/environments.model.ts';
import {
	forgetHttpSessionAtom,
	httpSessionAtom,
	prepareHttpAtom,
} from '../viewers/http/http.store.ts';
import { variablesInUse } from '../viewers/http/template.model.ts';
import {
	httpDirAtom,
	httpFilesAtom,
	httpRootAtom,
	loadHttpFilesAtom,
} from './http-files.store.ts';
import { PastRequests } from './PastRequests.tsx';
import { RequestTree } from './RequestTree.tsx';
import styles from './HttpPanel.module.css';

/** What the side view shows; remembered. */
const panelViewAtom = atomWithStorage<'past' | 'requests' | 'values'>(
	'vektora.api-panel',
	'requests',
	undefined,
	{ getOnInit: true },
);

interface PartProps {
	children: ReactNode;
	title: string;
	action?: { icon: IconName; label: string; run: () => void };
}

const Part = ({ action, children, title }: PartProps) => (
	<section aria-label={title} className={styles.part}>
		<header className={styles.partHead}>
			<h3>{title}</h3>
			{action && (
				<Button
					icon={action.icon}
					iconOnly
					onClick={action.run}
					size='sm'
					variant='ghost'
				>
					{action.label}
				</Button>
			)}
		</header>
		{children}
	</section>
);

/**
 * The requests of the folder on show, the ones that were sent, and what they are made
 * with: the environment in use, the variables, the secrets, and what the runs left.
 *
 * @returns http panel
 */
export const HttpPanel = () => {
	const { api, http: texts } = useAppTexts();
	const panel = texts.panel;
	const http = useAtomValue(configOf('http'))?.http;
	const updateConfig = useSetAtom(updateConfigAtom);
	const dir = useAtomValue(httpDirAtom);
	const files = useAtomValue(httpFilesAtom);
	const loadFiles = useSetAtom(loadHttpFilesAtom);
	const prepare = useSetAtom(prepareHttpAtom);
	const secrets = useAtomValue(secretsAtom);
	const session = useAtomValue(httpSessionAtom);
	const forget = useSetAtom(forgetHttpSessionAtom);
	const askVariables = useSetAtom(variablesAskAtom);
	const askSecret = useSetAtom(secretAskAtom);
	const newDraft = useSetAtom(newDraftAtom);
	const [view, setView] = useAtom(panelViewAtom);
	const askImport = useSetAtom(importAskAtom);
	const openRun = useSetAtom(openRunAtom);
	const root = useAtomValue(httpRootAtom);
	const environment = http?.activeEnvironment ?? '';

	useEffect(() => {
		const read = () => void loadFiles();

		read();
		globalThis.addEventListener('focus', read);

		return () => globalThis.removeEventListener('focus', read);
	}, [dir, loadFiles]);

	useEffect(() => {
		void prepare();
	}, [environment, prepare]);

	if (!http) return null;

	const names = http.environments.map(({ name }) => name);
	const active = names.includes(environment) ? environment : '';
	const variables = variablesInUse({ http });
	const ofVariables = environmentSecrets(http);
	const loose = (secrets ?? []).filter(
		({ name }) => !ofVariables.includes(name),
	);
	const left = Object.entries(session.variables);

	const add = (
		<Button
			icon='plus'
			iconOnly
			onClick={(event) =>
				showMenu(
					event.currentTarget,
					[
						{
							id: 'new',
							icon: MENU_ICONS.add,
							label: panel.newRequest,
							onSelect: () =>
								newDraft({
									extension: 'http',
									name: 'requests',
									text: NEW_REQUEST,
								}),
						},
						{
							id: 'import',
							icon: MENU_ICONS.import,
							label: api.import.title,
							onSelect: () => askImport({}),
						},
						...(files?.length
							? ([
									{ type: 'separator' },
									{
										id: 'run',
										icon: MENU_ICONS.run,
										label: api.run.startAll,
										onSelect: () => openRun({ path: root }),
									},
								] satisfies MenuItem[])
							: []),
					],
					{ label: panel.add },
				)
			}
			size='sm'
			variant='ghost'
		>
			{panel.add}
		</Button>
	);

	return (
		<div className={styles.panel}>
			<div className={styles.head}>
				<SegmentedControl
					aria-label={panel.views}
					onValueChange={setView}
					options={(['requests', 'past', 'values'] as const).map(
						(value) => ({ label: panel.viewNames[value], value }),
					)}
					size='sm'
					value={view}
				/>
			</div>
			{view === 'requests' && files && (
				<RequestTree
					files={files}
					none={dir ? panel.noFiles : panel.noFolder}
					tools={add}
				/>
			)}
			{view === 'past' && <PastRequests />}
			{view === 'values' && (
				<div className={styles.parts}>
					<div className={styles.environment}>
						<Select
							aria-label={texts.environment}
							onChange={(event) =>
								void updateConfig((held) => ({
									...held,
									http: {
										...held.http,
										activeEnvironment: event.target.value,
									},
								}))
							}
							options={[
								{ label: texts.noEnvironment, value: '' },
								...names.map((name) => ({
									label: name,
									value: name,
								})),
							]}
							size='sm'
							value={active}
						/>
						<Button
							icon='plus'
							iconOnly
							onClick={() => askVariables({ environment: null })}
							size='sm'
							variant='ghost'
						>
							{panel.newEnvironment}
						</Button>
					</div>
					<Part
						action={{
							icon: 'plus',
							label: panel.newVariable,
							run: () => askVariables({ environment: active }),
						}}
						title={panel.variables}
					>
						{variables.length === 0 && (
							<p className={styles.note}>{panel.noVariables}</p>
						)}
						<ul>
							{variables.map(({ name, source, value }) => {
								const isSecret = /^\{\{\s*secret:/u.test(value);

								return (
									<li key={name}>
										<button
											className={styles.row}
											onClick={() =>
												askVariables({
													environment:
														source === 'global'
															? ''
															: active,
												})
											}
											onContextMenu={(event) =>
												showMenu(event, [
													{
														id: 'copy',
														icon: MENU_ICONS.copy,
														label: panel.copyName,
														onSelect: () =>
															void navigator.clipboard.writeText(
																`{{${name}}}`,
															),
													},
												])
											}
											title={texts.names.sources[source]}
											type='button'
										>
											<code>{name}</code>
											<span>
												{isSecret
													? texts.names.hidden
													: value}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					</Part>
					<Part
						action={{
							icon: 'plus',
							label: panel.newSecret,
							run: () =>
								askSecret({ isNew: true, secret: NEW_SECRET }),
						}}
						title={panel.secrets}
					>
						{secrets && loose.length === 0 && (
							<p className={styles.note}>{panel.noSecrets}</p>
						)}
						<ul>
							{loose.map((secret) => (
								<li key={secret.name}>
									<button
										className={styles.row}
										onClick={() =>
											askSecret({ isNew: false, secret })
										}
										onContextMenu={(event) =>
											showMenu(event, [
												{
													id: 'copy',
													icon: MENU_ICONS.copy,
													label: panel.copyName,
													onSelect: () =>
														void navigator.clipboard.writeText(
															`{{secret:${secret.name}}}`,
														),
												},
											])
										}
										type='button'
									>
										<code>{secret.name}</code>
										<span>
											{secret.allowedHosts.join(', ')}
										</span>
									</button>
								</li>
							))}
						</ul>
					</Part>
					{left.length + session.secrets.length > 0 && (
						<Part
							action={{
								icon: 'trash',
								label: panel.forget,
								run: () => void forget(),
							}}
							title={panel.session}
						>
							<ul>
								{session.secrets.map(
									({ allowedHosts, name }) => (
										<li className={styles.row} key={name}>
											<code>{name}</code>
											<span>
												{allowedHosts.join(', ')}
											</span>
										</li>
									),
								)}
								{left.map(([name, value]) => (
									<li key={name}>
										<button
											className={styles.row}
											// what a run left is kept when it is asked for
											onClick={() =>
												askVariables({
													add: { name, value },
													environment: active,
												})
											}
											title={panel.keep(name)}
											type='button'
										>
											<code>{name}</code>
											<span>{value}</span>
										</button>
									</li>
								))}
							</ul>
							<p className={styles.note}>{panel.sessionHint}</p>
						</Part>
					)}
				</div>
			)}
		</div>
	);
};
