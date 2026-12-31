import { Button, Icon, type IconName, Popover, toast, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AgentJobOutput } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { agentJobsAtom, jobsOpenAtom } from '../agents.store.ts';
import { typeLine } from '../bar/agent-send.ts';
import { type AgentJob, jobGroups, jobTime } from './jobs.model.ts';
import styles from './JobsButton.module.css';

/** What opens the list of Claude, where one is stopped. */
const MANAGE = '/tasks';

/** How often what a job writes, and how long it has run, are looked at. */
const LOOKS = 1000;

const ICONS: Record<string, IconName> = {
	shell: 'terminal',
	subagent: 'bot',
};

/** What a job is called: what it is for or, with nothing said, what it runs. */
const nameOf = ({ command, id, text }: AgentJob) => text || command || id;

/** What a job wrote, read again while it runs. */
const useOutput = (agentId: string, job: AgentJob | undefined) => {
	const [read, setRead] = useState<{
		id: string;
		output: AgentJobOutput | null;
	}>();
	const id = job?.id;
	const isRunning = job !== undefined && job.endedAt === undefined;

	useEffect(() => {
		if (id === undefined) return;

		let isGone = false;
		let timer: ReturnType<typeof setTimeout>;
		const look = async () => {
			const output = await ipc()
				.agentJobOutput(agentId, id)
				.catch(() => null);

			if (isGone) return;

			setRead({ id, output });
			if (isRunning) timer = setTimeout(() => void look(), LOOKS);
		};

		void look();

		return () => {
			isGone = true;
			clearTimeout(timer);
		};
	}, [agentId, id, isRunning]);

	return read?.id === id ? read : undefined;
};

interface DetailProps {
	agentId: string;
	job: AgentJob;
	onClose: () => void;
}

const Detail = ({ agentId, job, onClose }: DetailProps) => {
	const texts = useAppTexts().jobs;
	const openDocument = useSetAtom(openDocumentAtom);
	const read = useOutput(agentId, job);
	const output = read?.output;
	const text = output?.text ?? '';
	const screen = useRef<HTMLPreElement>(null);
	const isAtEnd = useRef(true);

	// what it writes is followed, unless the person went back to read
	useEffect(() => {
		const { current } = screen;

		if (current && isAtEnd.current) current.scrollTop = current.scrollHeight;
	}, [text]);

	const copy = (value: string) =>
		void navigator.clipboard
			.writeText(value)
			.then(() => toast(texts.copied, { tone: 'success' }))
			.catch(() => undefined);

	return (
		<section aria-label={nameOf(job)} className={styles.detail}>
			{job.command && (
				<div className={styles.command}>
					<code>{job.command}</code>
					<Button
						icon='copy'
						iconOnly
						onClick={() => copy(job.command)}
						size='sm'
						variant='ghost'
					>
						{texts.copyCommand}
					</Button>
				</div>
			)}
			{output?.isCut && <p className={styles.note}>{texts.cut}</p>}
			<pre
				aria-label={texts.output}
				className={styles.output}
				onScroll={({ currentTarget: { clientHeight, scrollHeight, scrollTop } }) => {
					isAtEnd.current = scrollHeight - scrollTop - clientHeight < 24;
				}}
				ref={screen}
			>
				{text || (read && <span>{texts.empty}</span>)}
			</pre>
			<div className={styles.actions}>
				<Button
					disabled={!text}
					icon='copy'
					onClick={() => copy(text)}
					size='sm'
					variant='outlined'
				>
					{texts.copyOutput}
				</Button>
				<Button
					disabled={!output?.path}
					icon='file'
					onClick={() => {
						if (!output) return;

						openDocument({ path: output.path });
						onClose();
					}}
					size='sm'
					variant='outlined'
				>
					{texts.open}
				</Button>
			</div>
		</section>
	);
};

export interface JobsButtonProps {
	/** The agent, or the terminal Claude was opened in. */
	id: string;
	/** Whether it takes what is written to it. */
	isFree: boolean;
	paneId: string;
}

/**
 * What an agent has in the background, behind a button of its bar: each command and
 * subagent, with what it writes as it writes it.
 *
 * @param props - jobs button props
 *
 * @returns jobs button; nothing until the agent leaves something running
 */
export const JobsButton = ({ id, isFree, paneId }: JobsButtonProps) => {
	const texts = useAppTexts().jobs;
	const jobs = useAtomValue(agentJobsAtom)[id];
	const isOpen = useAtomValue(jobsOpenAtom) === id;
	const setOpenOf = useSetAtom(jobsOpenAtom);
	const setOpen = (isOn: boolean) => setOpenOf(isOn ? id : null);
	const [chosen, setChosen] = useState<string>();
	const [now, setNow] = useState(() => Date.now());
	const count = jobs?.filter(({ endedAt }) => endedAt === undefined).length ?? 0;

	useEffect(() => {
		if (!isOpen) return;

		const tick = () => setNow(Date.now());
		const timer = setInterval(tick, LOOKS);

		tick();

		return () => clearInterval(timer);
	}, [isOpen]);

	if (!jobs?.length) return null;

	const { ended, running } = jobGroups(jobs);
	const all = [...running, ...ended];
	const job = all.find((one) => one.id === chosen) ?? all[0];
	const groups = [
		{ name: texts.running, of: running },
		{ name: texts.ended, of: ended },
	].filter(({ of }) => of.length > 0);

	return (
		<Popover
			align='end'
			className={styles.panel}
			label={texts.title}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(trigger) => (
				<Tooltip content={texts.hint(count)}>
					<button
						{...trigger}
						aria-label={texts.hint(count)}
						className={styles.trigger}
						data-jobs={count}
						type='button'
					>
						<Icon name='layers' size='sm' />
						{count > 0 && count}
					</button>
				</Tooltip>
			)}
		>
			<header className={styles.head}>
				<h3>{texts.title}</h3>
				<Button
					disabled={!isFree}
					onClick={() => {
						setOpen(false);
						typeLine(paneId, MANAGE);
					}}
					size='sm'
					title={isFree ? texts.manageHint : texts.manageBusy}
					variant='ghost'
				>
					{texts.manage}
				</Button>
			</header>
			<div className={styles.body}>
				<nav aria-label={texts.title} className={styles.list}>
					{groups.map(({ name, of }) => (
						<section aria-label={name} key={name}>
							<h4>{name}</h4>
							{of.map((one) => (
								<button
									aria-current={one === job || undefined}
									className={styles.job}
									data-running={one.endedAt === undefined || undefined}
									key={one.id}
									onClick={() => setChosen(one.id)}
									type='button'
								>
									<Icon name={ICONS[one.kind] ?? 'activity'} size='sm' />
									<span title={nameOf(one)}>{nameOf(one)}</span>
									<time>{jobTime(one, now)}</time>
								</button>
							))}
						</section>
					))}
				</nav>
				<Detail
					agentId={id}
					job={job}
					key={job.id}
					onClose={() => setOpen(false)}
				/>
			</div>
		</Popover>
	);
};
