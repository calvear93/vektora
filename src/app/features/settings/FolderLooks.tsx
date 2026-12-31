import { Button, SettingsGroup, SettingsRow, Switch } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { LookMark } from '../look/LookMark.tsx';
import { folderName, isTabColor } from '../workspace/tabs.model.ts';
import { colorProps } from '../workspace/tabs/tab-color.model.ts';
import { forgetLook, ownLook } from '../workspace/folder-look.model.ts';
import {
	keepStart,
	NO_FOLDER_START,
	startOfFolder,
} from '../workspace/folder-start.model.ts';
import { type FolderLook } from '../../ipc/ipc.model.ts';
import styles from './FolderLooks.module.css';

/**
 * The folders whose tabs open with a look of their own, to see them and forget them.
 *
 * @returns folder looks
 */
export const FolderLooks = () => {
	const texts = useAppTexts().interface;
	const { agentBar } = useAppTexts();
	const config = useAtomValue(draftOf('agents', 'folderLooks', 'window'));
	const starts = config?.agents.starts ?? {};
	const looks: FolderLook[] = [
		...(config?.folderLooks ?? []),
		// one that only says what is opened there starts with
		...Object.keys(starts)
			.filter((path) => !ownLook(config?.folderLooks ?? [], path))
			.map((path) => ({ color: '', icon: '', name: '', path })),
	];
	/** What Claude starts with there, in words. */
	const startsWith = (path: string) => {
		const { effort, model } = startOfFolder(starts, path);

		return [
			model.charAt(0).toUpperCase() + model.slice(1),
			effort && (agentBar.efforts[effort] ?? effort),
		]
			.filter(Boolean)
			.join(', ');
	};
	const isKept = config?.window.keepTabLook === true;
	const updateConfig = useSetAtom(updateDraftAtom);
	const forget = (path: string) =>
		void updateConfig((current) => ({
			...current,
			folderLooks: forgetLook(current.folderLooks, path),
			agents: {
				...current.agents,
				starts: keepStart(
					current.agents.starts,
					path,
					NO_FOLDER_START,
				),
			},
		}));

	return (
		<SettingsGroup title={texts.folderLooks}>
			<SettingsRow hint={texts.keepTabLookHint} label={texts.keepTabLook}>
				<Switch
					checked={isKept}
					onChange={(event) => {
						const keepTabLook = event.target.checked;

						void updateConfig((current) => ({
							...current,
							window: { ...current.window, keepTabLook },
						}));
					}}
				/>
			</SettingsRow>
			<p className={styles.hint}>
				{looks.length > 0
					? texts.folderLooksHint
					: isKept
						? texts.folderLooksNone
						: texts.folderLooksEmpty}
			</p>
			{looks.length > 0 && (
				<ul className={styles.list}>
					{looks.map(({ color, icon, name, path }) => (
						<li key={path}>
							<span
								className={styles.mark}
								{...colorProps(
									isTabColor(color) ? color : undefined,
								)}
							>
								<LookMark icon={icon || 'folder'} />
							</span>
							<span className={styles.text}>
								<b>
									{name || folderName(path)}
									{startsWith(path) && (
										<span className={styles.start}>
											{startsWith(path)}
										</span>
									)}
								</b>
								<small title={path}>{path}</small>
							</span>
							<Button
								icon='trash'
								iconOnly
								onClick={() => forget(path)}
								size='sm'
								variant='ghost'
							>
								{texts.folderLookForget(folderName(path))}
							</Button>
						</li>
					))}
				</ul>
			)}
		</SettingsGroup>
	);
};
