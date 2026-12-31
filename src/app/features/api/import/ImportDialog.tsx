import { errorWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Button,
	Checkbox,
	Dialog,
	FileUpload,
	Input,
	Switch,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { nativePath } from '../../files/files.model.ts';
import { httpDirAtom } from '../../http/http-files.store.ts';
import { parseHosts, secretProblem } from '../../secrets/secrets.model.ts';
import { secretsAtom } from '../../secrets/secrets.store.ts';
import { openRequestsAtom } from '../../workspace/workspace.store.ts';
import { importAskAtom } from '../asks.store.ts';
import { type ImportResult, readImport } from './import.model.ts';
import { importAtom } from './import.store.ts';
import styles from './ImportDialog.module.css';

/** How many requests of each file are told: the rest are counted. */
const TOLD = 8;

/**
 * Brings requests of another program. It says what it would make before it makes
 * anything: the files with their requests, the environments, the secrets, which go to
 * the store of the system, and what is left out.
 *
 * @returns the dialog while something is being imported
 */
export const ImportDialog = () => {
	const app = useAppTexts();
	const texts = app.api.import;
	const [ask, setAsk] = useAtom(importAskAtom);
	const dir = useAtomValue(httpDirAtom);
	const secrets = useAtomValue(secretsAtom);
	const make = useSetAtom(importAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const [text, setText] = useState(ask?.text ?? '');
	const [typed, setTyped] = useState('');
	const [isSplit, setSplit] = useState(false);
	const [result, setResult] = useState<ImportResult | null>(null);
	const [withEnvironments, setWithEnvironments] = useState(true);
	/** What the person wrote of each secret: its hosts, and a value it came without. */
	const [written, setWritten] = useState<
		Readonly<Partial<Record<string, { hosts?: string; value?: string }>>>
	>({});
	const [problem, setProblem] = useState('');
	const [isMaking, setMaking] = useState(false);
	const taken = (secrets ?? []).map(({ name }) => name).join('\n');

	useEffect(() => {
		if (text === '') return;

		let isCurrent = true;

		void readImport(text, {
			split: isSplit,
			takenSecrets: taken.split('\n').filter(Boolean),
		})
			.catch((): ImportResult => ({ problem: 'broken' }))
			.then((read) => {
				if (isCurrent) setResult(read);
			});

		return () => {
			isCurrent = false;
		};
	}, [isSplit, taken, text]);

	if (!ask) return null;

	const plan = result && 'plan' in result ? result.plan : null;
	const wrong = result && 'problem' in result ? result.problem : null;
	const kept = (plan?.secrets ?? []).map(({ hosts, name, note, value }) => {
		const own = {
			hosts:
				written[name]?.hosts === undefined
					? hosts
					: parseHosts(written[name].hosts),
			name,
			note,
			value: value || (written[name]?.value ?? ''),
		};

		return { ...own, wrong: secretProblem({ ...own, isNew: true }) };
	});
	const ready = kept.filter((secret) => !secret.wrong);
	const count = (plan?.files ?? []).reduce(
		(sum, { requests }) => sum + requests.length,
		0,
	);
	const again = () => {
		setText('');
		setResult(null);
		setWritten({});
		setProblem('');
	};
	const submit = async () => {
		if (!plan) return;

		setMaking(true);
		setProblem('');

		try {
			const [first] = await make({
				folder: dir ?? null,
				plan,
				secrets: ready,
				withEnvironments,
			});

			setAsk(null);
			toast(app.http.panel.imported(count), { tone: 'success' });
			if (first) void openRequests({ index: 0, path: first });
		} catch (error) {
			setProblem(errorWords(error));
		} finally {
			setMaking(false);
		}
	};

	return (
		<Dialog
			description={
				plan && result && 'format' in result
					? texts.found(texts.formats[result.format], plan.name)
					: texts.hint
			}
			footer={
				plan ? (
					<>
						<Button onClick={again} variant='outlined'>
							{texts.another}
						</Button>
						<Button
							loading={isMaking}
							onClick={() => void submit()}
						>
							{texts.make(count)}
						</Button>
					</>
				) : (
					<Button
						disabled={typed.trim() === ''}
						onClick={() => setText(typed)}
					>
						{texts.read}
					</Button>
				)
			}
			onOpenChange={(isOpen) => {
				if (!isOpen) setAsk(null);
			}}
			open
			size='lg'
			title={texts.title}
		>
			{!plan && (
				<div className={styles.start}>
					<FileUpload
						accept='.json,.yaml,.yml,.har'
						label={texts.file}
						onValueChange={(file) => {
							if (file) void file.text().then(setText);
						}}
					/>
					<Textarea
						aria-label={texts.paste}
						onChange={(event) => setTyped(event.target.value)}
						placeholder={texts.paste}
						rows={5}
						spellCheck={false}
						value={typed}
					/>
					{wrong && (
						<Alert tone='danger'>{texts.problems[wrong]}</Alert>
					)}
				</div>
			)}
			{plan && (
				<div className={styles.plan}>
					<section aria-label={texts.files}>
						<header>
							<h3>{texts.files}</h3>
							<Switch
								checked={isSplit}
								onChange={(event) =>
									setSplit(event.target.checked)
								}
								size='sm'
							>
								{texts.split}
							</Switch>
						</header>
						<p>
							{dir
								? texts.where(nativePath(dir))
								: texts.whereDraft}
						</p>
						{plan.files.map(({ name, requests }) => (
							<details
								className={styles.file}
								key={name}
								open={plan.files.length < 4}
							>
								<summary>
									{name}
									<small>
										{app.api.count(requests.length)}
									</small>
								</summary>
								<ul>
									{requests
										.slice(0, TOLD)
										.map(({ method, title, url }, at) => (
											// two may be called the same
											<li key={at}>
												<b data-method={method}>
													{method}
												</b>
												<span title={url}>
													{title || url}
												</span>
											</li>
										))}
									{requests.length > TOLD && (
										<li>
											{texts.more(requests.length - TOLD)}
										</li>
									)}
								</ul>
							</details>
						))}
					</section>
					{plan.environments.length > 0 && (
						<section aria-label={texts.environments}>
							<h3>{texts.environments}</h3>
							<Checkbox
								checked={withEnvironments}
								onChange={(event) =>
									setWithEnvironments(event.target.checked)
								}
							>
								{texts.withEnvironments(
									plan.environments
										.map(({ name }) => name)
										.join(', '),
								)}
							</Checkbox>
						</section>
					)}
					{kept.length > 0 && (
						<section aria-label={texts.secrets}>
							<h3>{texts.secrets}</h3>
							<p>{texts.secretsHint}</p>
							<ul className={styles.secrets}>
								{plan.secrets.map(
									({ hosts, name, value }, at) => (
										<li key={name}>
											<code>{name}</code>
											<Input
												aria-label={texts.hostsOf(name)}
												defaultValue={hosts.join(', ')}
												onChange={(event) =>
													setWritten({
														...written,
														[name]: {
															...written[name],
															hosts: event.target
																.value,
														},
													})
												}
												placeholder={texts.hosts}
												size='sm'
												spellCheck={false}
											/>
											{value === '' ? (
												<Input
													aria-label={texts.valueOf(
														name,
													)}
													autoComplete='new-password'
													onChange={(event) =>
														setWritten({
															...written,
															[name]: {
																...written[
																	name
																],
																value: event
																	.target
																	.value,
															},
														})
													}
													placeholder={texts.value}
													size='sm'
													type='password'
												/>
											) : (
												<span>{texts.hasValue}</span>
											)}
											{kept[at]?.wrong && (
												<small>
													{texts.later}:{' '}
													{
														app.secrets.problems[
															kept[at].wrong
														]
													}
												</small>
											)}
										</li>
									),
								)}
							</ul>
						</section>
					)}
					{plan.skipped.length > 0 && (
						<section aria-label={texts.skipped}>
							<h3>{texts.skipped}</h3>
							<ul className={styles.skipped}>
								{plan.skipped.map(
									({ count: times, reason, what }) => (
										<li key={`${reason}:${what}`}>
											<span>{texts.reasons[reason]}</span>
											{what && <code>{what}</code>}
											{times > 1 && (
												<small>× {times}</small>
											)}
										</li>
									),
								)}
							</ul>
						</section>
					)}
					{problem && <Alert tone='danger'>{problem}</Alert>}
				</div>
			)}
		</Dialog>
	);
};
