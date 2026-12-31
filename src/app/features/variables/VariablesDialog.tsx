import {
	Button,
	Field,
	FormDialog,
	Input,
	Select,
	Switch,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type HttpConfig } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	draftOf,
	isHeldAtom,
	onSettledAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { PAGE_SIZE, usePages } from '../lists/pages.hook.ts';
import { forgetUnnamedAtom, loadSecretsAtom, secretsAtom } from '../secrets/secrets.store.ts';
import {
	environmentPlan,
	environmentProblem,
	putEnvironment,
	rowsOf,
	rowsProblem,
	type VariableRow,
} from '../viewers/http/environments.model.ts';
import {
	type NewVariable,
	type VariablesAsk,
	variablesAskAtom,
} from './variables.store.ts';
import styles from './VariablesDialog.module.css';

/** What tells the values of every environment from the ones of one, in the choice. */
const EVERY = '';

/** What the id of a row that was not there starts with. */
const ADDED = 'new:';

const newRow = (given?: NewVariable): VariableRow => ({
	id: `${ADDED}${crypto.randomUUID()}`,
	allowRun: false,
	hosts: given?.hosts ?? '',
	isSecret: given?.isSecret ?? false,
	name: given?.name ?? '',
	secretName: '',
	value: given?.value ?? '',
});

interface FormProps {
	ask: VariablesAsk;
	http: HttpConfig;
	onClose: () => void;
}

/**
 * The values of an environment, or of every one of them, in a table: each with its name,
 * what it is and whether it is a secret. The value of a secret is written here and
 * never shown again.
 *
 * @param props - form props
 *
 * @returns form of variables
 */
