import {
	Alert,
	Button,
	Checkbox,
	Field,
	FormDialog,
	Input,
	MultiSelect,
	RadioGroup,
	SegmentedControl,
	Select,
	useDialogs,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type ExportConfig,
	type ExportPlan,
	type ExportSpec,
	type ExportWriting,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configAtom, updateConfigAtom } from '../../../store/config.store.ts';
import { useSortable } from '../../sortable/sortable.hook.ts';
import { dbErrorLine, dbErrorOf, ENGINES } from '../engines.ts';
import {
	applyPreset,
	type ColumnDraft,
	draftColumns,
	type ExportAsk,
	type ExportDraft,
	FORMATS,
	isJson,
	namesProblem,
	newDraft,
	plainWriting,
	presetOf,
	specOf,
	type StrategyChoice,
	withEnding,
} from './export.model.ts';
import { exportAskAtom, startExportAtom } from './exports.store.ts';
import styles from './Exports.module.css';

/** How long nothing has to change before the rows are read again to be shown. */
const SETTLES = 450;

/** Some values and the one there is, that may be an unusual one of the settings. */
const withOwn = (values: readonly number[], own: number) =>
	[...new Set([...values, own])].toSorted((one, other) => one - other);

/** How the first rows would be. A query is run only when it is asked: it may be slow. */
const usePreview = (spec: ExportSpec | undefined) => {
	const { errors } = useAppTexts().data;
	const [shown, setShown] = useState<{ error?: string; text: string }>();
	const [isReading, setReading] = useState(false);
	const last = useRef(0);
	const isByItself = spec?.source.type === 'table';
	// the file has nothing to do with what is in it
	const key = spec && JSON.stringify({ ...spec, file: '' });
	const read = async () => {
		if (!spec) return;

		const turn = ++last.current;

		setReading(true);
		try {
			const text = await ipc().exports.preview(spec);

			if (turn === last.current) setShown({ text });
		} catch (error) {
			if (turn === last.current)
				setShown((now) => ({
					error: dbErrorLine(dbErrorOf(error), errors),
					text: now?.text ?? '',
				}));
		} finally {
			if (turn === last.current) setReading(false);
		}
	};

	useEffect(() => {
		if (!isByItself || !key) return;

		const timer = setTimeout(() => void read(), SETTLES);

		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- what it reads is in the key
	}, [isByItself, key]);

	return { ...shown, isByItself, isReading, read };
};

