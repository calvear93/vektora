import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { type KeyboardEvent, useSyncExternalStore } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { documentTrailAtom, placeOf } from '../shell/document-trail.store.ts';
import { acquirePage } from './page.registry.ts';
import styles from './PageView.module.css';

export interface PageNavProps {
	paneId: string;
	path: string;
}

/**
 * What goes through the pages of a frame, as in a browser: back, on, to the page that was
 * opened, and again.
 *
 * @param props - page nav props
 *
 * @returns page nav
 */
export const PageNav = ({ paneId, path }: PageNavProps) => {
	const texts = useAppTexts().viewers.page;
	const page = acquirePage(paneId, path);
	const { trail } = useSyncExternalStore(
		(listener) => page.subscribe(listener),
		() => page.state,
	);
	const documents = useAtomValue(documentTrailAtom);
	const at = placeOf(documents, path);
	const tools = [
		{
			icon: 'arrow-left',
			isOff: trail.at <= 0 && at <= 0,
			key: 'Alt+ArrowLeft',
			keys: 'Alt+←',
			label: texts.back,
			onClick: () => page.step(-1),
		},
		{
			icon: 'arrow-right',
			key: 'Alt+ArrowRight',
			keys: 'Alt+→',
			label: texts.forward,
			isOff:
				trail.at >= trail.stops.length - 1 &&
				(at === -1 || at >= documents.paths.length - 1),
			onClick: () => page.step(1),
		},
		{
			icon: 'home',
			isOff: trail.at < 0,
			key: 'Alt+Home',
			keys: 'Alt+Home',
			label: texts.home,
			onClick: () => page.goHome(),
		},
		{
			icon: 'refresh',
			isOff: trail.at < 0,
			key: 'F5',
			keys: 'F5',
			label: texts.reload,
			onClick: () => page.reload(),
		},
	] as const;

	const onKeyDown = (event: KeyboardEvent) => {
		const keys = [event.altKey ? 'Alt+' : '', event.key].join('');
		const tool = tools.find(({ key }) => key === keys);

		if (!tool) return;

		event.preventDefault();
		event.stopPropagation();
		if (!tool.isOff) tool.onClick();
	};

	return (
		// the keys of a browser work from its own buttons as well
		<div
			aria-label={texts.nav}
			className={styles.nav}
			onKeyDown={onKeyDown}
			role='toolbar'
		>
			{tools.map(({ icon, isOff, keys, label, onClick }) => (
				<Tooltip
					content={`${label} (${keys})`}
					describes={false}
					key={icon}
				>
					<Button
						disabled={isOff}
						icon={icon}
						iconOnly
						onClick={onClick}
						size='sm'
						variant='ghost'
					>
						{label}
					</Button>
				</Tooltip>
			))}
		</div>
	);
};
