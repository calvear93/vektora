import { type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { type IconName } from '../../icon/icon.registry.ts';
import { Icon } from '../../icon/Icon.tsx';
import { Anchor } from '../../internal/anchor/Anchor.tsx';
import { cx } from '../../internal/cx.ts';
import { useSteady } from '../../internal/steady.hook.ts';
import { Spinner } from '../spinner/Spinner.tsx';
import { VisuallyHidden } from '../visually-hidden/VisuallyHidden.tsx';
import styles from './Button.module.css';

const Content = ({
	children,
	icon,
	iconEnd,
	iconOnly,
	loading,
	outcome,
	progress,
	size,
}: Pick<
	ButtonOwnProps,
	| 'children'
	| 'icon'
	| 'iconEnd'
	| 'iconOnly'
	| 'loading'
	| 'outcome'
	| 'progress'
	| 'size'
>) => {
	// a small one has the icon of the small controls beside it
	const iconSize = iconOnly && size !== 'sm' ? 'md' : 'sm';

	return (
		<>
			{/* how far it is, under what the button says; for the eyes alone */}
			{loading && !iconOnly && (
				<span
					aria-hidden
					className={styles.track}
					data-endless={progress === undefined || undefined}
				>
					<span
						className={styles.fill}
						style={
							progress === undefined
								? undefined
								: ({
										'--ui-button-progress': `${Math.round(Math.min(Math.max(progress, 0), 1) * 100)}%`,
									} as CSSProperties)
						}
					/>
				</span>
			)}
			{(icon || outcome) && (
				<Icon
					className={styles.icon}
					name={
						outcome === 'done'
							? 'check'
							: outcome === 'failed'
								? 'alert-triangle'
								: icon!
					}
					size={iconSize}
				/>
			)}
			{iconOnly ? (
				<VisuallyHidden>{children}</VisuallyHidden>
			) : (
				<span className={styles.label}>{children}</span>
			)}
			{iconEnd && (
				<Icon className={styles.icon} name={iconEnd} size={iconSize} />
			)}
			{/* a round one has no room for it: the spinner, in the color of its text */}
			{loading && iconOnly && (
				<Spinner
					aria-hidden
					className={styles.spinner}
					label=''
					role={undefined}
					tone='current'
				/>
			)}
		</>
	);
};

const LinkButton = ({
	children,
	disabled = false,
	href,
	loading,
	...props
}: LinkButtonProps) => {
	// a link that cannot be followed: no href, said as disabled
	if (disabled || loading)
		return (
			<span
				aria-busy={props['aria-busy']}
				aria-disabled='true'
				className={props.className}
				data-loading={loading || undefined}
				role='link'
				title={props.title}
			>
				{children}
			</span>
		);

	return (
		<Anchor {...props} href={href}>
			{children}
		</Anchor>
	);
};

/**
 * Every action of a screen. One `solid` per area (the main action); `outlined` or `filled`
 * for the secondary ones, `ghost` for the way out, `destructive` for what removes,
 * `caution` for what goes ahead and lets more happen than the usual, `warning` for what is
 * to be looked at before it goes ahead. With
 * `href` it navigates: it is a link drawn as a button, through the app's router.
 *
 * `loading` fills it from side to side while what it does goes on (`progress` says how far),
 * keeps its name and its width, announces it is busy and ignores clicks; `outcome` says how it
 * ended. `iconOnly` draws a
 * round icon button whose content is its accessible name.
 *
 * @example
 * ```tsx
 * <Button onClick={save} loading={isPending}>Save changes</Button>
 * <Button variant='outlined' icon='download' href='/orders/export'>Export</Button>
 * <Button variant='ghost' icon='trash' iconOnly>Remove access</Button>
 * ```
 *
 * @returns button
 */
export const Button = ({
	block = false,
	children,
	className,
	icon,
	iconEnd,
	iconOnly = false,
	loading = false,
	outcome,
	paper = false,
	progress,
	size = 'md',
	variant = 'solid',
	...props
}: ButtonProps) => {
	const isFilling = useSteady(loading);
	const shared = {
		'aria-busy': loading || undefined,
		'data-loading': loading || isFilling || undefined,
		'data-outcome': outcome,
		title: iconOnly && typeof children === 'string' ? children : undefined,
		className: cx(
			styles.root,
			styles[variant],
			styles[size],
			block && styles.block,
			paper && styles.paper,
			iconOnly && styles.iconOnly,
			className,
		),
	};
	const content = (
		<Content
			icon={icon}
			iconEnd={iconEnd}
			iconOnly={iconOnly}
			loading={loading || isFilling}
			outcome={outcome}
			progress={progress}
			size={size}
		>
			{children}
		</Content>
	);

	if (props.href !== undefined)
		return (
			<LinkButton {...shared} {...props} loading={loading}>
				{content}
			</LinkButton>
		);

	const { onClick, ...button } = props;

	return (
		<button
			type='button'
			{...shared}
			{...button}
			aria-disabled={loading || button['aria-disabled']}
			onClick={(event) => {
				if (loading) event.preventDefault();
				else onClick?.(event);
			}}
		>
			{content}
		</button>
	);
};

interface ButtonOwnProps {
	/** The text of the button: the effect it has («Record attempt», not «Continue»). */
	children: ReactNode;
	variant?:
		| 'caution'
		| 'warning'
		| 'destructive'
		| 'filled'
		| 'ghost'
		| 'inverse'
		| 'link'
		| 'outlined'
		| 'solid';
	/** Takes the width of its container. */
	block?: boolean;
	className?: string;
	/** An icon before the text. */
	icon?: IconName;
	/** An icon after the text. */
	iconEnd?: IconName;
	/** A round button with only its icon; the children become its accessible name. */
	iconOnly?: boolean;
	/** Busy: it fills from side to side, keeps its width and ignores clicks. */
	loading?: boolean;
	/** How what it did ended, told for a moment with an icon and its colour. */
	outcome?: 'done' | 'failed';
	/** How far it is while `loading`, from 0 to 1, when it is known. */
	progress?: number;
	/** As a sheet of paper: larger, it lifts under the pointer. For a decision that is read. */
	paper?: boolean;
	size?: 'lg' | 'md' | 'sm';
}

type LinkButtonProps = Omit<ComponentProps<'a'>, 'href'> & {
	href: string;
	loading: boolean;
	/** A link that cannot be followed now. */
	disabled?: boolean;
};

export type ButtonProps = ButtonOwnProps &
	(
		| (Omit<ComponentProps<'a'>, keyof ButtonOwnProps | 'href'> & {
				href: string;
				/** A link that cannot be followed now. */
				disabled?: boolean;
		  })
		| (Omit<ComponentProps<'button'>, keyof ButtonOwnProps> & {
				href?: undefined;
		  })
	);
