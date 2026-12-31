import {
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type ExplorerEntries } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import styles from './ExplorerSettings.module.css';

/**
 * «Open with Vektora» in the file manager of Windows: the entry of its classic menu, and
 * the one of the first menu of Windows 11. What they say is asked to the system, which is
 * where they are; nothing is drawn where there is no such file manager.
 *
 * @returns the settings of the file manager
 */
export const ExplorerSettings = () => {
	const texts = useAppTexts().explorer;
	const dialogs = useDialogs();
	const [entries, setEntries] = useState<ExplorerEntries | null>(null);
	const [changing, setChanging] = useState<'classic' | 'modern' | null>(null);

	useEffect(() => {
		let isOn = true;

		void ipc()
			.explorerEntries()
			.then(
				(now) => {
					if (isOn) setEntries(now);
				},
				() => undefined,
			);

		return () => {
			isOn = false;
		};
	}, []);

	if (!entries) return null;

	const change = async (entry: 'classic' | 'modern', isWanted: boolean) => {
		if (entry === 'modern' && isWanted) {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.add,
				title: texts.addTitle,
				message: (
					<span className={styles.ask}>
						<span>{texts.addPackage}</span>
						{entries.needsCertificate && (
							<span>{texts.addCertificate}</span>
						)}
						<span>{texts.addUndo}</span>
					</span>
				),
			});

			if (!isSure) return;
		}

		setChanging(entry);

		try {
			setEntries(await ipc().explorerSet(entry, isWanted, texts.label));
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
			// part of it may have been done: what there is, is asked again
			setEntries(
				await ipc()
					.explorerEntries()
					.catch(() => entries),
			);
		}

		setChanging(null);
	};

	return (
		<SettingsGroup title={texts.group}>
			<SettingsRow hint={texts.classicHint} label={texts.classic}>
				<Switch
					checked={entries.classic}
					disabled={changing !== null}
					onChange={(event) =>
						void change('classic', event.target.checked)
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={entries.canBeModern ? texts.modernHint : texts.noModern}
				label={texts.modern}
			>
				<Switch
					checked={entries.modern}
					disabled={
						changing !== null ||
						(!entries.canBeModern && !entries.modern)
					}
					onChange={(event) =>
						void change('modern', event.target.checked)
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
