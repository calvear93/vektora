import { useAtomValue } from 'jotai';
import {
	type CSSProperties,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Token, tokenAt } from '../agents/composer/composer.model.ts';
import { activePaneAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import { letterPlace } from './caret.model.ts';
import { useMentions } from './mentions.hook.ts';
import { type Mention } from './mentions.model.ts';
import { SuggestList } from './SuggestList.tsx';
import styles from './Mentions.module.css';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Where an agent is told something: the same fields that take files. */
const FIELDS =
	':is(input, textarea)[data-takes-files]:not(:disabled, :read-only, [data-own-offers])';

interface Naming {
	field: Field;
	token: Token;
}

interface Place {
	left: number;
	room: number;
	bottom?: number;
	top?: number;
}

/** What is being named in a field, where the person writes. */
const namingIn = (target: EventTarget | null): Naming | undefined => {
	if (!(target instanceof Element) || !target.matches(FIELDS)) return undefined;

	const field = target as Field;
	const { selectionEnd, selectionStart, value } = field;
	const token =
		selectionStart !== null && selectionStart === selectionEnd
			? tokenAt(value, selectionStart)
			: undefined;

	return token?.kind === 'file' ? { field, token } : undefined;
};

/** Over everything, also over a dialog. */
const show = (box: HTMLDivElement | null) => {
	if (box && !box.matches(':popover-open')) box.showPopover?.();
};

/** The folder the agent of a field works in: its own, the one of its pane, or the one in use. */
const useFolderOf = (field: Field | undefined) => {
	const active = useAtomValue(activePaneAtom);
	const { tabs } = useAtomValue(workspaceAtom);

	if (!field) return undefined;

	const own = field.closest<HTMLElement>('[data-cwd]')?.dataset.cwd;

	if (own) return own;

	const id = field.closest<HTMLElement>('[data-pane-frame]')?.dataset.paneFrame;
	const pane =
		tabs.flatMap(({ panes }) => panes).find((one) => one.id === id) ?? active;

	return pane?.cwd ?? pane?.launch.cwd;
};

/**
 * Offers what can be named with an `@` in every field an agent reads: plans, questions,
 * messages, tasks, flows and reviews. It is there once for the whole window, and each field
 * stays as it is.
 *
 * @returns the list; nothing while nothing is being named
 */
export const Mentions = () => {
	const texts = useAppTexts();
	const id = useId();
	const [naming, setNaming] = useState<Naming>();
	const [chosen, setChosen] = useState(0);
	const [isIn, setIn] = useState(false);
	const [place, setPlace] = useState<Place>();
	/** The one that was left with Escape: it does not come back by itself. */
	const left = useRef<string>(undefined);
	const { field, token } = naming ?? {};
	const folder = useFolderOf(field);
	const items = useMentions(token?.query, folder);
	const at = Math.min(chosen, items.length - 1);
	const isOpen = items.length > 0;

	const look = useEffectEvent((target: EventTarget | null) => {
		const next = namingIn(target);
		const mark = next && `${next.token.start}`;

		if (mark !== left.current) left.current = undefined;
		if (next && left.current !== undefined) return;

		if (
			next?.field === field &&
			next?.token.start === token?.start &&
			next?.token.query === token?.query
		)
			return;

		setChosen(0);
		setIn(false);
		setNaming(next);
	});
	const take = (item: Mention | undefined) => {
		if (!item || !field || !token) return;

		const end = token.start + 1 + token.query.length;

		field.focus();
		// a space that is there already is not written twice
		field.setSelectionRange(
			token.start,
			field.value[end] === ' ' ? end + 1 : end,
		);
		setNaming(undefined);
		// as the person would: it can be undone, and the field is told
		document.execCommand('insertText', false, item.insert);
	};
	const press = useEffectEvent((event: KeyboardEvent) => {
		if (!isOpen || event.target !== field || event.isComposing) return;
		if (event.ctrlKey || event.altKey || event.metaKey) return;

		switch (event.key) {
			case 'ArrowDown':
			case 'ArrowUp':
				setChosen(
					(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) %
						items.length,
				);
				setIn(true);
				break;
			case 'Enter':
			case 'Tab':
				if (event.shiftKey) return;
				take(items[at]);
				break;
			case 'Escape':
				left.current = `${token?.start}`;
				setNaming(undefined);
				break;
			default:
				return;
		}

		// the field does not hear it: Enter would send what is written
		event.preventDefault();
		event.stopImmediatePropagation();
	});

	useEffect(() => {
		const written = ({ target }: Event) => look(target);
		const moved = () => look(document.activeElement);
		const gone = () => setNaming(undefined);
		const pressed = (event: KeyboardEvent) => press(event);

		document.addEventListener('input', written);
		document.addEventListener('selectionchange', moved);
		document.addEventListener('focusout', gone);
		globalThis.addEventListener('keydown', pressed, true);

		return () => {
			document.removeEventListener('input', written);
			document.removeEventListener('selectionchange', moved);
			document.removeEventListener('focusout', gone);
			globalThis.removeEventListener('keydown', pressed, true);
		};
	}, []);

	useLayoutEffect(() => {
		if (!field || !token || !isOpen) return;

		const put = () => {
			const letter = letterPlace(field, token.start);
			const over = letter.top - 12;
			const under = window.innerHeight - letter.top - letter.height - 12;
			const isOver = under < 300 && over > under;

			setPlace({
				left: letter.left,
				room: isOver ? over : under,
				...(isOver
					? { bottom: window.innerHeight - letter.top + 4 }
					: { top: letter.top + letter.height + 4 }),
			});
		};

		put();
		window.addEventListener('resize', put);
		document.addEventListener('scroll', put, true);

		return () => {
			window.removeEventListener('resize', put);
			document.removeEventListener('scroll', put, true);
		};
	}, [field, isOpen, token]);

	// who listens is told of the list as of any other that completes
	useEffect(() => {
		if (!field || !isOpen) return;

		field.setAttribute('aria-controls', id);
		field.setAttribute('aria-activedescendant', `${id}-${at}`);

		return () => {
			field.removeAttribute('aria-controls');
			field.removeAttribute('aria-activedescendant');
		};
	}, [at, field, id, isOpen]);

	if (!isOpen || !field) return null;

	const { completion, suggest } = texts;

	return createPortal(
		<div className={styles.root} data-mentions='' popover='manual' ref={show}>
			<SuggestList
				at={at}
				className={styles.menu}
				id={id}
				isIn={isIn}
				isOver={place?.bottom !== undefined}
				items={items}
				keys={
					<>
						<span>
							<kbd>↓</kbd> {completion.choose}
						</span>
						<span>
							<kbd>Enter</kbd> {completion.accept}
						</span>
						<span>
							<kbd>Esc</kbd> {completion.close}
						</span>
					</>
				}
				label={suggest.mentionLabel}
				onTake={(index) => take(items[index])}
				style={
					{
						'--at': `${place?.left ?? 0}px`,
						'--room': `${place?.room ?? 0}px`,
						insetBlockEnd: place?.bottom,
						insetBlockStart: place?.top,
						visibility: place ? undefined : 'hidden',
					} as CSSProperties
				}
				word={token?.query ?? ''}
			/>
		</div>,
		// a dialog leaves out what is not in it
		field.closest('dialog') ?? document.body,
	);
};
