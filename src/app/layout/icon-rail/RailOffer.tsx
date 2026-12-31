import { Button } from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { railOfferAtom, takeRailBackAtom } from './rail-offer.store.ts';
import styles from './RailOffer.module.css';

/**
 * Tells who had the tabs somewhere else that they are icons now, beside them, with the
 * way back.
 *
 * @returns rail offer; nothing once it is answered
 */
export const RailOffer = () => {
	const texts = useAppTexts().layout.offer;
	const [offer, setOffer] = useAtom(railOfferAtom);
	const takeBack = useSetAtom(takeRailBackAtom);

	if (!offer) return null;

	return (
		<section aria-label={texts.title} className={styles.offer}>
			<strong>{texts.title}</strong>
			<p>{texts.body}</p>
			<div className={styles.actions}>
				<Button
					onClick={() => void takeBack()}
					size='sm'
					variant='ghost'
				>
					{texts.back}
				</Button>
				<Button onClick={() => setOffer(null)} size='sm'>
					{texts.keep}
				</Button>
			</div>
		</section>
	);
};
