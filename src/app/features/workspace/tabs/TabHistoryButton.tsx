import {
	DropdownMenu,
	DropdownMenuGroup,
	DropdownMenuSeparator,
	formatRelative,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { MenuEntry } from '../../menus/menu.model.ts';
import { tabHistoryAtom } from '../tab-history.store.ts';
import { reopenTabAtom } from '../tab-reopen.store.ts';
import { folderName } from '../tabs.model.ts';
import { ClosedIcon } from './ClosedIcon.tsx';
import styles from './tabs.module.css';

/**
 * The tabs that were closed, the last one first: choosing one opens it again, as it
 * looked and where it was. What ran in it does not come back, and an agent says so.
 *
 * @returns tab history button
 */
export const TabHistoryButton = () => {
	const texts = useAppTexts().tabs;
	const { locale } = useLocale();
	const [history, setHistory] = useAtom(tabHistoryAtom);
	const reopen = useSetAtom(reopenTabAtom);
	// read as the menu opens: a tab does not age while it is looked at
	const [now, setNow] = useState(() => Date.now());

	return (
		<DropdownMenu
			icon='history'
			label={texts.history}
			onOpenChange={(isOpen) => {
				if (isOpen) setNow(Date.now());
			}}
			variant='ghost'
		>
			{history.length === 0 ? (
				<MenuEntry disabled icon={MENU_ICONS.past}>
					{texts.historyEmpty}
				</MenuEntry>
			) : (
				<>
					<DropdownMenuGroup label={texts.history}>
						{history.map(({ at, id, tab, title }) => {
							const [pane] = tab.panes;
							const folder = pane.file ?? pane.cwd;

							return (
								<MenuEntry
									key={id}
									leading={<ClosedIcon tab={tab} />}
									onSelect={() => void reopen(id)}
								>
									<span className={styles.closed}>
										<span className={styles.tabTitle}>
											{title}
										</span>
										<span className={styles.tabPath}>
											{[
												pane.agent
													? texts.historyFresh
													: folder &&
														folderName(folder),
												formatRelative(at, now, locale),
											]
												.filter(Boolean)
												.join(' · ')}
										</span>
									</span>
								</MenuEntry>
							);
						})}
					</DropdownMenuGroup>
					<DropdownMenuSeparator />
					<MenuEntry
						icon={MENU_ICONS.remove}
						onSelect={() => setHistory([])}
						tone='danger'
					>
						{texts.historyClear}
					</MenuEntry>
				</>
			)}
		</DropdownMenu>
	);
};
