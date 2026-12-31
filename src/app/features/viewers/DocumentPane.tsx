import {
	Badge,
	Button,
	isApplePlatform,
	matchesHotkey,
	SegmentedControl,
	Spinner,
	toast,
	Tooltip,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { openLink } from '../browser/browser.store.ts';
import { AuthorDetail } from '../git/AuthorDetail.tsx';
import { useBlame } from '../git/blame.hook.ts';
import { followedFolderAtom } from '../git/git.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { useTellAgent } from '../agents/tell-agent.hook.ts';
import {
	fileManager,
	isWholePath,
	joinPath,
	nameOf,
	nativePath,
	parentOf,
	tidyPath,
} from '../files/files.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import { isDraft, type Pane } from '../workspace/tabs.model.ts';
import {
	activePaneAtom,
	focusPaneAtom,
	revealLineAtom,
} from '../workspace/workspace.store.ts';
import { BpmnView } from './bpmn/BpmnView.tsx';
import { isTooLong } from './code/change-gutter.model.ts';
import { CodeView } from './code/CodeView.tsx';
import { CsvView } from './csv/CsvView.tsx';
import { EDITOR_CURSOR, type EditorCursor } from './cursor.event.ts';
import { MermaidView } from './mermaid/MermaidView.tsx';
import { DbmlPanel } from './dbml/DbmlPanel.tsx';
import {
	changeDocumentAtom,
	documentsAtom,
	loadDocumentAtom,
	newDraftAtom,
	type MarkdownMode,
	saveDocumentAtom,
	saveDraftAtom,
} from './documents.store.ts';
import { settleFormatAtom, useFormatDocument } from './format/format.hook.ts';
import { canFormat } from './format/format.model.ts';
import { useAuthorWords } from './git/author-words.hook.ts';
import { useFileBase } from './git/file-base.hook.ts';
import { GitTools } from './git/GitTools.tsx';
import { beforePart, PastFile, type PastPoint } from './git/PastFile.tsx';
import { HtmlView } from './html/HtmlView.tsx';
import { acquirePage } from './html/page.registry.ts';
import { PageNav } from './html/PageNav.tsx';
import { PageView } from './html/PageView.tsx';
import { ImageView } from './ImageView.tsx';
import { extensionOf, hasPage, viewOf } from './language.model.ts';
import { useMarkdownLabels } from './markdown/markdown-labels.hook.ts';
import { MarkdownView } from './markdown/MarkdownView.tsx';
import { moveTrustAtom } from './notebook/notebook.store.ts';
import { NotebookView } from './notebook/NotebookView.tsx';
import { PdfView } from './pdf/PdfView.tsx';
import {
	followDocumentAtom,
	stepDocumentAtom,
} from './shell/document-trail.store.ts';
import { DocumentNav } from './shell/DocumentNav.tsx';
import { ZOOM_STEP } from './shell/view.model.ts';
import { ViewerNote } from './shell/ViewerNote.tsx';
import { ViewerShell } from './shell/ViewerShell.tsx';
import styles from './DocumentPane.module.css';

const NO_POINTS: PastPoint[] = [];

export interface DocumentPaneProps {
	pane: Pane;
}

/**
 * A file, in a pane: its code, the page its Markdown makes, or its picture. It is
 * read-only until the person asks to change it; what they change is saved when they
 * say so.
 *
 * @param props - document pane props
 *
 * @returns document pane
 */
export const DocumentPane = ({ pane }: DocumentPaneProps) => {
	const {
		agents: agentTexts,
		files: fileTexts,
		viewers: texts,
	} = useAppTexts();
	const showInLabel = fileTexts.showIn[fileManager()];
	const held = useAtomValue(documentsAtom)[pane.id];
	const markdownLabels = useMarkdownLabels();
	const moveTrust = useSetAtom(moveTrustAtom);
	const config = useAtomValue(configOf('editor', 'keybindings', 'terminal'));
	const formatKeys = shortcutLabel(config?.keybindings.formatDocument);
	const format = useFormatDocument();
	const settleFormat = useSetAtom(settleFormatAtom);
	const dialogs = useDialogs();
	const saveDraft = useSetAtom(saveDraftAtom);
	const newDraft = useSetAtom(newDraftAtom);
	const load = useSetAtom(loadDocumentAtom);
	const change = useSetAtom(changeDocumentAtom);
	const save = useSetAtom(saveDocumentAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const followDocument = useSetAtom(followDocumentAtom);
	const stepDocument = useSetAtom(stepDocumentAtom);
	const path = pane.document?.path ?? '';
	const paneId = pane.id;
	// what is held is about the file the pane shows now, not the one before
	const file = held?.path === path ? held : undefined;

	const { filesTurn } = useAtomValue(followedFolderAtom);

	// read when the file changes and when the window comes back: what an agent or a
	// terminal wrote is seen, unless the person has changes of their own
	useEffect(() => {
		if (!path) return;

		const read = () => void load({ paneId, path });

		read();
		window.addEventListener('focus', read);

		return () => window.removeEventListener('focus', read);
		// and when the files of its folder change while the window is in front: an
		// agent beside it writes with the person looking
	}, [paneId, path, load, filesTurn]);

	// what the repository has of the file, to mark what changed since
	const { against, base, compareWith, stage } = useFileBase(
		path,
		file?.stamp,
	);
	const own = config?.editor;
	const words = useAuthorWords();
	const [asksAuthors, setAsksAuthors] = useState('');
	const isLong = useMemo(
		() => (file ? isTooLong(file.saved, '') : false),
		[file],
	);
	const wantsAuthors = Boolean(own?.authorColumn || own?.authorInLine);
	const blamed = useBlame({
		isOn:
			wantsAuthors && base !== null && (!isLong || asksAuthors === path),
		path,
		version: String(file?.stamp ?? ''),
	});
	const saved = file?.saved ?? '';
	const blame = useMemo(
		() => blamed && { parts: blamed.parts, text: saved },
		[blamed, saved],
	);
	// the file as it was, step by step back from a line
	const [trail, setTrail] = useState<{ path: string; points: PastPoint[] }>({
		path: '',
		points: [],
	});
	const points = trail.path === path ? trail.points : NO_POINTS;
	const point = points.at(-1);
	const goPast = (next: PastPoint[]) => setTrail({ path, points: next });

	const view = viewOf(path);
	const isMarkdown = view === 'markdown';
	// a text that makes something: its source, what it makes, or both
	const isPage = hasPage(view);
	const isDirty = file ? file.text !== file.saved : false;
	const mode: MarkdownMode | 'code' = isPage
		? (file?.mode ?? 'preview')
		: 'code';
	const isText = file?.status === 'ready';
	const [asked, setAsked] = useAtom(revealLineAtom);
	const line = asked?.path === path ? asked.line : undefined;
	const isHidden = isText && line !== undefined && mode === 'preview';

	// a line is of the text: the page it makes gives way to it
	useEffect(() => {
		if (isHidden) change({ paneId, mode: 'source' });
	}, [change, isHidden, paneId]);

	// a draft is in no file yet: saving it asks where
	const isNew = isDraft(path);

	const isSql = /^(?:ddl|sql)$/u.test(extensionOf(path));
	/** What a script makes, as a diagram of its own: the script stays as it is. */
	const drawIt = async () => {
		if (!file) return;

		const { drawSql } = await import('./dbml/sql.read.ts');
		const drawn = drawSql(file.text);

		if (drawn.text === '')
			return toast(texts.dbml.design.import.nothing(nameOf(path)), {
				tone: 'warning',
			});

		newDraft({
			extension: drawn.extension,
			text: drawn.text,
			name: nameOf(path).replace(/\.[^.]+$/u, ''),
		});
	};

	const zoomPage = (step: -1 | 1) => {
		const page = acquirePage(paneId, path);

		page.setZoom(page.state.zoom * ZOOM_STEP ** step);
	};

	const saveNow = async () => {
		// formatted a moment ago, and not there yet: that is what is saved
		await settleFormat();

		if (!isNew) return void save(paneId);

		const suggested = pane.cwd
			? joinPath(pane.cwd, nameOf(path))
			: nameOf(path);
		const answer = await dialogs.prompt({
			confirmLabel: texts.save,
			defaultValue: nativePath(suggested),
			hint: texts.saveAsHint,
			label: texts.saveAsLabel,
			required: true,
			icon: 'save',
			title: texts.saveAs,
			validate: (text) =>
				isWholePath(text) ? undefined : texts.saveAsWhole,
		});

		if (!answer) return;

		const place = tidyPath(answer.trim());

		await saveDraft({ paneId, path: place });
		if (view === 'notebook') moveTrust(path, place);
	};

	const { canTell, mention } = useTellAgent();
	const chosen = useRef<EditorCursor>(undefined);
	const tellKeys = config?.keybindings.tellAgent;

	useEffect(() => {
		const keep = ({ detail }: CustomEvent<EditorCursor>) => {
			if (detail.path === path) chosen.current = detail;
		};
		const listener = keep as EventListener;

		window.addEventListener(EDITOR_CURSOR, listener);

		return () => {
			chosen.current = undefined;
			window.removeEventListener(EDITOR_CURSOR, listener);
		};
	}, [path]);

	const tell = () =>
		mention({ lines: chosen.current?.chosen, path: nativePath(path) });

	const isCurrent = useAtomValue(activePaneAtom)?.id === paneId;
	const isForm = view === 'notebook' && file?.mode === 'preview';
	// they are forms: there is nothing to turn on
	// what is not all of the file, or is not written as the app writes, is only read
	const isOnlyRead = Boolean(file?.isTruncated || file?.encoding);
	const canEdit = isText && !isOnlyRead && !isForm;
	const hasFormat =
		isText &&
		!isOnlyRead &&
		(canFormat(path) || (view === 'notebook' && mode !== 'source'));
	// a page is served from its file: it does not wait for its text, nor is it cut
	const isShownAsPage = view === 'html' && !isNew && mode !== 'source';
	const canSave = isText && !isOnlyRead && (isDirty || isNew);
	const saveByKey = useEffectEvent((event: KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.shiftKey ||
			!(event.ctrlKey || event.metaKey) ||
			event.key.toLowerCase() !== 's' ||
			document.querySelector('dialog[open]')
		)
			return;

		event.preventDefault();
		// a text with nothing to save is left as it is; one being formatted is waited for
		if (isText && !isOnlyRead) void saveNow();
	});
	const tellByKey = useEffectEvent((event: KeyboardEvent) => {
		if (
			isNew ||
			!tellKeys ||
			!matchesHotkey(tellKeys, event, isApplePlatform()) ||
			document.querySelector('dialog[open]')
		)
			return;

		event.preventDefault();
		tell();
	});

	// the editor saves when it has the keyboard; the document that is on show, also
	// when nothing has it: it was just opened, or formatted with its button
	useEffect(() => {
		if (!isCurrent) return;

		window.addEventListener('keydown', saveByKey);
		window.addEventListener('keydown', tellByKey);

		return () => {
			window.removeEventListener('keydown', saveByKey);
			window.removeEventListener('keydown', tellByKey);
		};
	}, [isCurrent]);

	return (
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the keys of a browser
		<div
			className={styles.document}
			onFocusCapture={() => focusPane(paneId)}
			onKeyDown={(event) => {
				if (!event.altKey || event.defaultPrevented) return;
				if (event.key === 'ArrowLeft')
					stepDocument({ by: -1, from: path });
				if (event.key === 'ArrowRight')
					stepDocument({ by: 1, from: path });
			}}
			onMouseUp={({ button, defaultPrevented }) => {
				if (defaultPrevented) return;
				if (button === 3) stepDocument({ by: -1, from: path });
				if (button === 4) stepDocument({ by: 1, from: path });
			}}
			onPointerDownCapture={() => focusPane(paneId)}
		>
			<ViewerShell
				actions={
					<>
						{canEdit && (
							<Tooltip content={texts.editHint} describes={false}>
								<Button
									aria-pressed={file.isEditing}
									icon='edit'
									iconOnly
									onClick={() =>
										change({
											paneId,
											isEditing: !file.isEditing,
											// a page cannot be typed in: its text is shown
											mode:
												!file.isEditing &&
												file.mode === 'preview'
													? 'split'
													: file.mode,
										})
									}
									size='sm'
									variant='ghost'
								>
									{texts.edit}
								</Button>
							</Tooltip>
						)}
						{hasFormat && (
							<Tooltip
								content={[texts.format, formatKeys]
									.filter(Boolean)
									.join(' · ')}
								describes={false}
							>
								<Button
									disabled={!format}
									icon='wand-sparkles'
									iconOnly
									onClick={() => void format?.()}
									size='sm'
									variant='ghost'
								>
									{texts.format}
								</Button>
							</Tooltip>
						)}
						{isText && isSql && (
							<Tooltip
								content={texts.dbml.fromSql}
								describes={false}
							>
								<Button
									icon='workflow'
									iconOnly
									onClick={() => void drawIt()}
									size='sm'
									variant='ghost'
								>
									{texts.dbml.fromSql}
								</Button>
							</Tooltip>
						)}
						{canTell && !isNew && (
							<Tooltip
								content={[
									agentTexts.mentionHint,
									shortcutLabel(tellKeys),
								]
									.filter(Boolean)
									.join(' · ')}
								describes={false}
							>
								<Button
									icon='messages-square'
									iconOnly
									onClick={tell}
									size='sm'
									variant='ghost'
								>
									{agentTexts.mention}
								</Button>
							</Tooltip>
						)}
						{/* it is there while there is something to save, or may be */}
						{isText &&
							!isOnlyRead &&
							(canSave || file.isEditing) && (
								<Button
									className={styles.save}
									disabled={!canSave}
									onClick={() => void saveNow()}
									size='sm'
								>
									{texts.save}
								</Button>
							)}
					</>
				}
				folder={isNew ? undefined : nativePath(parentOf(path))}
				hint={isNew ? nameOf(path) : nativePath(path)}
				lead={
					isShownAsPage ? (
						<PageNav paneId={paneId} path={path} />
					) : (
						<DocumentNav path={path} />
					)
				}
				marks={
					<>
						{isNew && <Badge tone='info'>{texts.draft}</Badge>}
						{isDirty && !isNew && (
							<span className={styles.unsaved}>
								{texts.unsaved}
							</span>
						)}
						{/* in a table or a preview too: what is seen is not all of it */}
						{file?.encoding && (
							<Tooltip content={texts.encodedHint}>
								<Badge tone='info'>
									{texts.encoded(file.encoding)}
								</Badge>
							</Tooltip>
						)}
						{file?.isTruncated && !isShownAsPage && (
							<Badge tone='info'>
								{file.isFromEnd
									? texts.truncatedStart
									: texts.truncated}
							</Badge>
						)}
					</>
				}
				menu={
					isNew
						? []
						: [
								...(isShownAsPage
									? ([
											{
												id: 'browse',
												icon: MENU_ICONS.browse,
												label: texts.page.browse,
												onSelect: () =>
													void ipc()
														.pages.browse(path)
														.catch(() => undefined),
											},
										] satisfies MenuItem[])
									: []),
								{
									id: 'reveal',
									icon: MENU_ICONS.reveal,
									label: showInLabel,
									onSelect: () =>
										void ipc().files.reveal(path),
								},
								{ type: 'separator' },
								{
									id: 'copy',
									icon: MENU_ICONS.copy,
									label: texts.copyPath,
									onSelect: () =>
										void navigator.clipboard
											.writeText(nativePath(path))
											.catch(() => undefined),
								},
								...(isShownAsPage
									? ([
											{ type: 'separator' },
											{
												id: 'zoom-in',
												hint: 'Ctrl +',
												icon: MENU_ICONS.zoomIn,
												label: texts.sheet.zoomIn,
												onSelect: () => zoomPage(1),
											},
											{
												id: 'zoom-out',
												hint: 'Ctrl −',
												icon: MENU_ICONS.zoomOut,
												label: texts.sheet.zoomOut,
												onSelect: () => zoomPage(-1),
											},
										] satisfies MenuItem[])
									: []),
							]
				}
				name={nameOf(path)}
				path={path}
				views={
					isText &&
					isPage && (
						<SegmentedControl
							aria-label={texts.show}
							onValueChange={(next) =>
								change({ paneId, mode: next })
							}
							options={[
								{
									icon: 'code',
									label: texts.modes.source,
									value: 'source',
								},
								{
									icon: 'book-open',
									value: 'preview',
									label:
										view === 'notebook'
											? texts.modes.notebook
											: texts.modes.preview,
								},
								{
									icon: 'columns',
									label: texts.modes.split,
									value: 'split',
								},
							]}
							size='sm'
							value={file.mode}
						/>
					)
				}
			>
				<div className={styles.body} data-mode={mode}>
					{!isShownAsPage && (!file || file.status === 'loading') && (
						<div className={styles.loading}>
							<Spinner label={texts.loading} />
						</div>
					)}
					{file?.status === 'error' && (
						<ViewerNote icon='alert-circle' isError>
							{file.error}
						</ViewerNote>
					)}
					{file?.status === 'binary' && (
						<ViewerNote
							action={
								<Button
									icon='external-link'
									onClick={() =>
										void ipc().files.reveal(path)
									}
									size='sm'
									variant='outlined'
								>
									{showInLabel}
								</Button>
							}
							icon='binary'
						>
							{texts.binary}
						</ViewerNote>
					)}
					{file?.status === 'image' &&
						file.image &&
						view !== 'pdf' && (
							<ImageView alt={nameOf(path)} src={file.image} />
						)}
					{file?.status === 'image' &&
						file.image &&
						view === 'pdf' && (
							<PdfView
								keepAs={`${paneId}\n${path}`}
								labels={{ document: nameOf(path) }}
								src={file.image}
							/>
						)}
					{isText && mode !== 'preview' && !point && (
						<div className={styles.side}>
							<CodeView
								endLine={
									line === undefined
										? undefined
										: asked?.endLine
								}
								isLineQuiet={asked?.isQuiet}
								keepAs={paneId}
								authors={
									wantsAuthors
										? {
												...words,
												hasColumn: Boolean(
													own?.authorColumn,
												),
												isInLine: Boolean(
													own?.authorInLine,
												),
											}
										: undefined
								}
								base={base}
								blame={blame}
								foldsRemoved={own?.foldRemoved}
								hasInlineChanges={own?.inlineChanges}
								labels={{
									changes: texts.changes,
									editor: texts.editorOf(nameOf(path)),
									loading: texts.loading,
								}}
								line={line}
								onChange={(text) => change({ paneId, text })}
								onLineShown={() => setAsked(null)}
								onFormat={
									hasFormat && format
										? () => void format()
										: undefined
								}
								onStage={stage}
								onSave={() => void saveNow()}
								path={path}
								readOnly={!file.isEditing}
								renderAuthor={(part, at, close) => (
									<AuthorDetail
										dir={blamed?.dir ?? ''}
										onBefore={(from) => {
											const next = beforePart(from, at);

											if (next) goPast([next]);
										}}
										onDone={close}
										part={part}
									/>
								)}
								renderChanges={(changes) =>
									base !== null || against?.at ? (
										<GitTools
											against={against}
											changes={changes}
											onAskAuthors={
												wantsAuthors &&
												isLong &&
												asksAuthors !== path
													? () => setAsksAuthors(path)
													: undefined
											}
											onCompare={compareWith}
											path={path}
										/>
									) : null
								}
								text={file.text}
								wrap={isMarkdown}
							/>
						</div>
					)}
					{point && (
						<div className={styles.side}>
							<PastFile
								onBack={() => goPast(points.slice(0, -1))}
								onBefore={(next) => goPast([...points, next])}
								onClose={() => goPast([])}
								path={path}
								point={point}
								steps={points.length}
							/>
						</div>
					)}
					{isText && isMarkdown && mode !== 'source' && (
						<div className={styles.side}>
							<MarkdownView
								basePath={parentOf(path)}
								isMdx={extensionOf(path) === 'mdx'}
								labels={markdownLabels(nameOf(path))}
								loadImage={(image) =>
									ipc().files.readImage(image)
								}
								onChange={
									isOnlyRead
										? undefined
										: (text) =>
												change({
													paneId,
													isEditing: true,
													text,
												})
								}
								onOpenExternal={openLink}
								onOpenFile={(next) =>
									followDocument({ from: path, to: next })
								}
								path={path}
								text={file.text}
							/>
						</div>
					)}
					{isText && view === 'csv' && mode !== 'source' && (
						<div className={styles.side}>
							<CsvView
								isTruncated={file.isTruncated}
								keepAs={`${paneId}\n${path}`}
								// another file starts from its top, unsorted
								key={path}
								label={texts.previewOf(nameOf(path))}
								onChange={
									isOnlyRead
										? undefined
										: (text) => change({ paneId, text })
								}
								onShowLine={(line) => {
									setAsked({ line, path });
									change({ mode: 'split', paneId });
								}}
								path={path}
								text={file.text}
							/>
						</div>
					)}
					{isText && view === 'dbml' && mode !== 'source' && (
						<div className={styles.side}>
							<DbmlPanel
								// another file starts from its own boxes, all on show
								key={path}
								onChange={
									isOnlyRead
										? undefined
										: (text) =>
												change({
													paneId,
													isEditing: true,
													text,
												})
								}
								onShow={(at) => setAsked({ line: at, path })}
								path={path}
								text={file.text}
							/>
						</div>
					)}
					{isText && view === 'mermaid' && mode !== 'source' && (
						<div className={styles.side}>
							<MermaidView
								// another file starts with all of it on show
								key={path}
								loading={texts.loading}
								onChange={
									isOnlyRead
										? undefined
										: (text) =>
												change({
													paneId,
													isEditing: true,
													text,
												})
								}
								onShow={(at) => setAsked({ line: at, path })}
								path={path}
								text={file.text}
							/>
						</div>
					)}
					{isText && view === 'bpmn' && mode !== 'source' && (
						<div className={styles.side}>
							<BpmnView
								// another file starts from its first diagram
								key={path}
								labels={{
									...texts.bpmn,
									diagram: texts.previewOf(nameOf(path)),
								}}
								loading={texts.loading}
								onShow={(at) => setAsked({ line: at, path })}
								text={file.text}
							/>
						</div>
					)}
					{isText && view === 'notebook' && mode !== 'source' && (
						<div className={styles.side}>
							<NotebookView
								loading={texts.loading}
								onSave={() => void saveNow()}
								paneId={paneId}
								path={path}
								readOnly={Boolean(file.isTruncated)}
							/>
						</div>
					)}
					{isText &&
						isNew &&
						view === 'html' &&
						mode !== 'source' && (
							<div className={styles.side}>
								<HtmlView
									labels={{
										preview: texts.previewOf(nameOf(path)),
									}}
									text={file.text}
								/>
							</div>
						)}
					{isShownAsPage && (
						<div className={styles.side}>
							<PageView
								draft={
									isDirty && !file?.isTruncated
										? file?.text
										: undefined
								}
								key={path}
								label={texts.previewOf(nameOf(path))}
								paneId={paneId}
								path={path}
							/>
						</div>
					)}
				</div>
			</ViewerShell>
		</div>
	);
};
