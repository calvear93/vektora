import {
	Alert,
	Badge,
	Button,
	CopyButton,
	Icon,
	Input,
	SegmentedControl,
	Spinner,
	Splitter,
	Tooltip,
	VirtualList,
	formatNumber,
	toast,
	type VirtualListHandle,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type ReactNode,
	useDeferredValue,
	useEffect,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { errorText } from '../../../ipc/app-error.ts';
import { type LiveMessage } from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { loginAtom } from '../auth/oauth.store.ts';
import { nameOf, parentOf } from '../../files/files.model.ts';
import { ToolButton } from '../../git/ToolButton.tsx';
import { isBranch, readJson } from '../client/json-tree.model.ts';
import { JsonTree } from '../client/JsonTree.tsx';
import { useSaveText } from '../save-text.hook.ts';
import {
	EMPTY_LOG,
	exportMessages,
	findMessages,
	lineOf,
	type LiveWay,
} from './live.model.ts';
import { clearLiveAtom, livesAtom } from './live.store.ts';
import styles from './Live.module.css';

export interface LivePaneProps {
	/** What the connection is held by. */
	liveKey: string;
	name: string;
	/** The file of the request. */
	path: string;
	/** Where what is sent is written, at the end. */
	children?: ReactNode;
	/** What starts it, shown while there is nothing. */
	start?: ReactNode;
	/** What is at the end of its bar. */
	tools?: ReactNode;
	/** Closes it from here, when nothing else on show does. */
	onClose?: () => void;
	onReply?: (message: LiveMessage) => void;
	/** Opens it again, once the person logged in for it. */
	onRetry?: () => void;
}

const Detail = ({
	message,
	onClose,
	onReply,
}: {
	message: LiveMessage;
	onClose: () => void;
	onReply?: (message: LiveMessage) => void;
}) => {
	const app = useAppTexts();
	const texts = app.api.live;
	const json = message.kind === 'binary' ? null : readJson(message.text);

	return (
		<section aria-label={texts.message} className={styles.detail}>
			<header>
				<strong>{message.label || texts.ways[message.way]}</strong>
				{onReply &&
					message.way === 'in' &&
					message.details.some(([name]) => name === 'ack') && (
						<Button
							icon='send'
							onClick={() => onReply(message)}
							size='sm'
							variant='outlined'
						>
							{texts.reply}
						</Button>
					)}
				<CopyButton size='sm' value={message.text} variant='ghost' />
				<Button
					icon='close'
					iconOnly
					onClick={onClose}
					size='sm'
					variant='ghost'
				>
					{app.api.close}
				</Button>
			</header>
			{message.details.length > 0 && (
				<dl>
					{message.details.map(([name, value], at) => (
						// a name may come more than once
						<div key={at}>
							<dt>{name}</dt>
							<dd>{value}</dd>
						</div>
					))}
				</dl>
			)}
			{message.isCut && <p>{texts.cut}</p>}
			{json && isBranch(json.value) ? (
				<JsonTree label={texts.message} value={json.value} />
			) : (
				<pre>{message.text}</pre>
			)}
		</section>
	);
};

/**
 * What is said over a connection that stays open: each message with its way, its time
 * and its size, the last ones in sight. It is paused to be read, looked through, and
 * written to a file; one that is chosen is seen whole.
 *
 * @param props - live pane props
 *
 * @returns live pane
 */
export const LivePane = ({
	children,
	liveKey,
	name,
	onClose,
	onReply,
	onRetry,
	path,
	start,
	tools,
}: LivePaneProps) => {
	const app = useAppTexts();
	const texts = app.api.live;
	const { locale } = useLocale();
	const live = useAtomValue(livesAtom)[liveKey];
	const clear = useSetAtom(clearLiveAtom);
	const logIn = useSetAtom(loginAtom);
	const environment =
		useAtomValue(configOf('http'))?.http.activeEnvironment ?? '';
	/** The token its opening was not sent for: the person has to log in first. */
	const needsLogin = live?.steps?.at(-1)?.needsLogin;
	const saveText = useSaveText();
	const list = useRef<HTMLElement>(null);
	const rows = useRef<VirtualListHandle>(null);
	/** Whether the last message is in sight: then the next ones are brought to it. */
	const follows = useRef(true);
	const [query, setQuery] = useState('');
	const [way, setWay] = useState<LiveWay>('all');
	const [chosen, setChosen] = useState<number | null>(null);
	/** What was there when it was paused. */
	const [paused, setPaused] = useState<readonly LiveMessage[] | null>(null);
	const log = live ?? EMPTY_LOG;
	// what is typed does not wait for thousands of messages to be looked through
	const sought = useDeferredValue(query);
	const shown = findMessages(paused ?? log.messages, sought, way);
	const message =
		chosen === null
			? undefined
			: (paused ?? log.messages).find(({ number }) => number === chosen);
	const waiting = paused
		? log.messages.filter(
				({ number }) => number > (paused.at(-1)?.number ?? 0),
			).length
		: 0;
	const last = shown.at(-1)?.number;
	const labelOf = ({ kind, label }: LiveMessage) =>
		kind === 'control'
			? (texts.controls[label as 'refused'] ?? label)
			: label;
	const time = (at: number) =>
		new Date(at).toLocaleTimeString(locale, {
			fractionalSecondDigits: 3,
			hour: '2-digit',
			hour12: false,
			minute: '2-digit',
			second: '2-digit',
		});

	useEffect(() => {
		if (follows.current && last !== undefined)
			rows.current?.reveal(shown.length - 1);
	}, [last, shown.length]);

	const messages = (
		<VirtualList
			aria-label={texts.messages}
			arrows
			className={styles.list}
			handle={rows}
			itemKey={({ number }) => String(number)}
			items={shown}
			onArrow={({ number }) => setChosen(number)}
			onScroll={({
				currentTarget: { clientHeight, scrollHeight, scrollTop },
			}) => {
				follows.current = scrollHeight - scrollTop - clientHeight < 40;
			}}
			ref={list}
			renderRow={(one, place) => (
				<li {...place} className={styles.row} data-way={one.way}>
					<button
						aria-current={chosen === one.number || undefined}
						data-kind={one.kind}
						onClick={() =>
							setChosen(chosen === one.number ? null : one.number)
						}
						type='button'
					>
						<Icon
							label={texts.ways[one.way]}
							name={
								one.way === 'in'
									? 'arrow-down-left'
									: 'arrow-up-right'
							}
							size='sm'
						/>
						<time>{time(one.at)}</time>
						{one.label && (
							<span className={styles.label}>{labelOf(one)}</span>
						)}
						<code>
							{lineOf(one) ||
								one.details
									.map((detail) => detail.join(' '))
									.join(', ')}
						</code>
						{one.redacted > 0 && (
							<Icon
								label={app.http.answer.redacted(one.redacted)}
								name='lock'
								size='sm'
							/>
						)}
						{one.size > 0 && (
							<small>
								{texts.size(formatNumber(one.size, locale))}
							</small>
						)}
					</button>
				</li>
			)}
		/>
	);

	return (
		<section
			aria-label={texts.of(name)}
			className={styles.live}
			data-live={live?.status ?? 'none'}
		>
			{live && (
				<header className={styles.bar}>
					<span className={styles.status} data-status={live.status}>
						{live.status === 'opening' ? (
							<Spinner label={texts.states.opening} size='sm' />
						) : (
							<i />
						)}
						{live.problem
							? texts.notOpened
							: texts.states[live.status]}
					</span>
					{live.steps?.some(({ isInsecure }) => isInsecure) && (
						<Tooltip content={app.access.answer.insecureHint}>
							<Badge tabIndex={0} tone='danger'>
								<Icon name='shield-alert' size='sm' />
								{app.access.answer.insecure}
							</Badge>
						</Tooltip>
					)}
					<span className={styles.counts}>
						<span title={texts.ways.in}>
							<Icon name='arrow-down-left' size='sm' />
							{formatNumber(live.received, locale)}
						</span>
						<span title={texts.ways.out}>
							<Icon name='arrow-up-right' size='sm' />
							{formatNumber(live.sent, locale)}
						</span>
						{live.dropped > 0 && (
							<span data-tone='warning'>
								{texts.dropped(
									live.dropped,
									formatNumber(live.dropped, locale),
								)}
							</span>
						)}
					</span>
					<span className={styles.tools}>
						<SegmentedControl
							aria-label={texts.which}
							onValueChange={setWay}
							options={(['all', 'in', 'out'] as const).map(
								(value) => ({
									label: texts.filters[value],
									value,
								}),
							)}
							size='sm'
							value={way}
						/>
						<Input
							aria-label={texts.filter}
							className={styles.filter}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={texts.filter}
							size='sm'
							spellCheck={false}
							value={query}
						/>
						{onClose && live.status === 'open' && (
							<ToolButton
								icon='circle-stop'
								label={texts.disconnect}
								onClick={onClose}
							/>
						)}
						<ToolButton
							icon={paused ? 'play' : 'pause'}
							label={paused ? texts.resume : texts.pause}
							onClick={() =>
								setPaused(paused ? null : log.messages)
							}
						/>
						<ToolButton
							disabled={shown.length === 0}
							icon='download'
							label={texts.export}
							onClick={() =>
								void saveText({
									folder: parentOf(path),
									name: `${nameOf(path).replace(/\.http$/u, '')}-messages.jsonl`,
									text: exportMessages(shown),
									title: texts.export,
								})
							}
						/>
						<ToolButton
							disabled={log.messages.length === 0}
							icon='trash'
							label={texts.clear}
							onClick={() => {
								clear(liveKey);
								setPaused(null);
								setChosen(null);
							}}
						/>
						{tools}
					</span>
				</header>
			)}
			{live?.problem && (
				<div className={styles.note}>
					<Alert tone='danger'>
						{live.problem}
						{needsLogin && (
							<div className={styles.login}>
								<Button
									onClick={() =>
										void logIn({
											environment,
											name: needsLogin,
										})
											.then(onRetry)
											.catch((error: unknown) =>
												toast(errorText(error, app), {
													tone: 'danger',
												}),
											)
									}
									size='sm'
								>
									{app.access.answer.login(needsLogin)}
								</Button>
							</div>
						)}
					</Alert>
				</div>
			)}
			{paused && (
				<button
					className={styles.paused}
					onClick={() => setPaused(null)}
					type='button'
				>
					{texts.waiting(waiting)}
				</button>
			)}
			<div className={styles.space}>
				{shown.length === 0 && (
					<div className={styles.nothing}>
						{live?.status === 'opening' ? (
							<Spinner label={texts.states.opening} />
						) : (
							<p>
								{log.messages.length > 0
									? texts.noneFound
									: live && !live.problem
										? texts.silent
										: texts.nothing}
							</p>
						)}
						{live?.status !== 'opening' &&
							live?.status !== 'open' &&
							start}
					</div>
				)}
				{shown.length > 0 && (
					// always the same one: the list keeps its place and its focus when
					// a message is chosen, and when it is let go
					<Splitter
						className={styles.split}
						defaultSize={58}
						end={
							message ? (
								<Detail
									message={message}
									onClose={() => setChosen(null)}
									onReply={
										live?.status === 'open'
											? onReply
											: undefined
									}
								/>
							) : null
						}
						min={20}
						start={messages}
					/>
				)}
			</div>
			{live?.end && (
				<p
					className={styles.end}
					data-tone={live.end.by === 'error' ? 'danger' : undefined}
				>
					{[texts.ends[live.end.by], live.end.code, live.end.text]
						.filter(Boolean)
						.join(': ')}
				</p>
			)}
			{live?.status === 'open' && children}
		</section>
	);
};