const Columns = ({
	columns,
	isJsonFile,
	onChange,
	problem,
}: {
	columns: readonly ColumnDraft[];
	isJsonFile: boolean;
	onChange: (columns: readonly ColumnDraft[]) => void;
	problem: string | undefined;
}) => {
	const texts = useAppTexts().data.exports;
	const sortable = useSortable(
		columns.map(({ id }) => id),
		(order) =>
			onChange(
				order.map((id) => columns.find((column) => column.id === id)!),
			),
	);
	const change = (id: string, more: Partial<ColumnDraft>) =>
		onChange(
			columns.map((column) =>
				column.id === id ? { ...column, ...more } : column,
			),
		);
	const count = columns.filter(({ isOn }) => isOn).length;

	return (
		<section aria-label={texts.columns} className={styles.columns}>
			<header>
				<h3>{texts.columns}</h3>
				<Checkbox
					checked={count === columns.length}
					onChange={() =>
						onChange(
							columns.map((column) => ({
								...column,
								isOn: count < columns.length,
							})),
						)
					}
				>
					{texts.allColumns(count, columns.length)}
				</Checkbox>
			</header>
			<p className={styles.hint}>
				{isJsonFile ? texts.columnsHintJson : texts.columnsHint}
			</p>
			<div className={styles.list} {...sortable.column} role='list'>
				{sortable.order.map((id, place) => {
					const column = columns.find((one) => one.id === id);

					if (!column) return null;

					const name = column.from ?? texts.fixed;

					return (
						<div
							className={styles.column}
							data-off={!column.isOn || undefined}
							key={id}
							role='listitem'
							{...sortable.item(id)}
						>
							<Button
								className={styles.grip}
								icon='grip'
								iconOnly
								size='sm'
								type='button'
								variant='ghost'
								{...sortable.handle(id)}
							>
								{texts.move(name, place + 1, columns.length)}
							</Button>
							<Checkbox
								aria-label={texts.take(name)}
								checked={column.isOn}
								onChange={() =>
									change(id, { isOn: !column.isOn })
								}
							/>
							{column.from === null ? (
								<Input
									aria-label={texts.fixedValue}
									onChange={({ target }) =>
										change(id, { fixed: target.value })
									}
									placeholder={texts.fixedValue}
									size='sm'
									value={column.fixed}
								/>
							) : (
								<span
									className={styles.from}
									title={`${column.from} ${column.type}`}
								>
									<code>{column.from}</code>
									<small>{column.type}</small>
								</span>
							)}
							<Input
								aria-label={texts.nameOf(name)}
								disabled={!column.isOn}
								onChange={({ target }) =>
									change(id, { name: target.value })
								}
								placeholder={column.from ?? ''}
								size='sm'
								value={column.name}
							/>
							{column.from === null ? (
								<Button
									icon='trash'
									iconOnly
									onClick={() =>
										onChange(
											columns.filter(
												(one) => one.id !== id,
											),
										)
									}
									size='sm'
									type='button'
									variant='ghost'
								>
									{texts.removeFixed}
								</Button>
							) : (
								<Select
									aria-label={texts.formatOf(name)}
									disabled={!column.isOn}
									onChange={({ target }) =>
										change(id, {
											format: target.value as never,
										})
									}
									options={(
										[
											'auto',
											'text',
											'day',
											'dayFirst',
										] as const
									).map((format) => ({
										label: texts.formats[format],
										value: format,
									}))}
									size='sm'
									value={column.format}
								/>
							)}
						</div>
					);
				})}
			</div>
			{problem && (
				<p className={styles.error} role='alert'>
					{problem}
				</p>
			)}
			<Button
				icon='plus'
				onClick={() =>
					onChange([
						...columns,
						{
							id: `fixed:${crypto.randomUUID()}`,
							fixed: '',
							format: 'auto',
							from: null,
							isOn: true,
							name: texts.fixedName,
							type: '',
						},
					])
				}
				size='sm'
				type='button'
				variant='outlined'
			>
				{texts.addFixed}
			</Button>
		</section>
	);
};

const Writing = ({
	isOneFile,
	onChange,
	writing,
}: {
	/** Whether it can only be one file. */
	isOneFile: boolean;
	onChange: (change: Partial<ExportWriting>) => void;
	writing: ExportWriting;
}) => {
	const texts = useAppTexts().data.exports;
	const { locale } = useLocale();
	const isObjects = isJson(writing.format);

	return (
		<div className={styles.knobs}>
			{writing.format === 'csv' && (
				<Field label={texts.separator}>
					<Select
						onChange={({ target }) =>
							onChange({ separator: target.value })
						}
						options={Object.entries(texts.separators).map(
							([value, label]) => ({ label, value }),
						)}
						size='sm'
						value={writing.separator}
					/>
				</Field>
			)}
			<Field label={texts.nulls}>
				{isObjects ? (
					<Select
						onChange={({ target }) =>
							onChange({ skipsNull: target.value === 'skip' })
						}
						options={[
							{ label: 'null', value: 'null' },
							{ label: texts.skipNull, value: 'skip' },
						]}
						size='sm'
						value={writing.skipsNull ? 'skip' : 'null'}
					/>
				) : (
					<Select
						onChange={({ target }) =>
							onChange({ nullText: target.value })
						}
						options={[
							{ label: texts.emptyNull, value: '' },
							{ label: 'NULL', value: 'NULL' },
							{ label: String.raw`\N`, value: String.raw`\N` },
						]}
						size='sm'
						value={writing.nullText}
					/>
				)}
			</Field>
			<Field label={texts.encoding}>
				<Select
					onChange={({ target }) =>
						onChange({ hasMark: target.value === 'mark' })
					}
					options={[
						{ label: 'UTF-8', value: 'plain' },
						{ label: texts.withMark, value: 'mark' },
					]}
					size='sm'
					value={writing.hasMark ? 'mark' : 'plain'}
				/>
			</Field>
			{!isOneFile && (
				<Field label={texts.parts}>
					<Select
						onChange={({ target }) =>
							onChange({ partRows: Number(target.value) })
						}
						options={withOwn(
							[0, 100_000, 1_000_000],
							writing.partRows,
						).map((rows) => ({
							label: rows
								? texts.partOf(rows.toLocaleString(locale))
								: texts.onePart,
							value: String(rows),
						}))}
						size='sm'
						value={String(writing.partRows)}
					/>
				</Field>
			)}
			<div className={styles.checks}>
				{!isObjects && (
					<Checkbox
						checked={writing.hasHeader}
						onChange={({ target }) =>
							onChange({ hasHeader: target.checked })
						}
					>
						{texts.header}
					</Checkbox>
				)}
				{!isObjects && (
					<Checkbox
						checked={writing.quotesAll}
						onChange={({ target }) =>
							onChange({ quotesAll: target.checked })
						}
					>
						{texts.quotesAll}
					</Checkbox>
				)}
				<Checkbox
					checked={writing.isPacked}
					onChange={({ target }) =>
						onChange({ isPacked: target.checked })
					}
				>
					{texts.packed}
				</Checkbox>
			</div>
		</div>
	);
};

