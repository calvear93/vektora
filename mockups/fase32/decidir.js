const i = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] ?? ''}</svg>`;
const G = {
	question: '<path d="M3.7 4a2.3 2.3 0 1 1 3.4 2c-.8.5-1.1.8-1.1 1.4M6 10.3v.01"/>', permission: '<path d="M6 1.8v4.6M6 10v.01"/>', done: '<path d="m2.7 6.3 2.3 2.3 4.4-4.9"/>', error: '<path d="m3 3 6 6m0-6-6 6"/>',
	working: '<path fill="currentColor" stroke-width="1.2" d="M2.7 1.5h6.6L6.9 6l2.4 4.5H2.7L5.1 6Z"/>',
	thin: '<path stroke-width="1.3" d="M3 1.5h6M3 10.5h6M3.8 1.5C3.8 4.1 6 4.5 6 6s-2.2 1.9-2.2 4.5M8.2 1.5C8.2 4.1 6 4.5 6 6s2.2 1.9 2.2 4.5"/>',
	dots: '<path d="M2.2 6v.01M6 6v.01M9.8 6v.01"/>',
};
const NAMES = { working: 'Trabajando', question: 'Pregunta', permission: 'Permiso', done: 'Listo', error: 'Error' };
const FIRM = { working: '#2563eb', question: '#7c3aed', permission: '#f5a30a', done: '#15803d', error: '#d92626' };
const SOFT = { working: '#9fdcf2', question: '#c4aef2', permission: '#f3d98a', done: '#97dfb8', error: '#ffb3ba' };
const sign = (k, { px = 16, fill = .72, w = 2.2, c = FIRM, ink, g } = {}) => `<span class="sg" style="width:${px}px;height:${px}px;background:${c[k]};color:${ink ?? (k === 'permission' ? '#1d1d1f' : '#fff')}"><svg viewBox="0 0 12 12" style="width:${fill * 100}%;height:${fill * 100}%;stroke-width:${w}">${G[g ?? k]}</svg></span>`;
const signs = (of) => `<div class="line">${Object.keys(NAMES).map((k) => `<div><span class="tile">Ap${of(k)}</span>${NAMES[k]}</div>`).join('')}</div>`;
const bot = `<svg width="26" height="26" viewBox="0 0 32 32"><path d="M16 3v5" stroke="#8b909c" stroke-width="2"/><circle cx="16" cy="3.5" r="2.5" fill="#f2b632"/><rect x="4" y="8" width="24" height="19" rx="7" fill="#8b909c"/><rect x="8" y="12" width="16" height="10" rx="4" fill="#23262e"/><rect x="11" y="14.5" width="3" height="5" rx="1.5" fill="#dff6ff"/><rect x="18" y="14.5" width="3" height="5" rx="1.5" fill="#dff6ff"/></svg>`;
const mk = (n, s) => `<span class="mk">${i(n)}${s ? sign(s, { px: 14 }) : ''}</span>`;
const row = (n, s, name, dir, em, w) => `<div class="r">${mk(n, s)}<span><b>${name}</b><i>${dir}</i>${em ? `<em class="${w ? 'w' : ''}">${em}</em>` : ''}</span><button class="go">Ir a la pestaña</button></div>`;
const R = [row('file-code', '', 'users.ts', 'api', 'Sin guardar', 1), row('terminal', 'working', 'PR Reviewer', 'AI.Harness.PrReviewer', 'En curso: Claude'), row('terminal', '', 'server', 'web', 'En curso: bun run dev'), row('terminal', '', 'pwsh', 'vektora'), row('terminal', '', 'pwsh', 'Dev.Iris.Hub')];
const acts = '<div class="acts"><button class="btn">Cancelar</button><button class="btn">Guardar y cerrar</button><button class="btn bad">Cerrar sin guardar</button></div>';
const dlg = (body, cls = '') => `<div class="dlg ${cls}"><h3>¿Cerrar esta ventana?</h3><p>Hay 5 pestañas abiertas. Se perderá lo que no guardaste y termina lo que está en curso.</p>${body}${acts}</div>`;
const tl = (n, s, name, em, w) => `<button class="tl">${mk(n, s)}<b>${name}</b><em class="${w ? 'w' : ''}">${em}</em></button>`;
const junk = `<pre class="under">${Array.from({ length: 22 }, (_, k) => ['● Bash(bun run test)  458 passed  <span style="color:var(--ok)">✓</span> 17.3s', '  ⎿  src/app/features/terminal/broken-box.model.ts', '<span style="color:var(--orange)">warning</span> Expected "icon" to come before "checked"', '+ const isFootInside = (rows, prompt, end) => isFoot(rows)'][k % 4]).join('\n')}</pre>`;
const glass = (op, bl) => `${junk}<div style="display:grid;gap:14px;justify-items:center;--op:${op}%;--bl:${bl}px"><div class="gl" style="padding:5px 10px;font-size:12px;border-radius:8px">Cerrar la pestaña (Ctrl+W)</div><div class="gl" style="width:250px;padding:12px"><b>PR Reviewer</b><div class="faint">~/Harnesses/AI.Harness.PrReviewer</div><div style="margin-top:6px">En curso · rama main</div></div><div class="gl" style="width:300px;padding:14px;text-align:center"><b>¿Cerrar esta pestaña?</b><div style="color:var(--soft);margin:3px 0 10px">Termina lo que está en curso.</div><span class="btn">Cancelar</span> <span class="btn bad">Cerrar</span></div></div>`;
const V = [['folder', 'Archivos'], ['git-branch', 'Git', 9], ['bot', 'Agentes', 1, 'a'], ['send', 'HTTP']];
const menu = (over) => `<div class="gl mn" style="--op:100%;--bl:0px">${V.map(([n, t, c, a]) => `<div class="mi"><span class="mk">${i(n)}${over && c ? `<span class="ct over ${a ?? ''}">${c}</span>` : ''}</span><span class="grow">${t}</span>${!over && c ? `<span class="ct ${a ?? ''}">${c}</span>` : ''}</div>`).join('')}</div>`;
const WHY = 'Esta sesión de Claude partió sin el plugin: sus planes y preguntas salen solo en la terminal.';
const stat = '<div class="stat"><span>main</span><span class="grow"></span><span class="w">' + i('alert') + 'Claude sin conexión</span><span>100%</span></div>';
const plate = '<button class="tb t1"><span class="plate">' + i('terminal') + '</span><span>Responder en la terminal</span></button>';
const fam = (mid) => ['<h3>' + i('list-checks') + 'Claude tiene un plan</h3><pre>1. Validar el RUT en el formulario\n2. Agregar las pruebas</pre><div class="fr"><button class="btn main">Aprobar</button><button class="btn">Aprobar y editar solo</button><button class="btn">Pedir cambios</button>', '<h3>' + i('terminal') + 'Claude quiere ejecutar</h3><pre>git push origin main</pre><div class="fr"><button class="btn main">Permitir</button><button class="btn">Permitir siempre</button><button class="btn">Rechazar</button>'].map((x) => `<div class="fam ${mid ? 'mid' : ''}">${x}${plate}</div></div>`).join('');
const frame = (page, more = '') => ({ page, more });

const D = [
	{ id: 'pregunta', t: '1. Pregunta de Claude (elegida: B)', p: 'Se puede hacer clic, escribir y usar los números y Enter.', min: 640, h: 520, o: [
		['A', 'Columna centrada', 'Todo al centro, de arriba abajo. Es la más alta.', frame('a.html')],
		['B', 'Tarjetas centradas', 'Opciones lado a lado. La más baja en un panel ancho.', frame('b.html'), 1],
		['C', 'Lista compacta', 'Filas bajas. La que menos tapa en un panel angosto.', frame('c.html')]] },
	{ id: 'terminal', t: '2. Cómo convive con la terminal', p: 'Hoy la tarjeta se apoya encima: corta el texto a media línea y deja ver la misma pregunta repetida. Se dibuja con la propuesta elegida en el punto 1.', min: 640, h: 560, o: [
		['0', 'Como hoy', 'Para comparar.', frame('*', 'mix=now')],
		['1', 'Tapar lo repetido', 'La tarjeta empieza justo donde Claude dibuja su pregunta, sin líneas cortadas. Arriba queda la conversación limpia. Depende de reconocer esa pregunta en la pantalla.', frame('*', 'mix=cover')],
		['2', 'Flotante', 'Tarjeta separada, con la terminal atenuada detrás. No depende de lo que dibuje Claude.', frame('*', 'mix=float'), 1],
		['3', 'Panel completo', 'Mientras hay una pregunta, ocupa todo; un botón deja ver la terminal.', frame('*', 'mix=full')],
		['4', 'Al lado', 'Terminal a la izquierda y pregunta a la derecha. Necesita un panel ancho, y Claude redibuja su pantalla.', frame('*', 'mix=side')],
		['5', 'Dentro de la terminal', 'La dibuja un plugin de Claude, con clic. Solo texto, y el clic exige el modo de pantalla completa de Claude. El permiso conserva el diseño de Claude. Sin probar.', frame('plugin.html')]] },
	{ id: 'boton', t: '3. Botón «Responder en la terminal»', p: 'En un panel angosto queda solo el icono.', min: 280, o: [1, 2, 3].map((n) => [String(n), ['Placa con borde', 'Ventana de consola', 'Botón oscuro'][n - 1], '', `<div class="line" style="align-items:center"><button class="tb t${n}"><span class="plate">${i('terminal')}</span><span>Responder en la terminal</span></button><button class="tb t${n} only"><span class="plate">${i('terminal')}</span></button></div>`, n === 1]) },
	{ id: 'familia', t: '4. Plan y permiso', p: 'La misma familia que la pregunta: botones más bajos y el mismo botón de terminal.', min: 460, o: [['1', 'A la izquierda', 'Se lee como texto.', `<div style="width:100%">${fam(0)}</div>`, 1], ['2', 'Al centro', 'Combina con la columna centrada (1A).', `<div style="display:grid;justify-items:center;width:100%">${fam(1)}</div>`]] },
	{ id: 'cierre', t: '5. Al cerrar la ventana', p: '«Ir» cancela el cierre y te lleva a esa pestaña.', min: 440, o: [
		['1', 'Lista', 'Primero lo que se pierde. Ya está construida así.', dlg(`<div class="rows">${R.join('')}</div>`), 1],
		['2', 'Lista por grupos', 'Lo mismo, con títulos.', dlg(`<div class="rows"><div class="cap">Sin guardar</div>${R[0]}<div class="cap">En curso</div>${R[1]}${R[2]}<div class="cap">Sin nada que perder</div>${R[3]}${R[4]}</div>`)],
		['3', 'Mosaico', 'Cada pestaña es un botón que lleva a ella.', dlg(`<div class="tiles">${tl('file-code', '', 'users.ts', 'Sin guardar', 1)}${tl('terminal', 'working', 'PR Reviewer', 'En curso')}${tl('terminal', '', 'server', 'En curso')}${tl('terminal', '', 'pwsh', 'vektora')}${tl('terminal', '', 'pwsh', 'Dev.Iris.Hub')}</div>`)]] },
	{ id: 'signos', t: '6. Signos de trabajo, pregunta y permiso', p: 'Tamaño real.', min: 400, o: [
		['0', 'Como antes', 'Colores claros y líneas de menos de 1 px.', signs((k) => sign(k, { px: 14, fill: .66, w: 2, c: SOFT, ink: '#1a1a1c', g: k === 'working' ? 'thin' : k }))],
		['1', 'Macizos', 'Disco firme, dibujo blanco y grueso. Ya están construidos así.', signs((k) => sign(k)), 1],
		['2', 'Más grandes', 'Los mismos, 3 px mayores; tapan más la pestaña.', signs((k) => sign(k, { px: 19 }))],
		['3', 'Trabajando con puntos', 'Tres puntos en vez del reloj de arena.', signs((k) => sign(k, { g: k === 'working' ? 'dots' : k, w: 2.4 }))]] },
	{ id: 'imagen', t: '7. Pestaña con Claude abierto', p: 'Por defecto conserva su aspecto. La imagen de agente se activa para todas en Ajustes, o por pestaña en su menú Icono. Nunca dos dibujos encimados.', min: 280, o: [['1', 'Sin imagen (tu elección)', '', `<span class="tile">PR${sign('working')}</span>`, 1], ['2', 'Con imagen', '', `<span class="tile">${bot}${sign('working')}</span>`]] },
	{ id: 'contador', t: '8. Contador en el menú de vistas', p: '', min: 280, o: [['1', 'Al final de la fila', 'Se lee como una lista. Ya está construido así.', menu(0), 1], ['2', 'Sobre el icono', 'Igual que en la barra.', menu(1)]] },
	{ id: 'vidrio', t: '9. Transparencia de tarjetas, avisos al pasar el mouse y diálogos', p: 'Sigue el mismo control de los menús. Esto es sobre una terminal llena de texto.', min: 360, o: [['0', '0 %', 'Opaco.', glass(100, 0)], ['28', '28 %', 'El valor de hoy en los menús.', glass(72, 28), 1], ['60', '60 %', 'El máximo.', glass(40, 28)]] },
	{ id: 'conexion', t: '10. Sesión de Claude sin conexión', p: 'El motivo por el que el plan a veces no sale en tarjeta: esa sesión partió cuando el plugin estaba apagado.', min: 440, o: [
		['1', 'En la barra de estado', 'Discreto; al pulsarlo explica qué hacer. Ya está construido así.', `<div style="align-self:end;width:100%">${stat}</div>`, 1],
		['2', 'Franja sobre la terminal', 'Imposible de no ver, y se puede descartar.', `<div style="align-self:start;width:100%"><div class="warnbar">${i('alert')}<span class="grow">${WHY}</span><button class="btn">Qué hacer</button><button class="icon" aria-label="Descartar">${i('close')}</button></div></div>`]] },
];

const main = document.querySelector('main');
main.innerHTML = D.map((d) => `<section class="d" id="${d.id}"><h2>${d.t}</h2><p>${d.p}</p><div class="set" style="--min:${d.min}px;--h:${d.h ?? 0}px">${d.o.map(([k, t, s, body, best]) => `<div class="pick"><label><input type="radio" name="${d.id}" value="${k}" ${best ? 'checked' : ''}><span><b>${d.id === 'pregunta' ? `${k}. ` : ''}${t}</b>${best ? '<span class="tag">Recomendada</span>' : ''}<small>${s}</small></span></label>${typeof body === 'string' ? `<div class="stage">${body}</div>` : `<iframe loading="lazy" title="${t}" data-page="${body.page}" data-more="${body.more}"></iframe>`}</div>`).join('')}</div></section>`).join('');

const of = (id) => document.getElementById(id).value;
const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;
const show = () => {
	document.documentElement.dataset.theme = of('theme');
	for (const f of document.querySelectorAll('iframe')) {
		const page = f.dataset.page === '*' ? `${chosen('pregunta').toLowerCase()}.html` : f.dataset.page;
		const to = `${page}?theme=${of('theme')}&n=${of('n')}&many=${of('many')}&term=${chosen('boton')}&${f.dataset.more}`;
		if (f.getAttribute('src') !== to) f.src = to;
	}
	document.querySelector('.out code').textContent = D.map((d, k) => `${k + 1}: ${chosen(d.id)}`).join(' · ');
};
document.addEventListener('change', show); show();
document.querySelector('.copy').onclick = async (e) => { await navigator.clipboard.writeText(document.querySelector('.out code').textContent); e.target.textContent = 'Copiado'; };
