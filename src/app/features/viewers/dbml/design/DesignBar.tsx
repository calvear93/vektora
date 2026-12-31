import { Button, Icon, type IconName, Tooltip } from '#libs/ui-core';
import { type BoxKind } from '../dbml.edit.ts';
import { type DesignTexts } from './design-texts.ts';
import { BOX_LOOKS, ON_BAR } from './design.model.ts';
import styles from './Design.module.css';

/** A tag, which shows only what has it. */
export const TagChip = ({
	color,
	isOn,
	onToggle,
	tag,
	title,
}: {
	color?: string;
	isOn: boolean;
	onToggle: () => void;
	tag: string;
	title: string;
}) => (
	<button
		aria-pressed={isOn}
		className={styles.tag}
		onClick={onToggle}
		style={
			color === undefined
				? undefined
				: ({ '--tag-color': color } as React.CSSProperties)
		}
		title={title}
		type='button'
	>
		{tag}
	</button>
);

const Tool = ({
	children,
	...props
}: {
	'aria-pressed'?: boolean;
	children: string;
	disabled?: boolean;
	icon: IconName;
	onClick: () => void;
}) => (
	<Tooltip content={children} describes={false}>
		<Button {...props} iconOnly size='sm' variant='ghost'>
			{children}
		</Button>
	</Tooltip>
);

export interface DesignBarProps {
	canExport: boolean;
	canRedo: boolean;
	canUndo: boolean;
	/** Whether the properties are at the side. */
	isOpen: boolean;
	/** The tag that is shown alone. */
	only: string | undefined;
	tagColors: Record<string, string>;
	tags: readonly string[];
	texts: DesignTexts;
	onAdd: (kind: BoxKind) => void;
	/** Asks for the file this one is compared with. */
	onCompare: () => void;
	onExport: () => void;
	/** Asks for a SQL file to bring what it makes. */
	onImport: () => void;
	onOnly: (tag: string | undefined) => void;
	onRedo: () => void;
	onTidy: () => void;
	onToggle: () => void;
	onUndo: () => void;
}

/**
 * What a diagram is made with, over it: what can be put on it, undo and redo, its order,
 * its tags and the way out to a plain DBML.
 *
 * @param props - design bar props
 *
 * @returns design bar
 */
export const DesignBar = ({
	canExport,
	canRedo,
	canUndo,
	isOpen,
	onAdd,
	onCompare,
	onExport,
	onImport,
	onOnly,
	onRedo,
	onTidy,
	onToggle,
	only,
	onUndo,
	tagColors,
	tags,
	texts,
}: DesignBarProps) => (
	<div aria-label={texts.bar} className={styles.bar} role='toolbar'>
		<div className={styles.tools}>
			{ON_BAR.map((kind) => (
				<button
					aria-label={texts.add(texts.kinds[kind])}
					className={styles.add}
					key={kind}
					onClick={() => onAdd(kind)}
					style={
						{
							'--kind-color': BOX_LOOKS[kind].color,
						} as React.CSSProperties
					}
					title={texts.add(texts.kinds[kind])}
					type='button'
				>
					<Icon name={BOX_LOOKS[kind].icon} />
					<span>{texts.kinds[kind]}</span>
				</button>
			))}
			<i aria-hidden className={styles.rule} />
			<Tool disabled={!canUndo} icon='undo' onClick={onUndo}>
				{texts.undo}
			</Tool>
			<Tool disabled={!canRedo} icon='redo' onClick={onRedo}>
				{texts.redo}
			</Tool>
			<Tool icon='wand-sparkles' onClick={onTidy}>
				{texts.tidy}
			</Tool>
			{tags.length > 0 && <i aria-hidden className={styles.rule} />}
			{tags.map((tag) => (
				<TagChip
					color={tagColors[tag]}
					isOn={only === tag}
					key={tag}
					onToggle={() => onOnly(only === tag ? undefined : tag)}
					tag={tag}
					title={texts.tagFilter}
				/>
			))}
		</div>
		<Tool icon='upload' onClick={onImport}>
			{texts.import.action}
		</Tool>
		<Tool icon='git-compare' onClick={onCompare}>
			{texts.compare.action}
		</Tool>
		<Tool disabled={!canExport} icon='download' onClick={onExport}>
			{texts.export}
		</Tool>
		<Tool aria-pressed={isOpen} icon='panel-right' onClick={onToggle}>
			{texts.properties}
		</Tool>
	</div>
);