/** The mappings that were kept, and a way to keep this one. */
const Presets = ({
	draft,
	onChoose,
}: {
	draft: ExportDraft;
	onChoose: (preset: ExportConfig['presets'][number]) => void;
}) => {
	const texts = useAppTexts().data.exports;
	const presets = useAtomValue(configAtom)?.data.export.presets ?? [];
	const updateConfig = useSetAtom(updateConfigAtom);
	const [chosen, setChosen] = useState('');
	const [name, setName] = useState<string>();
	const write = (next: typeof presets) =>
		updateConfig((config) => ({
			...config,
			data: {
				...config.data,
				export: { ...config.data.export, presets: next },
			},
		}));
	const save = async () => {
		const own = name?.trim();

		if (!own) return;

		await write([
			...presets.filter((preset) => preset.name !== own),
			presetOf(draft, own),
		]);
		setChosen(own);
		setName(undefined);
	};

	return (
		<div className={styles.presets}>
			{name === undefined ? (
				<>
					{presets.length > 0 && (
						<Select
							aria-label={texts.presets}
							onChange={({ target }) => {
								const preset = presets.find(
									(one) => one.name === target.value,
								);

								setChosen(target.value);
								if (preset) onChoose(preset);
							}}
							options={[
								{ label: texts.presets, value: '' },
								...presets.map((preset) => ({
									label: preset.name,
									value: preset.name,
								})),
							]}
							size='sm'
							value={chosen}
						/>
					)}
					<Button
						icon='save'
						onClick={() => setName(chosen)}
						size='sm'
						type='button'
						variant='ghost'
					>
						{texts.keepPreset}
					</Button>
					{chosen && (
						<Button
							icon='trash'
							iconOnly
							onClick={() => {
								void write(
									presets.filter(
										(preset) => preset.name !== chosen,
									),
								);
								setChosen('');
							}}
							size='sm'
							type='button'
							variant='ghost'
						>
							{texts.forgetPreset(chosen)}
						</Button>
					)}
				</>
			) : (
				<>
					<Input
						aria-label={texts.presetName}
						// eslint-disable-next-line jsx-a11y/no-autofocus -- it was asked for just now
						autoFocus
						maxLength={80}
						onChange={({ target }) => setName(target.value)}
						onKeyDown={(event) => {
							if (event.key === 'Enter') {
								// it keeps the mapping, and does not begin the export
								event.preventDefault();
								void save();
							}
						}}
						placeholder={texts.presetName}
						size='sm'
						value={name}
					/>
					<Button
						disabled={!name.trim()}
						onClick={() => void save()}
						size='sm'
						type='button'
					>
						{texts.savePreset}
					</Button>
					<Button
						onClick={() => setName(undefined)}
						size='sm'
						type='button'
						variant='ghost'
					>
						{texts.leavePreset}
					</Button>
				</>
			)}
		</div>
	);
};

