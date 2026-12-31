import { errorWords, stepWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	Button,
	Dialog,
	formatNumber,
	Icon,
	Kbd,
	Popover,
	SegmentedControl,
	Spinner,
	Tab,
	Tabs,
	TabsList,
	toast,
	Tooltip,
	useDialogs,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { configOf } from '../../../store/config.store.ts';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type HttpResponse, type HttpStep } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import {
	isWholePath,
	joinPath,
	nameOf,
	nativePath,
	parentOf,
	tidyPath,
} from '../../files/files.model.ts';
import { ToolButton } from '../../git/ToolButton.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { onDemand } from '../../system/on-demand.tsx';
import { CodeView } from '../../viewers/code/CodeView.tsx';
import { newDraftAtom } from '../../viewers/documents.store.ts';
import { HtmlView } from '../../viewers/html/HtmlView.tsx';
import { slugFor } from '../../viewers/http/http-edit.model.ts';
import {
	contentTypeOf,
	readBody,
	statusTone,
} from '../../viewers/http/http.model.ts';
import {
	type HttpAnswer,
	httpHistoryAtom,
} from '../../viewers/http/http.store.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import { exampleAt, exampleName } from './examples.model.ts';
import { closeLiveAtom, streamOf } from '../live/live.store.ts';
import { LivePane } from '../live/LivePane.tsx';
import { apiLooksAtom } from './api.store.ts';
import { loginAtom } from '../auth/oauth.store.ts';
import { type Look, looksOf } from './answer-looks.model.ts';
import { sizeText, Stages, TimingPanel } from './TimingPanel.tsx';
import { cookiesOf } from './cookies.model.ts';
import { JsonTable } from './JsonTable.tsx';
import { JsonTree } from './JsonTree.tsx';
import { isBranch, readJson, tableOf } from './json-tree.model.ts';
import styles from './Answer.module.css';

const DiffViewer = onDemand(
	async () => (await import('../../viewers/diff/DiffViewer.tsx')).DiffViewer,
);

export interface AnswerPaneProps {
	/** The name of the request. */
	name: string;
	/** The file it is of. */
	path: string;
	tabId: string;
	answer?: HttpAnswer;
	/** The answers that were kept, by their paths from the file. */
	examples?: readonly string[];
	/** What is at the end of its bar: where it is, beside or below. */
	tools?: ReactNode;
	onCancel: () => void;
	/** Tells the request that an answer of it was kept in a file. */
	onExample?: (path: string) => void;
	/** Keeps a value of the answer for other requests. */
	onKeep?: (path: string, label: string) => void;
	onSend: () => void;
}

/** How a body is looked at. */

const Facts = ({
	facts,
}: {
	facts: ReadonlyArray<readonly [string, string]>;
}) => (
	<dl className={styles.facts}>
		{facts.map(([name, value], at) => (
			// a header may come more than once
			<div key={at}>
				<dt>{name}</dt>
				<dd>{value}</dd>
			</div>
		))}
	</dl>
);

const Step = ({ step }: { step: HttpStep }) => {
	const texts = useAppTexts().http.answer;
	const { locale } = useLocale();
	const isFailed = Boolean(step.error) || (step.response?.status ?? 0) >= 400;

	return (
		<li className={styles.step}>
			<span className={styles.mark} data-failed={isFailed || undefined}>
				<Icon name={isFailed ? 'close' : 'check'} size='sm' />
			</span>
			<details>
				<summary>
					<strong>{step.name}</strong>
					{step.response && (
						<span
							className={styles.status}
							data-tone={statusTone(step.response.status)}
						>
							{step.response.status}
						</span>
					)}
					<span>
						{step.reused
							? texts.reused
							: step.response &&
								texts.took(
									formatNumber(
										step.response.elapsedMs,
										locale,
									),
								)}
					</span>
				</summary>
				{step.error && (
					<p className={styles.problem}>{stepWords(step)}</p>
				)}
				{step.sent && (
					<>
						<code className={styles.sent}>
							{step.sent.method} {step.sent.url}
						</code>
						<Facts facts={step.sent.headers} />
					</>
				)}
				{(step.response?.redirects ?? []).map((url, at) => (
					<code className={styles.sent} key={at}>
						→ {url}
					</code>
				))}
			</details>
			{step.saved.length > 0 && (
				<p className={styles.sent}>
					{texts.saved(step.saved.join(', '))}
				</p>
			)}
		</li>
	);
};

