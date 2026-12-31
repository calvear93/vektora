import {
	Icon,
	type IconName,
	Popover,
	Tooltip,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Driven } from './drive.model.ts';
import { drivenAtom } from './drive.store.ts';
import styles from './DriveLog.module.css';

const ICONS: Record<string, IconName> = {
	go_to_tab: 'arrow-right',
	leave_notice: 'bell',
	list_open: 'layers',
	name_tab: 'edit',
	open_file: 'file',
	read_terminal: 'eye',
	run_in_terminal: 'play',
	send_request: 'send',
	show_changes: 'git-branch',
	show_panel: 'panel-right',
	write_in_terminal: 'terminal',
};

/**
 * What Claude did in the app from a terminal, behind a button of its bar: also what the
 * person did not let it do.
 *
 * @param props - drive log props
 * @param props.paneId - the terminal
 *
 * @returns drive log; nothing until Claude does something
 */
export const DriveLog = ({ paneId }: { paneId: string }) => {
	const texts = useAppTexts().drive;
	const { locale } = useLocale();
	const log = useAtomValue(drivenAtom)[paneId];

	if (!log?.length) return null;

	const timeOf = ({ at }: Driven) =>
		new Date(at).toLocaleTimeString(locale, { timeStyle: 'short' });

	return (
		<Popover
			align='end'
			className={styles.panel}
			label={texts.title}
			renderTrigger={(trigger) => (
				<Tooltip content={texts.title}>
					<button
						{...trigger}
						className={styles.trigger}
						type='button'
					>
						<Icon name='sparkles' size='sm' />
						{log.length}
					</button>
				</Tooltip>
			)}
		>
			<h3 className={styles.title}>{texts.title}</h3>
			<ol className={styles.log}>
				{log.map((entry) => (
					<li data-state={entry.state} key={entry.id}>
						<Icon
							name={ICONS[entry.name] ?? 'sparkles'}
							size='sm'
						/>
						<span className={styles.what}>
							<b>{texts.did[entry.name] ?? entry.name}</b>
							{entry.what && <code>{entry.what}</code>}
						</span>
						<span className={styles.when}>
							{entry.state !== 'done' && (
								<em>{texts.states[entry.state]}</em>
							)}
							<time>{timeOf(entry)}</time>
						</span>
					</li>
				))}
			</ol>
		</Popover>
	);
};
