import { Button, Tooltip } from '#libs/ui-core';
import {
	type ReactNode,
	use,
	useCallback,
	useLayoutEffect,
	useMemo,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { PaneCloseContext, type PaneClosing } from './pane-close.context.ts';
import styles from './PaneClose.module.css';

const CloseButton = ({ close, hint }: Pick<PaneClosing, 'close' | 'hint'>) => {
	const texts = useAppTexts().pane;

	return (
		<Tooltip content={hint} describes={false}>
			<Button
				data-pane-close
				icon='close'
				iconOnly
				onClick={close}
				size='sm'
				variant='ghost'
			>
				{texts.close}
			</Button>
		</Tooltip>
	);
};

/**
 * The button that closes the pane, for the end of the bar of what it shows. It is
 * nothing where something else has it.
 *
 * @returns pane close
 */
export const PaneClose = () => {
	const closing = use(PaneCloseContext);
	const tellBar = closing?.tellBar;

	useLayoutEffect(() => tellBar?.(), [tellBar]);

	return closing ? (
		<CloseButton close={closing.close} hint={closing.hint} />
	) : null;
};

export interface PaneCloserProps {
	children: ReactNode;
	/** What the button says when it is pointed at. */
	hint: string;
	onClose: () => void;
}

/**
 * Lets what a pane shows be closed from its own bar. While it has none (it is being
 * read, it is empty, it failed) the button is on the corner.
 *
 * @param props - pane closer props
 *
 * @returns pane closer
 */
export const PaneCloser = ({ children, hint, onClose }: PaneCloserProps) => {
	const [bars, setBars] = useState(0);
	const tellBar = useCallback(() => {
		setBars((count) => count + 1);

		return () => setBars((count) => count - 1);
	}, []);
	const closing = useMemo(
		() => ({ close: onClose, hint, tellBar }),
		[hint, onClose, tellBar],
	);

	return (
		<PaneCloseContext value={closing}>
			{children}
			{bars === 0 && (
				<div className={styles.corner}>
					<CloseButton close={onClose} hint={hint} />
				</div>
			)}
		</PaneCloseContext>
	);
};
