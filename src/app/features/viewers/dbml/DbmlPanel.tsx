import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import { useCursorLine } from '../cursor-line.hook.ts';
import { newDraftAtom } from '../documents.store.ts';
import { savePicture } from '../shell/picture.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { type DbmlEdit } from './dbml.edit.ts';
import { type DbLayout, readLayout, writeLayout } from './dbml.model.ts';
import { DbmlView } from './DbmlView.tsx';
import { fromPlainDbml, isVdbml } from './vdbml.model.ts';

/** How long the boxes rest before where they are is written: a person is still moving them. */
const KEEP_DELAY = 400;

const nameOf = (path: string) => path.split(/[/\\]/u).at(-1) ?? path;

const EXTENSION = /\.v?dbml$/iu;

/**
 * The file where the boxes of a diagram are kept: beside it, so it goes with the
 * repository (`schema.dbml.layout.json`, as the DBML extensions of other editors do).
 *
 * @param path - the file of the diagram
 *
 * @returns the file of its layout
 */
export const layoutPath = (path: string) => `${path}.layout.json`;

export interface DbmlPanelProps {
	/** The file the text is of. */
	path: string;
	text: string;
	/** Told of the text as the diagram leaves it; without it, it is only looked at. */
	onChange?: (text: string) => void;
	/** Shows a line of the text. */
	onShow: (line: number) => void;
}

/**
 * The diagram of a DBML file, with where its boxes were left: read from the file beside
 * it, and written there when one is moved or folded. A draft has no file to keep it in.
 *
 * @param props - dbml panel props
 *
 * @returns dbml panel
 */
export const DbmlPanel = ({ onChange, onShow, path, text }: DbmlPanelProps) => {
	const texts = useAppTexts().viewers;
	const newDraft = useSetAtom(newDraftAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const dialogs = useDialogs();
	const isExtended = isVdbml(path);
	const name = nameOf(path).replace(EXTENSION, '');
	const [layout, setLayout] = useState<DbLayout>();
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const unkept = useRef<() => void>(undefined);
	const isKept = !isDraft(path);
	const line = useCursorLine(path);

	useEffect(() => {
		if (!isKept) return undefined;

		let isCurrent = true;

		void ipc()
			.files.read(layoutPath(path))
			.then(
				(file) => {
					if (isCurrent) setLayout(readLayout(file.text));
				},
				// no file yet: the boxes are where the diagram puts them
				() => undefined,
			);

		return () => {
			isCurrent = false;
			// what was moved a moment ago is kept when the panel goes
			clearTimeout(timer.current);
			unkept.current?.();
		};
	}, [isKept, path]);

	/**
	 * What a plain DBML has no words for goes to a file of its own beside this one, which
	 * stays as it is.
	 */
	const extend = async (edits: readonly DbmlEdit[]) => {
		const { vdbml } = texts.dbml.design;
		const file = `${name}.vdbml`;
		const isSure = await dialogs.confirm({
			confirmLabel: vdbml.action(file),
			icon: 'database',
			message: vdbml.description,
			title: vdbml.title,
		});

		if (!isSure) return;

		try {
			const { editDbml } = await import('./dbml.edit.ts');
			let made = fromPlainDbml(text);

			for (const edit of edits) made = editDbml(made, true, edit).text;

			if (!isKept)
				return newDraft({ extension: 'vdbml', name, text: made });

			const target = path.replace(EXTENSION, '.vdbml');
			const isThere = await ipc()
				.files.read(target)
				.then(
					() => true,
					() => false,
				);

			if (isThere)
				return toast(texts.dbml.design.overwrites(file), {
					tone: 'warning',
				});

			await ipc().files.write(target, made);
			if (layout)
				await ipc().files.write(
					layoutPath(target),
					JSON.stringify(layout, null, '\t'),
				);
			openDocument({ path: target });
		} catch (error) {
			toast(
				texts.dbml.design.wrong(
					error instanceof Error ? error.message : String(error),
				),
				{ tone: 'danger' },
			);
		}
	};

	return (
		<DbmlView
			design={
				onChange && {
					ask: (title) =>
						dialogs.prompt({ label: title, required: true, title }),
					isExtended,
					name,
					onPlain: (plain) =>
						newDraft({ extension: 'dbml', name, text: plain }),
					onText: onChange,
					onVdbml: (edits) => void extend(edits),
					texts: texts.dbml.design,
				}
			}
			isExtended={isExtended}
			labels={{
				invalid: texts.dbml.invalid,
				diagram: texts.previewOf(nameOf(path)),
				empty: texts.dbml.empty,
				loading: texts.loading,
				tools: texts.dbml.tools,
			}}
			layout={layout}
			line={line}
			onLayout={(next, schema) => {
				setLayout(next);

				if (!isKept) return;

				clearTimeout(timer.current);
				unkept.current = () => {
					unkept.current = undefined;
					void ipc()
						.files.write(
							layoutPath(path),
							writeLayout(next, schema),
						)
						.catch(() =>
							toast(texts.dbml.layoutNotKept, {
								tone: 'danger',
							}),
						);
				};
				timer.current = setTimeout(
					() => unkept.current?.(),
					KEEP_DELAY,
				);
			}}
			onSaid={(words, isWrong) =>
				toast(words, { tone: isWrong ? 'danger' : 'success' })
			}
			onSave={(kind, picture, size) =>
				savePicture(name, kind, picture, size)
			}
			onShow={onShow}
			onSql={(sql) =>
				newDraft({
					extension: 'sql',
					name: name,
					text: sql,
				})
			}
			text={text}
		/>
	);
};
