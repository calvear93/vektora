import { Button, Field, Select } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { TemplateField } from '../../viewers/code/TemplateField.tsx';
import {
	type Auth,
	type AuthKind as WrittenKind,
	authOf,
	setAuth as setWritten,
} from '../../viewers/http/http-body.model.ts';
import { setAuth } from '../../viewers/http/http-edit.model.ts';
import {
	type HttpAuth,
	type HttpEntry,
	type HttpFile,
	wholeAuth,
} from '../../viewers/http/http.model.ts';
import { type TemplateContext } from '../../viewers/http/template.model.ts';
import { commonAskAtom } from '../asks.store.ts';
import {
	type AuthKind,
	authKindsOf,
	emptyAuth,
	isAuthWhole,
} from './auth.model.ts';
import { AuthFields } from './AuthFields.tsx';
import styles from './Access.module.css';

export interface AuthEditorProps {
	context: TemplateContext;
	entry: HttpEntry;
	file: HttpFile;
	index: number;
	/** The path of the file. */
	path: string;
	readOnly: boolean;
	text: string;
	onChange: (text: string) => void;
}

/** What is picked: a header, a line `# @auth`, or what the file says. */
type Choice = AuthKind | WrittenKind | 'common' | 'unknown';

/** The ones that are a header, as any other program writes them. */
const WRITTEN: ReadonlySet<Choice> = new Set([
	'basic',
	'bearer',
	'key',
	'other',
]);

const NOBODY: Auth = { kind: 'none', name: '', value: '' };

/**
 * Who a request says it is. A token, a user or a key is written in its headers, as any
 * other program reads them; what is worked out as it is sent, in a line `# @auth`. With
 * nothing of its own, it goes with what its file says.
 *
 * @param props - auth editor props
 *
 * @returns auth editor
 */
export const AuthEditor = ({
	context,
	entry,
	file,
	index,
	onChange,
	path,
	readOnly,
	text,
}: AuthEditorProps) => {
	const app = useAppTexts();
	const texts = app.access.auth;
	const old = app.http.auth;
	const askCommon = useSetAtom(commonAskAtom);
	// what lacks something is not written: the core would not send the request
	const [draft, setDraft] = useState<HttpAuth | null>(null);
	const written = authOf(entry);
	const said = draft ?? entry.auth;
	const common = file.common?.auth ?? null;
	const isInherited = wholeAuth(file, entry)?.isCommon ?? false;
	const kindName = (kind: Choice) =>
		kind === 'common'
			? texts.common
			: kind in texts.kinds
				? texts.kinds[kind as AuthKind]
				: old.kinds[kind as WrittenKind];
	const choice: Choice = said
		? said.kind
		: written.kind === 'none' && isInherited
			? 'common'
			: written.kind;
	const ways = authKindsOf(entry.method);
	const choices: Choice[] = [
		...(common && entry.method !== 'MQTT' ? (['common'] as const) : []),
		'none',
		...(
			['bearer', 'basic', 'key', 'oauth2', 'digest', 'aws'] as const
		).filter((kind) => kind === 'key' || ways.includes(kind)),
		...(written.kind === 'other' && !said ? (['other'] as const) : []),
		...(said?.kind === 'unknown' ? (['unknown'] as const) : []),
	];

	const put = (auth: HttpAuth) => {
		if (!isAuthWhole(auth)) {
			setDraft(auth);
			if (entry.auth) onChange(setAuth(text, index, null));

			return;
		}

		setDraft(null);
		onChange(setAuth(text, index, auth));
	};

	const pick = (next: Choice) => {
		// one way at a time: what the other wrote goes away with it
		const clean = setWritten(setAuth(text, index, null), index, NOBODY);

		setDraft(null);

		if (next === 'common' || (next === 'none' && !common))
			return onChange(clean);
		if (next === 'none')
			return onChange(setAuth(clean, index, { kind: 'none' }));
		if (WRITTEN.has(next))
			return onChange(
				setWritten(clean, index, {
					kind: next as WrittenKind,
					name: next === 'key' ? 'X-API-Key' : '',
					value: '',
				}),
			);

		setDraft(emptyAuth(next as AuthKind));
		onChange(clean);
	};

	const field = (part: 'name' | 'value', label: string) => (
		<div className={styles.half}>
			<span className={styles.caption}>{label}</span>
			<TemplateField
				context={context}
				label={label}
				onChange={(value) =>
					onChange(
						setWritten(text, index, { ...written, [part]: value }),
					)
				}
				readOnly={readOnly}
				value={written[part]}
			/>
		</div>
	);

	return (
		<div className={styles.stack}>
			<Field label={old.kind}>
				<Select
					disabled={readOnly}
					onChange={(event) => pick(event.target.value as Choice)}
					options={choices.map((value) => ({
						label: kindName(value),
						value,
					}))}
					size='sm'
					value={choice}
				/>
			</Field>
			{said && (
				<AuthFields
					auth={said}
					context={context}
					onChange={put}
					readOnly={readOnly}
				/>
			)}
			{!said && written.kind === 'bearer' && field('value', old.token)}
			{!said && (written.kind === 'basic' || written.kind === 'key') && (
				<div className={styles.fields}>
					{field(
						'name',
						written.kind === 'key' ? old.header : old.user,
					)}
					{field(
						'value',
						written.kind === 'key' ? old.key : old.password,
					)}
				</div>
			)}
			{!said && written.kind === 'other' && field('value', old.header)}
			{choice === 'common' && common && (
				<>
					<p className={styles.note}>
						{texts.commonIs(texts.kinds[common.kind])}
					</p>
					{common.kind === 'oauth2' && (
						<AuthFields
							auth={common}
							context={context}
							onChange={() => undefined}
							readOnly
						/>
					)}
				</>
			)}
			<p className={styles.note}>
				{choice === 'none'
					? old.none
					: choice === 'common'
						? app.access.common.hint
						: choice === 'oauth2' ||
							  choice === 'digest' ||
							  choice === 'aws'
							? texts.hints[choice]
							: said
								? texts.hints.directive
								: old.hint}
			</p>
			{!readOnly && entry.method !== 'MQTT' && (
				<div>
					<Button
						icon='layers'
						onClick={() => askCommon({ path })}
						size='sm'
						variant='ghost'
					>
						{texts.commonAdd}
					</Button>
				</div>
			)}
		</div>
	);
};
