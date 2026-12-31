/* What the mockups share: icons, the bar that goes among them, the theme, and switches. */
const icon = (name, extra = '') => `<svg class="i ${extra}" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name] ?? ''}</svg>`;
const $ = (sought, root = document) => root.querySelector(sought);
const $$ = (sought, root = document) => [...root.querySelectorAll(sought)];
const safe = (text) => String(text).replace(/[&<>"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]);
const drawIcons = (root = document) => { for (const place of $$('[data-i]', root)) { place.outerHTML = icon(place.dataset.i, place.className); } };
const PAGES = [['menus', 'Menús'], ['configuracion', 'Configuración'], ['boton-aplicar', 'Botón aplicar'], ['conexion', 'Conexión'], ['datos', 'Datos'], ['autocompletado', 'Autocompletado'], ['dbml', 'DBML']];
const KEPT = 'fase44-theme';
const setTheme = (theme) => { document.documentElement.dataset.theme = theme; try { localStorage.setItem(KEPT, theme); } catch { /* a page of a file may keep nothing */ } };
const kept = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
const asked = new URLSearchParams(location.search).get('theme');
setTheme(asked ?? kept() ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
document.addEventListener('DOMContentLoaded', () => {
	const bar = document.createElement('nav');
	bar.className = 'top';
	bar.innerHTML = PAGES.map(([id, name]) => `<a href="${id}.html"${location.pathname.endsWith(`/${id}.html`) ? ' aria-current="page"' : ''}>${name}</a>`).join('') + `<button class="btn sm" id="theme" type="button"><span data-i="moon"></span>Claro / oscuro</button>`;
	document.body.prepend(bar);
	drawIcons();
	$('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
	document.addEventListener('click', ({ target }) => { const turn = target.closest?.('.sw:not([data-own])'); if (turn) turn.setAttribute('aria-checked', turn.getAttribute('aria-checked') !== 'true'); });
});
