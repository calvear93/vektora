import { type OpenPage } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { guardKeyboard } from './page-guard.ts';
import {
	arrive,
	NO_TRAIL,
	type PageTrail,
	placeIn,
	scrolledTo,
} from './page-trail.model.ts';

/*
 * The HTML pages that are open, by the id of their pane. They outlive the components that
 * show them, as terminals do: going to another tab and back does not load them again.
 * Everything a page tells is taken as what anyone could have said.
 */

/** What is known of a page. */
export interface PageState {
	/** What it could not bring from other machines: where from. */
	blocked: readonly string[];
	/** The matches of what is looked for in it. */
	found: { at: number; count: number };
	isLoading: boolean;
	/** Whether it may bring things from other machines. */
	isOnline: boolean;
	/** Whether something of it was drawn: until then its ground is the one of the app. */
	isShown: boolean;
	/** `stopped` is one that went on taking the keyboard from who was writing. */
	status: 'error' | 'missing' | 'ready' | 'stopped';
	trail: PageTrail;
	zoom: number;
	error?: string;
}

/** What a page asks of the app around it. */
export interface PageHost {
	/** Goes back, or on, past the ends of what the page went through. */
	onEnd: (by: -1 | 1) => void;
	onFind: () => void;
	onFocus: () => void;
	onKey: (event: KeyboardEvent) => void;
	onLink: (link: { isNew: boolean; url: string }) => void;
	onZoom: (step: -1 | 0 | 1) => void;
}

/** What a frame says. Nothing in it is sure to be there. */
interface Said {
	at?: unknown;
	count?: unknown;
	isFollowed?: unknown;
	isNew?: unknown;
	step?: unknown;
	store?: unknown;
	title?: unknown;
	type?: unknown;
	url?: unknown;
	x?: unknown;
	y?: unknown;
}

/** How many pages are kept alive out of sight; one left before that is opened again. */
const KEPT_ALIVE = 6;

/** How long a text being typed rests before the page is drawn with it, in ms. */
const DRAFT_DELAY = 500;

/** How many origins that were kept out are listed. */
const BLOCKED_MAX = 12;

/** The most that is held of what pages keep in the browser, in characters. */
const STORE_MAX = 256 * 1024;

/** How long passes between two things a page has the app do, in ms: a person who presses
 * something does not press the next one sooner, and one press is not many. */
const ACT_EVERY = 700;

const START: PageState = {
	blocked: [],
	found: { at: 0, count: 0 },
	isLoading: true,
	isOnline: false,
	isShown: false,
	status: 'ready',
	trail: NO_TRAIL,
	zoom: 1,
};

const pages = new Map<string, PageFrame>();
/** The anchor a page is to be opened at, by its path: a link in another one said it. */
const anchors = new Map<string, string>();
let parking: HTMLElement | undefined;
let lastAct = 0;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const number = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** Where the pages out of sight are: as large as they were, so that nothing moves. */
const parkingLot = () => {
	if (!parking) {
		parking = document.createElement('div');
		parking.inert = true;
		parking.setAttribute('aria-hidden', 'true');
		parking.style.cssText =
			'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
		document.body.append(parking);
	}

	return parking;
};

/** Moves a frame with what it has in it; a browser that cannot loads it again. */
const move = (frame: HTMLIFrameElement, to: HTMLElement) => {
	const place = to as HTMLElement & {
		moveBefore?: (node: Node, before: Node | null) => void;
	};

	if (frame.isConnected && place.moveBefore) place.moveBefore(frame, null);
	else to.append(frame);
};

