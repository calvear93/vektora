const i = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] ?? ''}</svg>`;
const val = (id) => document.getElementById(id).value;
const REST = BOTS.general.svg.slice(BOTS.general.svg.indexOf('</g></g></g>') + 12);
const eye = (x, y) => `<g transform="translate(${x} ${y})"><rect class="eye" height="10.4" rx="3.2" width="6.4" x="-3.2" y="-5.2"/><path class="eyeClosed" d="M-4.5 0h9"/><path class="eyeHappy" d="M-4.5 2q4.5-7 9 0"/><path class="eyeCross" d="M-3.5-3.5l7 7M3.5-3.5l-7 7"/></g>`;
const ALL = {};
for (const [k, b] of Object.entries(BOTS)) ALL[k] = { family: 'bots', c: b.c, html: b.svg };
for (const f of FAMILIES) for (const [k, g] of Object.entries(f.of ?? {})) ALL[k] = { family: f.id, c: g.c, dark: g.dark || g.ink, html: `<g class="figure">${g.b}<g class="eyes">${(g.eyes ?? [25, 39]).map((x) => eye(x, g.y ?? 37.5)).join('')}</g></g>${REST}` };
const av = (k, cls = '', mood = val('mood')) => { const a = ALL[k]; return `<svg class="avatar ${cls}" viewBox="0 0 64 64" data-mood="${mood}" style="--avatar-own:${a.c};${a.dark ? '--avatar-glow:#1c1f26;' : ''}--avatar-prop:none;--avatar-badge:none">${a.html}</svg>`; };
const names = { orchestrator: 'Coordina', general: 'General', developer: 'Desarrolla', explorer: 'Explora', planner: 'Planifica', reviewer: 'Revisa', tester: 'Prueba', security: 'Seguridad', devops: 'Despliega', data: 'Datos', designer: 'Diseña', writer: 'Escribe', support: 'Soporte', clinical: 'Clínico', integration: 'Integra', manager: 'Gestiona', buho: 'búho', pinguino: 'pingüino', ciclope: 'cíclope', dragon: 'dragón', medico: 'médico', corazon: 'corazón' };
const nm = (k) => { const t = names[k] ?? k; return t[0].toUpperCase() + t.slice(1); };
const ICONSET = ['terminal', 'code', 'folder', 'git-branch', 'database', 'globe', 'rocket', 'flask-conical', 'book-open', 'star', 'zap', 'bell', 'cpu', 'key', 'lock', 'layers', 'activity', 'send', 'braces', 'calendar', 'clock', 'table', 'wifi', 'gauge'];
const of = (f) => Object.keys(ALL).filter((k) => ALL[k].family === f);
const pickedFamilies = () => [...document.querySelectorAll('.famrow input:checked')].map((x) => x.value);

/* each menu keeps its own state */
const now = {};
const st = (id) => (now[id] ??= { mode: 'avatar', icon: 'terminal', avatar: 'zorro', auto: false });
const iconGrid = (s, n = 99) => `<div class="gr">${ICONSET.slice(0, n).map((k) => `<button data-icon="${k}" class="${s.icon === k ? 'on' : ''}" title="${k}" aria-label="${k}">${i(k)}</button>`).join('')}</div>`;
const avGrid = (s, list) => `<div class="gr">${list.map((k) => `<button data-av="${k}" class="${!s.auto && s.avatar === k ? 'on' : ''}" title="${nm(k)}" aria-label="${nm(k)}">${av(k, '', 'running')}</button>`).join('')}</div>`;
const groups = (s) => pickedFamilies().map((f) => `<p class="ttl">${FAMILIES.find((x) => x.id === f).name}</p>${avGrid(s, of(f))}`).join('');
const seg = (s, more = []) => `<div class="seg">${[['icon', 'Icono'], ['avatar', 'Avatar'], ...more].map(([k, t]) => `<button data-mode="${k}" class="${s.mode === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;
const auto = (s) => `<button class="act ${s.auto ? 'on' : ''}" data-auto>${i('sparkles')}Automático, por su rol</button>`;
const reset = `<button class="act" data-reset>${i('undo')}Como viene</button>`;
const shown = (s) => s.mode === 'avatar' ? av(s.auto ? 'reviewer' : s.avatar) : s.mode === 'letras' ? 'PR' : i(s.icon);
const ctx = () => `<div class="pop ctx">${[['edit', 'Cambiar nombre'], ['wand-sparkles', 'Color'], ['star', 'Icono', 1], ['copy', 'Duplicar'], ['close', 'Cerrar']].map(([n, t, on]) => `<div class="mi ${on ? 'on' : ''}">${i(n)}<span class="grow">${t}</span>${on ? i('chevron-right') : ''}</div>`).join('')}</div>`;
const MENUS = [
	['1', 'Todo en el submenú', 'El modo arriba y sus figuras debajo, sin abrir nada más. Con muchos estilos hay que desplazarse.', (s) => `<div class="two">${ctx()}<div class="pop sub">${seg(s)}<div class="scroll">${s.mode === 'icon' ? iconGrid(s) : `<div style="margin-top:8px">${auto(s)}</div>${groups(s)}`}</div><div class="rule"></div>${reset}</div></div>`],
	['2', 'Ventana propia', '«Icono…» abre una ventana con buscador. Más espacio, un paso más.', (s) => `<div class="pop modal"><h3>Icono de la pestaña</h3>${seg(s)}<input placeholder="${s.mode === 'icon' ? 'Buscar un icono' : 'Buscar un avatar'}" aria-label="Buscar"><div class="scroll">${s.mode === 'icon' ? iconGrid(s) : `<div style="margin-top:8px">${auto(s)}</div>${groups(s)}`}</div><div class="end"><button class="btn" data-reset>Como viene</button><button class="btn main">Listo</button></div></div>`],
	['3', 'Submenú corto y ventana', 'En el submenú, el modo y los más usados; «Ver todos…» abre la ventana del 2, en ese mismo modo.', (s) => `<div class="two">${ctx()}<div class="pop sub">${seg(s)}${s.mode === 'icon' ? iconGrid(s, 12) : avGrid(s, [...new Set([s.avatar, ...pickedFamilies().flatMap((f) => of(f).slice(0, 3))])].slice(0, 12))}<div class="rule"></div>${s.mode === 'avatar' ? auto(s) : ''}<button class="act">${i('more')}Ver todos…</button>${reset}</div></div>`, 1],
	['4', 'Ventana con secciones', 'A la izquierda, los iconos y cada estilo de avatar; a la derecha, sus figuras.', (s) => { const at = s.at ?? 'animales'; const list = [['icon', 'Iconos', 'star'], ...pickedFamilies().map((f) => [f, FAMILIES.find((x) => x.id === f).name, 'bot'])]; const on = list.some(([k]) => k === at) ? at : 'icon'; return `<div class="pop side"><nav>${list.map(([k, t, n]) => `<button class="act ${on === k ? 'on' : ''}" data-at="${k}">${i(n)}${t}</button>`).join('')}</nav><div>${on === 'icon' ? iconGrid(s) : avGrid(s, of(on))}<div class="rule"></div>${auto(s)}${reset}</div></div>`; }],
];
const main = document.querySelector('main');
main.innerHTML = `<section class="d"><h2>1. Estilos</h2><p>${Object.keys(ALL).length - 16} figuras nuevas. Todas usan los mismos ojos y gestos de hoy. Debajo de cada una, a tamaño de pestaña. Puedes marcar varios.</p><div class="fams">${FAMILIES.map((f) => `<label class="famrow"><span><input type="checkbox" value="${f.id}" checked ${f.now ? 'disabled' : ''}><b>${f.name}</b><small>${f.about}</small></span><span class="faces" data-f="${f.id}"></span></label>`).join('')}</div></section>
<section class="d"><h2>2. Menú para elegir</h2><p>El avatar deja de ser una opción aparte: el icono tiene dos modos.</p><div class="set" style="--min:560px">${MENUS.map(([k, t, s, , best]) => `<div class="pick"><label><input type="radio" name="menu" value="${k}" ${best ? 'checked' : ''}><span><b>${k}. ${t}</b>${best ? '<span class="tag">Recomendada</span>' : ''}<small>${s}</small></span></label><div class="stage"><div data-menu="${k}"></div></div></div>`).join('')}</div></section>
<section class="d"><h2>3. Cuándo se ve el avatar que elegiste</h2><p>Sin elegir nada, la pestaña sigue con su icono, como pediste.</p><div class="set" style="--min:360px">${[['siempre', 'Siempre', 'Es la imagen de la pestaña; sin Claude, está en reposo.', 1], ['claude', 'Solo con Claude abierto', 'Sin Claude, vuelve el icono.']].map(([k, t, s, best]) => `<div class="pick"><label><input type="radio" name="when" value="${k}" ${best ? 'checked' : ''}><span><b>${t}</b>${best ? '<span class="tag">Recomendada</span>' : ''}<small>${s}</small></span></label><div class="stage when" data-when="${k}"></div></div>`).join('')}</div></section>`;
const draw = (id) => {
	const s = st(id);
	document.querySelector(`[data-menu="${id}"]`).innerHTML = `<div class="tabline"><span class="tile">${shown(s)}</span>Así queda la pestaña</div>${MENUS.find(([k]) => k === id)[3](s)}`;
};
const all = () => {
	document.documentElement.dataset.theme = val('theme');
	for (const el of document.querySelectorAll('[data-f]')) el.innerHTML = of(el.dataset.f).map((k) => `<span class="face">${av(k)}${av(k, 'tiny')}${nm(k)}</span>`).join('');
	for (const [k] of MENUS) draw(k);
	for (const el of document.querySelectorAll('[data-when]')) el.innerHTML = `<div class="line"><div><span class="tile">${av('zorro', '', 'working')}</span>Con Claude</div><div><span class="tile">${el.dataset.when === 'siempre' ? av('zorro', '', 'idle') : i('terminal')}</span>Sin Claude</div></div>`;
	document.querySelector('.out code').textContent = `estilos: ${pickedFamilies().join(', ')} · menú: ${document.querySelector('[name=menu]:checked').value} · avatar: ${document.querySelector('[name=when]:checked').value}`;
};
document.addEventListener('change', all);
document.addEventListener('click', (ev) => {
	const box = ev.target.closest('[data-menu]'); const b = ev.target.closest('button'); if (!box || !b) return;
	const s = st(box.dataset.menu); const d = b.dataset;
	if (d.mode) s.mode = d.mode; if (d.icon) { s.icon = d.icon; s.mode = 'icon'; } if (d.av) { s.avatar = d.av; s.auto = false; s.mode = 'avatar'; } if ('auto' in d) { s.auto = true; s.mode = 'avatar'; } if ('reset' in d) { s.mode = 'icon'; s.icon = 'terminal'; } if (d.at) { s.at = d.at; }
	const top = box.querySelector('.scroll')?.scrollTop; draw(box.dataset.menu); if (top && !d.mode) box.querySelector('.scroll').scrollTop = top;
});
document.querySelector('.copy').onclick = async (ev) => { await navigator.clipboard.writeText(document.querySelector('.out code').textContent); ev.target.textContent = 'Copiado'; };
all();
