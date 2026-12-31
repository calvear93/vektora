import { generateCode } from '../code/code.model.ts';
import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom, useStore } from 'jotai';
import { useMemo } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configAtom } from '../../../store/config.store.ts';
import {
	isWholePath,
	joinPath,
	nameOf,
	nativePath,
	tidyPath,
} from '../../files/files.model.ts';
import { wholeRequest } from '../auth/whole.model.ts';
import { fromCurl, toCurl } from '../../viewers/http/curl.model.ts';
import { NEW_REQUEST } from '../../viewers/http/environments.model.ts';
import {
	addRequest,
	copyRequest,
	removeRequest,
	replaceRequest,
	setTitle,
} from '../../viewers/http/http-edit.model.ts';
import { isTrusted } from '../../viewers/http/http-trust.model.ts';
import { isLiveMethod, parseHttpFile } from '../../viewers/http/http.model.ts';
import {
	httpTrustAtom,
	httpViewOf,
	httpViewsAtom,
	runRequestAtom,
	trustFileAtom,
} from '../../viewers/http/http.store.ts';
import { variablesInUse } from '../../viewers/http/template.model.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import {
	activePaneAtom,
	openRequestsAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { apiFilesAtom, loadApiFileAtom } from './api-files.store.ts';
import {
	changeApiFileAtom,
	saveApiDraftAtom,
	saveApiFileAtom,
} from './api.store.ts';
import {
	forgetLiveAtom,
	hearLiveAtom,
	holdLiveAtom,
	livesAtom,
	openLiveAtom,
	streamOf,
} from '../live/live.store.ts';
import { type Places, placesRemoved } from './request-move.model.ts';

/** A request, by its file and its place in it. */
export interface RequestAt {
	index: number;
	path: string;
}

/**
 * What is done with requests, from wherever they are seen: the client, its tabs, or the
 * tree of the folder. A file that is not open is written at once; one that is open
 * waits to be saved, like anything else that is changed in it.
 *
 * @returns the actions
 */
