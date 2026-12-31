import {
	Button,
	Field,
	FormDialog,
	Icon,
	type IconName,
	Input,
	Select,
	Switch,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useMemo, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbNodeKind,
	type ObjectFilter,
	type ObjectRule,
} from '../../../ipc/ipc.model.ts';
import { readBranch } from '../branches.model.ts';
import { branchesAtom, connectionsAtom } from '../data.store.ts';
import {
	type DbObject,
	isSystem,
	isWrongRule,
	type LeftOut,
	leftOutBy,
	newRule,
	RULE_KINDS,
} from './filter.model.ts';
import {
	filterAskAtom,
	filterOfAtom,
	filtersAtom,
	filterUsesAtom,
	removeFilterAtom,
	saveFilterAtom,
} from './filters.store.ts';
import styles from './FilterDialog.module.css';

const ICONS: Partial<Record<DbNodeKind, IconName>> = {
	collection: 'layers',
	routine: 'braces',
	table: 'table',
	view: 'eye',
};

/** How many objects are drawn in the preview: past these, only their number tells. */
const SHOWN = 300;

const NEW = 'new';

const emptyFilter = (): ObjectFilter => ({
	id: crypto.randomUUID(),
	name: '',
	rules: [newRule(false)],
});

/** One rule: whether it counts, what it does, what it looks at and what for. */
const RuleRow = ({
	onChange,
	onRemove,
	order,
	rule,
}: {
	onChange: (change: Partial<ObjectRule>) => void;
	onRemove: () => void;
	order: number;
	rule: ObjectRule;
}) => {
	const texts = useAppTexts().data.filters;
	const isWrong = isWrongRule(rule);

	return (
		<li className={styles.rule} data-off={!rule.isOn || undefined}>
			<Switch
				aria-label={texts.isOn(order)}
				checked={rule.isOn}
				onChange={({ target }) => onChange({ isOn: target.checked })}
			/>
			<Select
				aria-label={texts.does}
				onChange={({ target }) =>
					onChange({ isIncluded: target.value === 'in' })
				}
				options={[
					{ label: texts.include, value: 'in' },
					{ label: texts.exclude, value: 'out' },
				]}
				size='sm'
				value={rule.isIncluded ? 'in' : 'out'}
			/>
			<Select
				aria-label={texts.of}
				onChange={({ target }) => {
					const of = target.value as ObjectRule['of'];

					// a kind is chosen from the ones there are, and not written
					onChange(
						of === 'kind'
							? { by: 'oneOf', of, text: 'table' }
							: rule.of === 'kind'
								? { of, text: '' }
								: { of },
					);
				}}
				options={(['name', 'schema', 'kind', 'all'] as const).map(
					(of) => ({ label: texts.ofs[of], value: of }),
				)}
				size='sm'
				value={rule.of}
			/>
			{rule.of === 'kind' ? (
				<Select
					aria-label={texts.kind}
					className={styles.kind}
					onChange={({ target }) => onChange({ text: target.value })}
					options={RULE_KINDS.map((kind) => ({
						label: texts.kinds[kind],
						value: kind,
					}))}
					size='sm'
					value={rule.text}
				/>
			) : (
				<>
					<Select
						aria-label={texts.by}
						onChange={({ target }) =>
							onChange({ by: target.value as ObjectRule['by'] })
						}
						options={(
							[
								'contains',
								'starts',
								'ends',
								'oneOf',
								'wildcard',
								'regex',
							] as const
						).map((by) => ({ label: texts.bys[by], value: by }))}
						size='sm'
						value={rule.by}
					/>
					<Input
						aria-invalid={isWrong || undefined}
						aria-label={texts.text}
						className={styles.text}
						onChange={({ target }) =>
							onChange({ text: target.value })
						}
						placeholder={texts.examples[rule.by]}
						size='sm'
						spellCheck={false}
						title={isWrong ? texts.wrong : undefined}
						value={rule.text}
					/>
				</>
			)}
			<Button
				icon='trash'
				iconOnly
				onClick={onRemove}
				size='sm'
				type='button'
				variant='ghost'
			>
				{texts.removeRule}
			</Button>
			{isWrong && (
				<p className={styles.wrong} role='alert'>
					{texts.wrong}
				</p>
			)}
		</li>
	);
};

/** What is left of what is known, and why the rest is not there. */
const Preview = ({
	objects,
	rules,
}: {
	objects: readonly DbObject[];
	rules: readonly ObjectRule[];
}) => {
	const texts = useAppTexts().data.filters;
	const [showsOut, setShowsOut] = useState(true);
	const judged = useMemo(
		() =>
			objects.map((object) => ({
				object,
				out: leftOutBy(rules, object),
			})),
		[objects, rules],
	);
	const left = judged.filter(({ out }) => !out).length;
	const shown = judged.filter(({ out }) => showsOut || !out);
	const why = (out: LeftOut) =>
		out === 'notIncluded'
			? texts.notIncluded
			: texts.excludedBy(
					out.of === 'kind'
						? texts.ofs.kind.toLowerCase()
						: `${texts.bys[out.by]} ${out.text}`,
				);

	return (
		<section aria-label={texts.preview} className={styles.preview}>
			<header>
				<strong aria-live='polite'>
					{texts.left(left, objects.length)}
				</strong>
				<label>
					<Switch
						checked={showsOut}
						onChange={({ target }) => setShowsOut(target.checked)}
					/>
					{texts.showOut}
				</label>
			</header>
			<ul>
				{shown.slice(0, SHOWN).map(({ object, out }) => (
					<li
						data-out={out ? '' : undefined}
						key={`${object.schema}\n${object.kind}\n${object.name}`}
					>
						<Icon name={ICONS[object.kind] ?? 'table'} size='sm' />
						<span>
							{object.schema && `${object.schema}.`}
							{object.name}
						</span>
						{out && <small>{why(out)}</small>}
					</li>
				))}
			</ul>
			{objects.length === 0 && <p>{texts.nothingRead}</p>}
			{objects.length > 0 && shown.length === 0 && (
				<p>{texts.nothingLeft}</p>
			)}
			{shown.length > SHOWN && (
				<p>{texts.andMore(shown.length - SHOWN)}</p>
			)}
		</section>
	);
};

