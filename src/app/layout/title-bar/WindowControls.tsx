import { Icon } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import styles from './WindowControls.module.css';

export interface WindowControlsProps {
	/** `buttons`: three flat buttons, as on Windows. `lights`: three dots, as on a Mac. */
	variant: 'buttons' | 'lights';
}

/**
 * The buttons of the window: minimize, maximize and close. The window has no frame
 * of the system, so the app draws them.
 *
 * @param props - window controls props
 *
 * @returns window controls
 */
export const WindowControls = ({ variant }: WindowControlsProps) => {
	const texts = useAppTexts().titleBar;
	const { close, minimize, toggleMaximize } = ipc().window;
	const [isMaximized, setMaximized] = useState(false);

	// the button says what it does: put the window back, once it fills the screen
	useEffect(() => {
		let isHere = true;
		const look = () =>
			void ipc()
				.window.isMaximized()
				.then(
					(now) => isHere && setMaximized(now),
					() => undefined,
				);

		// a window that is dragged by its edge says so many times a second: the core is
		// asked once it rests
		let waiting: ReturnType<typeof setTimeout> | undefined;
		const lookLater = () => {
			clearTimeout(waiting);
			waiting = setTimeout(look, 120);
		};

		look();
		globalThis.addEventListener('resize', lookLater);

		return () => {
			isHere = false;
			clearTimeout(waiting);
			globalThis.removeEventListener('resize', lookLater);
		};
	}, []);

	const controls = [
		{ id: 'minimize', icon: 'minus', label: texts.minimize, run: minimize },
		{
			id: 'maximize',
			icon: isMaximized ? 'copy' : 'square',
			label: isMaximized ? texts.restore : texts.maximize,
			run: toggleMaximize,
		},
		{ id: 'close', icon: 'close', label: texts.close, run: close },
	] as const;
	// a Mac puts close first
	const ordered = variant === 'lights' ? controls.toReversed() : controls;

	return (
		<div className={styles.controls} data-variant={variant}>
			{ordered.map(({ id, icon, label, run }) => (
				<button
					aria-label={label}
					className={styles.control}
					data-control={id}
					key={id}
					onClick={() => void run()}
					title={label}
					type='button'
				>
					<Icon name={icon} />
				</button>
			))}
		</div>
	);
};
