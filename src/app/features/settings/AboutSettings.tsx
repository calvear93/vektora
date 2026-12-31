import { Button, CopyButton, SettingsGroup, SettingsRow } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { type SystemInfo } from '../../ipc/ipc.model.ts';
import { configInfoAtom } from '../../store/config.store.ts';
import { providersAtom } from '../agents/agents.store.ts';
import { BUILD, detailsOf } from './about.model.ts';
import styles from './AboutSettings.module.css';

const day = (at: string) =>
	at && new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });

/**
 * What this installation is: its version and what it runs on, to be copied when a problem
 * is told, its licenses and where its settings are.
 *
 * @returns what the app says of itself
 */
export const AboutSettings = () => {
	const { about } = useAppTexts();
	const info = useAtomValue(configInfoAtom);
	const claude = useAtomValue(providersAtom)?.find(
		({ id }) => id === 'claude',
	);
	const [system, setSystem] = useState<SystemInfo>();

	useEffect(() => {
		let isHere = true;

		void (async () => {
			try {
				const told = await ipc().systemInfo();

				if (isHere) setSystem(told);
			} catch {
				// what is not known is not shown
			}
		})();

		return () => {
			isHere = false;
		};
	}, []);

	if (!info) return null;

	const facts = [
		[about.version, info.version],
		[about.commit, BUILD.commit],
		[about.built, day(BUILD.at)],
		[about.system, system?.system ?? ''],
		[about.webview, system?.webview ?? ''],
		[about.claude, claude?.version ?? ''],
	] as const;

	return (
		<>
			<header className={styles.head}>
				<img alt='' src='/icon.svg' />
				<div>
					<h3>Vektora</h3>
					<p>{about.what}</p>
				</div>
			</header>
			<SettingsGroup title={about.groupVersion}>
				{facts
					.filter(([, value]) => value)
					.map(([label, value]) => (
						<SettingsRow key={label} label={label}>
							<span className={styles.value}>{value}</span>
						</SettingsRow>
					))}
				<SettingsRow hint={about.detailsHint} label={about.details}>
					<CopyButton
						iconOnly={false}
						labels={{ copy: about.copy }}
						value={detailsOf(facts)}
						variant='outlined'
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={about.groupMore}>
				<SettingsRow hint={about.licenseHint} label={about.license}>
					<span className={styles.value}>MIT-0</span>
				</SettingsRow>
				<SettingsRow hint={info.path} label={about.folder}>
					<Button
						icon='folder-open'
						onClick={() =>
							void ipc()
								.files.reveal(info.path)
								.catch(() => undefined)
						}
						size='sm'
						variant='outlined'
					>
						{about.open}
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
