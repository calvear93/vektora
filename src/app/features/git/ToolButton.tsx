import { Button, type IconName, Tooltip } from '#libs/ui-core';

export interface ToolButtonProps {
	icon: IconName;
	/** What it does. */
	label: string;
	onClick: () => void;
	disabled?: boolean;
	/** Said when the mouse is over it; what it does, when not given. */
	hint?: string;
}

/**
 * A tool of a bar: its icon, with what it does when the mouse is over it.
 *
 * @param props - tool button props
 *
 * @returns tool button
 */
export const ToolButton = ({
	disabled,
	hint,
	icon,
	label,
	onClick,
}: ToolButtonProps) => (
	<Tooltip content={hint ?? label} describes={false}>
		<Button
			disabled={disabled}
			icon={icon}
			iconOnly
			onClick={onClick}
			size='sm'
			variant='ghost'
		>
			{label}
		</Button>
	</Tooltip>
);