/** What a body says when it is JSON, by its type or by how it starts. */
const jsonOf = (text: string, type: string) =>
	type.includes('json') || /^\s*[[{]/u.test(text) ? readJson(text) : null;

/** How many answers of before are set beside this one. */
const EARLIER_RUNS = 19;

const EXTENSIONS: ReadonlyArray<readonly [string, string]> = [
	['json', 'json'],
	['html', 'html'],
	['xml', 'xml'],
	['csv', 'csv'],
];

/**
 * What came of a request: how it went, how long it took and how much it is; its body
 * as a tree, a table or a text; its headers, its cookies, its tests, and what ran
 * before it.
 *
 * @param props - answer pane props
 *
 * @returns answer pane
 */
export const AnswerPane = ({
	answer,
	examples = [],
	name,
	onCancel,
	onExample,
	onKeep,
	onSend,
	path,
	tabId,
	tools,
}: AnswerPaneProps) => {
	const app = useAppTexts();
	const old = app.http.answer;
	const texts = app.api;
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const newDraft = useSetAtom(newDraftAtom);
	const look = useAtomValue(apiLooksAtom)(tabId);
	const setLook = useSetAtom(apiLooksAtom);
	const closeLive = useSetAtom(closeLiveAtom);
	const logIn = useSetAtom(loginAtom);
	const environment =
		useAtomValue(configOf('http'))?.http.activeEnvironment ?? '';
	const past = useAtomValue(httpHistoryAtom);
	const [chosen, setChosen] = useState<Look | null>(null);
	/** The text of an example that is compared. */
	const [kept, setKept] = useState<string | null>(null);
	const [compared, setCompared] = useState<string | null>(null);
	const steps = answer?.steps ?? [];
	const last = steps.at(-1);
	const response = last?.response;
	const text = response?.body ?? '';
	const type = response ? contentTypeOf(response) : '';
	const json = jsonOf(text, type);
	const table = json && tableOf(json.value);

	if (!answer)
		return (
			<section aria-label={old.of(name)} className={styles.answer}>
				<div className={styles.nothing}>
					<p>{texts.nothing}</p>
					<Button
						icon='send'
						onClick={onSend}
						size='sm'
						variant='outlined'
					>
						{app.http.send} <Kbd>Ctrl+Enter</Kbd>
					</Button>
				</div>
			</section>
		);

	const body = response && readBody(response.body, type);
	// what the answer says it is, or shows to be: its own view is named after it
	const { kind, looks } = looksOf({
		hasTable: Boolean(table),
		hasTree: Boolean(json && isBranch(json.value)),
		isImage: Boolean(response?.image),
		name: body?.name ?? '',
	});
	const lookLabels: Record<Look, string> = {
		...texts.looks,
		raw: texts.looks.text,
		text: kind ?? texts.looks.text,
	};
	const shown = chosen && looks.includes(chosen) ? chosen : looks[0];
	const tests = steps.flatMap((step) => step.tests);
	const failed = tests.filter(({ passed }) => !passed).length;
	const logs = steps.flatMap((step) => step.logs);
	const cookies = response ? cookiesOf(response) : [];
	const sent = response?.cookiesSent ?? [];
	const parts = [
		'body',
		'headers',
		...(cookies.length + sent.length > 0 ? (['cookies'] as const) : []),
		...(tests.length + logs.length > 0 ? (['tests'] as const) : []),
		...(response ? (['timing'] as const) : []),
		'steps',
	] as const;
	const part = parts.find((one) => one === look.part) ?? 'body';
	const counts: Partial<Record<(typeof parts)[number], number>> = {
		cookies: cookies.length,
		headers: response?.headers.length,
		steps: steps.length,
		tests: tests.length,
	};
	const others = past.filter(
		(one) =>
			one.path === path &&
			one.name === name &&
			one.id !== answer.id &&
			one.steps.at(-1)?.response,
	);
	const earlier = others
		.find(({ id }) => id === compared)
		?.steps.at(-1)?.response;
	const other =
		kept ??
		(earlier && readBody(earlier.body, contentTypeOf(earlier)).text);
	const extension =
		EXTENSIONS.find(([kind]) => type.includes(kind))?.[1] ??
		body?.name.split('.').at(-1) ??
		'txt';

	const copy = () =>
		void navigator.clipboard
			.writeText(body?.text ?? '')
			.then(() => toast(texts.copied, { tone: 'success' }))
			.catch(() => undefined);
	const fail = (error: unknown) =>
		toast(errorWords(error), {
			tone: 'danger',
		});
	/** Writes the answer beside the file of its request. Its secrets came hidden. */
	const keepExample = async () => {
		if (!response || !onExample) return;

		const taken = [...examples];

		// a file that is there already is of someone else: another name is taken
		for (let tries = 0; tries < 50; tries += 1) {
			const file = exampleName({
				extension,
				name,
				status: response.status,
				taken,
			});
			const to = joinPath(parentOf(path), file);

			try {
				await ipc().files.create(to, false);
			} catch (error) {
				const isThere = await ipc()
					.files.read(to)
					.then(() => true)
					.catch(() => false);

				if (!isThere) return void fail(error);

				taken.push(file);

				continue;
			}

			try {
				await ipc().files.write(to, body?.text ?? '');
				onExample(`./${file}`);
				toast(texts.savedAt(nativePath(to)), { tone: 'success' });
			} catch (error) {
				fail(error);
			}

			return;
		}
	};
	const compareExample = (example: string) =>
		void ipc()
			.files.read(exampleAt(path, example))
			.then(({ text: held }) => setKept(held))
			.catch(fail);
	const save = async () => {
		const file = `${slugFor(name, [])}.${extension}`;
		const where = await dialogs.prompt({
			confirmLabel: texts.save,
			defaultValue: isDraft(path)
				? file
				: nativePath(joinPath(parentOf(path), file)),
			hint: app.viewers.saveAsHint,
			label: app.viewers.saveAsLabel,
			required: true,
			icon: 'save',
			title: texts.saveAnswer,
			validate: (typed) =>
				isWholePath(typed) ? undefined : app.viewers.saveAsWhole,
		});

		if (!where) return;

		const to = tidyPath(where.trim());

		try {
			await ipc().files.create(to, false);
			await ipc().files.write(to, body?.text ?? '');
			toast(texts.savedAt(nativePath(to)), { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});
		}
	};

	return (
		<section
			aria-label={old.of(name)}
			className={styles.answer}
			data-answer=''
		>
			<header className={styles.bar}>
				{answer.isRunning ? (
					<div className={styles.sending}>
						<Spinner label={old.sending} size='sm' />
						<span>{old.sending}</span>
						<Button onClick={onCancel} size='sm' variant='outlined'>
							{old.cancel}
						</Button>
					</div>
				) : (
					<>
						{response && (
							<>
								<span
									className={styles.status}
									data-tone={statusTone(response.status)}
								>
									{response.status}
								</span>
								<Popover
									label={texts.time}
									renderTrigger={(props) => (
										<button
											{...props}
											className={styles.fact}
											title={texts.time}
											type='button'
										>
											<Icon name='clock' size='sm' />
											{old.took(
												formatNumber(
													response.elapsedMs,
													locale,
												),
											)}
										</button>
									)}
								>
									<Stages response={response} />
								</Popover>
								<span
									className={styles.fact}
									title={texts.size}
								>
									{sizeText(response.size, locale)}
								</span>
								{response.isInsecure && (
									<Tooltip
										content={app.access.answer.insecureHint}
									>
										<Badge tabIndex={0} tone='danger'>
											<Icon
												name='shield-alert'
												size='sm'
											/>
											{app.access.answer.insecure}
										</Badge>
									</Tooltip>
								)}
								{response.redacted > 0 && (
									<Badge tone='info'>
										{old.redacted(response.redacted)}
									</Badge>
								)}
								{response.truncated && (
									<Badge tone='warning'>
										{old.truncated}
									</Badge>
								)}
							</>
						)}
						<Tabs
							className={styles.parts}
							onValueChange={(next) =>
								setLook({ tabId, part: next as typeof part })
							}
							value={part}
						>
							<TabsList label={old.views}>
								{parts.map((one) => (
									<Tab
										attention={
											one === 'tests' && failed > 0
										}
										count={counts[one] || undefined}
										key={one}
										value={one}
									>
										{texts.parts[one]}
									</Tab>
								))}
							</TabsList>
						</Tabs>
					</>
				)}
				<div className={styles.tools}>
					{response && !answer.isRunning && (
						<>
							{!response.image && !response.isStream && (
								<>
									<ToolButton
										icon='copy'
										label={texts.copy}
										onClick={copy}
									/>
									{onExample && (
										<ToolButton
											disabled={response.truncated}
											icon='bookmark'
											label={texts.examples.keep}
											onClick={() => void keepExample()}
										/>
									)}
									<ToolButton
										icon='arrow-down-to-line'
										label={texts.saveAnswer}
										onClick={() => void save()}
									/>
								</>
							)}
							<Tooltip
								content={
									others.length + examples.length > 0
										? texts.compare
										: texts.compareNone
								}
								describes={false}
							>
								<Button
									disabled={
										others.length + examples.length === 0
									}
									icon='columns'
									iconOnly
									onClick={(event) =>
										showMenu(
											event.currentTarget,
											[
												...examples.map((example) => ({
													icon: MENU_ICONS.bookmark,
													id: `example:${example}`,
													label: nameOf(example),
													onSelect: () =>
														compareExample(example),
												})),
												...others
													.slice(0, 20)
													.map((one) => ({
														id: one.id,
														icon: MENU_ICONS.past,
														label: texts.compareWith(
															new Date(
																one.at,
															).toLocaleTimeString(
																locale,
															),
															String(
																one.steps.at(-1)
																	?.response
																	?.status,
															),
														),
														onSelect: () =>
															setCompared(one.id),
													})),
											],
											{ label: texts.compare },
										)
									}
									size='sm'
									variant='ghost'
								>
									{texts.compare}
								</Button>
							</Tooltip>
							{!response.image && (
								<ToolButton
									icon='external-link'
									label={old.open}
									onClick={() =>
										newDraft({
											extension,
											name: 'response',
											text: body?.text ?? '',
										})
									}
								/>
							)}
						</>
					)}
					{tools}
				</div>
			</header>
			<div className={styles.alerts}>
				{answer.error && <Alert tone='danger'>{answer.error}</Alert>}
				{answer.isStopped && !answer.isRunning && (
					<Alert tone='neutral'>
						{response ? old.cancelledKept : old.cancelled}
					</Alert>
				)}
				{!answer.isRunning && last?.error && (
					<Alert tone='danger'>
						{last.name === name
							? stepWords(last)
							: `${last.name}: ${stepWords(last)}`}
						{last.needsLogin && (
							<div className={styles.login}>
								<Button
									onClick={() =>
										void logIn({
											environment,
											name: last.needsLogin ?? '',
										})
											.then(onSend)
											.catch(fail)
									}
									size='sm'
								>
									{app.access.answer.login(last.needsLogin)}
								</Button>
							</div>
						)}
					</Alert>
				)}
				{!answer.isRunning &&
					last &&
					!last.error &&
					last.name !== name &&
					(response?.status ?? 0) >= 400 && (
						<Alert tone='warning'>{old.stopped(last.name)}</Alert>
					)}
			</div>
			<div
				aria-busy={answer.isRunning}
				className={styles.shown}
				data-view={part}
				// drawn anew for another part and another answer: it comes in softly
				key={`${answer.id}:${part}`}
			>
				{part === 'body' && response?.isStream && (
					<LivePane
						key={answer.id}
						liveKey={streamOf(answer.id)}
						name={name}
						onClose={() =>
							void closeLive(streamOf(answer.id)).catch(
								() => undefined,
							)
						}
						path={path}
					/>
				)}
				{part === 'body' && response && !response.isStream && (
					<>
						{looks.length > 1 && (
							<div className={styles.foot} style={{ border: 0 }}>
								<SegmentedControl
									aria-label={old.views}
									className={styles.looks}
									onValueChange={setChosen}
									options={looks.map((one) => ({
										label: lookLabels[one],
										value: one,
									}))}
									size='sm'
									value={shown ?? 'text'}
								/>
							</div>
						)}
						{text === '' && !response.image && (
							<p className={styles.note}>{old.empty}</p>
						)}
						{shown === 'tree' && json && (
							<JsonTree
								// another answer starts folded as it reads best
								key={answer.id}
								label={old.of(name)}
								onKeep={onKeep}
								value={json.value}
							/>
						)}
						{shown === 'table' && table && (
							<JsonTable label={old.of(name)} table={table} />
						)}
						{shown === 'text' && body && text !== '' && (
							<CodeView
								labels={{
									editor: old.of(name),
									loading: app.viewers.loading,
								}}
								path={body.name}
								readOnly
								text={body.text}
								wrap
							/>
						)}
						{shown === 'raw' && text !== '' && (
							<pre className={styles.raw}>{text}</pre>
						)}
						{shown === 'preview' &&
							(response.image ? (
								<div className={styles.scrolls}>
									<img
										alt={old.of(name)}
										className={styles.image}
										src={`data:${type.split(';')[0]};base64,${response.image}`}
									/>
								</div>
							) : (
								<HtmlView
									labels={{ preview: old.of(name) }}
									text={text}
								/>
							))}
					</>
				)}
				{part === 'body' && !response && !answer.isRunning && (
					<p className={styles.note}>{old.noAnswer}</p>
				)}
				{part === 'headers' && (
					<div className={styles.scrolls}>
						<Facts facts={response?.headers ?? []} />
					</div>
				)}
				{part === 'cookies' && (
					<div className={styles.scrolls}>
						{sent.length > 0 && (
							<p className={styles.note}>
								{app.access.jar.sent(sent.join(', '))}
							</p>
						)}
						{cookies.length > 0 && (
							<table className={styles.cookies}>
								<thead>
									<tr>
										<th>{texts.cookies.name}</th>
										<th>{texts.cookies.value}</th>
										<th>{texts.cookies.path}</th>
										<th>{texts.cookies.expires}</th>
										<th>{texts.cookies.flags}</th>
									</tr>
								</thead>
								<tbody>
									{cookies.map((cookie, at) => (
										<tr key={at}>
											<td>{cookie.name}</td>
											<td>{cookie.value}</td>
											<td>{cookie.path}</td>
											<td>
												{cookie.expires ??
													texts.cookies.session}
											</td>
											<td>{cookie.flags.join(', ')}</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
					</div>
				)}
				{part === 'tests' && (
					<div className={styles.scrolls}>
						<ul className={styles.tests}>
							{tests.map((test, at) => (
								// two tests may have the same name
								<li
									data-failed={!test.passed || undefined}
									key={at}
								>
									<Icon
										name={
											test.passed
												? 'check-circle'
												: 'x-circle'
										}
										size='sm'
									/>
									<span>
										{test.name}
										{test.error && (
											<small>{test.error}</small>
										)}
									</span>
								</li>
							))}
						</ul>
						{logs.length > 0 && (
							<pre className={styles.raw}>{logs.join('\n')}</pre>
						)}
					</div>
				)}
				{part === 'timing' && response && (
					<div className={styles.scrolls}>
						<TimingPanel
							earlier={others
								.slice(0, EARLIER_RUNS)
								.flatMap(
									(one) =>
										one.steps.at(-1)?.response?.elapsedMs ??
										[],
								)}
							response={response}
						/>
					</div>
				)}
				{part === 'steps' && (
					<div className={styles.scrolls}>
						<ol className={styles.steps}>
							{steps.map((step, at) => (
								<Step key={at} step={step} />
							))}
						</ol>
					</div>
				)}
			</div>
			<Dialog
				onOpenChange={(isOpen) => {
					if (isOpen) return;

					setCompared(null);
					setKept(null);
				}}
				open={other !== undefined && other !== null}
				size='lg'
				title={texts.compare}
			>
				{typeof other === 'string' && (
					<div className={styles.compare}>
						<DiffViewer
							labels={{ diff: texts.compare }}
							mode='split'
							modified={body?.text ?? ''}
							original={other}
							path={body?.name ?? 'response.txt'}
						/>
					</div>
				)}
			</Dialog>
		</section>
	);
};
