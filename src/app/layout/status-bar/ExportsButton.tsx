import { Icon } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { totalOf } from '../../features/data/export/export.model.ts';
import {
	exportsAtom,
	exportsOpenAtom,
} from '../../features/data/export/exports.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

/**
 * How far the tables that are being taken to a file are. Pressed, it shows them all.
 *
 * @returns exports button; nothing while none goes, waits or was cut
 */
export const ExportsButton = () => {
	const texts = useAppTexts().data.exports;
	const jobs = useAtomValue(exportsAtom).filter(
		({ state }) => state !== 'done',
	);
	const open = useSetAtom(exportsOpenAtom);

	if (jobs.length === 0) return null;

	const running = jobs.filter(({ state }) => state === 'running');
	const hasCut = jobs.some(({ state }) => state === 'failed');
	const [only] = running;
	const total = running.length === 1 ? totalOf(only!) : undefined;

	return (
		<button
			aria-label={texts.title}
			className={styles.item}
			data-kind='exports'
			data-usage={hasCut ? 'warning' : undefined}
			onClick={() => open(true)}
			title={hasCut ? texts.someCut : texts.title}
			type='button'
		>
			<Icon
				name={
					hasCut
						? 'alert-triangle'
						: running.length > 0
							? 'download'
							: 'pause'
				}
				size='sm'
			/>
			<span>
				{total
					? `${Math.floor((only!.rows / total) * 100)} %`
					: jobs.length}
			</span>
		</button>
	);
};
