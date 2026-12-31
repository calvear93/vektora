import { Button, type IconName, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type EditorConfig } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { parentOf } from '../../files/files.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';
import { totalsOf } from '../code/change-gutter.model.ts';
import { type ShownChanges } from '../code/CodeViewer.tsx';
import { BarTools } from '../shell/BarTools.tsx';
import { type Against } from './file-base.hook.ts';
import styles from './GitTools.module.css';

/** How many branches and commits are offered to compare with. */
const OFFERED = 12;

export interface GitToolsProps {
	against: Against | null;
	changes: ShownChanges;
	path: string;
	/** Asks for the authors of a file so long that they are not asked for by themselves. */
	onAskAuthors?: () => void;
	onCompare: (against: Against) => void;
}

/**
 * What git says of the file on show, in its bar: how much it changed, the way to each
 * change, whether what changed and who wrote it are shown in the text, and what it is
 * compared with.
 *
 * @param props - git tools props
 *
 * @returns git tools
 */
export const GitTools = ({
	against,
	changes: { changes, go, isTooLong },
	onAskAuthors,
	onCompare,
	path,
}: GitToolsProps) => {
	const texts = useAppTexts().viewers.git;
	const config = useAtomValue(configOf('editor', 'keybindings'));
	const updateConfig = useSetAtom(updateConfigAtom);
	const editor = config?.editor;
	const keys = config?.keybindings;
	const { added, changed, removed } = totalsOf(changes);
	const turn = (name: keyof EditorConfig) =>
		void updateConfig((current) => ({
			...current,
			editor: { ...current.editor, [name]: !current.editor[name] },
		}));
	const hint = (label: string, action: string) =>
		[label, shortcutLabel(keys?.[action])].filter(Boolean).join(' · ');

	const askCompare = async (at: HTMLElement) => {
		const dir = parentOf(path);
		const [branches, commits] = await Promise.all([
			ipc()
				.git.branches(dir)
				.catch(() => []),
			ipc()
				.git.fileLog(dir, path, OFFERED)
				.catch(() => []),
		]);
		const choice = (
			label: string,
			ref: string | null,
			icon: IconName,
			id = label,
		): MenuItem => ({
			id: `against-${id}`,
			checked: (against?.at ?? null) === ref,
			icon,
			label,
			onSelect: () => onCompare({ at: ref, label }),
		});
		const others = branches.filter(({ current }) => !current);

		showMenu(
			at,
			[
				choice(texts.staged, null, MENU_ICONS.stage),
				choice(texts.lastCommit, 'HEAD', 'git-commit'),
				...(others.length > 0
					? ([
							{
								type: 'submenu',
								icon: 'git-branch',
								label: texts.branch,
								items: others
									.slice(0, OFFERED)
									.map(({ name }) =>
										choice(name, name, 'git-branch'),
									),
							},
						] satisfies MenuItem[])
					: []),
				...(commits.length > 0
					? ([
							{
								type: 'submenu',
								icon: MENU_ICONS.history,
								label: texts.commit,
								items: commits.map(({ hash, subject }) =>
									choice(
										`${hash.slice(0, 7)} ${subject.slice(0, 60)}`,
										hash,
										'git-commit',
										hash,
									),
								),
							},
						] satisfies MenuItem[])
					: []),
				{ type: 'separator' },
				{
					id: 'author-in-line',
					checked: editor?.authorInLine ?? false,
					icon: MENU_ICONS.authors,
					label: texts.inLine,
					onSelect: () => turn('authorInLine'),
				},
			],
			{ label: texts.compare },
		);
	};

	return (
		<BarTools>
			<div className={styles.tools} data-git-tools=''>
				{isTooLong && (
					<Tooltip content={texts.tooLongHint}>
						<span className={styles.note}>{texts.tooLong}</span>
					</Tooltip>
				)}
				{changes.length > 0 && (
					<>
						<Tooltip
							content={texts.totals(added, changed, removed)}
							describes={false}
						>
							<span
								aria-label={texts.totals(
									added,
									changed,
									removed,
								)}
								className={styles.totals}
								role='img'
							>
								{added > 0 && (
									<span data-kind='added'>+{added}</span>
								)}
								{changed > 0 && (
									<span data-kind='changed'>~{changed}</span>
								)}
								{removed > 0 && (
									<span data-kind='removed'>−{removed}</span>
								)}
							</span>
						</Tooltip>
						<Tooltip
							content={hint(texts.previous, 'previousChange')}
							describes={false}
						>
							<Button
								icon='arrow-up'
								iconOnly
								onClick={() => go(-1)}
								size='sm'
								variant='ghost'
							>
								{texts.previous}
							</Button>
						</Tooltip>
						<Tooltip
							content={hint(texts.next, 'nextChange')}
							describes={false}
						>
							<Button
								icon='arrow-down'
								iconOnly
								onClick={() => go(1)}
								size='sm'
								variant='ghost'
							>
								{texts.next}
							</Button>
						</Tooltip>
					</>
				)}
				<Tooltip
					content={hint(texts.inline, 'toggleChanges')}
					describes={false}
				>
					<Button
						aria-pressed={editor?.inlineChanges ?? false}
						icon='file-diff'
						iconOnly
						onClick={() => turn('inlineChanges')}
						size='sm'
						variant='ghost'
					>
						{texts.inline}
					</Button>
				</Tooltip>
				<Tooltip
					content={hint(texts.authors, 'toggleAuthors')}
					describes={false}
				>
					<Button
						aria-pressed={editor?.authorColumn ?? false}
						icon='users'
						iconOnly
						onClick={() => turn('authorColumn')}
						size='sm'
						variant='ghost'
					>
						{texts.authors}
					</Button>
				</Tooltip>
				{onAskAuthors && (
					<Button
						onClick={onAskAuthors}
						size='sm'
						title={texts.askAuthorsHint}
						variant='ghost'
					>
						{texts.askAuthors}
					</Button>
				)}
				<Tooltip
					describes={false}
					content={
						against?.at
							? `${texts.compare}: ${against.label}`
							: texts.compare
					}
				>
					<Button
						className={against?.at ? styles.against : undefined}
						icon='git-compare'
						iconOnly={!against?.at}
						onClick={({ currentTarget }) =>
							void askCompare(currentTarget)
						}
						size='sm'
						variant='ghost'
					>
						{against?.at ? against.label : texts.compare}
					</Button>
				</Tooltip>
			</div>
		</BarTools>
	);
};
