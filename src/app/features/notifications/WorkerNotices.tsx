import { Icon } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { roleFor } from '../agents/avatar/avatar.model.ts';
import { isPending, type Notice } from './notifications.model.ts';
import styles from './Notices.module.css';

export interface WorkerNoticesProps {
	/** The notices of the subagents of one tab, the newest first. */
	notices: readonly Notice[];
	/** When each happened, as it is read. */
	when: (notice: Notice) => string;
	/** Goes to their agent; none when there is nothing to do. */
	onOpen?: () => void;
}

/**
 * The subagents of an agent that ended, in one row that opens: they are there to be
 * looked at, under what does call for the person.
 *
 * @param props - worker notices props
 *
 * @returns worker notices
 */
export const WorkerNotices = ({
	notices,
	onOpen,
	when,
}: WorkerNoticesProps) => {
	const texts = useAppTexts().notices;
	const [isOpen, setOpen] = useState(false);
	const last = notices.at(0);

	if (!last) return null;

	const isAlone = notices.length === 1;

	return (
		<li
			className={styles.notice}
			data-seen={!notices.some(isPending) || undefined}
			data-workers={notices.length}
		>
			<button
				aria-expanded={isAlone ? undefined : isOpen}
				className={styles.open}
				onClick={isAlone ? onOpen : () => setOpen(!isOpen)}
				type='button'
			>
				<AgentAvatar
					figure={roleFor(last.worker ?? '')}
					mood='idle'
					size={20}
				/>
				<span className={styles.text}>
					<span className={styles.name}>
						{isAlone ? last.title : texts.workers(notices.length)}
					</span>
					<span className={styles.body}>
						{isAlone ? last.body : last.title}
					</span>
					<span className={styles.when}>{when(last)}</span>
				</span>
				{!isAlone && (
					<Icon
						name={isOpen ? 'chevron-up' : 'chevron-down'}
						size='sm'
					/>
				)}
			</button>
			{isOpen && !isAlone && (
				<ul className={styles.workers}>
					{notices.map((notice) => (
						<li key={notice.id}>
							<AgentAvatar
								figure={roleFor(notice.worker ?? '')}
								mood='idle'
								size={20}
							/>
							<span className={styles.text}>
								<span>{notice.title}</span>
								{notice.body && (
									<span className={styles.body}>
										{notice.body}
									</span>
								)}
							</span>
							<span className={styles.when}>{when(notice)}</span>
						</li>
					))}
				</ul>
			)}
		</li>
	);
};
