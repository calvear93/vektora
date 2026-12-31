import { ICON_NAMES, type IconName } from './icon.registry.ts';
import { Icon, IconDrawing, type IconProps } from './Icon.tsx';
import { useMoreIcons } from './more-icons.ts';

const NOTHING = [] as const;

const isOfKit = (name: string): name is IconName =>
	ICON_NAMES.includes(name as IconName);

/**
 * An icon a person chose, by the name that was kept: one of the kit, or one of the many
 * beyond it. What the app itself draws uses `Icon`, whose names are checked.
 *
 * @example
 * ```tsx
 * <AnyIcon name={tab.icon} usual='terminal' />
 * ```
 *
 * @returns icon; the usual one when no icon has that name
 */
export const AnyIcon = ({ name, usual, ...props }: AnyIconProps) => {
	const isKnown = isOfKit(name);
	const more = useMoreIcons(!isKnown && name !== '');

	if (isKnown) return <Icon {...props} name={name} />;

	// its place is kept while the others are read
	if (name && !more)
		return <IconDrawing {...props} name={name} shapes={NOTHING} />;

	const shapes = more && Object.hasOwn(more, name) ? more[name] : undefined;

	return shapes ? (
		<IconDrawing {...props} name={name} shapes={shapes} />
	) : (
		<Icon {...props} name={usual} />
	);
};

export interface AnyIconProps extends Omit<IconProps, 'name'> {
	name: string;
	/** The one drawn when no icon has that name. */
	usual: IconName;
}
