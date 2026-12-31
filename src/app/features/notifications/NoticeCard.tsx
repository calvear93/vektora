import { Button, Icon, type IconName, Textarea, toast } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { sendMessage } from '../agents/bar/agent-send.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import {
	isPending,
	type Notice,
	type NoticeTone,
} from './notifications.model.ts';
import { dismissNoticeAtom, seeNoticesAtom } from './notifications.store.ts';
import styles from './Notices.module.css';

const ICONS: Record<NoticeTone, IconName> = {
	danger: 'x-circle',
	info: 'info',
	success: 'check-circle',
	warning: 'alert-circle',
};

/** Gives the keyboard to the field that was just asked for. */
const takeKeyboard = (field: HTMLElement | null) => field?.focus();

export interface NoticeCardProps {
	notice: Notice;
	/** When it happened, as it is read. */
	when: string;
	/** Goes to what it is about, or marks it as seen; none when there is nothing to do. */
	onOpen?: () => void;
	/** The pane of its agent, when it can be written to. */
	paneId?: string;
}

/**
 * Something that happened: what it is about, and what can be done with it from here. An
 * agent that ended its turn is answered without going to its terminal.
 *
 * @param props - notice card props
 *
 * @returns notice card
 */
export const NoticeCard = ({
	notice,
	onOpen,
	paneId,
	when,
}: NoticeCardProps) => {
	const texts = useAppTexts().notices;
	const dismiss = useSetAtom(dismissNoticeAtom);
	const see = useSetAtom(seeNoticesAtom);
	const goToPane = useGoToPane();
	const [reply, setReply] = useState<string | null>(null);

	const send = () => {
		const message = reply?.trim();

		if (!message || !paneId) return;

		const result = sendMessage(paneId, message);

		// it asks something in its terminal: a message would be taken for the answer
		if (result === 'asking') {
			toast(texts.isAsking, { tone: 'warning' });

			return goToPane(paneId);
		}
		if (result === 'gone')
			return void toast(texts.isGone, { tone: 'warning' });

		setReply(null);
		see(({ id }) => id === notice.id);
		toast(texts.sent, { tone: 'success' });
	};

	const content = (
		<>
			<span className={styles.mark} data-tone={notice.tone}>
				<Icon name={ICONS[notice.tone]} size='sm' />
			</span>
			<span className={styles.text}>
				<span className={styles.name}>{notice.title}</span>
				{notice.body && (
					<span className={styles.body}>{notice.body}</span>
				)}
				<span className={styles.when}>{when}</span>
			</span>
		</>
	);

	return (
		<li
			className={styles.notice}
			data-seen={!isPending(notice) || undefined}
		>
			<div className={styles.line}>
				{onOpen ? (
					<button
						className={styles.open}
						onClick={onOpen}
						type='button'
					>
						{content}
					</button>
				) : (
					<div className={styles.open}>{content}</div>
				)}
				<span className={styles.actions}>
					{paneId && (
						<Button
							aria-expanded={reply !== null}
							icon='reply'
							iconOnly
							onClick={() => setReply(reply === null ? '' : null)}
							size='sm'
							title={texts.reply}
							variant='ghost'
						>
							{texts.replyTo(notice.title)}
						</Button>
					)}
					<Button
						icon='close'
						iconOnly
						onClick={() => dismiss(notice.id)}
						size='sm'
						variant='ghost'
					>
						{texts.dismiss(notice.title)}
					</Button>
				</span>
			</div>
			{reply !== null && (
				<form
					className={styles.reply}
					onSubmit={(event) => {
						event.preventDefault();
						send();
					}}
				>
					<Textarea
						aria-label={texts.replyTo(notice.title)}
						data-takes-files
						onChange={(event) =>
							setReply(event.currentTarget.value)
						}
						onKeyDown={(event) => {
							if (
								event.key === 'Enter' &&
								!event.shiftKey &&
								!event.nativeEvent.isComposing
							) {
								event.preventDefault();
								send();
							}
							// only what was started here is left, not the panel
							if (event.key === 'Escape') {
								event.preventDefault();
								event.stopPropagation();
								setReply(null);
							}
						}}
						placeholder={texts.replyHint}
						ref={takeKeyboard}
						rows={2}
						value={reply}
					/>
					<Button
						disabled={reply.trim() === ''}
						icon='send'
						size='sm'
						type='submit'
					>
						{texts.send}
					</Button>
				</form>
			)}
		</li>
	);
};
