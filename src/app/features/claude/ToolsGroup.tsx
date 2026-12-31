import {
	Badge,
	type BadgeProps,
	Button,
	DropdownMenu,
	SettingsGroup,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type OwnTool, type ToolTrust } from '../../ipc/ipc.model.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry } from '../menus/menu.model.ts';
import {
	accessAtom,
	changeAccessAtom,
	claudeFolderAtom,
} from './claude.store.ts';
import styles from './Claude.module.css';
import { ApproveDialog, NewToolButton, TryDialog } from './ToolDialogs.tsx';
import {
	editToolAtom,
	loadToolsAtom,
	ownToolsAtom,
	trustToolAtom,
} from './tools.store.ts';

const TONES: Record<ToolTrust, BadgeProps['tone']> = {
	approved: 'success',
	broken: 'danger',
	changed: 'warning',
	new: 'neutral',
};

/** What a tool may do, in a line. */
const useReach = () => {
	const texts = useAppTexts().ownTools;

	return ({ declared: { permissions } }: OwnTool) =>
		[
			...permissions.hosts,
			...(permissions.secrets.length > 0
				? [texts.usesSecrets(permissions.secrets.join(', '))]
				: []),
			...(permissions.files ? [texts.readsFiles] : []),
		].join(' · ') || texts.nothing;
};

/**
 * The tools the person wrote for their agents. Each is off until they say yes to its
 * code, and a harness only gets the ones that are turned on for it.
 *
 * @returns tools group
 */
export const ToolsGroup = () => {
	const texts = useAppTexts().ownTools;
	const folder = useAtomValue(claudeFolderAtom);
	const tools = useAtomValue(ownToolsAtom);
	const access = useAtomValue(accessAtom);
	const load = useSetAtom(loadToolsAtom);
	const change = useSetAtom(changeAccessAtom);
	const trust = useSetAtom(trustToolAtom);
	const edit = useSetAtom(editToolAtom);
	const reach = useReach();
	const [shown, setShown] = useState<{
		tool: OwnTool;
		what: 'approve' | 'try';
	} | null>(null);
	const close = () => setShown(null);
	const { items, paging } = usePages(tools ?? []);
	const given = (tools ?? []).filter(
		({ file, trust: state }) =>
			state === 'approved' && access.tools.includes(file),
	);

	useEffect(() => {
		void load();
		// the file is changed in the editor, or out of the app
		globalThis.addEventListener('focus', load);

		return () => globalThis.removeEventListener('focus', load);
	}, [load]);

	return (
		<>
			<SettingsGroup title={texts.title}>
				<p className={styles.note}>{texts.hint}</p>
				{folder && given.length > 0 && (
					<p className={styles.note}>
						{texts.weight(
							given.reduce((sum, { tokens }) => sum + tokens, 0),
						)}
					</p>
				)}
				{tools?.length === 0 && (
					<p className={styles.empty}>{texts.empty}</p>
				)}
				<ul className={styles.list}>
					{items.map((tool) => {
						const {
							declared,
							error,
							file,
							path,
							trust: state,
						} = tool;
						const name = declared.name || file;
						const isApproved = state === 'approved';

						return (
							<li className={styles.entry} key={file}>
								<div className={styles.what}>
									<span className={styles.head}>
										<span className={styles.name}>
											{name}
										</span>
										<Badge tone={TONES[state]}>
											{texts.states[state]}
										</Badge>
									</span>
									<span className={styles.plain}>
										{declared.description}
									</span>
									{error ? (
										<span className={styles.answer}>
											{error}
										</span>
									) : (
										<span className={styles.note}>
											{reach(tool)}
										</span>
									)}
								</div>
								<div className={styles.actions}>
									{(state === 'new' ||
										state === 'changed') && (
										<Button
											aria-label={texts.reviewOf(name)}
											onClick={() =>
												setShown({
													tool,
													what: 'approve',
												})
											}
											size='sm'
											variant='outlined'
										>
											{texts.review}
										</Button>
									)}
									{isApproved && folder && (
										<>
											<Button
												aria-label={texts.tryOf(name)}
												onClick={() =>
													setShown({
														tool,
														what: 'try',
													})
												}
												size='sm'
												variant='ghost'
											>
												{texts.try}
											</Button>
											<Switch
												aria-label={texts.giveOf(name)}
												checked={access.tools.includes(
													file,
												)}
												onChange={(event) => {
													const isGiven =
														event.target.checked;

													void change(
														({ tools: held }) => ({
															tools: isGiven
																? [
																		...held,
																		file,
																	]
																: held.filter(
																		(
																			known,
																		) =>
																			known !==
																			file,
																	),
														}),
													);
												}}
											/>
										</>
									)}
									<DropdownMenu
										align='end'
										icon='more'
										label={texts.menuOf(name)}
										variant='ghost'
									>
										<MenuEntry
											icon={MENU_ICONS.edit}
											onSelect={() => edit(path)}
										>
											{texts.edit}
										</MenuEntry>
										{state !== 'new' &&
											state !== 'broken' && (
												<MenuEntry
													icon={MENU_ICONS.revoke}
													onSelect={() =>
														void trust({
															file,
															hash: null,
														})
													}
												>
													{texts.revoke}
												</MenuEntry>
											)}
									</DropdownMenu>
								</div>
							</li>
						);
					})}
				</ul>
				<ListPager {...paging} />
				{!folder && tools && tools.length > 0 && (
					<p className={styles.note}>{texts.placeHint}</p>
				)}
			</SettingsGroup>
			<NewToolButton />
			{shown?.what === 'approve' && (
				<ApproveDialog onClose={close} tool={shown.tool} />
			)}
			{shown?.what === 'try' && (
				<TryDialog folder={folder} onClose={close} tool={shown.tool} />
			)}
		</>
	);
};