const OpenFilter = ({ branch }: { branch: string }) => {
	const texts = useAppTexts().data.filters;
	const { id, path } = readBranch(branch);
	const [, setAsk] = useAtom(filterAskAtom);
	const filters = useAtomValue(filtersAtom);
	const chosen = useAtomValue(filterOfAtom)(id, path)?.filter;
	const branches = useAtomValue(branchesAtom);
	const connection = useAtomValue(connectionsAtom)?.find(
		(one) => one.id === id,
	);
	const save = useSetAtom(saveFilterAtom);
	const remove = useSetAtom(removeFilterAtom);
	const dialogs = useDialogs();
	const [given, setGiven] = useState(() => chosen ?? emptyFilter());
	const [filter, setFilter] = useState(given);
	const isKept = filters.some((one) => one.id === filter.id);
	const uses = Object.values(useAtomValue(filterUsesAtom)).filter(
		(one) => one === filter.id,
	).length;
	const objects = useMemo(
		() =>
			Object.entries(branches).flatMap(([own, nodes]): DbObject[] => {
				const at = readBranch(own);
				const holder = at.path.at(-1);

				// of this branch, and of what is in it
				if (
					at.id !== id ||
					!path.every(
						(step, place) =>
							at.path[place]?.kind === step.kind &&
							at.path[place].name === step.name,
					) ||
					(connection &&
						at.path.some((step) =>
							isSystem(connection.engine, step),
						))
				)
					return [];

				return nodes
					.filter(({ kind }) =>
						(RULE_KINDS as readonly DbNodeKind[]).includes(kind),
					)
					.map(({ kind, name }) => ({
						kind,
						name,
						schema: holder?.name ?? '',
					}));
			}),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[branch, branches, connection],
	);
	const change = (rules: ObjectRule[]) => setFilter({ ...filter, rules });
	const take = (next: ObjectFilter) => {
		setGiven(next);
		setFilter(next);
	};
	const drop = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.remove,
			icon: 'trash',
			message: texts.removeMessage,
			title: texts.removeTitle(given.name),
			tone: 'danger',
		});

		if (!isSure) return;

		await remove(filter.id);
		setAsk(null);
	};

	return (
		<FormDialog
			className={styles.dialog}
			description={texts.about}
			footerStart={
				isKept && (
					<Button
						icon='trash'
						onClick={() => void drop()}
						type='button'
						variant='ghost'
					>
						{texts.remove}
					</Button>
				)
			}
			isDirty={filter !== given}
			onOpenChange={(isOpen) => {
				if (!isOpen) setAsk(null);
			}}
			onSubmit={() =>
				save({
					branch,
					filter: { ...filter, name: filter.name.trim() },
				})
			}
			open
			submitLabel={texts.save}
			title={texts.titleOf(path.at(-1)?.name ?? connection?.name ?? '')}
		>
			<div className={styles.columns}>
				<section aria-label={texts.rules} className={styles.rules}>
					<div className={styles.names}>
						{filters.length > 0 && (
							<Field label={texts.saved}>
								<Select
									onChange={({ target }) =>
										take(
											filters.find(
												(one) =>
													one.id === target.value,
											) ?? emptyFilter(),
										)
									}
									options={[
										...filters.map((one) => ({
											label: one.name,
											value: one.id,
										})),
										{ label: texts.another, value: NEW },
									]}
									value={isKept ? filter.id : NEW}
								/>
							</Field>
						)}
						<Field
							hint={
								isKept && uses > 1
									? texts.usedBy(uses)
									: undefined
							}
							label={texts.name}
						>
							<Input
								maxLength={80}
								onChange={({ target }) =>
									setFilter({
										...filter,
										name: target.value,
									})
								}
								placeholder={texts.nameExample}
								required
								value={filter.name}
							/>
						</Field>
					</div>
					<ul className={styles.list}>
						{filter.rules.map((rule, place) => (
							<RuleRow
								// a rule has no name of its own: it is its place
								key={place}
								onChange={(more) =>
									change(
										filter.rules.with(place, {
											...rule,
											...more,
										}),
									)
								}
								onRemove={() =>
									change(filter.rules.toSpliced(place, 1))
								}
								order={place + 1}
								rule={rule}
							/>
						))}
					</ul>
					<footer>
						{[true, false].map((isIncluded) => (
							<Button
								icon={isIncluded ? 'plus' : 'minus'}
								key={String(isIncluded)}
								onClick={() =>
									change([
										...filter.rules,
										newRule(isIncluded),
									])
								}
								size='sm'
								type='button'
								variant='outlined'
							>
								{isIncluded ? texts.include : texts.exclude}
							</Button>
						))}
						<small>{texts.sameCase}</small>
					</footer>
				</section>
				<Preview objects={objects} rules={filter.rules} />
			</div>
		</FormDialog>
	);
};

/**
 * Writes the filter of a connection, or of a schema of it, with what it leaves on show at
 * its side.
 *
 * @returns filter dialog, while a filter is asked for
 */
export const FilterDialog = () => {
	const branch = useAtomValue(filterAskAtom);

	return branch === null ? null : <OpenFilter branch={branch} key={branch} />;
};