const OpenExport = ({
	ask,
	config,
	folder,
	onClose,
	plan,
}: {
	ask: ExportAsk;
	config: ExportConfig;
	folder: string;
	onClose: () => void;
	plan: ExportPlan;
}) => {
	const { errors, exports: texts } = useAppTexts().data;
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const start = useSetAtom(startExportAtom);
	const [draft, setDraft] = useState(() =>
		newDraft(config, plan, ask, folder),
	);
	const [given] = useState(draft);
	const change = (more: Partial<ExportDraft>) =>
		setDraft((now) => ({ ...now, ...more }));
	const write = (more: Partial<ExportWriting>) =>
		setDraft((now) => {
			const writing = { ...now.writing, ...more };

			return { ...now, file: withEnding(now.file, writing), writing };
		});
	const spec = specOf(draft, ask, plan);
	const problem = namesProblem(draft.columns, draft.writing.format);
	const isPaged = spec.strategy !== 'stream';
	const isRange = spec.strategy === 'range';
	const needsKeys = isPaged && !isRange && draft.strategy !== 'auto';
	const isReady = !problem && (!isPaged || spec.keys.length > 0);
	const preview = usePreview(isReady ? spec : undefined);
	const hasPages = plan.engine !== 'odbc' && plan.engine !== 'jdbc';
	const number = (value: number) => value.toLocaleString(locale);
	const autoWhy =
		plan.strategy === 'key'
			? texts.why.autoKey(plan.keys.join(', '))
			: ask.source.type === 'query'
				? texts.why.autoQuery
				: hasPages
					? texts.why.autoStream
					: texts.why.autoOdbc;
	const save = async () => {
		if (problem) throw new Error(texts.problems[problem]);
		if (isPaged && spec.keys.length === 0) throw new Error(texts.needsKey);

		try {
			await start(spec);
		} catch (error) {
			const told = dbErrorOf(error);

			if (told.code !== 'exists')
				throw new Error(dbErrorLine(told, errors));

			const isSure = await dialogs.confirm({
				confirmLabel: texts.replace,
				message: texts.replaceMessage,
				title: texts.replaceTitle(spec.file),
				tone: 'danger',
			});

			if (!isSure) throw new Error(texts.exists);
			await start({ ...spec, replaces: true });
		}
	};
	const pick = async () => {
		const file = await ipc().exports.pick(draft.file);

		if (file) change({ file: withEnding(file, draft.writing) });
	};

	return (
		<FormDialog
			className={styles.dialog}
			description={
				ask.estimate && spec.estimate !== null
					? texts.aboutRows(number(ask.estimate))
					: texts.aboutOne
			}
			errorTitle={texts.notStarted}
			footerStart={
				<Presets
					draft={draft}
					onChoose={(preset) =>
						setDraft((now) => {
							const writing = {
								...plainWriting(preset.writing.format),
								...preset.writing,
							};

							return {
								...now,
								columns: applyPreset(
									draftColumns(plan.columns),
									preset,
								),
								file: withEnding(now.file, writing),
								writing,
							};
						})
					}
				/>
			}
			isDirty={draft !== given}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={save}
			open
			size='lg'
			submitLabel={texts.start}
			title={texts.titleOf(ask.name)}
		>
			<div className={styles.form}>
				{ask.connection.production && (
					<Alert tone='warning'>
						{texts.production(ask.connection.name)}
					</Alert>
				)}
				<section aria-label={texts.how} className={styles.how}>
					<h3>{texts.how}</h3>
					<RadioGroup<StrategyChoice>
						className={styles.strategies}
						legend={
							<span className={styles.unseen}>{texts.how}</span>
						}
						onValueChange={(strategy) =>
							change({
								strategy,
								// a page takes nobody by surprise without its key
								keys:
									draft.keys.length > 0
										? draft.keys
										: plan.keys,
							})
						}
						options={(
							[
								'auto',
								'key',
								'range',
								'stream',
								'offset',
							] as const
						).map((value) => ({
							description: texts.strategies[value].about,
							disabled:
								(value === 'range' && !plan.hasStretches) ||
								(!hasPages &&
									(value === 'key' || value === 'offset')),
							label: texts.strategies[value].name,
							value,
						}))}
						orientation='horizontal'
						size='sm'
						value={draft.strategy}
						variant='cards'
					/>
					<p className={styles.why}>
						{draft.strategy === 'auto'
							? autoWhy
							: texts.why[draft.strategy]}
					</p>
					<div className={styles.knobs}>
						{needsKeys && (
							<Field
								hint={texts.keysHint}
								label={
									draft.strategy === 'key'
										? texts.keys
										: texts.order
								}
							>
								<MultiSelect
									onValueChange={(keys) => change({ keys })}
									options={plan.columns.map(({ name }) => ({
										label: name,
										value: name,
									}))}
									size='sm'
									value={[...draft.keys]}
								/>
							</Field>
						)}
						{isPaged && (
							<Field label={texts.pageRows}>
								<Select
									onChange={({ target }) =>
										change({
											pageRows: Number(target.value),
										})
									}
									options={withOwn(
										[0, 5000, 20_000, 100_000],
										draft.pageRows,
									).map((rows) => ({
										label: rows
											? number(rows)
											: texts.automatic,
										value: String(rows),
									}))}
									size='sm'
									value={String(draft.pageRows)}
								/>
							</Field>
						)}
						<Field
							label={
								isPaged ? texts.pageSeconds : texts.wholeSeconds
							}
						>
							<Select
								onChange={({ target }) =>
									change({
										pageSeconds: Number(target.value),
									})
								}
								options={withOwn(
									[0, 30, 120, 600, 3600],
									draft.pageSeconds,
								).map((seconds) => ({
									label: seconds
										? seconds < 60
											? texts.times.seconds(seconds)
											: texts.times.minutes(
													Math.round(seconds / 60),
												)
										: texts.noLimit,
									value: String(seconds),
								}))}
								size='sm'
								value={String(draft.pageSeconds)}
							/>
						</Field>
						<Field label={texts.retries}>
							<Select
								onChange={({ target }) =>
									change({ retries: Number(target.value) })
								}
								options={withOwn(
									[0, 3, 5, 10],
									draft.retries,
								).map((count) => ({
									label: String(count),
									value: String(count),
								}))}
								size='sm'
								value={String(draft.retries)}
							/>
						</Field>
						{isPaged && (
							<Field label={texts.rest}>
								<Select
									onChange={({ target }) =>
										change({ restMs: Number(target.value) })
									}
									options={[0, 50, 250, 1000].map((ms) => ({
										label: ms ? `${ms} ms` : texts.noRest,
										value: String(ms),
									}))}
									size='sm'
									value={String(draft.restMs)}
								/>
							</Field>
						)}
						{isRange && (
							<Field label={texts.readers}>
								<Select
									onChange={({ target }) =>
										change({
											readers: Number(target.value),
										})
									}
									options={[2, 4, 8].map((count) => ({
										label: String(count),
										value: String(count),
									}))}
									size='sm'
									value={String(draft.readers)}
								/>
							</Field>
						)}
						{!isRange && (
							<Field label={texts.limit}>
								<Select
									onChange={({ target }) =>
										change({
											mostRows: Number(target.value),
										})
									}
									options={[0, 1000, 100_000, 1_000_000].map(
										(rows) => ({
											label: rows
												? number(rows)
												: texts.allRows,
											value: String(rows),
										}),
									)}
									size='sm'
									value={String(draft.mostRows)}
								/>
							</Field>
						)}
					</div>
				</section>
				<div className={styles.two}>
					<Columns
						columns={draft.columns}
						isJsonFile={isJson(draft.writing.format)}
						onChange={(columns) => change({ columns })}
						problem={problem && texts.problems[problem]}
					/>
					<section
						aria-label={texts.preview}
						className={styles.preview}
					>
						<header>
							<h3>{texts.preview}</h3>
							<SegmentedControl
								legend={texts.format}
								onValueChange={(format) => write({ format })}
								options={FORMATS.map((value) => ({
									label: texts.fileFormats[value],
									value,
								}))}
								size='sm'
								value={draft.writing.format}
							/>
						</header>
						<pre
							aria-busy={preview.isReading}
							aria-label={texts.preview}
							// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it is scrolled with the arrows
							tabIndex={0}
						>
							{preview.text ||
								(!preview.error &&
									(preview.isByItself
										? texts.reading
										: texts.previewQuery))}
						</pre>
						{preview.error && (
							<p className={styles.error} role='alert'>
								{preview.error}
							</p>
						)}
						{!preview.isByItself && (
							<Button
								disabled={!isReady}
								icon='play'
								loading={preview.isReading}
								onClick={() => void preview.read()}
								size='sm'
								type='button'
								variant='outlined'
							>
								{texts.readPreview}
							</Button>
						)}
						<Writing
							isOneFile={isRange}
							onChange={write}
							writing={draft.writing}
						/>
					</section>
				</div>
				<Field hint={texts.fileHint} label={texts.file}>
					{(control) => (
						<div className={styles.file}>
							<Input
								{...control}
								onChange={({ target }) =>
									change({ file: target.value })
								}
								required
								spellCheck={false}
								value={draft.file}
							/>
							<Button
								icon='folder-open'
								onClick={() => void pick()}
								type='button'
								variant='outlined'
							>
								{texts.pick}
							</Button>
						</div>
					)}
				</Field>
			</div>
		</FormDialog>
	);
};

