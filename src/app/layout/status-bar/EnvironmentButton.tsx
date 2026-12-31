import { DropdownMenu, Icon } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { MenuEntry } from '../../features/menus/menu.model.ts';
import { variablesAskAtom } from '../../features/variables/variables.store.ts';
import { viewOf } from '../../features/viewers/language.model.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import styles from './StatusBar.module.css';

/**
 * The environment requests are made against, while a file of requests is on show.
 * Pressed, another one is chosen.
 *
 * @returns environment button; nothing for any other file
 */
export const EnvironmentButton = () => {
	const texts = useAppTexts().http;
	const path = useAtomValue(activePaneAtom)?.document?.path;
	const http = useAtomValue(configOf('http'))?.http;
	const updateConfig = useSetAtom(updateConfigAtom);
	const ask = useSetAtom(variablesAskAtom);

	if (!http || !path || viewOf(path) !== 'http') return null;

	const names = http.environments.map(({ name }) => name);
	const active = names.includes(http.activeEnvironment)
		? http.activeEnvironment
		: '';
	const use = (name: string) =>
		void updateConfig((held) => ({
			...held,
			http: { ...held.http, activeEnvironment: name },
		}));

	return (
		<DropdownMenu
			align='end'
			label={texts.environmentOf(active || texts.noEnvironment)}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.environmentOf(
						active || texts.noEnvironment,
					)}
					className={styles.item}
					type='button'
				>
					<Icon name='variable' size='sm' />
					<span className={styles.itemText}>
						{active || texts.noEnvironment}
					</span>
				</button>
			)}
		>
			{['', ...names].map((name) => (
				<MenuEntry
					key={name}
					// the one in use carries the check: the others keep its place
					leading={
						name === active ? (
							<Icon name='check' size='sm' />
						) : (
							<span />
						)
					}
					onSelect={() => use(name)}
				>
					{name || texts.noEnvironment}
				</MenuEntry>
			))}
			<MenuEntry
				icon={MENU_ICONS.edit}
				onSelect={() => ask({ environment: active })}
			>
				{texts.variables}
			</MenuEntry>
		</DropdownMenu>
	);
};
