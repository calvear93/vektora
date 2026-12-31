import {
	Alert,
	Field,
	FormDialog,
	Select,
	Spinner,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { nameOf } from '../../files/files.model.ts';
import { setCommon } from '../../viewers/http/http-edit.model.ts';
import { type HttpAuth, parseHttpFile } from '../../viewers/http/http.model.ts';
import { PairsTable } from '../../viewers/http/PairsTable.tsx';
import { useTemplate } from '../../viewers/http/template.hook.ts';
import { commonAskAtom } from '../asks.store.ts';
import {
	AUTH_KINDS,
	type AuthKind,
	emptyAuth,
	isAuthWhole,
} from '../auth/auth.model.ts';
import { AuthFields } from '../auth/AuthFields.tsx';
import { apiFilesAtom, loadApiFileAtom } from '../client/api-files.store.ts';
import { useRequestActions } from '../client/request-actions.hook.ts';
import styles from '../auth/Access.module.css';

interface FormProps {
	onClose: () => void;
	path: string;
	text: string;
}

const CommonForm = ({ onClose, path, text }: FormProps) => {
	const app = useAppTexts();
	const texts = app.access.common;
	const actions = useRequestActions();
	const [{ common, requests, variables }] = useState(() =>
		parseHttpFile(text),
	);
	const [auth, setAuth] = useState<HttpAuth>(
		() => common?.auth ?? { kind: 'none' },
	);
	const [headers, setHeaders] = useState(() =>
		(common?.headers ?? []).map(({ name, value }) => ({ name, value })),
	);
	const context = useTemplate({ file: variables, requests });
	const kinds = app.access.auth.kinds;

	const submit = async () => {
		if (!isAuthWhole(auth)) throw new Error(app.access.auth.incomplete);

		await actions.change(
			path,
			setCommon(text, {
				auth: auth.kind === 'none' ? null : auth,
				headers: headers.filter(({ name }) => name.trim() !== ''),
			}),
		);
		onClose();
		toast(texts.saved, { tone: 'success' });
	};

	return (
		<FormDialog
			description={nameOf(path)}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			title={texts.title}
		>
			<div className={styles.form}>
				<p className={styles.note}>{texts.hint}</p>
				<div className={styles.half}>
					<span className={styles.caption}>{texts.headers}</span>
					<PairsTable
						context={context}
						label={texts.headers}
						onChange={(at, row) =>
							setHeaders((held) =>
								held.toSpliced(
									at,
									1,
									...(row
										? [{ name: row.name, value: row.value }]
										: []),
								),
							)
						}
						rows={headers}
					/>
				</div>
				<Field label={texts.auth}>
					<Select
						onChange={(event) =>
							setAuth(emptyAuth(event.target.value as AuthKind))
						}
						options={[
							...AUTH_KINDS,
							...(auth.kind === 'unknown'
								? (['unknown'] as const)
								: []),
						].map((kind) => ({ label: kinds[kind], value: kind }))}
						value={auth.kind}
					/>
				</Field>
				{auth.kind !== 'none' && (
					<AuthFields
						auth={auth}
						context={context}
						onChange={setAuth}
					/>
				)}
			</div>
		</FormDialog>
	);
};

/**
 * What the requests of a file share: the headers they all go with, and who they say they
 * are. It is written in comments at the top of the file.
 *
 * @returns the form while a file is asked for
 */
export const CommonDialog = () => {
	const texts = useAppTexts();
	const [ask, setAsk] = useAtom(commonAskAtom);
	const load = useSetAtom(loadApiFileAtom);
	const path = ask?.path ?? '';
	const file = useAtomValue(apiFilesAtom)[path];

	useEffect(() => {
		if (path) void load(path);
	}, [load, path]);

	if (!ask) return null;
	if (file?.status === 'ready' && !file.isTruncated)
		return (
			<CommonForm
				key={path}
				onClose={() => setAsk(null)}
				path={path}
				text={file.text}
			/>
		);

	return (
		<FormDialog
			onOpenChange={() => setAsk(null)}
			onSubmit={() => Promise.resolve()}
			open
			title={texts.access.common.title}
		>
			{file?.status === 'error' ? (
				<Alert tone='danger'>{file.error}</Alert>
			) : (
				<Spinner label={texts.viewers.loading} />
			)}
		</FormDialog>
	);
};
