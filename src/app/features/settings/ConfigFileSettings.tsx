import { CopyButton, SettingsGroup, SettingsRow } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configInfoAtom } from '../../store/config.store.ts';
import styles from './TerminalSettings.module.css';

/**
 * The file every setting is in.
 *
 * @returns where the file is
 */
export const ConfigFileSettings = () => {
	const { settings: files } = useAppTexts();
	const info = useAtomValue(configInfoAtom);

	if (!info) return null;

	return (
		<SettingsGroup title={files.groupFile}>
			<SettingsRow hint={files.configFileHint} label={files.configFile}>
				<span className={styles.path}>
					<code>{info.path}</code>
					<CopyButton iconOnly size='sm' value={info.path} />
				</span>
			</SettingsRow>
		</SettingsGroup>
	);
};
