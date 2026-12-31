import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	documentTrailAtom,
	placeOf,
	stepDocumentAtom,
} from './document-trail.store.ts';

/**
 * Back to the document whose link led here, and on again. Nothing is drawn for one that
 * no link led to, nor away from.
 *
 * @param props - document nav props
 * @param props.path - the document on show
 *
 * @returns document nav, or nothing
 */
export const DocumentNav = ({ path }: { path: string }) => {
	const texts = useAppTexts().viewers.page;
	const trail = useAtomValue(documentTrailAtom);
	const step = useSetAtom(stepDocumentAtom);
	const at = placeOf(trail, path);

	if (at === -1) return null;

	const nameAt = (place: number) =>
		trail.paths[place]?.split(/[/\\]/u).at(-1) ?? '';
	const tools = [
		{ by: -1, icon: 'arrow-left', keys: 'Alt+←', label: texts.back },
		{ by: 1, icon: 'arrow-right', keys: 'Alt+→', label: texts.forward },
	] as const;

	return (
		<div
			aria-label={texts.nav}
			role='toolbar'
			style={{
				display: 'flex',
				flex: 'none',
				gap: 'var(--ui-space-2)',
				marginInlineStart: 'calc(var(--ui-space-6) * -1)',
			}}
		>
			{tools.map(({ by, icon, keys, label }) => (
				<Tooltip
					content={
						nameAt(at + by)
							? `${label}: ${nameAt(at + by)} (${keys})`
							: label
					}
					describes={false}
					key={icon}
				>
					<Button
						disabled={trail.paths[at + by] === undefined}
						icon={icon}
						iconOnly
						onClick={() => step({ by, from: path })}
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
