import { errorWords } from '../../ipc/error-words.ts';
import {
	Alert,
	Button,
	Dialog,
	Field,
	FormDialog,
	Input,
	Select,
	Textarea,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type OwnTool, type ToolCall } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { CodeView } from '../viewers/code/CodeView.tsx';
import { changeAccessAtom, claudeFolderAtom } from './claude.store.ts';
import styles from './Claude.module.css';
import { canSendFiles, inputOf } from './tools.model.ts';
import { editToolAtom, loadToolsAtom, trustToolAtom } from './tools.store.ts';

interface ToolDialogProps {
	onClose: () => void;
	tool: OwnTool;
}

/**
 * The code of a tool and what it may do, for the person to say yes to both. What is
 * said yes to is what is on show: if the file changed meanwhile, it stays off.
 *
 * @param props - tool dialog props
 *
 * @returns approve dialog
 */
export const ApproveDialog = ({ onClose, tool }: ToolDialogProps) => {
	const texts = useAppTexts().ownTools;
	const folder = useAtomValue(claudeFolderAtom);
	const change = useSetAtom(changeAccessAtom);
	const trust = useSetAtom(trustToolAtom);
	const { hosts, secrets, files } = tool.declared.permissions;

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				await trust({ file: tool.file, hash: tool.hash });
				if (folder)
					await change(({ tools }) => ({
						tools: [...new Set([...tools, tool.file])],
					}));
			}}
			open
			size='lg'
			submitLabel={folder ? texts.approveOn : texts.approve}
			title={texts.approveTitle(tool.declared.name)}
		>
			<div className={styles.form}>
				{tool.trust === 'changed' && (
					<Alert tone='warning'>{texts.changedHint}</Alert>
				)}
				<p className={styles.plain}>{tool.declared.description}</p>
				<dl className={styles.permissions}>
					<div>
						<dt>{texts.hosts}</dt>
						<dd>{hosts.join(', ') || texts.none}</dd>
					</div>
					<div>
						<dt>{texts.secrets}</dt>
						<dd>{secrets.join(', ') || texts.none}</dd>
					</div>
					<div>
						<dt>{texts.files}</dt>
						<dd>{files ? texts.filesOn : texts.none}</dd>
					</div>
				</dl>
				{canSendFiles(tool) && (
					<Alert tone='danger'>
						{texts.sendsFiles(hosts.join(', '))}
					</Alert>
				)}
				<div className={styles.code}>
					<CodeView
						labels={{ editor: texts.codeOf(tool.file) }}
						path={tool.file}
						readOnly
						text={tool.code}
					/>
				</div>
			</div>
		</FormDialog>
	);
};

/**
 * Tries a tool in the folder of a harness: what it is given is written in a form, and
 * what it answers is what an agent would get.
 *
 * @param props - tool dialog props
 * @param props.folder - the folder of the harness
 *
 * @returns try dialog
 */
export const TryDialog = ({
	folder,
	onClose,
	tool,
}: ToolDialogProps & { folder: string }) => {
	const texts = useAppTexts().ownTools;
	const [written, setWritten] = useState<Record<string, string>>({});
	const [called, setCalled] = useState<ToolCall | null>(null);
	const [problem, setProblem] = useState('');
	const [isRunning, setRunning] = useState(false);
	const write = (name: string, value: string) =>
		setWritten((held) => ({ ...held, [name]: value }));

	const run = async () => {
		setProblem('');
		setRunning(true);

		try {
			let input: Record<string, unknown>;

			try {
				input = inputOf(tool, written);
			} catch (error) {
				return setProblem(texts.wrongInput((error as Error).message));
			}

			setCalled(await ipc().tools.call(tool.file, input, folder));
		} catch (error) {
			setProblem(errorWords(error));
		} finally {
			setRunning(false);
		}
	};

	return (
		<Dialog
			footer={
				<Button loading={isRunning} onClick={() => void run()}>
					{texts.run}
				</Button>
			}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			open
			title={texts.tryTitle(tool.declared.name)}
		>
			<div className={styles.form}>
				{Object.entries(tool.declared.input).map(
					([name, { description, optional, type }]) => {
						const value = written[name] ?? '';
						const isLong = type === 'array' || type === 'object';

						return (
							<Field
								hint={description ?? (isLong ? 'JSON' : type)}
								key={name}
								label={name}
								optional={optional}
							>
								{type === 'boolean' ? (
									<Select
										onChange={(event) =>
											write(name, event.target.value)
										}
										options={[
											{ label: '–', value: '' },
											{ label: 'true', value: 'true' },
											{ label: 'false', value: 'false' },
										]}
										value={value}
									/>
								) : isLong ? (
									<Textarea
										className={styles.mono}
										onChange={(event) =>
											write(name, event.target.value)
										}
										rows={3}
										spellCheck={false}
										value={value}
									/>
								) : (
									<Input
										onChange={(event) =>
											write(name, event.target.value)
										}
										spellCheck={false}
										value={value}
									/>
								)}
							</Field>
						);
					},
				)}
				{problem && <Alert tone='danger'>{problem}</Alert>}
				{called && (
					<div
						className={styles.result}
						data-ok={called.error === null}
						role='status'
					>
						<span className={styles.note}>
							{texts.took(called.elapsedMs)}
						</span>
						<pre>{called.error ?? called.output}</pre>
						{called.logs.length > 0 && (
							<pre className={styles.logs}>
								{called.logs.join('\n')}
							</pre>
						)}
					</div>
				)}
			</div>
		</Dialog>
	);
};

/**
 * Asks the name of a new tool, makes its file from an example and opens it.
 *
 * @param props - new tool dialog props
 * @param props.onClose - called when it is closed
 *
 * @returns new tool dialog
 */
export const NewToolDialog = ({ onClose }: { onClose: () => void }) => {
	const texts = useAppTexts().ownTools;
	const load = useSetAtom(loadToolsAtom);
	const edit = useSetAtom(editToolAtom);
	const [name, setName] = useState('');
	const isName = /^[a-z][\d_a-z]{0,47}$/u.test(name);

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				if (!isName) throw new Error(texts.nameHint);

				const path = await ipc().tools.create(name);

				await load();
				edit(path);
			}}
			open
			submitLabel={texts.create}
			title={texts.add}
		>
			<Field hint={texts.nameHint} label={texts.name} required>
				<Input
					onChange={(event) => setName(event.target.value)}
					placeholder='read_ticket'
					required
					spellCheck={false}
					value={name}
				/>
			</Field>
		</FormDialog>
	);
};

/** What opens the dialog that makes a tool. */
export const NewToolButton = () => {
	const texts = useAppTexts().ownTools;
	const [isOpen, setOpen] = useState(false);

	return (
		<>
			<Button
				icon='plus'
				onClick={() => setOpen(true)}
				variant='outlined'
			>
				{texts.add}
			</Button>
			{isOpen && <NewToolDialog onClose={() => setOpen(false)} />}
		</>
	);
};
