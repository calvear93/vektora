import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { type UiTexts } from '../../i18n/en.ts';
import { useTexts } from '../../i18n/texts.hook.ts';
import { Icon } from '../../icon/Icon.tsx';
import { cx } from '../../internal/cx.ts';
import { defined } from '../../internal/defined.ts';
import { subscribeModals, topModal } from '../../internal/modal/modal-stack.ts';
import { TONE_ICONS } from '../../internal/tone.ts';
import { usePresence } from '../../internal/use-presence.hook.ts';
import {
	dismissToast,
	getToasts,
	subscribeToasts,
	type ToastItem,
} from './toast.store.ts';
import styles from './Toaster.module.css';

const POSITIONS = {
	'bottom-left': styles.bottomLeft,
	'bottom-right': styles.bottomRight,
	'top-left': styles.topLeft,
	'top-right': styles.topRight,
} as const;

/** A toast on the screen: one of the store, or one it dropped that is on its way out. */
interface Shown {
	isDismissed: boolean;
	item: ToastItem;
}

/**
 * What the toaster shows after the store changed: what it showed, in its place (marked as
 * dismissed when the store dropped it), and the new toasts after them.
 *
 * @param shown - what the toaster shows now
 * @param items - the toasts of the store
 *
 * @returns what the toaster shows next
 */
const follow = (
	shown: readonly Shown[],
	items: readonly ToastItem[],
): Shown[] => {
	const kept = new Map(items.map((item) => [item.id, item]));
	const known = new Set(shown.map(({ item }) => item.id));

	return [
		// a toast asked again comes as a new object: the fresh one replaces it
		...shown.map(({ item }) => ({
			isDismissed: !kept.has(item.id),
			item: kept.get(item.id) ?? item,
		})),
		...items
			.filter((item) => !known.has(item.id))
			.map((item) => ({ isDismissed: false, item })),
	];
};

const Toast = ({
	closeLabel,
	isDismissed,
	item,
	onGone,
}: Shown & {
	closeLabel: string;
	onGone: () => void;
}) => {
	const toast = useRef<HTMLDivElement>(null);
	const [isPaused, setIsPaused] = useState(false);
	const [hasEntered, setHasEntered] = useState(false);
	const { isLeaving, isPresent } = usePresence(!isDismissed, toast);

	// one countdown at a time, and only while neither the pointer nor the focus is on it
	useEffect(() => {
		if (isPaused || isDismissed || item.duration <= 0) return;

		const timer = setTimeout(() => dismissToast(item.id), item.duration);

		return () => clearTimeout(timer);
	}, [isDismissed, isPaused, item.duration, item.id, item.times]);

	// its way out is over: the toaster forgets it
	useEffect(() => {
		if (!isPresent) onGone();
	}, [isPresent, onGone]);

	if (!isPresent) return null;

	return (
		<div
			className={cx(styles.toast, styles[item.tone])}
			data-entered={hasEntered || undefined}
			data-leaving={isLeaving || undefined}
			// it came in once: moved into a modal, or out of one, it does not come in again
			onAnimationEnd={(event) => {
				if (event.target === event.currentTarget) setHasEntered(true);
			}}
			onBlur={() => setIsPaused(false)}
			onFocus={() => setIsPaused(true)}
			onMouseEnter={() => setIsPaused(true)}
			onMouseLeave={() => setIsPaused(false)}
			ref={toast}
			role={item.tone === 'danger' ? 'alert' : 'status'}
		>
			<Icon
				className={styles.icon}
				name={TONE_ICONS[item.tone]}
				size='sm'
			/>

			<div className={styles.body}>
				<p className={styles.message}>{item.message}</p>
				{item.description && (
					<p className={styles.description}>{item.description}</p>
				)}
				{item.action && (
					<button
						className={styles.action}
						onClick={() => {
							dismissToast(item.id);
							item.action?.onSelect();
						}}
						type='button'
					>
						{item.action.label}
					</button>
				)}
			</div>

			<button
				aria-label={closeLabel}
				title={closeLabel}
				className={styles.close}
				onClick={() => dismissToast(item.id)}
				type='button'
			>
				<Icon name='close' size='sm' />
			</button>
		</div>
	);
};

/**
 * The region where the toasts of `toast()` appear. UiProvider mounts one; an app
 * without UiProvider places it once, near its root. A toast that is dismissed stays
 * for the moment its way out takes.
 *
 * The region is at the end of the page, and inside the modal on top while one is
 * open: a modal lives in the top layer, which nothing of the page gets over, and leaves
 * the rest of the page inert. It is moved there, not drawn again, so a toast keeps its
 * countdown.
 *
 * @returns toaster
 */
export const Toaster = ({ labels, position = 'top-right' }: ToasterProps) => {
	const texts = { ...useTexts().toaster, ...defined(labels) };
	const items = useSyncExternalStore(subscribeToasts, getToasts);
	const [followed, setFollowed] = useState(items);
	const [shown, setShown] = useState(() => follow([], items));
	const modal = useSyncExternalStore(subscribeModals, topModal, () => null);
	// one element for as long as the toaster lives: it has no box of its own
	const [holder] = useState(() => {
		const element = document.createElement('div');

		element.style.display = 'contents';
		element.dataset.toasts = '';

		return element;
	});

	if (items !== followed) {
		setFollowed(items);
		setShown(follow(shown, items));
	}

	useLayoutEffect(() => {
		(modal ?? document.body).append(holder);
	}, [holder, modal]);

	useLayoutEffect(() => () => holder.remove(), [holder]);

	return createPortal(
		<div
			aria-label={texts.region}
			className={cx(styles.region, POSITIONS[position])}
			role='region'
		>
			{shown.map(({ isDismissed, item }) => (
				<Toast
					closeLabel={texts.close}
					isDismissed={isDismissed}
					item={item}
					key={item.id}
					onGone={() =>
						setShown((current) =>
							current.filter(
								(other) => other.item.id !== item.id,
							),
						)
					}
				/>
			))}
		</div>,
		holder,
	);
};

export interface ToasterProps {
	/** Its texts: `close` names the close button of each toast, `region` the region. */
	labels?: Partial<UiTexts['toaster']>;
	position?: keyof typeof POSITIONS;
}