/** The page of a pane: its frame, where it went, and what the bar over it asks of it. */
export class PageFrame {
	dispose() {
		this.#sleep();
		this.#listeners.clear();
	}
	/**
	 * Looks for a text in what is on show.
	 *
	 * @param query - the text; nothing, to stop
	 * @param at - the match to go to
	 */
	find(query: string, at: number) {
		this.#ask('find', { at, query });
		if (!query.trim()) this.#set({ found: { at: 0, count: 0 } });
	}
	/**
	 * Goes where a link of the page leads.
	 *
	 * @param place - its path from the folder of the page, as an address
	 */
	follow(place: string) {
		this.#isFollowing = true;
		this.#restoring = undefined;
		this.#set({ blocked: [], status: 'ready' });
		this.#load(place);
	}
	/** Goes to the page that was opened. */
	goHome() {
		if (this.#place === this.#home)
			return this.#ask('scroll', { x: 0, y: 0 });

		this.follow(this.#home);
	}
	/**
	 * Takes what the frame says.
	 *
	 * @param source - who said it
	 * @param said - what it said
	 *
	 * @returns whether it is of this page
	 */
	hear(source: MessageEventSource | null, said: Said) {
		if (!source || source !== this.#frame?.contentWindow) return false;

		const host = this.#host;

		switch (said.type) {
			case 'hello': {
				this.#hears = true;
				this.#set({ isShown: true, status: 'ready' });
				break;
			}
			case 'at': {
				this.#arrive(text(said.url), text(said.title), said);
				break;
			}
			case 'missing': {
				this.#set({ isLoading: false, status: 'missing' });
				break;
			}
			case 'ready':
			case 'loaded': {
				this.#restore(said.type === 'loaded');
				if (said.type === 'loaded') this.#set({ isLoading: false });
				break;
			}
			case 'scroll': {
				if (!this.#restoring)
					this.#state = {
						...this.#state,
						trail: scrolledTo(
							this.#state.trail,
							number(said.x),
							number(said.y),
						),
					};
				break;
			}
			case 'blocked': {
				this.#block(text(said.url));
				break;
			}
			case 'found': {
				this.#set({
					found: { at: number(said.at), count: number(said.count) },
				});
				break;
			}
			case 'store': {
				if (this.#opened) this.#keep(said.store);
				break;
			}
			case 'back': {
				this.#stepAsked(-1);
				break;
			}
			case 'forward': {
				this.#stepAsked(1);
				break;
			}
			case 'focus': {
				// the keyboard follows the press a moment later
				setTimeout(() => {
					if (this.#hasKeyboard) this.#host?.onFocus();
				}, 30);
				break;
			}
			case 'zoom': {
				host?.onZoom(number(said.step) > 0 ? 1 : -1);
				break;
			}
			case 'link': {
				host?.onLink({
					isNew: said.isNew === true,
					url: text(said.url),
				});
				break;
			}
			case 'key': {
				this.#press(said as KeyboardEventInit);
				break;
			}
			default:
		}

		return true;
	}
	/** Takes it out of sight, as it is. */
	hide() {
		this.#host = undefined;
		if (!this.#frame) return;

		move(this.#frame, parkingLot());

		const hidden = [...pages.values()].filter(
			(page) => page.#frame && !page.#host,
		);

		for (const page of hidden.slice(0, -KEPT_ALIVE)) page.#sleep();
	}
	/**
	 * Whether what the page asks of the app is done: only for a person that is at it and
	 * just pressed something, and one thing for each press. Another page of the window, or
	 * a terminal, with the keyboard means that they are not.
	 *
	 * @returns whether it is; what comes right after it is not
	 */
	isAskedByPerson() {
		if (!navigator.userActivation.isActive || !this.#hasKeyboard)
			return false;

		const now = Date.now();

		if (now - lastAct < ACT_EVERY) return false;

		lastAct = now;

		return true;
	}
	/** Loads it again when its file is another one. */
	async refresh() {
		if (!this.#opened || !this.#frame || this.#draft !== undefined) return;
		// not loaded yet: what opens it knows its version
		if (!this.#frame.src) return;

		const { key } = this.#opened;
		const path = this.#here;

		if (path === undefined) return;

		const stamp = await ipc()
			.pages.stamp(key, path)
			.catch(() => null);

		// closed, put to sleep or gone elsewhere meanwhile: the answer is of another page
		if (this.#opened?.key !== key || this.#here !== path) return;

		const isOther = path !== this.#stamped;
		const hasChanged = stamp !== null && stamp !== this.#stamp;

		this.#stamped = path;
		if (stamp !== null) this.#stamp = stamp;
		if (isOther) {
			if (!this.#online.has(path) && this.#isAllowed(path, stamp))
				await this.setOnline(true);
		} else if (hasChanged) {
			// what was allowed was the page as it was: it is asked again for this one
			if (this.#online.has(path)) await this.setOnline(false);
			else this.reload();
		}
	}
	/** Has the frame load what it shows again, where it is scrolled. */
	reload() {
		if (!this.#frame?.src || !this.#opened) return;

		const { at, stops } = this.#state.trail;
		const { x, y } = stops[at] ?? { x: 0, y: 0 };

		this.#restoring = { x, y };
		this.#set({ blocked: [], isLoading: true, status: 'ready' });
		if (this.#hears) {
			// it hears again once it is there
			this.#hears = false;

			return this.#ask('reload');
		}

		const url = new URL(this.#opened.base + this.#place);

		// the same address is not loaded again: it is made another one
		url.searchParams.set('v', String(Date.now()));
		this.#frame.src = url.href;
	}
	/**
	 * Draws what the person has and did not save, or the file again.
	 *
	 * @param draft - the text; none, for what is in the file
	 */
	setDraft(draft: string | undefined) {
		if (draft === this.#draft) return;

		const wasDraft = this.#draft !== undefined;

		this.#draft = draft;
		clearTimeout(this.#drafting);
		if (!this.#opened) return;

		const { key } = this.#opened;
		const file = this.#file();

		if (draft === undefined && wasDraft)
			// saved, or left: the file is looked at by who follows it
			return void ipc().pages.setDraft(key, file, null);

		this.#drafting = setTimeout(async () => {
			await ipc().pages.setDraft(key, file, draft ?? null);
			this.reload();
		}, DRAFT_DELAY);
	}
	/**
	 * Lets the page on show bring things from other machines, or not any more. The others
	 * of its folder do not get it with it.
	 *
	 * @param isOnline - whether it may
	 *
	 * @returns its file, from the folder, and what tells the version it was allowed for
	 */
	async setOnline(isOnline: boolean) {
		const file = this.#here;

		if (!this.#opened || file === undefined) return null;

		const stamp = await ipc().pages.setOnline(
			this.#opened.key,
			file,
			isOnline,
		);

		if (stamp === null) this.#online.delete(file);
		else this.#online.add(file);
		this.#set({ isOnline: stamp !== null });
		this.#hold();
		this.reload();

		return { file, stamp };
	}
	/**
	 * Draws it larger or smaller.
	 *
	 * @param zoom - 1 is its own size
	 */
	setZoom(zoom: number) {
		if (this.#frame) this.#frame.style.zoom = String(zoom);
		this.#set({ zoom });
	}

	/**
	 * Puts the page in a place of the screen, and opens it the first time.
	 *
	 * @param place - where it is shown
	 * @param host - who answers it
	 * @param title - what it is called, for who cannot see it
	 * @param isAllowed - whether a file of its folder may bring things from other
	 * machines, by what tells its version
	 */
	show(
		place: HTMLElement,
		host: PageHost,
		title: string,
		isAllowed: (file: string, stamp: string | null) => boolean,
	) {
		this.#host = host;
		this.#isAllowed = isAllowed;

		if (this.#frame) move(this.#frame, place);
		else {
			this.#frame = document.createElement('iframe');
			this.#frame.referrerPolicy = 'no-referrer';
			this.#frame.dataset.htmlPage = '';
			this.#frame.allow = "focus-without-user-activation 'none'";
			guardKeyboard(this.#frame, () => {
				this.#sleep();
				this.#set({ isLoading: false, status: 'stopped' });
			});
			// its scripts run, with an origin of nobody: they reach neither the app nor
			// what other pages keep
			this.#frame.setAttribute(
				'sandbox',
				'allow-scripts allow-forms allow-downloads',
			);
			this.#frame.addEventListener('load', () => {
				if (this.#frame?.src)
					this.#set({ isLoading: false, isShown: true });
			});
			place.append(this.#frame);
			void this.#open();
		}

		this.#frame.title = title;
		this.#frame.style.zoom = String(this.#state.zoom);
		// the last one that was looked at is the last one to go
		for (const [id, page] of pages)
			if (page === this) {
				pages.delete(id);
				pages.set(id, this);
				break;
			}
	}

	/**
	 * Goes along the places it was at.
	 *
	 * @param by - how many places on; back, when it is less than none
	 */
	step(by: number) {
		const { at, stops } = this.#state.trail;
		const next = stops[at + by];

		if (!next) return void this.#host?.onEnd(by < 0 ? -1 : 1);

		this.#restoring = { x: next.x, y: next.y };
		this.#set({
			blocked: [],
			status: 'ready',
			trail: { at: at + by, stops },
		});
		this.#load(next.place);
	}
	subscribe(listener: () => void) {
		this.#listeners.add(listener);

		return () => void this.#listeners.delete(listener);
	}
	#arrive(url: string, title: string, { isFollowed }: Said) {
		if (!this.#opened) return;

		const place = placeIn(
			url.replace(/[&?]v=\d+(?=#|$)/u, '').replace(/#$/u, ''),
			this.#opened.base,
		)?.place;

		if (place === undefined) return;

		this.#shown = place;
		this.#set({
			isOnline: this.#online.has(
				placeIn(this.#opened.base + place, this.#opened.base)?.path ??
					'',
			),
			trail: arrive(
				this.#state.trail,
				place,
				title.slice(0, 200),
				isFollowed === true || this.#isFollowing,
			),
		});
		this.#isFollowing = false;
		// its version is known from when it is reached: what is written later is another
		if (
			placeIn(this.#opened.base + place, this.#opened.base)?.path !==
			this.#stamped
		)
			void this.refresh();
		this.#restore(!this.#state.isLoading);
	}
	#ask(does: string, more: object = {}) {
		this.#frame?.contentWindow?.postMessage(
			{ ...more, does, vektoraApp: 1 },
			'*',
		);
	}
	#block(url: string) {
		let from: string;

		try {
			from = new URL(url).host;
		} catch {
			return;
		}
		const { blocked } = this.#state;

		if (blocked.length < BLOCKED_MAX && !blocked.includes(from))
			this.#set({ blocked: [...blocked, from] });
	}
	/** The path of the file that was opened, from its folder. */
	#file() {
		return this.#opened
			? (placeIn(this.#opened.url, this.#opened.base)?.path ?? '')
			: '';
	}

	/** Has the frame hold what it loads to the policy of its pages. */
	#hold() {
		const policy = this.#online.size
			? this.#opened?.onlinePolicy
			: this.#opened?.policy;

		// with no such thing, one could go on to a server of this machine, that has none
		if (policy) this.#frame?.setAttribute('csp', policy);
	}

	#keep(store: unknown) {
		if (typeof store !== 'object' || store === null) return;

		const kept: Record<string, string> = {};
		let size = 0;

		for (const [name, value] of Object.entries(store)) {
			if (typeof value !== 'string') continue;

			size += name.length + value.length;
			if (size > STORE_MAX) return;

			kept[name] = value;
		}

		// a page can say it as often as it likes: the last one is what is kept
		clearTimeout(this.#keeping);
		this.#keeping = setTimeout(() => {
			if (this.#opened)
				void ipc()
					.pages.setStore(this.#opened.key, kept)
					.catch(() => undefined);
		}, 40);
	}
	#load(place: string) {
		if (!this.#opened) return;

		const url = this.#opened.base + place;
		const isSame =
			place.split('#')[0] === this.#shown.split('#')[0] && this.#hears;

		if (!isSame) this.#set({ isLoading: true });
		// one that shows something with no bridge does not hear
		if (this.#hears) this.#ask('go', { url });
		else if (this.#frame) this.#frame.src = url;
		if (!isSame) this.#hears = false;
	}
	async #open() {
		const frame = this.#frame;
		const { at, stops } = this.#state.trail;
		const last = stops[at];

		this.#set({ error: undefined, isLoading: true, status: 'ready' });

		try {
			const opened = await ipc().pages.open(this.path);

			// closed, or put to sleep, meanwhile
			if (this.#frame !== frame || !frame)
				return void ipc().pages.close(opened.key);

			this.#opened = opened;

			// the file that is loaded: the one it was at when it was put to sleep, and not
			// always the one it was opened with. Its version and its leave are of that one
			const file =
				placeIn(
					opened.base + (last?.place ?? this.#home),
					opened.base,
				)?.path ?? this.#file();

			this.#stamp = await ipc().pages.stamp(opened.key, file);
			this.#stamped = file;
			this.#online.clear();

			if (
				this.#isAllowed(file, this.#stamp) &&
				(await ipc().pages.setOnline(opened.key, file, true)) !== null
			)
				this.#online.add(file);
			if (this.#draft !== undefined)
				await ipc().pages.setDraft(
					opened.key,
					this.#file(),
					this.#draft,
				);
			if (this.#frame !== frame) return;

			const anchor = anchors.get(this.path);

			anchors.delete(this.path);
			if (last) this.#restoring = { x: last.x, y: last.y };
			this.#set({ blocked: [], isOnline: this.#online.has(file) });
			this.#hold();
			frame.src =
				opened.base +
				(last?.place ?? this.#home + (anchor ? `#${anchor}` : ''));
		} catch (error) {
			this.#set({
				error: error instanceof Error ? error.message : String(error),
				isLoading: false,
				status: 'error',
			});
		}
	}

	/** Does what a key means here, or hands it to the app as if it was pressed there. */
	#press(init: KeyboardEventInit) {
		// only while the person is at it: a page can say that any key was pressed
		if (!navigator.userActivation.isActive || !this.#hasKeyboard) return;

		const { altKey, ctrlKey, metaKey, shiftKey } = init;
		const key = text(init.key);
		const isMain = ctrlKey === true || metaKey === true;

		if (altKey && !isMain && key === 'ArrowLeft') this.step(-1);
		else if (altKey && !isMain && key === 'ArrowRight') this.step(1);
		else if (altKey && !isMain && key === 'Home') this.goHome();
		else if (key === 'F5' || (isMain && !shiftKey && /^r$/iu.test(key)))
			this.reload();
		else if (isMain && !shiftKey && /^f$/iu.test(key)) this.#host?.onFind();
		else if (isMain && (key === '+' || key === '=')) this.#host?.onZoom(1);
		else if (isMain && key === '-') this.#host?.onZoom(-1);
		else if (isMain && key === '0') this.#host?.onZoom(0);
		else if (this.isAskedByPerson())
			this.#host?.onKey(
				new KeyboardEvent('keydown', {
					altKey: altKey === true,
					bubbles: true,
					cancelable: true,
					code: text(init.code),
					ctrlKey: ctrlKey === true,
					key,
					metaKey: metaKey === true,
					shiftKey: shiftKey === true,
				}),
			);
	}
	#restore(isLast: boolean) {
		if (!this.#restoring) return;

		this.#ask('scroll', this.#restoring);
		// what a page draws as it loads may be longer later: it is asked again then
		if (isLast) this.#restoring = undefined;
	}
	#set(change: Partial<PageState>) {
		this.#state = { ...this.#state, ...change };
		for (const listener of this.#listeners) listener();
	}
	/** Lets go of what draws it: it is opened again where it was. */
	#sleep() {
		clearTimeout(this.#drafting);
		clearTimeout(this.#keeping);
		this.#frame?.remove();
		this.#frame = undefined;
		// what it knew was of the frame that is gone: the next one says it again
		this.#hears = false;
		this.#shown = '';
		this.#stamped = undefined;
		if (this.#opened) void ipc().pages.close(this.#opened.key);
		this.#opened = undefined;
	}
	/** Goes back or on for a button of the mouse; past its ends, only if there was one. */
	#stepAsked(by: -1 | 1) {
		const { at, stops } = this.#state.trail;

		if (stops[at + by] || navigator.userActivation.isActive) this.step(by);
	}

	constructor(path: string) {
		this.path = path;
	}
	readonly path: string;

	#draft: string | undefined;
	#drafting: ReturnType<typeof setTimeout> | undefined;
	#frame: HTMLIFrameElement | undefined;
	#hears = false;
	#host: PageHost | undefined;
	#isAllowed: (file: string, stamp: string | null) => boolean = () => false;
	#isFollowing = false;
	#keeping: ReturnType<typeof setTimeout> | undefined;
	readonly #listeners = new Set<() => void>();

	/** The files of its folder that may bring things from other machines. */
	readonly #online = new Set<string>();
	#opened: OpenPage | undefined;
	#restoring: { x: number; y: number } | undefined;
	/** Where the frame last said it was. */
	#shown = '';
	#stamp: string | null = null;
	/** The file the version that is known is of. */
	#stamped: string | undefined;
	#state = START;

	get #hasKeyboard() {
		return (
			this.#frame !== undefined && document.activeElement === this.#frame
		);
	}
	/** The path of the file on show, from the folder. */
	get #here() {
		return this.#opened
			? placeIn(this.#opened.base + this.#place, this.#opened.base)?.path
			: undefined;
	}
	get #home() {
		return this.#opened
			? this.#opened.url.slice(this.#opened.base.length)
			: '';
	}
	get #place() {
		const { at, stops } = this.#state.trail;

		return stops[at]?.place ?? this.#home;
	}
	/** What the addresses of its folder start with. */
	get base() {
		return this.#opened?.base ?? '\0';
	}
	/** Whether it has gone away from the page that was opened. */
	get isAway() {
		const { at, stops } = this.#state.trail;

		return (
			at > 0 && stops[at].place.split('#')[0] !== this.#home.split('#')[0]
		);
	}
	get root() {
		return this.#opened?.root ?? '';
	}
	get state() {
		return this.#state;
	}
}

let isListening = false;

const listen = () => {
	if (isListening) return;

	isListening = true;
	globalThis.addEventListener('message', ({ data, source }) => {
		const said = data as Said & { vektoraPage?: unknown };

		if (typeof said !== 'object' || said?.vektoraPage !== 1) return;

		for (const page of pages.values()) if (page.hear(source, said)) return;
	});
};

/**
 * The page of a pane, made the first time it is asked for, or when its file is another.
 *
 * @param paneId - the pane
 * @param path - its file
 *
 * @returns the page
 */
export const acquirePage = (paneId: string, path: string) => {
	let page = pages.get(paneId);

	if (page?.path !== path) {
		listen();
		page?.dispose();
		page = new PageFrame(path);
		pages.set(paneId, page);
	}

	return page;
};

/**
 * Lets go of the page of a pane that is closed.
 *
 * @param paneId - the pane
 */
export const disposePage = (paneId: string) => {
	pages.get(paneId)?.dispose();
	pages.delete(paneId);
};

/**
 * Has a file open at an anchor, when it is opened next.
 *
 * @param path - the file
 * @param anchor - the anchor, with no `#`
 */
export const leaveAnchor = (path: string, anchor: string) => {
	if (anchor) anchors.set(path, anchor);
};
