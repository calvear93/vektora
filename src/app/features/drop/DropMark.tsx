import { Icon, type IconName } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { nameOf } from '../files/files.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { type DropPlace } from './drop.model.ts';
import { heldFilesAtom } from './drop.store.ts';
import styles from './DropMark.module.css';

const ICONS: Record<DropPlace['kind'], IconName> = {
	agent: 'messages-square',
	field: 'edit',
	folder: 'folder',
	open: 'file',
	terminal: 'terminal',
};

/** What is lower than this has no room for words inside it. */
const LOW = 64;

/**
 * What lights up while files are held over the app: the place they would go to, and what
 * will be done with them there.
 *
 * @returns the mark; nothing while none are held, or where they cannot be let go
 */
export const DropMark = () => {
	const { drop: texts, system } = useAppTexts();
	const held = useAtomValue(heldFilesAtom);
	const { tabs } = useAtomValue(workspaceAtom);

	if (!held?.place) return null;

	const { box, count, place } = held;

	if (!box)
		return (
			<div aria-hidden className={styles.window} data-drop='window'>
				<div className={styles.card}>
					<Icon name='folder' size='lg' />
					<strong className={styles.title}>{system.dropTitle}</strong>
					<span className={styles.hint}>{system.dropHint}</span>
				</div>
			</div>
		);

	const nameOfPane = (paneId: string) =>
		tabs.flatMap(({ panes }) => panes).find(({ id }) => id === paneId)
			?.title ?? '';
	const label =
		place.kind === 'agent'
			? texts.toAgent(count, nameOfPane(place.paneId))
			: place.kind === 'terminal'
				? texts.toTerminal(count)
				: place.kind === 'field'
					? texts.toField(count)
					: place.kind === 'open'
						? texts.toOpen
						: place.isMove
							? texts.toMove(nameOf(place.path))
							: texts.toCopy(count, nameOf(place.path));
	const isLow = box.height < LOW;
	const isAtEnd = box.left > window.innerWidth / 2;

	return (
		// over a dialog too, which is over the rest of the page
		<div
			className={styles.layer}
			popover='manual'
			ref={(layer) => layer?.showPopover?.()}
		>
			<div
				aria-hidden
				className={styles.mark}
				data-drop={place.kind}
				style={box}
			/>
			<div
				aria-hidden
				className={styles.label}
				data-low={isLow || undefined}
				style={
					isLow
						? {
								top: Math.min(
									box.top + box.height + 6,
									window.innerHeight - 48,
								),
								...(isAtEnd
									? {
											right:
												window.innerWidth -
												box.left -
												box.width,
										}
									: { left: Math.max(box.left, 8) }),
							}
						: {
								top: box.top + box.height / 2,
								left: Math.min(
									Math.max(box.left + box.width / 2, 170),
									window.innerWidth - 170,
								),
							}
				}
			>
				<Icon name={ICONS[place.kind]} size='sm' />
				<span>{label}</span>
			</div>
		</div>
	);
};