/** Reads what a table can be read by before its form is on show. */
const Asked = ({ ask, onClose }: { ask: ExportAsk; onClose: () => void }) => {
	const { errors, exports: texts } = useAppTexts().data;
	const config = useAtomValue(configAtom)?.data.export;
	const [read, setRead] = useState<{
		error?: Error;
		folder?: string;
		plan?: ExportPlan;
	}>({});
	const [turn, setTurn] = useState(0);

	useEffect(() => {
		let isCurrent = true;
		const { columns, connection, source } = ask;

		void Promise.all([
			ipc().exports.folder(),
			source.type === 'table'
				? ipc().exports.plan(connection.id, source.path)
				: ({
						columns: (columns ?? []).map(({ name, type }) => ({
							name,
							nullable: true,
							primaryKey: false,
							type,
						})),
						engine: connection.engine,
						hasStretches: false,
						keys: [],
						strategy: 'stream',
					} satisfies ExportPlan),
		])
			.then(([folder, plan]) => {
				if (isCurrent) setRead({ folder, plan });
			})
			.catch((error: unknown) => {
				if (isCurrent)
					setRead({
						error: new Error(dbErrorLine(dbErrorOf(error), errors)),
					});
			});

		return () => {
			isCurrent = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- the words are not what is read
	}, [ask, turn]);

	if (config && read.plan && read.folder !== undefined)
		return (
			<OpenExport
				ask={ask}
				config={config}
				folder={read.folder}
				onClose={onClose}
				plan={read.plan}
			/>
		);

	return (
		<FormDialog
			className={styles.dialog}
			load={{
				error: read.error,
				isLoading: !read.error,
				onRetry: () => {
					setRead({});
					setTurn(turn + 1);
				},
			}}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={() => Promise.resolve()}
			open
			size='lg'
			submitLabel={texts.start}
			title={texts.titleOf(ask.name)}
		>
			{null}
		</FormDialog>
	);
};

/**
 * Asks how a table, or what a query gives, is taken to a file: how it is read, its columns
 * and how it is written, with its first rows as they would be.
 *
 * @returns dialog of an export, while one is asked for
 */
export const ExportDialog = () => {
	const [ask, setAsk] = useAtom(exportAskAtom);

	if (!ask || !ENGINES[ask.connection.engine].isSql) return null;

	return <Asked ask={ask} onClose={() => setAsk(null)} />;
};
