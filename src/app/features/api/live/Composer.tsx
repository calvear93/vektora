import { errorWords } from '../../../ipc/error-words.ts';
import { Button, Checkbox, Input, Select } from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { type KeyboardEvent, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type LiveOutgoing } from '../../../ipc/ipc.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { CodeView } from '../../viewers/code/CodeView.tsx';
import {
	type HttpEntry,
	type LiveMethod,
} from '../../viewers/http/http.model.ts';
import { type TemplateContext } from '../../viewers/http/template.model.ts';
import { composerOf, readSaved } from './live.model.ts';
import { liveDraftsAtom, sendLiveAtom } from './live.store.ts';
import styles from './Live.module.css';

export interface ComposerProps {
	context: TemplateContext;
	entry: HttpEntry;
	/** What the connection is held by. */
	liveKey: string;
	/** The event of Socket.IO that is being confirmed. */
	replyTo?: number | null;
	/** Writes a message with the others of the request, to be sent as it opens. */
	onKeep?: (text: string) => void;
	onReplied: () => void;
}

type Act = Exclude<NonNullable<LiveOutgoing['act']>, 'end'>;

/**
 * Where what is said over a connection is written: a message, an event with its name,
 * or a topic, as each protocol has it.
 *
 * @param props - composer props
 *
 * @returns composer; nothing for a connection that only listens
 */
export const Composer = ({
	context,
	entry,
	liveKey,
	onKeep,
	onReplied,
	replyTo = null,
}: ComposerProps) => {
	const app = useAppTexts();
	const texts = app.api.live;
	const send = useSetAtom(sendLiveAtom);
	const kind = composerOf(entry.method as LiveMethod);
	const [drafts, setDrafts] = useAtom(liveDraftsAtom);
	const text = drafts[liveKey] ?? '';
	const setText = (next: string) =>
		setDrafts((all) => ({ ...all, [liveKey]: next }));
	const [name, setName] = useState('');
	const [act, setAct] = useState<Act>('send');
	const [qos, setQos] = useState(0);
	const [isRetained, setRetained] = useState(false);
	const [isBinary, setBinary] = useState(false);
	const [wantsAck, setWantsAck] = useState(false);
	const [problem, setProblem] = useState('');
	const [isSending, setSending] = useState(false);

	if (kind === 'none') return null;

	const isReply = kind === 'event' && replyTo !== null;
	const needsName = (kind === 'event' && !isReply) || kind === 'topic';
	const hasText = act === 'send';
	const saved = entry.messages.filter((message) => message.text !== '');
	const submit = async (message: LiveOutgoing) => {
		setSending(true);
		setProblem('');

		try {
			await send({ key: liveKey, message });
			onReplied();
		} catch (error) {
			setProblem(errorWords(error));
		} finally {
			setSending(false);
		}
	};
	const submitText = () => {
		if (isSending || (needsName && name.trim() === '')) return;

		void submit({
			act,
			text: hasText ? text : undefined,
			...(kind === 'message' && { isBinary }),
			...(kind === 'event' &&
				(isReply ? { replyTo } : { event: name.trim(), wantsAck })),
			...(kind === 'topic' && {
				qos,
				topic: name.trim(),
				...(hasText && { isBinary, retain: isRetained }),
			}),
		});
	};
	const handleKeys = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;

		// here it says something: the connection is open already
		event.preventDefault();
		event.stopPropagation();
		submitText();
	};

	return (
		<div
			className={styles.composer}
			data-composer={kind}
			onKeyDownCapture={handleKeys}
			role='group'
			aria-label={texts.write}
		>
			{needsName && (
				<div className={styles.fields}>
					{kind === 'topic' && (
						<Select
							aria-label={texts.act}
							onChange={(event) =>
								setAct(event.target.value as Act)
							}
							options={(
								['send', 'subscribe', 'unsubscribe'] as const
							).map((value) => ({
								label: texts.acts[value],
								value,
							}))}
							size='sm'
							value={act}
						/>
					)}
					<Input
						aria-label={
							kind === 'topic' ? texts.topic : texts.event
						}
						onChange={(event) => setName(event.target.value)}
						placeholder={
							kind === 'topic' ? 'sensors/kitchen' : texts.event
						}
						size='sm'
						spellCheck={false}
						value={name}
					/>
					{kind === 'topic' && act !== 'unsubscribe' && (
						<Select
							aria-label={texts.qos}
							onChange={(event) =>
								setQos(Number(event.target.value))
							}
							options={[0, 1, 2].map((value) => ({
								label: `QoS ${value}`,
								value: String(value),
							}))}
							size='sm'
							value={String(qos)}
						/>
					)}
				</div>
			)}
			{hasText && (
				<div className={styles.text}>
					<CodeView
						labels={{
							editor: isReply ? texts.reply : texts.message,
							loading: app.viewers.loading,
						}}
						onChange={setText}
						path='message.json'
						readOnly={false}
						template={context}
						text={text}
						wrap
					/>
				</div>
			)}
			{problem && (
				<p className={styles.problem} role='alert'>
					{problem}
				</p>
			)}
			<div className={styles.foot}>
				{saved.length > 0 && (
					<Button
						icon='bookmark'
						onClick={(event) =>
							showMenu(
								event.currentTarget,
								saved.map((message, at) => ({
									id: String(at),
									icon: MENU_ICONS.bookmark,
									label: message.text
										.replaceAll(/\s+/gu, ' ')
										.slice(0, 60),
									onSelect: () => {
										const read = readSaved(
											kind,
											message.text,
										);

										setAct('send');
										setText(read.text);
										// an answer keeps who it answers to
										if (needsName) setName(read.name);
										setQos(read.qos);
										setRetained(read.isRetained);
										setWantsAck(read.wantsAck);
									},
								})),
								{ label: texts.saved },
							)
						}
						size='sm'
						variant='ghost'
					>
						{texts.saved} {saved.length}
					</Button>
				)}
				{onKeep && kind === 'message' && text.trim() !== '' && (
					<Button
						onClick={() => onKeep(text)}
						size='sm'
						variant='ghost'
					>
						{texts.keep}
					</Button>
				)}
				{hasText && (kind === 'message' || kind === 'topic') && (
					<Checkbox
						checked={isBinary}
						onChange={(event) => setBinary(event.target.checked)}
						size='sm'
					>
						{texts.binary}
					</Checkbox>
				)}
				{hasText && kind === 'topic' && (
					<Checkbox
						checked={isRetained}
						onChange={(event) => setRetained(event.target.checked)}
						size='sm'
					>
						{texts.retain}
					</Checkbox>
				)}
				{kind === 'event' && !isReply && (
					<Checkbox
						checked={wantsAck}
						onChange={(event) => setWantsAck(event.target.checked)}
						size='sm'
					>
						{texts.wantsAck}
					</Checkbox>
				)}
				{isReply && (
					<Button onClick={onReplied} size='sm' variant='ghost'>
						{texts.noReply}
					</Button>
				)}
				<span className={styles.go}>
					{kind === 'stream' && (
						<Button
							onClick={() => void submit({ act: 'end' })}
							size='sm'
							variant='outlined'
						>
							{texts.finish}
						</Button>
					)}
					<Button
						disabled={
							isSending || (needsName && name.trim() === '')
						}
						icon='send'
						onClick={submitText}
						size='sm'
					>
						{isReply
							? texts.reply
							: kind === 'topic'
								? texts.acts[act]
								: texts.send}
					</Button>
				</span>
			</div>
		</div>
	);
};
