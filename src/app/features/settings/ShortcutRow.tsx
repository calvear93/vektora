import { Button, isApplePlatform, SettingsRow } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	configInfoAtom,
	draftOf,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { type Action, shortcutLabel } from '../shortcuts/keybindings.ts';
import { keysOf, sharing } from './keys.model.ts';
import styles from './KeyboardSettings.module.css';

export interface ShortcutRowProps {
	action: Action;
	/** What it says under its name while nothing else has to be said. */
	hint?: ReactNode;
	/** Its name, where the one of the action says too much. */
	label?: string;
}

/**
 * The shortcut of an action: it is changed by pressing the new one, and goes back to the
 * one it came with.
 *
 * @param props - shortcut row props
 *
 * @returns shortcut row
 */
export const ShortcutRow = ({ action, hint, label }: ShortcutRowProps) => {
	const texts = useAppTexts().keyboard;
	const bindings = useAtomValue(draftOf('keybindings'))?.keybindings ?? {};
	const shipped = useAtomValue(configInfoAtom)?.keybindings ?? {};
	const updateConfig = useSetAtom(updateDraftAtom);
	const [isWaiting, setIsWaiting] = useState(false);
	const [problem, setProblem] = useState('');
	const isApple = isApplePlatform();
	const name = texts.actions[action];

	const give = (keys: string) =>
		void updateConfig((current) => ({
			...current,
			keybindings: { ...current.keybindings, [action]: keys },
		}));

	const take = useEffectEvent((event: KeyboardEvent) => {
		// neither the app nor the window hears of what is pressed meanwhile
		event.preventDefault();
		event.stopImmediatePropagation();

		if (event.key === 'Escape') return setIsWaiting(false);

		const isAlone =
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			!event.shiftKey;

		if (isAlone && (event.key === 'Backspace' || event.key === 'Delete')) {
			give('');

			return setIsWaiting(false);
		}

		const keys = keysOf(event, isApple);

		if (keys === null) return;
		if (keys === undefined) return setProblem(texts.needsModifier);

		give(keys);
		setIsWaiting(false);
	});

	useEffect(() => {
		if (!isWaiting) return;

		const listener = (event: KeyboardEvent) => take(event);

		globalThis.addEventListener('keydown', listener, true);

		return () => globalThis.removeEventListener('keydown', listener, true);
	}, [isWaiting]);

	const others = sharing(bindings, action, isApple);
	const keys = shortcutLabel(bindings[action]);

	return (
		<SettingsRow
			group
			hint={
				isWaiting ? (
					problem || texts.press
				) : others.length > 0 ? (
					<span className={styles.shared}>
						{texts.shared(others.map((other) => texts.actions[other]))}
					</span>
				) : (
					hint
				)
			}
			label={label ?? name}
		>
			{(bindings[action] ?? '') !== (shipped[action] ?? '') && (
				<Button
					icon='undo'
					iconOnly
					onClick={() => give(shipped[action] ?? '')}
					size='sm'
					title={texts.back}
					variant='ghost'
				>
					{texts.backOf(name)}
				</Button>
			)}
			<button
				aria-label={texts.change(name, keys ?? texts.none)}
				aria-pressed={isWaiting}
				className={styles.keys}
				onBlur={() => setIsWaiting(false)}
				onClick={() => {
					setProblem('');
					setIsWaiting(!isWaiting);
				}}
				type='button'
			>
				{isWaiting ? '…' : (keys ?? texts.none)}
			</button>
		</SettingsRow>
	);
};
