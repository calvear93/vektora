import { Button, CopyButton, Dialog, InfoNote } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type KeyboardEvent } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { CodeView } from '../../viewers/code/CodeView.tsx';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { wholeRequest } from '../auth/whole.model.ts';
import { variablesInUse } from '../../viewers/http/template.model.ts';
import { codeAskAtom } from '../asks.store.ts';
import { apiFilesAtom } from '../client/api-files.store.ts';
import { useSaveText } from '../save-text.hook.ts';
import {
	CODE_LANGUAGES,
	type CodeLanguage,
	generateCode,
	LANGUAGE_FACTS,
} from './code.model.ts';
import styles from './CodeDialog.module.css';

/** The language of the last time. */
const languageAtom = atomWithStorage<CodeLanguage>(
	'vektora.api-code',
	'curl',
	undefined,
	{ getOnInit: true },
);

/**
 * A request as a program that makes it, in the language that is chosen. The secrets are
 * read from the environment: only their names are in it.
 *
 * @returns the dialog while a request is asked for
 */
export const CodeDialog = () => {
	const app = useAppTexts();
	const texts = app.api.code;
	const [ask, setAsk] = useAtom(codeAskAtom);
	const [kept, setLanguage] = useAtom(languageAtom);
	const files = useAtomValue(apiFilesAtom);
	const config = useAtomValue(configOf('http', 'terminal'));
	const saveText = useSaveText();
	const file = ask && files[ask.path];
	const parsed = file && parseHttpFile(file.text);
	const entry = parsed?.requests[ask?.index ?? 0];

	if (!ask || !parsed || !entry) return null;

	const language = CODE_LANGUAGES.includes(kept) ? kept : 'curl';
	const facts = LANGUAGE_FACTS[language];
	const made = generateCode(
		language,
		wholeRequest(parsed, entry),
		Object.fromEntries(
			variablesInUse({ file: parsed.variables, http: config?.http }).map(
				({ name, value }) => [name, value],
			),
		),
	);

	const handleKeys = (event: KeyboardEvent) => {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];

		if (!step) return;

		event.preventDefault();

		const next = CODE_LANGUAGES.at(
			(CODE_LANGUAGES.indexOf(language) + step) % CODE_LANGUAGES.length,
		);

		if (!next) return;

		setLanguage(next);
		event.currentTarget
			.querySelector<HTMLElement>(`[data-language="${next}"]`)
			?.focus();
	};

	return (
		<Dialog
			className={styles.dialog}
			description={entry.name}
			footer={
				<>
					<Button
						disabled={!made}
						onClick={() =>
							void saveText({
								name: facts.file,
								text: made?.code ?? '',
								title: texts.save,
							})
						}
						variant='outlined'
					>
						{texts.save}
					</Button>
					<CopyButton iconOnly={false} value={made?.code ?? ''} />
				</>
			}
			onOpenChange={(isOpen) => {
				if (!isOpen) setAsk(null);
			}}
			open
			size='lg'
			title={texts.title}
		>
			<div className={styles.body}>
				<div
					aria-label={texts.languages}
					className={styles.languages}
					onKeyDown={handleKeys}
					role='radiogroup'
					tabIndex={-1}
				>
					{CODE_LANGUAGES.map((one) => (
						<button
							aria-checked={one === language}
							data-language={one}
							key={one}
							onClick={() => setLanguage(one)}
							role='radio'
							tabIndex={one === language ? 0 : -1}
							type='button'
						>
							{LANGUAGE_FACTS[one].label}
						</button>
					))}
				</div>
				<div className={styles.code}>
					{made ? (
						<CodeView
							key={language}
							labels={{
								editor: texts.codeOf(facts.label),
								loading: app.viewers.loading,
							}}
							path={facts.file}
							readOnly
							text={made.code}
						/>
					) : (
						<p className={styles.none}>{texts.live}</p>
					)}
				</div>
			</div>
			{made && made.secrets.length > 0 && (
				<InfoNote>{texts.secrets(made.secrets.join(', '))}</InfoNote>
			)}
			{made && made.unknown.length > 0 && (
				<InfoNote tone='warning'>
					{texts.unknown(made.unknown.join(', '))}
				</InfoNote>
			)}
			{made?.warnings.map((warning) => (
				<InfoNote key={warning} tone='warning'>
					{texts.warnings[warning]}
				</InfoNote>
			))}
		</Dialog>
	);
};
