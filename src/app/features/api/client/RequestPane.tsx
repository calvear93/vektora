import {
	Button,
	Checkbox,
	Field,
	Kbd,
	NumberInput,
	Splitter,
	Switch,
	Tab,
	Tabs,
	TabsList,
	Textarea,
	Tooltip,
	useDialogs,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { ToolButton } from '../../git/ToolButton.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { TemplateField } from '../../viewers/code/TemplateField.tsx';
import { BodyEditor } from '../../viewers/http/BodyEditor.tsx';
import { fromCurl } from '../../viewers/http/curl.model.ts';
import { AuthEditor } from '../auth/AuthEditor.tsx';
import { bodyModeOf } from '../../viewers/http/http-body.model.ts';
import {
	paramsOf,
	replaceRequest,
	setHeader,
	setOptions,
	setBody,
	setExamples,
	setNoCookies,
	setParams,
	setSaves,
	setTarget,
	setWithout,
} from '../../viewers/http/http-edit.model.ts';
import {
	type HttpEntry,
	type HttpFile,
	type LiveMethod,
	isLiveMethod,
	LIVE_METHODS,
	METHODS,
	wholeAuth,
	wholeHeaders,
} from '../../viewers/http/http.model.ts';
import {
	httpViewOf,
	httpViewsAtom,
	stopRequestAtom,
	type Section,
} from '../../viewers/http/http.store.ts';
import { PairsTable } from '../../viewers/http/PairsTable.tsx';
import {
	AfterEditor,
	BeforeEditor,
} from '../../viewers/http/ScriptEditors.tsx';
import { useTemplate } from '../../viewers/http/template.hook.ts';
import { hostOf } from '../../viewers/http/template.model.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import { authOf } from '../../viewers/http/http-body.model.ts';
import { codeAskAtom, commonAskAtom } from '../asks.store.ts';
import { openRequestsAtom } from '../../workspace/workspace.store.ts';
import { Composer } from '../live/Composer.tsx';
import { composerOf } from '../live/live.model.ts';
import { closeLiveAtom, livesAtom } from '../live/live.store.ts';
import { LivePane } from '../live/LivePane.tsx';
import { sectionsOf } from '../live/sections.model.ts';
import { ServicePicker } from '../live/ServicePicker.tsx';
import { CodeView } from '../../viewers/code/CodeView.tsx';
import { AnswerPane } from './AnswerPane.tsx';
import { apiLooksAtom } from './api.store.ts';
import { ExamplesList } from './ExamplesList.tsx';
import { methodLabel } from './method.model.ts';
import { type ApiTab } from './api-tabs.model.ts';
import { type RequestActions } from './request-actions.hook.ts';
import {
	notesOf,
	orderHeaders,
	readRows,
	type RowKind,
	rowsOfRequest,
	rowsText,
	setNote,
	setRows,
} from './request-rows.model.ts';
import styles from './ApiClient.module.css';

export interface RequestPaneProps {
	actions: RequestActions;
	file: HttpFile;
	/** The place of the request in its file. */
	index: number;
	/** Whether the file can only be read: it is longer than what was read of it. */
	readOnly: boolean;
	tab: ApiTab;
	/** The text of the file. */
	text: string;
}

/** The headers a request usually has, to choose from. */
const HEADERS = [
	'Accept',
	'Accept-Encoding',
	'Accept-Language',
	'Authorization',
	'Cache-Control',
	'Content-Type',
	'Cookie',
	'If-Match',
	'If-None-Match',
	'Origin',
	'Prefer',
	'Referer',
	'User-Agent',
	'X-API-Key',
	'X-Correlation-ID',
	'X-Request-ID',
	'X-Requested-With',
];

/** The longest a request may be told to take, in milliseconds. */
const TIMEOUT_MAX = 600_000;

/** Whether the answer goes beside the request or under it; remembered. */
export const answerPlaceAtom = atomWithStorage<'below' | 'beside'>(
	'vektora.api-answer',
	'below',
	undefined,
	{ getOnInit: true },
);

/** How much there is in each part of a request. */
const countOf = (file: HttpFile, entry: HttpEntry, section: Section) => {
	const auth = wholeAuth(file, entry)?.auth;
	const counts: Partial<Record<Section, number>> = {
		after: entry.saves.length + Number(entry.after !== ''),
		auth: Number(
			auth ? auth.kind !== 'none' : authOf(entry).kind !== 'none',
		),
		before: entry.depends.length + Number(entry.before !== ''),
		body: Number(bodyModeOf(entry) !== 'none'),
		examples: entry.examples?.length ?? 0,
		messages: entry.messages.filter((message) => !message.ends).length,
		headers: wholeHeaders(file, entry).length,
		options:
			Number(entry.follow) +
			Number(entry.timeoutMs !== null) +
			Number(entry.noCookies === true),
		params: paramsOf(entry).filter(({ isOff }) => !isOff).length,
	};

	return counts[section] || undefined;
};

/** The headers every request goes with, unless it says its own. */
const autoHeaders = (entry: HttpEntry, host: string) => {
	const said = new Set(
		entry.headers
			.filter(({ isOff }) => !isOff)
			.map(({ name }) => name.toLowerCase()),
	);

	return (
		[
			['Host', host],
			['User-Agent', 'vektora'],
			['Accept', '*/*'],
		] as const
	).filter(([name, value]) => value !== '' && !said.has(name.toLowerCase()));
};

/**
 * A request in a form, and what came back when it was sent. What is changed here is
 * changed in the text of its file, and nowhere else.
 *
 * @param props - request pane props
 *
 * @returns request pane
 */
export const RequestPane = ({
	actions,
	file,
	index,
	readOnly,
	tab,
	text,
}: RequestPaneProps) => {
	const app = useAppTexts();
	const texts = app.http;
	const dialogs = useDialogs();
	const { common, requests, variables } = file;
	const { path } = tab;
	const at = { index, path };
	const entry = requests[index];
	const examples = (entry.examples ?? []).map((example) => example.path);
	const sections = [
		...sectionsOf(entry.method),
		...(examples.length > 0 ? (['examples'] as const) : []),
	];
	const look = useAtomValue(apiLooksAtom)(tab.id);
	const section = sections.find((one) => one === look.section) ?? sections[0];
	const live = useAtomValue(livesAtom)[tab.id];
	const closeLive = useSetAtom(closeLiveAtom);
	const [replyTo, setReplyTo] = useState<number | null>(null);
	const setLook = useSetAtom(apiLooksAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const askCode = useSetAtom(codeAskAtom);
	const askCommon = useSetAtom(commonAskAtom);
	const stop = useSetAtom(stopRequestAtom);
	const [place, setPlace] = useAtom(answerPlaceAtom);
	const [bulk, setBulk] = useState<string | null>(null);
	const answer = httpViewOf(useAtomValue(httpViewsAtom), path).answers[index];
	const context = useTemplate({ file: variables, requests, url: entry.url });
	const host = hostOf(entry.url, context.variables);
	const change = (next: string) => void actions.change(path, next);
	const isLive = isLiveMethod(entry.method);
	const isConnected = live !== undefined && live.status !== 'closed';
	const send = () => void actions.send({ ...at, tabId: tab.id });
	const disconnect = () => void closeLive(tab.id).catch(() => undefined);
	const cancel = () => {
		if (answer) void stop(answer.id);
	};
	const kind: RowKind | null =
		section === 'params'
			? 'param'
			: section === 'headers'
				? 'header'
				: null;
	// the ones of the file it does not write otherwise, whether it takes them or not
	const shared = (common?.headers ?? [])
		.filter(
			({ name }) =>
				entry.method !== 'MQTT' &&
				!entry.headers.some(
					(own) =>
						!own.isOff &&
						own.name.toLowerCase() === name.toLowerCase(),
				),
		)
		.map(({ name, value }) => ({
			isOn: !entry.without?.some(
				(one) => one.toLowerCase() === name.toLowerCase(),
			),
			name,
			value,
		}));
	const editor = {
		context,
		entry,
		host,
		index,
		onChange: change,
		readOnly,
		requests,
		text,
	};

	const keep = async (from: string, label: string) => {
		const name = await dialogs.prompt({
			confirmLabel: app.api.keep,
			defaultValue: label.replaceAll(/[^\p{L}\p{N}\-._]+/gu, ''),
			hint: app.api.keepHint(from),
			label: app.api.keepLabel,
			required: true,
			icon: 'save',
			title: app.api.keep,
			validate: (typed) =>
				/^[\p{L}\p{N}\-._]+$/u.test(typed.trim())
					? undefined
					: app.httpSettings.problems.variableName,
		});

		if (!name) return;

		change(
			setSaves(text, index, [
				...entry.saves.filter((save) => save.name !== name),
				{
					hosts: [],
					isSecret: false,
					name,
					path: from.startsWith('[') ? `$${from}` : `$.${from}`,
				},
			]),
		);
		toast(app.api.kept(name), { tone: 'success' });
	};

	const rows = (of: RowKind): ReactNode => {
		const notes = notesOf(text, entry, of);
		const held = rowsOfRequest(entry, of);

		if (bulk !== null)
			return (
				<div className={styles.bulk}>
					<Field hint={app.api.bulkHint} label={app.api.bulk}>
						<Textarea
							onChange={(event) => {
								setBulk(event.target.value);
								change(
									setRows(
										text,
										index,
										of,
										readRows(event.target.value),
									),
								);
							}}
							rows={8}
							spellCheck={false}
							value={bulk}
						/>
					</Field>
				</div>
			);

		return (
			<PairsTable
				canTurnOff
				context={context}
				// another request, or another table, starts with its own rows
				key={of}
				label={texts.sections[of === 'param' ? 'params' : 'headers']}
				onChange={(row, next) => {
					const value = next && {
						isOff: Boolean(next.isOff),
						name: next.name,
						value: next.value,
					};

					change(
						of === 'header'
							? setHeader(text, index, row, value)
							: setParams(
									text,
									index,
									held.toSpliced(
										row,
										1,
										...(value ? [value] : []),
									),
								),
					);
				}}
				onNote={(name, note) =>
					change(setNote(text, index, { kind: of, name }, note))
				}
				onOrder={(order) =>
					change(
						of === 'header'
							? orderHeaders(text, index, order)
							: setParams(
									text,
									index,
									order.map((from) => held[from]),
								),
					)
				}
				readOnly={readOnly}
				rows={held.map((row) => ({
					...row,
					note: notes.get(row.name),
				}))}
				words={of === 'header' ? HEADERS : undefined}
			/>
		);
	};

	const placeTool = (
		<ToolButton
			icon={place === 'below' ? 'panel-right' : 'panel-bottom'}
			label={place === 'below' ? app.api.beside : app.api.below}
			onClick={() => setPlace(place === 'below' ? 'beside' : 'below')}
		/>
	);

	return (
		<>
			<div className={styles.ask}>
				<div className={styles.address}>
					<button
						aria-haspopup='menu'
						aria-label={`${texts.method}: ${entry.method}`}
						className={styles.verb}
						data-method={entry.method}
						disabled={readOnly}
						onClick={(event) =>
							showMenu(
								event.currentTarget,
								[METHODS, LIVE_METHODS].flatMap((group, at) => [
									...(at === 0
										? []
										: [{ type: 'separator' as const }]),
									...group.map((method) => ({
										checked: method === entry.method,
										id: method,
										leading: (
											<span
												className={styles.verbDot}
												data-method={method}
											/>
										),
										label:
											app.api.live.methods[
												method as 'GRPC'
											] ?? method,
										onSelect: () =>
											change(
												setTarget(text, index, {
													method,
												}),
											),
									})),
								]),
								{ label: texts.method },
							)
						}
						type='button'
					>
						{methodLabel(entry.method)}
					</button>
					<TemplateField
						context={context}
						label={texts.url}
						onChange={(url) =>
							change(setTarget(text, index, { url }))
						}
						onEnter={send}
						onPaste={(pasted) => {
							const request = fromCurl(pasted);

							if (request)
								change(replaceRequest(text, index, request));

							return request !== null;
						}}
						placeholder={texts.urlPlaceholder}
						readOnly={readOnly}
						value={entry.url}
					/>
				</div>
				{isLive ? (
					<Button
						className={styles.send}
						icon={isConnected ? 'circle-stop' : 'plug'}
						onClick={isConnected ? disconnect : send}
						variant={isConnected ? 'outlined' : 'solid'}
					>
						{isConnected
							? live.status === 'opening'
								? texts.answer.cancel
								: app.api.live.disconnect
							: app.api.live.connect}
					</Button>
				) : answer?.isRunning ? (
					<Button
						className={styles.send}
						icon='circle-stop'
						onClick={cancel}
						variant='outlined'
					>
						{texts.answer.cancel}
					</Button>
				) : (
					<Tooltip content='Ctrl+Enter' describes={false}>
						<Button
							aria-label={texts.sendOf(entry.name)}
							className={styles.send}
							icon='send'
							onClick={send}
						>
							{texts.send}
						</Button>
					</Tooltip>
				)}
				<Button
					icon='more'
					iconOnly
					onClick={(event) =>
						showMenu(
							event.currentTarget,
							[
								{
									id: 'text',
									icon: MENU_ICONS.source,
									label: app.api.text,
									onSelect: () =>
										void openRequests({
											asText: true,
											path,
										}),
								},
								{ type: 'separator' },
								...(readOnly
									? []
									: ([
											{
												id: 'rename',
												icon: MENU_ICONS.rename,
												label: texts.list.rename,
												onSelect: () =>
													void actions.rename(at),
											},
											{
												id: 'copy',
												icon: MENU_ICONS.duplicate,
												label: texts.list.duplicate,
												onSelect: () =>
													void actions.duplicate(at),
											},
										] satisfies MenuItem[])),
								{
									id: 'curl',
									icon: MENU_ICONS.asCurl,
									label: texts.list.copyCurl,
									onSelect: () => void actions.copyCurl(at),
								},
								{ type: 'separator' },
								{
									id: 'fresh',
									icon: MENU_ICONS.refresh,
									label: texts.sendFresh,
									onSelect: () =>
										void actions.send(
											{ ...at, tabId: tab.id },
											true,
										),
								},
								{
									id: 'code',
									icon: MENU_ICONS.asCode,
									label: app.api.code.title,
									onSelect: () => askCode({ index, path }),
								},
								...(readOnly
									? []
									: ([
											{
												id: 'common',
												icon: MENU_ICONS.access,
												label: app.access.common.menu,
												onSelect: () =>
													askCommon({ path }),
											},
											{ type: 'separator' },
											{
												id: 'remove',
												icon: MENU_ICONS.remove,
												label: texts.list.remove,
												tone: 'danger',
												onSelect: () =>
													void actions.remove(at),
											},
										] satisfies MenuItem[])),
							],
							{ label: texts.more },
						)
					}
					variant='ghost'
				>
					{texts.more}
				</Button>
			</div>
			<Splitter
				className={styles.halves}
				defaultSize={44}
				end={
					isLive ? (
						<LivePane
							// another connection starts with nothing chosen
							key={live?.id}
							liveKey={tab.id}
							name={entry.name}
							onRetry={send}
							onReply={(message) => {
								const ack = message.details.find(
									([name]) => name === 'ack',
								);

								setReplyTo(ack ? Number(ack[1]) : null);
							}}
							path={path}
							start={
								<Button
									icon='plug'
									onClick={send}
									size='sm'
									variant='outlined'
								>
									{app.api.live.connect} <Kbd>Ctrl+Enter</Kbd>
								</Button>
							}
							tools={placeTool}
						>
							<Composer
								context={context}
								entry={entry}
								key={entry.method}
								liveKey={tab.id}
								onKeep={
									readOnly
										? undefined
										: (message) =>
												change(
													setBody(
														text,
														index,
														[
															entry.body?.trim(),
															message.trim(),
														]
															.filter(Boolean)
															.join('\n===\n'),
													),
												)
								}
								onReplied={() => setReplyTo(null)}
								replyTo={replyTo}
							/>
						</LivePane>
					) : (
						<AnswerPane
							answer={answer}
							examples={examples}
							name={entry.name}
							onExample={
								readOnly || isDraft(path)
									? undefined
									: (example) =>
											change(
												setExamples(text, index, [
													...examples,
													example,
												]),
											)
							}
							onCancel={cancel}
							onKeep={
								readOnly
									? undefined
									: (from, label) => void keep(from, label)
							}
							onSend={send}
							path={path}
							tabId={tab.id}
							tools={placeTool}
						/>
					)
				}
				key={place}
				min={15}
				orientation={place === 'below' ? 'vertical' : 'horizontal'}
				start={
					<section
						aria-label={app.api.request}
						className={styles.request}
					>
						<div className={styles.sections}>
							<Tabs
								onValueChange={(next) => {
									setBulk(null);
									setLook({
										section: next as Section,
										tabId: tab.id,
									});
								}}
								value={section}
							>
								<TabsList label={texts.parts}>
									{sections.map((one) => (
										<Tab
											count={countOf(file, entry, one)}
											key={one}
											value={one}
										>
											{texts.sections[one]}
										</Tab>
									))}
								</TabsList>
							</Tabs>
							{kind && !readOnly && (
								<Tooltip
									content={app.api.bulk}
									describes={false}
								>
									<Button
										aria-pressed={bulk !== null}
										icon='list'
										iconOnly
										onClick={() =>
											setBulk(
												bulk === null
													? rowsText(
															rowsOfRequest(
																entry,
																kind,
															),
														)
													: null,
											)
										}
										size='sm'
										variant='ghost'
									>
										{app.api.bulk}
									</Button>
								</Tooltip>
							)}
						</div>
						<div
							className={styles.section}
							data-section={section}
							key={section}
						>
							{kind && rows(kind)}
							{section === 'headers' &&
								bulk === null &&
								shared.length > 0 && (
									<section
										aria-label={app.access.common.inherited}
										className={styles.shared}
									>
										<header>
											<h3>
												{app.access.common.inherited}
											</h3>
											{!readOnly && (
												<Button
													icon='edit'
													iconOnly
													onClick={() =>
														askCommon({ path })
													}
													size='sm'
													variant='ghost'
												>
													{app.access.common.menu}
												</Button>
											)}
										</header>
										{shared.map(({ isOn, name, value }) => (
											<div
												data-off={!isOn || undefined}
												key={name}
											>
												<Checkbox
													aria-label={app.access.common.off(
														name,
													)}
													checked={isOn}
													disabled={readOnly}
													onChange={() =>
														change(
															setWithout(
																text,
																index,
																isOn
																	? [
																			...(entry.without ??
																				[]),
																			name,
																		]
																	: (
																			entry.without ??
																			[]
																		).filter(
																			(
																				one,
																			) =>
																				one.toLowerCase() !==
																				name.toLowerCase(),
																		),
															),
														)
													}
													size='sm'
												/>
												<strong>{name}</strong>
												<span>{value}</span>
											</div>
										))}
									</section>
								)}
							{section === 'headers' && bulk === null && (
								<details className={styles.auto}>
									<summary>
										{app.api.auto}
										<small>
											{autoHeaders(entry, host).length}
										</small>
									</summary>
									<dl>
										{autoHeaders(entry, host).map(
											([name, value]) => (
												<div key={name}>
													<dt>{name}</dt>
													<dd>{value}</dd>
												</div>
											),
										)}
									</dl>
									<p>{app.api.autoHint}</p>
								</details>
							)}
							{section === 'examples' && (
								<ExamplesList
									file={path}
									onChange={(paths) =>
										change(setExamples(text, index, paths))
									}
									paths={examples}
									readOnly={readOnly}
								/>
							)}
							{section === 'service' && (
								<ServicePicker
									entry={entry}
									index={index}
									onChange={change}
									path={path}
									readOnly={readOnly}
									text={text}
								/>
							)}
							{section === 'messages' && isLive && (
								<div className={styles.messages}>
									<p>
										{
											app.api.live.hints[
												composerOf(
													entry.method as LiveMethod,
												)
											]
										}
									</p>
									<div>
										<CodeView
											labels={{
												editor: app.http.sections
													.messages,
												loading: app.viewers.loading,
											}}
											onChange={(body) =>
												change(
													setBody(
														text,
														index,
														body === ''
															? null
															: body,
													),
												)
											}
											path='messages.json'
											readOnly={readOnly}
											template={context}
											text={entry.body ?? ''}
											wrap
										/>
									</div>
								</div>
							)}
							{section === 'auth' && (
								<AuthEditor
									{...editor}
									file={file}
									path={path}
								/>
							)}
							{section === 'body' && <BodyEditor {...editor} />}
							{section === 'before' && (
								<BeforeEditor {...editor} />
							)}
							{section === 'after' && <AfterEditor {...editor} />}
							{section === 'options' && (
								<div className={styles.options}>
									<Field label={texts.options.timeout}>
										<NumberInput
											max={TIMEOUT_MAX}
											min={1}
											onValueChange={(timeoutMs) =>
												change(
													setOptions(text, index, {
														timeoutMs,
													}),
												)
											}
											placeholder='30000'
											readOnly={readOnly}
											size='sm'
											unit='ms'
											value={entry.timeoutMs}
										/>
									</Field>
									<Switch
										checked={entry.follow}
										description={texts.options.followHint}
										disabled={readOnly}
										onChange={(event) =>
											change(
												setOptions(text, index, {
													follow: event.target
														.checked,
												}),
											)
										}
									>
										{texts.options.follow}
									</Switch>
									<Switch
										checked={entry.noCookies ?? false}
										description={app.access.jar.noneHint}
										disabled={readOnly}
										onChange={(event) =>
											change(
												setNoCookies(
													text,
													index,
													event.target.checked,
												),
											)
										}
									>
										{app.access.jar.none}
									</Switch>
								</div>
							)}
						</div>
					</section>
				}
				storageKey={`vektora.api-split-${place}`}
			/>
		</>
	);
};
