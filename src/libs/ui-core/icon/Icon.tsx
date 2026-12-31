import { type ComponentProps } from 'react';
import { cx } from '../internal/cx.ts';
import { type IconName, ICONS, type IconShape } from './icon.registry.ts';
import styles from './Icon.module.css';

/**
 * The drawing of an icon, whatever its shapes come from.
 *
 * @returns icon drawing
 */
export const IconDrawing = ({
	className,
	label,
	name,
	shapes,
	size = 'md',
	...props
}: IconDrawingProps) => (
	<svg
		className={cx(styles.root, styles[size], className)}
		// what a button does is told by its icon: one that closes reddens under the pointer
		data-icon={name}
		fill='none'
		stroke='currentColor'
		strokeLinecap='round'
		strokeLinejoin='round'
		viewBox='0 0 24 24'
		{...(label
			? { 'aria-label': label, role: 'img' }
			: { 'aria-hidden': true, focusable: false })}
		{...props}
	>
		{shapes.map(([Shape, attributes], index) => (
			// the shapes of an icon never reorder: the index is a stable key
			<Shape key={index} {...attributes} fill='none' />
		))}
	</svg>
);

/**
 * An icon of the design system: a 24x24 line drawing in the color of its text.
 * It decorates by default (hidden from assistive technology); `label` makes it
 * informative, with that accessible name.
 *
 * @example
 * ```tsx
 * <Icon name='search' />
 * <Icon name='alert-triangle' size='sm' label='Needs attention' />
 * ```
 *
 * @returns icon
 */
export const Icon = ({ name, ...props }: IconProps) => (
	<IconDrawing {...props} name={name} shapes={ICONS[name]} />
);

export interface IconProps extends Omit<ComponentProps<'svg'>, 'name'> {
	name: IconName;
	/** The accessible name of an icon that says something by itself. */
	label?: string;
	size?: 'lg' | 'md' | 'sm' | 'xs';
}

export interface IconDrawingProps extends Omit<IconProps, 'name'> {
	name: string;
	shapes: readonly IconShape[];
}