const VariablesForm = ({ ask, http, onClose }: FormProps) => {
	const texts = useAppTexts().httpSettings;
	const updateConfig = useSetAtom(updateDraftAtom);
	const onSettled = useSetAtom(onSettledAtom);
	const forgetUnnamed = useSetAtom(forgetUnnamedAtom);
	const isHeld = useAtomValue(isHeldAtom);
	const secrets = useAtomValue(secretsAtom) ?? [];
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const [environment, setEnvironment] = useState(ask.environment);
	const valuesOf = (name: string | null) =>
		name === EVERY
			? http.variables
			: (http.environments.find((one) => one.name === name)?.variables ??
				{});
	const [rows, setRows] = useState<VariableRow[]>(() => [
		...rowsOf(
			{ name: '', variables: valuesOf(ask.environment) },
			secrets,
		).filter(({ name }) => name !== ask.add?.name),
		newRow(ask.add),
	]);
	// one that was asked for is the last: it opens on its page
	const { before, items, paging } = usePages(rows, ask.add ? rows.length : 1);
	// the values that were there and were changed: they are of this environment
	const [isTouched, setTouched] = useState(false);
	const isNew = environment === null;

	const submit = async (data: FormData) => {
		const name =
			isNew || environment !== EVERY
				? String(data.get('name') ?? '').trim()
				: EVERY;
		const wrong =
			name === EVERY && environment === EVERY
				? null
				: environmentProblem({
						bad: [],
						name,
						taken: http.environments
							.map((one) => one.name)
							.filter((taken) => taken !== environment),
					});

		if (wrong) throw new Error(texts.problems[wrong]);

		const wrongRow = rowsProblem(rows);

		if (wrongRow) {
			const at = rows.findLastIndex(
				({ name: written }) => written.trim() === wrongRow.name,
			);

			// it may be in another page: it is seen, to be put right
			paging.goTo(Math.floor(at / PAGE_SIZE) + 1);

			throw new Error(
				`${wrongRow.name}: ${texts.problems[wrongRow.problem]}`,
			);
		}

		const plan = environmentPlan(
			name,
			rows,
			valuesOf(environment),
			secrets.map((secret) => secret.name),
		);

		// the secrets first: an environment never names one that is not kept
		for (const { secret, value } of plan.keep)
			await ipc().secrets.save(secret, value);

		await updateConfig((config) => ({
			...config,
			http:
				environment === EVERY
					? { ...config.http, variables: plan.variables }
					: putEnvironment(
							config.http,
							{ name, variables: plan.variables },
							environment ?? undefined,
						),
		}));

		// applied or taken back, the ones nothing names are forgotten
		await onSettled(() =>
			forgetUnnamed([
				...plan.drop,
				...plan.keep.map(({ secret }) => secret.name),
			]),
		);
		await loadSecrets();
		onClose();
		if (!isHeld)
			toast(texts.saved(name || texts.every), { tone: 'success' });
	};

	const setRow = (id: string, change: Partial<VariableRow>) => {
		if (!id.startsWith(ADDED)) setTouched(true);
		setRows((held) =>
			held.map((row) => (row.id === id ? { ...row, ...change } : row)),
		);
	};

	const remove = (id: string) => {
		if (!id.startsWith(ADDED)) setTouched(true);
		setRows((held) => held.filter((row) => row.id !== id));
	};

	/** Goes to the values of another one, with the ones that were being added. */
	const goTo = (next: string) => {
		const added = rows.filter(({ id }) => id.startsWith(ADDED));

		setEnvironment(next);
		paging.goTo(1);
		setRows([
			...rowsOf({ name: '', variables: valuesOf(next) }, secrets),
			...added,
		]);
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			title={
				isNew
					? texts.addTitle
					: environment === EVERY
						? texts.everyTitle
						: texts.editTitle(environment)
			}
		>
			<div className={styles.form}>
				{!isNew && http.environments.length > 0 && (
					<Field hint={texts.whereHint} label={texts.where}>
						<Select
							disabled={isTouched}
							onChange={(event) => goTo(event.target.value)}
							options={[
								{ label: texts.every, value: EVERY },
								...http.environments.map(({ name }) => ({
									label: name,
									value: name,
								})),
							]}
							value={environment}
						/>
					</Field>
				)}
				{environment !== EVERY && (
					<Field hint={texts.nameHint} label={texts.name} required>
						<Input
							defaultValue={environment ?? ''}
							key={environment}
							name='name'
							required
							spellCheck={false}
						/>
					</Field>
				)}
				<fieldset className={styles.rows}>
					<legend>{texts.variables}</legend>
					<p className={styles.usage}>{texts.variablesHint}</p>
					{items.map((row, at) => {
						const index = before + at;
						const label = row.name || String(index + 1);

						return (
							<div
								className={styles.row}
								data-secret={row.isSecret || undefined}
								key={row.id}
							>
								<Input
									aria-label={texts.variableName(index + 1)}
									onChange={(event) =>
										setRow(row.id, {
											name: event.target.value,
										})
									}
									placeholder='host'
									spellCheck={false}
									value={row.name}
								/>
								<Input
									aria-label={texts.valueOf(label)}
									autoComplete={
										row.isSecret ? 'new-password' : 'off'
									}
									onChange={(event) =>
										setRow(row.id, {
											value: event.target.value,
										})
									}
									placeholder={
										row.isSecret && row.secretName
											? texts.kept
											: 'dev.example.com'
									}
									spellCheck={false}
									type={row.isSecret ? 'password' : 'text'}
									value={row.value}
								/>
								<Switch
									aria-label={texts.secretOf(label)}
									checked={row.isSecret}
									onChange={(event) =>
										setRow(row.id, {
											isSecret: event.target.checked,
											// what was kept stays hidden; what is
											// shown again is written again
											value: '',
										})
									}
									size='sm'
								/>
								<span aria-hidden className={styles.mark}>
									{texts.secret}
								</span>
								<Button
									icon='trash'
									iconOnly
									onClick={() => remove(row.id)}
									size='sm'
									variant='ghost'
								>
									{texts.removeValue(label)}
								</Button>
								{row.isSecret && (
									<div className={styles.secret}>
										<Input
											aria-label={texts.hostsOf(label)}
											onChange={(event) =>
												setRow(row.id, {
													hosts: event.target.value,
												})
											}
											placeholder={texts.hostsPlaceholder}
											spellCheck={false}
											value={row.hosts}
										/>
										<Switch
											aria-label={texts.allowRunOf(label)}
											checked={row.allowRun}
											onChange={(event) =>
												setRow(row.id, {
													allowRun:
														event.target.checked,
												})
											}
											size='sm'
										/>
										<span
											aria-hidden
											className={styles.mark}
										>
											{texts.allowRun}
										</span>
									</div>
								)}
							</div>
						);
					})}
					<ListPager {...paging} />
					<Button
						icon='plus'
						onClick={() => {
							setRows((held) => [...held, newRow()]);
							// the new one is the last: past the end is the last page
							paging.goTo(rows.length + 1);
						}}
						size='sm'
						variant='ghost'
					>
						{texts.addValue}
					</Button>
				</fieldset>
			</div>
		</FormDialog>
	);
};

/**
 * The form of the variables, wherever it is asked for: the settings, the panel of the
 * requests, a name that is missing in one of them.
 *
 * @returns the form while it is open
 */
export const VariablesDialog = () => {
	const [ask, setAsk] = useAtom(variablesAskAtom);
	const http = useAtomValue(draftOf('http'))?.http;
	const secrets = useAtomValue(secretsAtom);
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const isOpen = ask !== null;

	useEffect(() => {
		if (isOpen) void loadSecrets();
	}, [isOpen, loadSecrets]);

	// what is a secret is told by the list of them: the form waits for it
	if (!ask || !http || !secrets) return null;

	return <VariablesForm ask={ask} http={http} onClose={() => setAsk(null)} />;
};
