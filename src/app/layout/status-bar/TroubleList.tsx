import { formatDateTime, useLocale } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Trouble } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import styles from './StatusBar.module.css';

/** How many are listed: the rest are in the file. */
const SHOWN = 3;

/**
 * The last times the app could not be drawn for a moment: what it was, and when.
 *
 * @returns trouble list; nothing when it never happened
 */
export const TroubleList = () => {
	const texts = useAppTexts().status.trouble;
	const { locale } = useLocale();
	const [troubles, setTroubles] = useState<Trouble[]>([]);

	useEffect(() => {
		void ipc()
			.troubleList()
			.then(setTroubles, () => undefined);
	}, []);

	if (troubles.length === 0) return null;

	return (
		<section className={styles.troubles}>
			<h3 className={styles.troublesTitle}>
				{texts.title(troubles.length)}
			</h3>
			<ul>
				{troubles
					.slice(-SHOWN)
					.toReversed()
					.map((trouble) => (
						<li key={trouble.at}>
							<span>
								{texts[trouble.kind]?.(trouble) ??
									trouble.detail}
							</span>
							<time>
								{formatDateTime(new Date(trouble.at), locale)}
							</time>
						</li>
					))}
			</ul>
		</section>
	);
};
