Object.assign(ICONS, { power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>', prompts: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7"/><path d="M17 12H7"/>', brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/>', map: '<path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.65 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.55-2.27a2 2 0 0 1 1.8 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>', bars: '<path d="M5 20v-5"/><path d="M12 20V10"/><path d="M19 20V4"/>' });
const i = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] ?? ''}</svg>`;
const val = (id) => document.getElementById(id).value;
const AGENTS = {
	review: [['git-merge', 'Revisar PR', '/review-pr', 1], ['list-checks', 'Pendientes', '/pending'], ['message-circle', 'Comentar', '/comment', 1]],
	iris: [['database', 'Compilar', '/compile'], ['flask-conical', 'Pruebas', '/unit-test'], ['search', 'Inspeccionar', '/introspect', 1], ['book-open', 'Documentación', '/iris-docs', 1], ['refresh', 'Sincronizar', '/sync'], ['rocket', 'Desplegar', '/deploy', 1]],
	none: [],
};
/* what the bar can hold, and whether it is in sight unasked */
const BASE = [['model', 'Modelo', 'brain', 1, 'Cambia el modelo de esta sesión'], ['effort', 'Razonamiento', 'bars', 1, 'Cuánto razona en esta sesión'], ['mode', 'Modo de permisos', 'map', 1, 'Qué hace sin preguntar'], ['write', 'Escribir en grande', 'edit', 1, 'Escribir en grande\nCtrl+Shift+E'], ['prompts', 'Lo que has pedido', 'prompts', 0, 'Lo que has pedido'], ['cost', 'Costo de la sesión', 'gauge', 0, 'Costo de la sesión'], ['defaults', 'Con qué inician los agentes nuevos', 'settings', 0, 'Con qué inician los agentes nuevos'], ['end', 'Terminar la sesión', 'power', 0, 'Terminar la sesión\nCierra Claude y su terminal']];
const has = (k) => document.querySelector(`.checks [value=${k}]`)?.checked;
const radio = (n) => document.querySelector(`[name=${n}]:checked`)?.value;
const at = (key, tip, btn, up = '') => `<span class="at" data-tip="${tip}" data-key="${key}">${btn}${opened === key ? up : ''}</span>`;
let opened = '';
const state = { model: 'Opus', effort: 'Alto', mode: 'Plan' };
const OPTS = { model: ['Haiku', 'Sonnet', 'Opus', 'Fable'], effort: ['Bajo', 'Medio', 'Alto', 'Muy alto'], mode: ['Manual', 'Plan', 'Aceptar ediciones', 'Automático'] };
const NAMES = { model: 'Modelo', effort: 'Razonamiento', mode: 'Modo' };
const ICON = { model: ['brain', 'hue-p'], effort: ['bars', 'hue-o'], mode: ['map', 'hue-b'] };
const list = (k, title) => `${title ? `<small>${NAMES[k]}</small>` : ''}${OPTS[k].map((o) => `<button data-set="${k}" data-v="${o}" class="${state[k] === o ? 'on' : ''}">${o}</button>`).join('')}`;
const TIGHT = () => Number(val('width'));
/* a session control: `flat`, `pill` */
const choice = (id, k, cls) => has(k) ? at(`${id}:${k}`, BASE.find(([b]) => b === k)[4], `<button class="fb ${cls}" data-open="${id}:${k}">${i(ICON[k][0], ICON[k][1])}${TIGHT() > 450 ? state[k] : ''}${cls === 'pill' && TIGHT() > 450 ? i('chevron-down', 'chev') : ''}</button>`, `<div class="up">${list(k, 1)}</div>`) : '';
const fits = () => ({ 920: 4, 620: 2, 400: 1 })[val('width')];
const shortcuts = (id, n = fits()) => {
	const look = radio('look') ?? 'both'; const all = AGENTS[val('agent')];
	const room = look === 'icon' ? n + 2 : n;
	const cmd = ([ic, t, c, ask]) => at(`${id}:${c}`, `${t}  ${c}\n${ask ? 'Lo deja escrito para completarlo' : 'Se envía al pulsarlo'}`, `<button class="fb cmd ${look === 'icon' ? 'ic' : ''}">${look !== 'text' ? i(ic) : ''}${look !== 'icon' ? t : ''}</button>`);
	return all.slice(0, room).map(cmd).join('') + (all.length > room ? at(`${id}:rest`, 'Más accesos', `<button class="fb ic" data-open="${id}:rest">+${all.length - room}</button>`, `<div class="up">${all.slice(room).map(([ic, t, c]) => `<button>${i(ic)}${t}<kbd>${c}</kbd></button>`).join('')}</div>`) : '') + (radio('where') !== 'form' ? at(`${id}:add`, 'Agregar un acceso', `<button class="fb ic add">${i('plus')}</button>`) : '');
};
const icon = (id, k) => { const [, , ic, , tip] = BASE.find(([b]) => b === k); return has(k) ? at(`${id}:${k}`, tip, `<button class="fb ic">${i(ic)}</button>`) : ''; };
const cost = () => has('cost') && TIGHT() > 450 ? '<span class="money">US$ 1,84</span>' : '';
const more = (id) => at(`${id}:more`, 'Más de esta sesión', `<button class="fb ic" data-open="${id}:more">${i('more')}</button>`, `<div class="up end">${['model', 'effort', 'mode'].filter((k) => !has(k)).map((k) => `<button>${i(ICON[k][0])}${NAMES[k]}<kbd>${state[k]}</kbd></button>`).join('')}${BASE.slice(3).filter(([k]) => !has(k) && k !== 'end').map(([k, t, ic]) => `<button>${i(ic)}${t}${k === 'cost' ? '<kbd>US$ 1,84</kbd>' : ''}</button>`).join('')}<hr><button>${i('sparkles')}Compactar la conversación</button><button>${i('refresh')}Limpiar la conversación</button><button>${i('zap')}Modo rápido</button><hr><button>${i('settings')}Editar accesos…</button>${has('end') ? '' : `<button class="bad-t">${i('power')}Terminar la sesión</button>`}</div>`);
const tools = (id) => `${cost()}${icon(id, 'write')}${icon(id, 'prompts')}${icon(id, 'defaults')}${more(id)}${icon(id, 'end')}`;
const summary = (id, end = '') => { const on = ['model', 'effort', 'mode'].filter(has); return on.length ? at(`${id}:sum`, 'Modelo, razonamiento y modo', `<button class="fb line" data-open="${id}:sum">${on.includes('model') ? i('brain', 'hue-p') : i('settings')}${(TIGHT() > 450 ? on : on.slice(0, 1)).map((k) => state[k]).join('<span class="dot">·</span>')}${i('chevron-down', 'chev')}</button>`, `<div class="up ${end} trio" style="grid-template-columns:repeat(${on.length},152px)">${on.map((k) => `<div>${list(k, 1)}</div>`).join('')}</div>`) : ''; };
const three = (id, cls) => ['model', 'effort', 'mode'].map((k) => choice(id, k, cls)).join('');
const DESIGNS = [
	['1', 'Una ficha para la sesión', 'Modelo, razonamiento y modo en un solo botón, con un panel de tres columnas. Deja el mayor espacio a los accesos.', (id) => `<div class="foot">${summary(id)}${AGENTS[val('agent')].length || radio('where') !== 'form' ? '<span class="sep"></span>' : ''}${shortcuts(id)}<span class="grow"></span>${tools(id)}</div>`, 1],
	['2', 'Datos sin borde', 'Los tres datos sueltos, sin píldoras ni flechas; el color queda para los accesos.', (id) => `<div class="foot">${three(id, 'flat')}<span class="sep"></span>${shortcuts(id)}<span class="grow"></span>${tools(id)}</div>`],
	['3', 'Accesos primero', 'Los accesos parten a la izquierda, donde se mira primero; la sesión pasa a la derecha.', (id) => `<div class="foot">${shortcuts(id)}<span class="grow"></span>${summary(id, 'end')}${tools(id)}</div>`],
	['4', 'Isla centrada', 'Todo junto y al centro, separado de la terminal. Se ve más liviana, pero ocupa un poco más de alto.', (id) => `<div class="foot isle"><div class="in">${summary(id)}<span class="sep"></span>${shortcuts(id)}<span class="sep"></span>${tools(id)}</div></div>`],
];
const TODAY = `<div class="foot">${[['brain', 'Opus', 'hue-p'], ['bars', 'Alto', 'hue-o'], ['map', 'Plan', 'hue-b']].map(([a, t, h]) => `<button class="fb pill">${i(a, h)}${t}${i('chevron-down', 'chev')}</button>`).join('')}<span class="grow"></span>${['prompts', 'edit', 'more', 'settings', 'power'].map((n) => `<button class="fb ic">${i(n)}</button>`).join('')}</div>`;
const pane = (foot) => `<div class="pane"><div class="term">● Listo. Los tres archivos quedaron revisados.<br>❯ </div>${foot}</div>`;
const pick = (name, [k, t, s, , best], body, cls = 'demo') => `<div class="pick"><label><input type="radio" name="${name}" value="${k}" ${best ? 'checked' : ''}><span><b>${name === 'design' ? `${k}. ` : ''}${t}</b>${best ? '<span class="tag">Recomendada</span>' : ''}<small>${s}</small></span></label><div class="stage ${cls}">${body}</div></div>`;
const COMMANDS = ['/review-pr', '/pending', '/comment', '/start', 'Otro texto…'];
const row = ([ic, t, c, ask]) => `<div class="sr">${i('grip')}<button class="sq" aria-label="Icono">${i(ic)}</button><input class="inp" value="${t}" aria-label="Nombre"><select aria-label="Comando">${[c, ...COMMANDS.filter((x) => x !== c)].map((x) => `<option>${x}</option>`).join('')}</select><select aria-label="Al pulsarlo"><option>Enviar</option><option ${ask ? 'selected' : ''}>Dejar escrito</option></select><button class="fb ic" aria-label="Quitar">${i('trash')}</button></div>`;
const FORM = `<div class="form"><h3>Accesos directos</h3><p>Botones en la barra de los agentes de «Revisor de PR». Arrastra para ordenarlos.</p>${AGENTS.review.map(row).join('')}<div class="end"><button class="btn">${i('plus')}Agregar</button><button class="btn main">Guardar</button></div></div>`;
const QUICK = `<div class="form small"><h3>Nuevo acceso</h3><p>Para «Revisor de PR»</p><div class="fld">Comando o texto<select>${COMMANDS.map((x) => `<option>${x}</option>`).join('')}</select></div><div class="fld">Nombre<input class="inp" value="Revisar PR"></div><div class="fld">Al pulsarlo<select><option>Enviar</option><option>Dejar escrito para completarlo</option></select></div><div class="end"><button class="btn">Todos los accesos…</button><button class="btn main">Agregar</button></div></div>`;
const WHERE = [['form', 'En la ficha del agente', 'En «Configurar…», junto a su nombre, icono y avatar. La barra no muestra el «+».', , 0], ['bar', 'Desde la barra', 'Un «+» al final de los accesos; clic derecho en uno para editarlo o quitarlo.', , 0], ['both', 'En los dos lugares', 'El «+» para agregar rápido y la ficha para ordenar y editar todo.', , 1]];
const LOOK = [['both', 'Icono y nombre', 'Se entiende sin aprenderlo.', , 1], ['text', 'Solo nombre', 'Más sobrio.'], ['icon', 'Solo icono', 'Caben más; el nombre sale al pasar el mouse.']];
document.querySelector('main').innerHTML = `<section class="d"><h2>Hoy</h2><p>Ocho controles y ninguno propio del agente. La ayuda salía doble; eso ya está corregido en el código.</p><div class="stage demo" style="border-radius:12px;margin-top:10px"><div data-today></div></div></section>
<section class="d"><h2>1. Diseño</h2><p>Lo que no cabe pasa a «+N» o a «Más».</p><div class="set" style="--min:100%">${DESIGNS.map((d) => pick('design', d, `<div data-design="${d[0]}"></div>`)).join('')}</div></section>
<section class="d"><h2>2. Qué queda a la vista de base</h2><p>Lo que desmarques sigue disponible en «Más».</p><div class="checks">${BASE.map(([k, t, ic, on]) => `<label><input type="checkbox" value="${k}" ${on ? 'checked' : ''}>${i(ic)}${t}<em>${on ? 'sugerido' : 'en «Más»'}</em></label>`).join('')}</div></section>
<section class="d"><h2>3. Cómo se ven los accesos</h2><div class="set" style="--min:260px">${LOOK.map((d) => pick('look', d, '', 'none')).join('')}</div></section>
<section class="d"><h2>4. Dónde se configuran</h2><p>Son de cada agente. Cada acceso escribe un comando o un texto, y lo envía o lo deja escrito.</p><div class="set" style="--min:420px">${WHERE.map((d) => pick('where', d, d[0] === 'form' ? FORM : d[0] === 'bar' ? QUICK : '<p style="text-align:center">Las dos ventanas: «Nuevo acceso» desde la barra<br>y «Accesos directos» en la ficha.</p>', 'conf')).join('')}</div></section>`;
const all = () => {
	document.documentElement.dataset.theme = val('theme');
	document.documentElement.style.setProperty('--w', `${val('width')}px`);
	document.querySelector('[data-today]').innerHTML = pane(TODAY);
	for (const [k, , , draw] of DESIGNS) document.querySelector(`[data-design="${k}"]`).innerHTML = pane(draw(k));
	document.querySelector('.out code').textContent = `diseño: ${radio('design')} · a la vista: ${BASE.filter(([k]) => has(k)).map(([k]) => k).join(', ')} · accesos: ${radio('look')} · configurar: ${radio('where')}`;
};
document.addEventListener('change', all);
document.addEventListener('click', (ev) => {
	const b = ev.target.closest('button'); const d = b?.dataset ?? {};
	if (d.set) { state[d.set] = d.v; if (!opened.endsWith(':sum')) opened = ''; } else opened = d.open && d.open !== opened ? d.open : '';
	if (!ev.target.closest('label')) all();
});
document.querySelector('.copy').onclick = async (ev) => { ev.stopPropagation(); await navigator.clipboard.writeText(document.querySelector('.out code').textContent); ev.target.textContent = 'Copiado'; };
all();
