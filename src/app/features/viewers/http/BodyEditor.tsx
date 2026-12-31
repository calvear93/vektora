import { Button, Select, toast } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { CodeView } from '../code/CodeView.tsx';
import { TemplateField } from '../code/TemplateField.tsx';
import {
	BODY_MODES,
	type BodyMode,
	bodyModeOf,
	boundaryOf,
	formatJson,
	type FormField,
	readForm,
	readGraphql,
	readMultipart,
	setBodyMode,
	writeForm,
	writeGraphql,
	writeMultipart,
} from './http-body.model.ts';
import { setBody } from './http-edit.model.ts';
import { type HttpEntry } from './http.model.ts';
import { type Pair, PairsTable } from './PairsTable.tsx';
import { type TemplateContext } from './template.model.ts';
import styles from './HttpForm.module.css';

export interface BodyEditorProps {
	context: TemplateContext;
	entry: HttpEntry;
	index: number;
	readOnly: boolean;
	/** The text of the file. */
	text: string;
	onChange: (text: string) => void;
}

/** The name of a file of each kind: it chooses the colours of what is written. */
const FILES: Partial<Record<BodyMode, string>> = {
	json: 'body.json',
	text: 'body.txt',
	xml: 'body.xml',
};

/**
 * The body of a request, edited as what it is: a text, a form, a file, a query.
 *
 * @param props - body editor props
 *
 * @returns body editor
 */
export const BodyEditor = ({
	context,
	entry,
	index,
	onChange,
	readOnly,
	text,
}: BodyEditorProps) => {
	const app = useAppTexts();
	const texts = app.http.body;
	const mode = bodyModeOf(entry);
	const body = entry.body ?? '';
	const write = (next: string | null) => onChange(setBody(text, index, next));
	const code = FILES[mode];
	const problem =
		mode === 'json' && body !== '' ? formatJson(body) : undefined;
	const fields: FormField[] =
		mode === 'form' ? readForm(entry.body) : readMultipart(entry.body);
	const graphql = readGraphql(entry.body) ?? { query: '', variables: '' };

	const changeField = (at: number, row: Pair | null) => {
		const next = fields.toSpliced(at, 1, ...(row ? [row] : []));

		write(
			mode === 'form'
				? writeForm(next)
				: writeMultipart(next, boundaryOf(entry)),
		);
	};

	return (
		<div className={styles.stack}>
			<div className={styles.line}>
				<Select
					aria-label={texts.kind}
					disabled={readOnly}
					onChange={(event) =>
						onChange(
							setBodyMode(
								text,
								index,
								event.target.value as BodyMode,
							),
						)
					}
					options={BODY_MODES.map((value) => ({
						label: texts.modes[value],
						value,
					}))}
					size='sm'
					value={mode}
				/>
				{mode === 'json' && (
					<Button
						disabled={readOnly || body === ''}
						icon='braces'
						onClick={() => {
							const made = formatJson(body);

							if ('text' in made) write(made.text);
							else toast(made.error, { tone: 'danger' });
						}}
						size='sm'
						variant='ghost'
					>
						{texts.format}
					</Button>
				)}
				{problem && 'error' in problem && (
					<span className={styles.problem} role='status'>
						{texts.invalid(problem.error)}
					</span>
				)}
			</div>
			{mode === 'none' && <p className={styles.note}>{texts.none}</p>}
			{code && (
				<div className={styles.code}>
					<CodeView
						isTrimmed
						labels={{
							editor: texts.editor,
							loading: app.viewers.loading,
						}}
						onChange={write}
						path={code}
						readOnly={readOnly}
						template={context}
						text={body}
						wrap
					/>
				</div>
			)}
			{(mode === 'form' || mode === 'multipart') && (
				<PairsTable
					context={context}
					hasFiles={mode === 'multipart'}
					label={texts.fields}
					onChange={changeField}
					readOnly={readOnly}
					rows={fields}
				/>
			)}
			{mode === 'graphql' && (
				<>
					{(['query', 'variables'] as const).map((part) => (
						<div className={styles.half} key={part}>
							<span className={styles.caption}>
								{texts[part]}
							</span>
							<div className={styles.code}>
								<CodeView
									isTrimmed
									labels={{
										editor: texts[part],
										loading: app.viewers.loading,
									}}
									onChange={(next) =>
										write(
											writeGraphql({
												...graphql,
												[part]: next,
											}),
										)
									}
									path={
										part === 'query'
											? 'query.graphql'
											: 'variables.json'
									}
									readOnly={readOnly}
									template={context}
									text={graphql[part]}
									wrap
								/>
							</div>
						</div>
					))}
				</>
			)}
			{mode === 'file' && (
				<>
					<TemplateField
						context={context}
						label={texts.file}
						onChange={(path) => write(`< ${path.trim() || './'}`)}
						readOnly={readOnly}
						value={body.replace(/^<\s+/u, '')}
					/>
					<p className={styles.note}>{texts.fileHint}</p>
				</>
			)}
		</div>
	);
};
