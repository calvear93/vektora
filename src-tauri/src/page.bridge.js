/*
 * What Vektora puts at the start of every HTML page it shows. The page is in a frame of
 * its own, apart from the app: this tells the app where the page is and what link was
 * pressed, and does what the bar over it asks (go somewhere, find a text). The app
 * believes nothing of what it is told: a page can say the same.
 */
(() => {
	'use strict';

	/* What pages keep in the browser. One set apart has nowhere to keep it, and many
	 * break without it: it is held here, and given again to the next page. */
	const held = __VEKTORA_STORE__;
	const isMain = window.parent !== window && window.parent === window.top;
	const app = window.parent;
	const tell = (type, more) => {
		if (isMain) app.postMessage({ ...more, vektoraPage: 1, type }, '*');
	};
	let telling;
	const keep = () => {
		clearTimeout(telling);
		telling = setTimeout(() => tell('store', { store: held }), 60);
	};
	const storage = (values, changed) => {
		const own = {
			clear: () => {
				for (const name of Object.keys(values)) delete values[name];
				changed();
			},
			getItem: (name) =>
				Object.hasOwn(values, name) ? values[name] : null,
			key: (at) => Object.keys(values)[at] ?? null,
			removeItem: (name) => {
				delete values[name];
				changed();
			},
			setItem: (name, value) => {
				values[name] = String(value);
				changed();
			},
		};

		return new Proxy(values, {
			deleteProperty: (_, name) => {
				own.removeItem(name);

				return true;
			},
			get: (_, name) =>
				name === 'length'
					? Object.keys(values).length
					: (own[name] ?? values[name]),
			set: (_, name, value) => {
				own.setItem(name, value);

				return true;
			},
		});
	};
	const define = (target, name, descriptor) => {
		try {
			Object.defineProperty(target, name, {
				configurable: true,
				...descriptor,
			});
		} catch {
			// the page goes on with what the browser gives it
		}
	};

	define(window, 'localStorage', { value: storage(held, keep) });
	define(window, 'sessionStorage', { value: storage({}, () => {}) });

	const cookies = {};

	define(document, 'cookie', {
		get: () =>
			Object.entries(cookies)
				.map(([name, value]) => `${name}=${value}`)
				.join('; '),
		set: (text) => {
			const [pair] = String(text).split(';');
			const at = pair.indexOf('=');

			cookies[pair.slice(0, Math.max(at, 0)).trim()] = pair
				.slice(at + 1)
				.trim();
		},
	});

	// what a page would talk to another machine with, whatever its policy says
	for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
		define(window, name, { value: undefined });

	if (!isMain) return;

	// ---- where it is

	let isPushed = false;
	let isFollowing = false;
	const where = () => {
		tell('at', {
			isFollowed: isFollowing,
			isPushed,
			title: document.title,
			url: location.href,
		});
		isFollowing = false;
	};
	const soon = () => setTimeout(where);

	for (const name of ['pushState', 'replaceState']) {
		const own = history[name];

		history[name] = function (...given) {
			own.apply(this, given);
			isPushed = true;
			soon();
		};
	}

	addEventListener('hashchange', soon);
	addEventListener('popstate', soon);
	addEventListener('load', () => {
		where();
		tell('loaded');
	});
	addEventListener('DOMContentLoaded', () => {
		where();
		tell('ready');
	});

	let scrolling;

	addEventListener(
		'scroll',
		(event) => {
			if (event.target !== document) return;

			clearTimeout(scrolling);
			scrolling = setTimeout(
				() => tell('scroll', { x: scrollX, y: scrollY }),
				80,
			);
		},
		{ capture: true, passive: true },
	);

	// what it could not bring from outside
	document.addEventListener('securitypolicyviolation', (event) => {
		if (/^(?:https?|wss?):/iu.test(event.blockedURI))
			tell('blocked', { url: event.blockedURI });
	});

	// ---- its links

	const linkOf = (event) =>
		event
			.composedPath()
			.find(
				(node) =>
					node instanceof Element &&
					node.matches?.('a[href], area[href]'),
			);

	const follow = (event) => {
		const link = linkOf(event);

		if (event.defaultPrevented || !link) return;

		// one of a drawing has its address in an object
		const href =
			typeof link.href === 'string'
				? link.href
				: new URL(link.href.baseVal, document.baseURI).href;

		if (/^(?:javascript|blob|data):/iu.test(href)) return;
		if (link.hasAttribute('download')) return;

		const isNew =
			event.button === 1 ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey ||
			link.getAttribute('target') === '_blank';
		const isHere =
			href.split('#')[0] === location.href.split('#')[0] &&
			href.includes('#');

		if (isHere && !isNew) {
			isFollowing = true;

			return;
		}

		event.preventDefault();
		tell('link', { isNew, url: href });
	};

	addEventListener('click', follow);
	addEventListener('auxclick', (event) => {
		if (event.button === 1) follow(event);
	});
	addEventListener('pointerdown', () => tell('focus'), { capture: true });

	// the buttons at the side of a mouse
	addEventListener('mouseup', (event) => {
		if (event.button !== 3 && event.button !== 4) return;

		event.preventDefault();
		tell(event.button === 3 ? 'back' : 'forward');
	});

	// ---- its keys: the ones of the app work with the keyboard in a page too

	const OWN = new Set(['a', 'c', 'v', 'x', 'y', 'z', 'insert']);

	addEventListener('keydown', (event) => {
		const { altKey, code, ctrlKey, key, metaKey, shiftKey } = event;
		const isCombined = (ctrlKey || metaKey) !== altKey;
		const isFunction = /^F\d+$/u.test(key);

		if (event.defaultPrevented || event.isComposing) return;
		if (!isFunction && !isCombined) return;
		if (['Alt', 'Control', 'Meta', 'Shift'].includes(key)) return;
		if (!altKey && !shiftKey && OWN.has(key.toLowerCase())) return;

		event.preventDefault();
		tell('key', { altKey, code, ctrlKey, key, metaKey, shiftKey });
	});
	addEventListener(
		'wheel',
		(event) => {
			if (!event.ctrlKey) return;

			event.preventDefault();
			tell('zoom', { step: event.deltaY < 0 ? 1 : -1 });
		},
		{ passive: false },
	);

	// ---- a text in it

	const MOST = 5000;
	const plain = (text) =>
		text
			.toLowerCase()
			.replace(/[\u00c0-\u024f]/gu, (letter) =>
				letter.normalize('NFD').charAt(0),
			);
	let matches = [];
	let sheet;

	const mark = (current) => {
		if (!window.CSS?.highlights) return;

		CSS.highlights.delete('vektora-found');
		CSS.highlights.delete('vektora-current');
		if (matches.length === 0) return;

		if (!sheet) {
			sheet = new CSSStyleSheet();
			sheet.replaceSync(
				'::highlight(vektora-found){background:#ffe08a;color:#1b1b1b}' +
					'::highlight(vektora-current){background:#ff9632;color:#1b1b1b}',
			);
			document.adoptedStyleSheets = [
				...document.adoptedStyleSheets,
				sheet,
			];
		}

		const all = new Highlight(...matches);
		const one = new Highlight(matches[current]);

		one.priority = 1;
		CSS.highlights.set('vektora-found', all);
		CSS.highlights.set('vektora-current', one);
	};

	/* Scrolls whatever is around a match until it is seen: what holds its text may be far
	 * taller than the window. */
	const bring = (range) => {
		const root = document.scrollingElement;

		for (
			let around = range.startContainer.parentElement;
			around;
			around = around.parentElement
		) {
			const isRoot = around === root;

			if (
				!isRoot &&
				(around.scrollHeight <= around.clientHeight ||
					!/auto|scroll/u.test(getComputedStyle(around).overflowY))
			)
				continue;

			const { bottom, top } = range.getBoundingClientRect();
			const from = isRoot ? 0 : around.getBoundingClientRect().top;
			const tall = isRoot ? innerHeight : around.clientHeight;

			if (top < from || bottom > from + tall)
				around.scrollBy({
					behavior: 'instant',
					top: top - from - tall / 2,
				});
		}
	};

	const find = (query, at) => {
		const wanted = plain(query.trim());

		if (wanted !== find.last) {
			matches = [];
			find.last = wanted;

			if (wanted && document.body) {
				const seen = new Map();
				const isSeen = (element) => {
					if (!seen.has(element))
						seen.set(
							element,
							element.checkVisibility?.({
								visibilityProperty: true,
							}) ?? true,
						);

					return seen.get(element);
				};
				const walker = document.createTreeWalker(
					document.body,
					NodeFilter.SHOW_TEXT,
				);

				while (walker.nextNode() && matches.length < MOST) {
					const node = walker.currentNode;
					const text = plain(node.data);
					let from = text.indexOf(wanted);

					if (from === -1 || !isSeen(node.parentElement)) continue;

					while (from !== -1 && matches.length < MOST) {
						const range = new Range();

						range.setStart(node, from);
						range.setEnd(node, from + wanted.length);
						matches.push(range);
						from = text.indexOf(wanted, from + wanted.length);
					}
				}
			}
		}

		const current =
			matches.length === 0
				? 0
				: ((at % matches.length) + matches.length) % matches.length;

		mark(current);
		if (matches[current]) bring(matches[current]);
		tell('found', { at: current, count: matches.length });
	};

	addEventListener('message', (event) => {
		if (event.source !== app || event.data?.vektoraApp !== 1) return;

		event.stopImmediatePropagation();

		const { at, does, query, url, x, y } = event.data;

		// with no anchor, the same page would be loaded again: an empty one is its start
		if (does === 'go')
			location.replace(
				url === location.href.split('#')[0] ? `${url}#` : url,
			);
		else if (does === 'reload') location.reload();
		else if (does === 'scroll') scrollTo({ behavior: 'instant', left: x, top: y });
		else if (does === 'find') find(query, at);
	});

	tell('hello', { url: location.href });
})();
