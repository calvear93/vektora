import { useSetAtom } from 'jotai';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { showMenu } from '../menus/menu.model.ts';
import { leftOut, pathSteps } from './files-place.model.ts';
import { nativePath } from './files.model.ts';
import { goToDirAtom } from './files.store.ts';
import { FolderNav } from './FolderNav.tsx';
import styles from './FilesPanel.module.css';

export interface PathBarProps {
	/** The folder the tree starts at. */
	path: string;
}

/** What is left out of the middle is told by it; a press shows it. */
const MORE = '…';

/** How wide a text is, drawn as an element is. */
const measurer = (element: Element) => {
	const canvas = document.createElement('canvas').getContext('2d');
	const { fontFamily, fontSize, fontWeight } = getComputedStyle(element);

	if (canvas) canvas.font = `${fontWeight} ${fontSize} ${fontFamily}`;

	return (text: string) => canvas?.measureText(text).width ?? 0;
};

/**
 * What the folder on show is in, its name being the title: each step goes up to it, and the ones that
 * do not fit are in its middle, behind a mark. Going up stays there, until the tree is
 * told to follow the tab again.
 *
 * @param props - path bar props
 *
 * @returns path bar
 */
export const PathBar = ({ path }: PathBarProps) => {
	const texts = useAppTexts().files;
	const goTo = useSetAtom(goToDirAtom);
	const bar = useRef<HTMLElement>(null);
	const [[from, to], setLeftOut] = useState<[number, number]>([0, 0]);
	// the folder itself is the title over it: here is only what it is in
	const steps = pathSteps(path).slice(0, -1);
	const native = nativePath(path);
	const mark = native.includes('\\') ? '\\' : '/';

	useLayoutEffect(() => {
		const element = bar.current;

		if (!element) return;

		const fit = () => {
			const width = measurer(element);
			const next = leftOut(
				pathSteps(path)
					.slice(0, -1)
					.map(({ label }) => width(label + mark) + 4),
				element.clientWidth,
				width(MORE + mark) + 4,
			);

			setLeftOut((current) =>
				String(current) === String(next) ? current : next,
			);
		};
		const watching = new ResizeObserver(fit);

		fit();
		watching.observe(element);

		return () => watching.disconnect();
	}, [mark, path]);

	return (
		<div className={styles.path}>
			<FolderNav path={path} />
			<nav
				aria-label={texts.path}
				className={styles.steps}
				ref={bar}
				title={native}
			>
				{steps.map(({ label, path: folder }, at) => {
					if (at > from && at < to) return null;

					return (
						<Fragment key={folder}>
							{at === from && to > from ? (
								<button
									aria-label={texts.morePath}
									title={texts.morePath}
									className={styles.step}
									onClick={(event) =>
										showMenu(
											event.currentTarget,
											steps
												.slice(from, to)
												.map((step) => ({
													id: step.path,
													icon: MENU_ICONS.placeFolder,
													label: step.label,
													onSelect: () =>
														goTo(step.path),
												})),
											{ label: texts.morePath },
										)
									}
									type='button'
								>
									{MORE}
								</button>
							) : (
								<button
									className={styles.step}
									onClick={() => goTo(folder)}
									type='button'
								>
									{label}
								</button>
							)}
							{label !== '/' && (
								<span aria-hidden className={styles.stepMark}>
									{mark}
								</span>
							)}
						</Fragment>
					);
				})}
			</nav>
		</div>
	);
};