export const useRequestActions = () => {
	const texts = useAppTexts();
	const dialogs = useDialogs();
	const store = useStore();
	const load = useSetAtom(loadApiFileAtom);
	const change = useSetAtom(changeApiFileAtom);
	const saveFile = useSetAtom(saveApiFileAtom);
	const saveDraft = useSetAtom(saveApiDraftAtom);
	const open = useSetAtom(openRequestsAtom);
	const run = useSetAtom(runRequestAtom);
	const trust = useSetAtom(trustFileAtom);
	const openLive = useSetAtom(openLiveAtom);
	const forgetLive = useSetAtom(forgetLiveAtom);
	const hearLive = useSetAtom(hearLiveAtom);
	const holdLive = useSetAtom(holdLiveAtom);

	return useMemo(() => {
		const http = texts.http;
		const isOpen = (path: string) =>
			store
				.get(workspaceAtom)
				.tabs.flatMap(({ panes }) => panes)
				.some(({ api }) => api?.tabs.some((tab) => tab.path === path));
		const read = async (path: string) => {
			const file = await load(path);

			if (file.status === 'error') {
				toast(file.error ?? '', { tone: 'danger' });

				return null;
			}

			return { ...parseHttpFile(file.text), text: file.text };
		};
		const write = (
			path: string,
			text: string,
			places?: Places,
		): Promise<boolean> => {
			change({ path, places, text });

			// one that is open is saved by the person; the rest, at once, and whoever
			// asked knows whether it was
			return isOpen(path) || isDraft(path)
				? Promise.resolve(true)
				: saveFile(path);
		};

		/** Sends a request, or opens its connection in a tab of the client. */
		const send = async (
			{ index, path, tabId }: RequestAt & { tabId?: string },
			fresh = false,
		) => {
			const file = await read(path);
			const entry = file?.requests[index];
			const { answers } = httpViewOf(store.get(httpViewsAtom), path);

			if (!file || !entry || answers[index]?.isRunning) return;

			// what a file runs is asked for once: it may come from someone else
			if (!isTrusted(store.get(httpTrustAtom), path, file.text)) {
				const isSure = await dialogs.confirm({
					confirmLabel: http.trust.confirm,
					message: http.trust.message,
					icon: 'shield',
					title: http.trust.title,
				});

				if (!isSure) return;

				trust({ path, text: file.text });
			}

			if (isLiveMethod(entry.method)) {
				const held = tabId ? store.get(livesAtom)[tabId] : undefined;

				// one that is open stays as it is: opening it again would take away
				// everything it said. Who wants another one asks for it, or closes it
				if (held && held.status !== 'closed' && !fresh) return;

				if (tabId)
					await openLive({
						fresh,
						index,
						path,
						tabId,
						text: file.text,
					});

				return;
			}

			// what the answer before went on saying is of no use any more: it is not
			// kept either, or every time it is sent would leave its messages behind
			forgetLive(streamOf(answers[index]?.id));

			await run({
				fresh,
				onLive: (id, events) => {
					const key = streamOf(id);

					if (store.get(livesAtom)[key] === undefined)
						holdLive({ id, key, owner: path });
					hearLive({ events, id, key });
				},
				index,
				name: entry.name,
				paneId: path,
				path,
				text: file.text,
			});
		};

		const rename = async ({ index, path }: RequestAt) => {
			const file = await read(path);

			if (!file) return;

			const title = await dialogs.prompt({
				confirmLabel: http.list.rename,
				defaultValue: file.requests[index]?.title,
				label: http.list.name,
				title: http.list.rename,
			});

			if (title !== undefined)
				await write(path, setTitle(file.text, index, title));
		};

		const add = async (path: string, request = NEW_REQUEST) => {
			const file = await read(path);

			if (!file) return;

			await write(path, addRequest(file.text, request));
			void open({ index: file.requests.length, path });
		};

		const duplicate = async ({ index, path }: RequestAt) => {
			const file = await read(path);

			if (!file) return;

			const title = http.list.copyOf(file.requests[index]?.name ?? '');

			await write(path, copyRequest(file.text, index, title));
			void open({ index: file.requests.length, path });
		};

		const remove = async ({ index, path }: RequestAt) => {
			const file = await read(path);

			if (!file) return;

			const isSure = await dialogs.confirm({
				confirmLabel: http.list.remove,
				// a file that is not open is written at once
				message: isOpen(path)
					? http.list.removeMessage
					: http.list.removeNow,
				icon: 'trash',
				title: http.list.removeTitle(file.requests[index]?.name ?? ''),
				tone: 'danger',
			});

			if (isSure)
				await write(
					path,
					removeRequest(file.text, index),
					placesRemoved(index),
				);
		};

		const copyCurl = async ({ index, path }: RequestAt) => {
			const file = await read(path);
			const held = file?.requests[index];

			if (!file || !held) return;

			const whole = wholeRequest(file, held);
			const { entry } = whole;
			const variables = Object.fromEntries(
				variablesInUse({
					file: file.variables,
					http: store.get(configAtom)?.http,
				}).map(({ name, value }) => [name, value]),
			);
			// the one command there is, as «Code» writes it: a secret is read from
			// the environment of who runs it, never left by its name between braces
			const made = generateCode('curl', whole, variables);

			await navigator.clipboard.writeText(
				made?.code ??
					// what is not a request of HTTP has no code: as it is written
					toCurl(
						{
							body: entry.body,
							method: entry.method,
							url: entry.url,
							headers: entry.headers
								.filter(({ isOff }) => !isOff)
								.map(({ name, value }) => [name, value]),
						},
						variables,
					),
			);
			toast(http.list.copied, { tone: 'success' });
		};

		/** Adds the request of a `curl` command that is asked for. */
		const pasteCurl = async (path: string) => {
			const command = await dialogs.prompt({
				confirmLabel: http.list.add,
				label: http.list.curl,
				multiline: true,
				required: true,
				icon: 'terminal',
				title: http.list.fromCurl,
				validate: (typed) =>
					fromCurl(typed) ? undefined : http.list.notCurl,
			});
			const request = command && fromCurl(command);
			const file = request && (await read(path));

			if (!request || !file) return;

			await write(
				path,
				replaceRequest(
					addRequest(file.text, NEW_REQUEST),
					file.requests.length,
					request,
				),
			);
			void open({ index: file.requests.length, path });
		};

		/** Writes a file, asking where a draft goes. */
		const save = async (path: string) => {
			if (!isDraft(path)) return void (await saveFile(path));
			if (!store.get(apiFilesAtom)[path]) return;

			const folder = store.get(activePaneAtom)?.cwd;
			const answer = await dialogs.prompt({
				confirmLabel: texts.viewers.save,
				defaultValue: nativePath(
					folder ? joinPath(folder, nameOf(path)) : nameOf(path),
				),
				hint: texts.viewers.saveAsHint,
				label: texts.viewers.saveAsLabel,
				required: true,
				icon: 'save',
				title: texts.viewers.saveAs,
				validate: (text) =>
					isWholePath(text) ? undefined : texts.viewers.saveAsWhole,
			});

			if (answer)
				await saveDraft({ from: path, to: tidyPath(answer.trim()) });
		};

		return {
			add,
			change: write,
			copyCurl,
			duplicate,
			pasteCurl,
			remove,
			rename,
			save,
			send,
		};
	}, [
		change,
		forgetLive,
		hearLive,
		holdLive,
		openLive,
		dialogs,
		load,
		open,
		run,
		saveDraft,
		saveFile,
		store,
		texts,
		trust,
	]);
};

/** What can be done with requests. */
export type RequestActions = ReturnType<typeof useRequestActions>;
