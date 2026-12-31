import { Button, Dialog, EmptyState, Icon } from '#libs/ui-core';
import { type BoxChange, type PartChange } from '../dbml.compare.ts';
import { type DesignTexts } from './design-texts.ts';
import { BOX_LOOKS, kindOf } from './design.model.ts';
import styles from './Design.module.css';

/** How each is marked: the colour is never the only sign. */
const SIGNS = { added: '+', changed: '~', removed: '−' } as const;

export interface CompareDialogProps {
	changes: readonly BoxChange[];
	/** The file it is compared with. */
	other: string;
	texts: DesignTexts;
	onClose: () => void;
	/** Shows a box of the diagram. */
	onShow: (id: string) => void;
}

const nameOf = ({ name, schema }: BoxChange['table']) =>
	schema === undefined ? name : `${schema}.${name}`;

const partText = (
	{ here, name, part, there }: PartChange,
	texts: DesignTexts['compare'],
) =>
	[
		texts.parts[part],
		name,
		[there, here]
			.filter((one) => one !== undefined && one !== '')
			.join(' → '),
	]
		.filter((one) => one !== '')
		.join(' ');

/** The same as text, to be taken somewhere else. */
const written = (
	changes: readonly BoxChange[],
	texts: DesignTexts['compare'],
) =>
	changes
		.flatMap(({ kind, parts, table }) => [
			`${SIGNS[kind]} ${nameOf(table)}`,
			...parts.map(
				(part) => `    ${SIGNS[part.kind]} ${partText(part, texts)}`,
			),
		])
		.join('\n');

/**
 * What a diagram has that another file does not, and the other way round.
 *
 * @param props - compare dialog props
 *
 * @returns compare dialog
 */
export const CompareDialog = ({
	changes,
	onClose,
	onShow,
	other,
	texts: { compare: texts, kinds },
}: CompareDialogProps) => (
	<Dialog
		description={texts.description(other)}
		footer={
			changes.length > 0 && (
				<Button
					icon='copy'
					onClick={() =>
						void navigator.clipboard
							.writeText(written(changes, texts))
							.catch(() => undefined)
					}
					variant='outlined'
				>
					{texts.copy}
				</Button>
			)
		}
		onOpenChange={(isOpen) => {
			if (!isOpen) onClose();
		}}
		open
		size='lg'
		title={texts.title}
	>
		{changes.length === 0 ? (
			<EmptyState icon='check' title={texts.same} />
		) : (
			<ul className={styles.changes}>
				{changes.map(({ id, kind, parts, table }) => {
					const look = BOX_LOOKS[kindOf(table)];
					const head = (
						<>
							<b aria-hidden data-change={kind}>
								{SIGNS[kind]}
							</b>
							<Icon
								name={look.icon}
								style={{ color: look.color }}
							/>
							<span>{nameOf(table)}</span>
							<small>
								{kinds[kindOf(table)]}, {texts.kinds[kind]}
							</small>
						</>
					);

					return (
						<li key={id}>
							{kind === 'removed' ? (
								<div className={styles.change}>{head}</div>
							) : (
								<button
									className={styles.change}
									onClick={() => onShow(id)}
									title={texts.show}
									type='button'
								>
									{head}
								</button>
							)}
							{parts.length > 0 && (
								<ul>
									{parts.map((part) => (
										<li
											key={`${part.part} ${part.name} ${part.kind}`}
										>
											<b
												aria-hidden
												data-change={part.kind}
											>
												{SIGNS[part.kind]}
											</b>
											<span>
												{texts.parts[part.part]}{' '}
												<code>{part.name}</code>
											</span>
											{part.there && (
												<del>{part.there}</del>
											)}
											{part.here && (
												<ins>{part.here}</ins>
											)}
										</li>
									))}
								</ul>
							)}
						</li>
					);
				})}
			</ul>
		)}
	</Dialog>
);
