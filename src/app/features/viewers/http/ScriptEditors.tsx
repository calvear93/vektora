import { Button, MultiSelect, Switch } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { CodeView } from '../code/CodeView.tsx';
import { CommitInput } from './CommitInput.tsx';
import { setDepends, setSaves, setScript } from './http-edit.model.ts';
import { type HttpEntry, type HttpSave } from './http.model.ts';
import styles from './HttpForm.module.css';

export interface ScriptEditorProps {
	entry: HttpEntry;
	index: number;
	readOnly: boolean;
	requests: readonly HttpEntry[];
	text: string;
	/** Where the request goes: what a secret it keeps is allowed for at first. */
	host?: string;
	onChange: (text: string) => void;
}

const Script = ({
	entry,
	index,
	onChange,
	readOnly,
	side,
	text,
}: ScriptEditorProps & { side: 'after' | 'before' }) => {
	const app = useAppTexts();
	const texts = app.http.scripts;

	return (
		<>
			<span className={styles.caption}>{texts[side]}</span>
			<div className={styles.code}>
				<CodeView
					isTrimmed
					labels={{
						editor: texts[side],
						loading: app.viewers.loading,
					}}
					onChange={(script) =>
						onChange(setScript(text, index, side, script))
					}
					path={`${side}.js`}
					readOnly={readOnly}
					text={entry[side]}
				/>
			</div>
			<p className={styles.note}>
				<code>{texts.examples[side]}</code>
			</p>
		</>
	);
};

/**
 * What runs before a request: others of its file, and a script.
 *
 * @param props - script editor props
 *
 * @returns what goes before
 */
export const BeforeEditor = (props: ScriptEditorProps) => {
	const { entry, index, onChange, readOnly, requests, text } = props;
	const texts = useAppTexts().http.scripts;
	const chosen = requests.flatMap((other, at) =>
		entry.depends.includes(other.id) || entry.depends.includes(other.name)
			? [String(at)]
			: [],
	);

	return (
		<div className={styles.stack}>
			<div className={styles.half}>
				<span className={styles.caption}>{texts.depends}</span>
				<MultiSelect
					aria-label={texts.depends}
					disabled={readOnly || requests.length < 2}
					onValueChange={(values) =>
						onChange(setDepends(text, index, values.map(Number)))
					}
					options={requests.flatMap((other, at) =>
						at === index
							? []
							: [
									{
										label: `${other.method} ${other.name}`,
										value: String(at),
									},
								],
					)}
					placeholder={texts.dependsNone}
					size='sm'
					value={chosen}
				/>
				<p className={styles.note}>{texts.dependsHint}</p>
			</div>
			<Script {...props} side='before' />
		</div>
	);
};

/**
 * What is done with the answer of a request: what is kept of it, and a script.
 *
 * @param props - script editor props
 *
 * @returns what goes after
 */
export const AfterEditor = (props: ScriptEditorProps) => {
	const { entry, host = '', index, onChange, readOnly, text } = props;
	const texts = useAppTexts().http.saves;
	const write = (saves: readonly HttpSave[]) =>
		onChange(setSaves(text, index, saves));
	const rows: HttpSave[] = readOnly
		? entry.saves
		: [...entry.saves, { hosts: [], isSecret: false, name: '', path: '' }];

	return (
		<div className={styles.stack}>
			<div aria-label={texts.title} className={styles.half} role='group'>
				<span className={styles.caption}>{texts.title}</span>
				{rows.map((save, at) => {
					const isNew = at === entry.saves.length;
					const named = save.name || String(at + 1);
					const change = (next: Partial<HttpSave>) =>
						write(
							entry.saves.toSpliced(at, 1, { ...save, ...next }),
						);

					return (
						// a row is its place: it has no other name while it is written
						<div
							className={styles.save}
							data-secret={save.isSecret || undefined}
							key={at}
						>
							<CommitInput
								aria-label={texts.name(at + 1)}
								onCommit={(name) =>
									change({
										name: name.replaceAll(/[\s=]/gu, ''),
									})
								}
								placeholder='ACCESS_TOKEN'
								readOnly={readOnly}
								size='sm'
								value={save.name}
							/>
							<CommitInput
								aria-label={texts.path(named)}
								onCommit={(path) =>
									change({
										path: path.replaceAll(/\s/gu, ''),
									})
								}
								placeholder='$.access_token'
								readOnly={readOnly}
								size='sm'
								value={save.path}
							/>
							<Switch
								checked={save.isSecret}
								disabled={isNew || readOnly}
								onChange={(event) =>
									change(
										event.target.checked
											? {
													hosts: host ? [host] : [],
													isSecret: true,
													name: save.name
														.toUpperCase()
														.replaceAll(
															/[^0-9A-Z]+/gu,
															'_',
														),
												}
											: { hosts: [], isSecret: false },
									)
								}
								size='sm'
							>
								{texts.secret}
							</Switch>
							<Button
								className={isNew ? styles.hidden : undefined}
								disabled={isNew || readOnly}
								icon='trash'
								iconOnly
								onClick={() =>
									write(entry.saves.toSpliced(at, 1))
								}
								size='sm'
								variant='ghost'
							>
								{texts.remove(named)}
							</Button>
							{save.isSecret && (
								<CommitInput
									aria-label={texts.hosts(named)}
									className={styles.wide}
									onCommit={(hosts) =>
										change({
											hosts: hosts
												.split(/[\s,]+/u)
												.filter(Boolean),
										})
									}
									placeholder={texts.hostsPlaceholder}
									readOnly={readOnly}
									size='sm'
									value={save.hosts.join(', ')}
								/>
							)}
						</div>
					);
				})}
				<p className={styles.note}>{texts.hint}</p>
			</div>
			<Script {...props} side='after' />
		</div>
	);
};
