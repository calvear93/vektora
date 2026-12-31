import { type MenuItem } from '../../menus/menu.model.ts';
import { type TextAction } from '../../shortcuts/text-actions.ts';

/*
 * What can be asked of an editor from out of it: the palette takes the keyboard, and still
 * has to act on the file that had it. It knows nothing of how an editor is made, which is
 * a part of the app that is brought when the first file opens.
 */

/** Where a right click was. */
export interface EditorPress {
	clientX: number;
	clientY: number;
	target: EventTarget | null;
}

/** What an editor does for who is not in it. */
export interface EditorTools {
	/** Writes what is chosen in another way. */
	change: (action: TextAction) => void;
	/** Whether its text can be changed now. */
	canEdit: () => boolean;
	/** Whether its text is JSON. */
	isJson: () => boolean;
	/** What a right click on its text offers; nothing for one that is not on it. */
	menu: (press: EditorPress) => MenuItem[] | undefined;
	/**
	 * Offers, at its cursor, what the text can go in, or what is left in its comments; not
	 * there for the one of a query, which is no file.
	 */
	offer?: (what: 'anchors' | 'surround') => void;
	/** Puts the keys of its text in order. */
	sortKeys: () => void;
}

const HOST = '[data-code-viewer], [data-query-editor]';
const tools = new WeakMap<Element, EditorTools>();
let last: Element | undefined;

/**
 * Has an editor known by its element.
 *
 * @param host - the element that holds it
 * @param own - what it does
 *
 * @returns what forgets it
 */
export const tellEditor = (host: Element, own: EditorTools) => {
	const use = () => {
		last = host;
	};

	tools.set(host, own);
	host.addEventListener('focusin', use);

	return () => {
		host.removeEventListener('focusin', use);
		tools.delete(host);
		if (last === host) last = undefined;
	};
};

/**
 * The editor something of the page is in.
 *
 * @param target - what was pressed
 *
 * @returns what it does; nothing out of an editor
 */
export const editorAt = (target: EventTarget | null) => {
	const host = target instanceof Element ? target.closest(HOST) : null;

	return host ? tools.get(host) : undefined;
};

/**
 * The editor a pane has in use: the last one that had the keyboard, or its first.
 *
 * @param paneId - the pane
 *
 * @returns what it does; nothing for a pane with no editor
 */
export const editorInUse = (paneId: string | undefined) => {
	const pane =
		paneId === undefined
			? null
			: document.querySelector(
					`[data-pane-frame="${CSS.escape(paneId)}"]`,
				);
	const host =
		pane && last && pane.contains(last) ? last : pane?.querySelector(HOST);

	return host ? tools.get(host) : undefined;
};
