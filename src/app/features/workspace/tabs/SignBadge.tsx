import { type ReactNode } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import styles from './SignBadge.module.css';
import { type TabSign } from './tab-sign.model.ts';

/** The drawing of each sign, in a square of 12: few strokes, and thick ones. */
const DRAWINGS: Record<TabSign, ReactNode> = {
	done: <path d='m2.7 6.3 2.3 2.3 4.4-4.9' />,
	ended: <path d='M2.8 6h6.4' />,
	error: <path d='m3 3 6 6m0-6-6 6' />,
	permission: <path d='M6 1.8v4.6M6 10v.01' />,
	question: (
		<path d='M3.7 4a2.3 2.3 0 1 1 3.4 2c-.8.5-1.1.8-1.1 1.4M6 10.3v.01' />
	),
	// a solid shape: at this size a line with sand in it is a smudge
	working: (
		<path
			className={styles.glass}
			d='M2.7 1.5h6.6L6.9 6l2.4 4.5H2.7L5.1 6Z'
		/>
	),
};

/**
 * The sign of a tab over the corner of its icon: an hourglass that turns while it works,
 * a question, a permission, a tick, a cross, or a line once it is over. Told by its shape
 * and not only by its colour.
 *
 * @param props - sign badge props
 * @param props.sign - what it says
 *
 * @returns sign badge
 */
export const SignBadge = ({ sign }: { sign: TabSign }) => (
	<span
		aria-label={useAppTexts().tabs.signs[sign]}
		className={styles.sign}
		data-sign={sign}
		// one that changes comes in again
		key={sign}
		role='img'
	>
		<svg aria-hidden viewBox='0 0 12 12'>
			{DRAWINGS[sign]}
		</svg>
	</span>
);
