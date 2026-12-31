import { Icon, useLocale } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { lastCommandsAtom } from '../../features/terminal/last-command.store.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { durationParts } from './status.model.ts';
import styles from './StatusBar.module.css';

/**
 * How the last command of the current terminal went, and how long it took: for a
 * shell that marks where its commands end.
 *
 * @returns last command status; nothing until one ended
 */
export const LastCommandStatus = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const pane = useAtomValue(activePaneAtom);
	const last = useAtomValue(lastCommandsAtom)[pane?.id ?? ''];

	if (!last) return null;

	const hasFailed = Boolean(last.code);
	const took = durationParts(last.elapsed)
		.map(({ unit, value }) =>
			new Intl.NumberFormat(locale, {
				style: 'unit',
				unit,
				unitDisplay: 'narrow',
			}).format(value),
		)
		.join(' ');

	return (
		<span
			className={styles.count}
			data-failed={hasFailed || undefined}
			title={
				hasFailed
					? texts.commandFailed(last.code ?? 0, took)
					: texts.commandDone(took)
			}
		>
			<Icon name={hasFailed ? 'close' : 'check'} size='sm' />
			{took}
		</span>
	);
};
