/* What both proposals share: made-up data, and the parts drawn from it. */
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${window.ICONS[name] ?? ''}</svg>`;
const each = (list, draw) => list.map(draw).join('');
const wanted = new URLSearchParams(location.search);
const root = document.documentElement;
root.dataset.theme = wanted.get('theme') === 'dark' ? 'dark' : 'light';

const ENVS = {
	dev: { color: 'green', host: 'api.dev.example.com' },
	qa: { color: 'orange', host: 'api.qa.example.com' },
	prod: { color: 'bad', host: 'api.example.com' },
};
const REQUESTS = {
	entrar: { method: 'POST', name: 'Entrar', path: '/v1/sesion', code: 200, ms: 88, leaves: 'token' },
	cupos: { method: 'GET', name: 'Cupos libres', path: '/v1/cupos', code: 200, ms: 143, leaves: 'cupoId' },
	reservar: { method: 'POST', name: 'Reservar un cupo', path: '/v1/reservas', code: 409, ms: 61 },
	mover: { method: 'PATCH', name: 'Mover una reserva', path: '/v1/reservas/{{reservaId}}' },
	anular: { method: 'DELETE', name: 'Anular una reserva', path: '/v1/reservas/{{reservaId}}' },
	agenda: { method: 'WS', name: 'Cambios de la agenda', path: '/v1/agenda/vivo' },
	seguir: { method: 'gRPC', name: 'Seguir un box', path: 'agenda.v1.Boxes/Seguir' },
};
const TREE = [
	{ folder: 'agenda', files: [
		{ file: 'reservas.http', ids: ['entrar', 'cupos', 'reservar', 'mover', 'anular'] },
		{ file: 'en-vivo.http', ids: ['agenda', 'seguir'] },
	] },
	{ folder: 'catalogos', files: [{ file: 'especialidades.http', ids: [] }, { file: 'sedes.http', ids: [] }] },
];
const PAST = [
	['Hoy', [['cupos', 200, '21:14'], ['reservar', 409, '21:12'], ['entrar', 200, '21:12'], ['agenda', 101, '20:58']]],
	['Ayer', [['mover', 200, '18:40'], ['cupos', 500, '18:31'], ['cupos', 200, '18:02']]],
	['Lunes 21', [['anular', 204, '11:26'], ['seguir', 0, '10:09']]],
];
const PARAMS = [
	[true, 'especialidad', '{{especialidad}}', 'Código del catálogo'],
	[true, 'desde', '2026-12-28', 'Primer día, incluido'],
	[true, 'dias', '5', 'Cuántos días mirar, hasta 31'],
	[false, 'sede', 'norte', 'Todas, si no se indica'],
];
const HEADERS = [
	[true, 'Authorization', 'Bearer {{token}}', 'Lo deja «Entrar»'],
	[true, 'Accept-Language', 'es-CL', ''],
];
const AUTO = [['Accept', '*/*'], ['Host', '{{host}}'], ['User-Agent', 'Vektora']];
const slot = (id, box, from, to, kind, status) => ({ id, box, desde: from, hasta: to, profesional: { id: kind[0], especialidad: kind[1] }, estado: status });
const KINE = ['pro_17', 'Kinesiología'];
const OKBODY = { total: 3, pagina: 1, cupos: [
	slot('cup_2041', 'B-204', '2026-12-28T09:00', '2026-12-28T09:30', KINE, 'libre'),
	slot('cup_2042', 'B-204', '2026-12-28T09:30', '2026-12-28T10:00', KINE, 'libre'),
	slot('cup_2057', 'B-207', '2026-12-29T15:00', '2026-12-29T15:30', ['pro_22', 'Kinesiología'], 'retenido'),
], siguiente: null };
const NOBODY = { error: 'cupo_ocupado', mensaje: 'El cupo cup_2041 ya fue reservado.', alternativas: ['cup_2042', 'cup_2057'] };
const STAGES = [['Resolver el nombre', 6, 'graphite'], ['Conectar', 14, 'blue'], ['TLS', 22, 'purple'], ['Esperar respuesta', 89, 'orange'], ['Descargar', 12, 'green']];
const LIVE = {
	agenda: { name: 'WebSocket', open: 'Conectado hace 2 min 18 s', messages: [
		['sys', '21:14:02.110', 'Conectado a wss://api.dev.example.com/v1/agenda/vivo', ''],
		['out', '21:14:02.340', '{"accion":"suscribir","box":"B-204"}', '36 B'],
		['in', '21:14:02.418', '{"tipo":"listo","box":"B-204","cupos":18}', '41 B'],
		['in', '21:14:31.007', '{"tipo":"cupo","id":"cup_2041","estado":"retenido"}', '51 B'],
		['in', '21:14:33.552', '{"tipo":"cupo","id":"cup_2041","estado":"reservado"}', '52 B'],
		['out', '21:15:10.026', '{"accion":"suscribir","box":"B-207"}', '36 B'],
		['in', '21:15:10.093', '{"tipo":"listo","box":"B-207","cupos":11}', '41 B'],
		['in', '21:15:48.870', '{"tipo":"cupo","id":"cup_2057","estado":"libre"}', '48 B'],
		['in', '21:16:02.115', '{"tipo":"latido","n":4}', '23 B'],
	], draft: '{ "accion": "suscribir", "box": "{{box}}" }', send: 'Enviar mensaje' },
	seguir: { name: 'gRPC, el servidor transmite', open: 'Recibiendo hace 41 s', messages: [
		['out', '21:15:20.004', 'SeguirPedido { box: "B-204", desde: "2026-12-28" }', '24 B'],
		['sys', '21:15:20.051', 'Metadatos: x-region: sur, grpc-encoding: gzip', ''],
		['in', '21:15:20.058', 'Cambio { cupo: "cup_2041", estado: RETENIDO }', '19 B'],
		['in', '21:15:22.613', 'Cambio { cupo: "cup_2041", estado: RESERVADO }', '19 B'],
		['in', '21:15:37.190', 'Cambio { cupo: "cup_2042", estado: LIBRE }', '19 B'],
		['in', '21:15:51.402', 'Cambio { cupo: "cup_2057", estado: LIBRE }', '19 B'],
		['in', '21:16:01.377', 'Cambio { cupo: "cup_2057", estado: RETENIDO }', '19 B'],
	], draft: '{ "box": "{{box}}", "desde": "2026-12-28" }', send: 'Llamar de nuevo' },
};

const state = {
	at: wanted.get('at') ?? 'cupos', env: 'dev', section: 'params', side: 'tree', reply: 'tree', part: 'body',
	response: 'bottom', open: new Set(['agenda', 'reservas.http', 'en-vivo.http']), folded: new Set(['$.cupos.1', '$.cupos.2']),
	off: new Set(), pop: wanted.get('pop'), tabs: ['cupos', 'reservar', 'agenda', 'seguir'], message: 3, auto: false,
};
const isLive = (id) => id in LIVE;
const VALUES = () => ({
	host: [ENVS[state.env].host, `entorno ${state.env}`], especialidad: ['kinesiologia', 'reservas.http'], box: ['B-204', `entorno ${state.env}`],
	token: ['•••••••• (secreto)', `Solo viaja a ${ENVS[state.env].host}`], cupoId: ['cup_2041', 'De la respuesta de «Cupos libres»'], reservaId: ['res_880', 'De la respuesta de «Reservar un cupo»'],
});
/** A text with its variables lit, each with what it stands for. */
const withVars = (text) => text.replace(/\{\{(\w+)\}\}/gu, (_, name) => {
	const [value, from] = VALUES()[name] ?? ['sin valor', ''];

	return `<span class="var ${name === 'token' ? 'secret' : ''}" tabindex="0" data-value="${value}\n${from}">${name === 'token' ? icon('lock') : ''}${name}</span>`;
});
const method = (id) => `<span class="m ${REQUESTS[id].method}">${REQUESTS[id].method}</span>`;
const tone = (code) => (code >= 500 || code === 0 ? 'bad' : code >= 400 ? 'warn' : 'ok');
const WORDS = { 0: 'Cortado', 101: 'En vivo', 200: 'OK', 204: 'Sin contenido', 409: 'Conflicto', 500: 'Error' };
const statusOf = (code) => `<span class="state code-${tone(code)}">${code} ${WORDS[code]}</span>`;
const address = (id) => {
	const { method: kind, path } = REQUESTS[id];
	const start = kind === 'gRPC' ? '{{host}}/' : kind === 'WS' ? 'wss://{{host}}' : 'https://{{host}}';

	return withVars(start + path) + (id === 'cupos' ? `<span class="q cut">?especialidad=${withVars('{{especialidad}}')}&amp;desde=2026-12-28&amp;dias=5</span>` : '');
};

/* the window */
const rail = () => `<div class="railbox"><nav class="rail" aria-label="Pestañas y herramientas"><div class="scroll"><div class="loose">
	${each([['sparkles', 'purple', 'Corregir cupos'], ['terminal', 'blue', 'api'], ['send', 'green', 'Cliente de APIs', 1], ['file-code', 'orange', 'slots.service.ts']], ([glyph, color, name, on]) => `<button class="tab ${on ? 'on' : ''}" style="--c:var(--${color})" aria-label="${name}" title="${name}"><span class="tile">${icon(glyph)}</span></button>`)}
	<button class="tab" style="--c:var(--graphite)" aria-label="Nueva pestaña"><span class="tile">${icon('plus')}</span></button></div></div>
	<div class="tools">${each([['folder', 'Archivos'], ['git-branch', 'Git'], ['bot', 'Agentes'], ['settings', 'Ajustes']], ([glyph, name]) => `<button class="tool" aria-label="${name}" title="${name}"><span class="g">${icon(glyph)}</span></button>`)}</div></nav></div>`;
const titleBar = () => `<header class="top"><span class="menu"><button class="icon" aria-label="Dejar los nombres a la vista">${icon('menu')}</button></span><div class="crumb"><b style="font-weight:600">Cliente de APIs</b><span class="faint" style="font-weight:400">agenda-api</span></div><span class="grow"></span><div class="find">${icon('search')}Buscar o ejecutar<kbd>Ctrl+Shift+K</kbd></div><span class="grow"></span>
	<button class="icon" data-do="theme" aria-label="Cambiar entre claro y oscuro" title="Cambiar entre claro y oscuro">${icon(root.dataset.theme === 'dark' ? 'sun' : 'moon')}</button><button class="icon" aria-label="Panel izquierdo" aria-pressed="true">${icon('panel-left')}</button><button class="icon" aria-label="Panel inferior">${icon('panel-bottom')}</button><button class="icon" aria-label="Panel derecho">${icon('panel-right')}</button><span style="width:10px"></span><button class="icon" aria-label="Minimizar">${icon('minus')}</button><button class="icon" aria-label="Maximizar">${icon('square')}</button><button class="icon" aria-label="Cerrar">${icon('close')}</button></header>`;
const statusBar = () => `<footer class="status"><span>${icon('git-branch')}fix/cupos</span><span>~/proyectos/agenda-api</span><span class="grow"></span><span>Node 22.11</span><span>${icon('bot')}1 trabajando</span><span class="num">Memoria 312 MB</span><span>${icon('bell')}</span></footer>`;

/* collections and history */
const requestRow = (id, depth, more = '', isOn = id === state.at) => `<button class="row request ${isOn ? 'on' : ''}" data-go="${id}" data-find="${REQUESTS[id].name.toLowerCase()} ${REQUESTS[id].path}" style="--d:${depth}">${method(id)}<span class="cut grow">${REQUESTS[id].name}</span>${more}</button>`;
const folding = (id, glyph, depth, name, more = '') => `<button class="row request" data-fold="${id}" aria-expanded="${state.open.has(id)}" style="--d:${depth}"><svg class="i chev" viewBox="0 0 24 24">${window.ICONS['chevron-down']}</svg>${icon(glyph)}<span class="cut grow">${name}</span>${more}</button>`;
const tree = () => each(TREE, ({ files, folder }) => folding(folder, state.open.has(folder) ? 'folder-open' : 'folder', 0, folder) + (state.open.has(folder) ? each(files, ({ file, ids }) => folding(file, 'file-code', 1, file, ids.length ? `<small class="faint num">${ids.length}</small>` : '') + (state.open.has(file) ? each(ids, (id) => requestRow(id, 2)) : '')) : ''));
const past = () => each(PAST, ([day, all]) => `<div class="day">${day}</div>${each(all, ([id, code, at]) => requestRow(id, 0, `<span class="num" style="color:var(--${{ bad: 'bad', ok: 'ok', warn: 'orange' }[tone(code)]});font-weight:500">${code || 'Cortado'}</span><small class="faint num">${at}</small>`, id === state.at && at === PAST.flatMap(([, list]) => list).find(([one]) => one === id)[2]))}`);
const side = () => `<aside class="side" aria-label="Colecciones"><header><span class="grow">Colecciones</span><button class="icon" aria-label="Importar" title="Importar de Postman, OpenAPI o curl">${icon('download')}</button><button class="icon" aria-label="Nueva solicitud">${icon('plus')}</button></header>
	<label class="look">${icon('search')}<input data-search placeholder="Buscar una solicitud" aria-label="Buscar una solicitud"></label>
	<div class="seg" role="tablist"><button role="tab" class="${state.side === 'tree' ? 'on' : ''}" data-side="tree">Archivos</button><button role="tab" class="${state.side === 'past' ? 'on' : ''}" data-side="past">Historial</button></div>
	<div class="in">${state.side === 'tree' ? tree() : past()}</div></aside>`;

const envPicker = () => {
	const { color } = ENVS[state.env];

	return `<span style="position:relative"><button class="env" style="--c:var(--${color})" data-pop="env" aria-expanded="${state.pop === 'env'}"><span class="dot"></span>${state.env}${icon('chevron-down')}</button>${state.pop === 'env' ? `<div class="pop" style="right:0;top:34px;width:300px">
		${each(Object.entries(ENVS), ([name, env]) => `<button class="row ${name === state.env ? 'on' : ''}" data-env="${name}" style="--c:var(--${env.color})"><span class="dot"></span><span class="grow">${name}</span><small class="faint">${env.host}</small></button>`)}<hr>
		<dl class="vals"><dt>host</dt><dd>${ENVS[state.env].host}</dd><dt>box</dt><dd>B-204</dd><dt>token</dt><dd class="faint">secreto</dd></dl><hr><button class="row">${icon('edit')}Editar entornos</button></div>` : ''}</span>`;
};

/* tables */
const check = (key, isOn) => `<button class="box" role="checkbox" aria-checked="${isOn}" aria-label="Enviar ${key}" data-off="${key}">${icon('check')}</button>`;
const pairs = (rows, auto = []) => `<table class="pairs"><colgroup><col style="width:52px"><col style="width:26%"><col style="width:34%"><col></colgroup><thead><tr><th></th><th>Nombre</th><th>Valor</th><th>Descripción</th></tr></thead><tbody>
	${each(rows, ([isOn, name, value, note]) => {
		const sends = isOn !== state.off.has(name);

		return `<tr class="${sends ? '' : 'off'}"><td class="pick"><span>${icon('grip')}${check(name, sends)}</span></td><td class="name">${name}</td><td class="value">${withVars(value)}</td><td class="faint">${note}</td></tr>`;
	})}${each(auto, ([name, value]) => `<tr class="auto"><td></td><td class="name">${name}</td><td class="value">${value.replace(/\{\{host\}\}/u, ENVS[state.env].host)}</td><td>Se agrega solo</td></tr>`)}</tbody></table>`;

/* a json, by lines that fold */
const jsonLines = (value) => {
	const lines = [];
	const paint = (one) => (one === null ? '<span class="nil">null</span>' : typeof one === 'number' ? `<span class="nb">${one}</span>` : `<span class="str">"${one}"</span>`);
	const walk = (one, key, depth, path, comma) => {
		const pad = '  '.repeat(depth);
		const label = key === null ? '' : `<span class="key">"${key}"</span>: `;

		if (one === null || typeof one !== 'object') return lines.push({ path, isValue: true, text: `${pad}${label}${paint(one)}${comma}` });

		const isList = Array.isArray(one);
		const all = Object.entries(one);
		const [start, end] = isList ? ['[', ']'] : ['{', '}'];

		if (state.folded.has(path)) return lines.push({ path, folds: true, isFolded: true, text: `${pad}${label}${start}<span class="cnt"> ${isList ? `${all.length} elementos` : (one.id ?? `${all.length} campos`)} </span>${end}${comma}` });
		lines.push({ path, folds: true, text: `${pad}${label}${start}` });
		all.forEach(([name, item], at) => walk(item, isList ? null : name, depth + 1, `${path}.${name}`, at < all.length - 1 ? ',' : ''));
		lines.push({ text: `${pad}${end}${comma}` });
	};

	walk(value, null, 0, '$', '');

	return lines;
};
const json = (value) => `<div class="json">${each(jsonLines(value), ({ folds, isFolded, isValue, path, text }, at) => `<div class="l"><span class="no">${at + 1}</span>${folds ? `<button class="t" data-json="${path}" aria-expanded="${!isFolded}" aria-label="Plegar o desplegar">${icon('chevron-down')}</button>` : '<span class="t"></span>'}<span>${text}</span>${isValue ? `<span class="do"><button>${icon('copy')}Valor</button><button>${icon('braces')}Usar como variable</button></span>` : ''}</div>`)}</div>`;
const table = () => `<table class="grid"><thead><tr>${each(['id', 'box', 'desde', 'hasta', 'profesional', 'estado'], (name) => `<th>${name}</th>`)}</tr></thead><tbody>${each(OKBODY.cupos, (one) => `<tr><td>${one.id}</td><td>${one.box}</td><td class="num">${one.desde.replace('T', ' ')}</td><td class="num">${one.hasta.replace('T', ' ')}</td><td>${one.profesional.especialidad}</td><td>${one.estado}</td></tr>`)}</tbody></table>`;
const bodyOf = (id) => (REQUESTS[id].code === 409 ? NOBODY : id === 'entrar' ? { token: '••••••••', vence: '2026-12-25T22:12' } : OKBODY);
const sizeOf = (id) => (id === 'cupos' ? '1,8 KB' : '142 B');
const stages = (id) => {
	const share = REQUESTS[id].ms / 143;
	let from = 0;

	return `<div class="stages">${each(STAGES, ([name, ms, color]) => {
		const row = `<span>${name}</span><span class="rail1"><i style="--c:var(--${color});left:${(from / 143) * 100}%;width:${(ms / 143) * 100}%"></i></span><span class="num faint">${Math.round(ms * share)} ms</span>`;

		from += ms;

		return row;
	})}</div>`;
};
const replyViews = () => `<span class="seg"><button class="${state.reply === 'tree' ? 'on' : ''}" data-reply="tree">Árbol</button><button class="${state.reply === 'table' ? 'on' : ''}" data-reply="table">Tabla</button></span>`;
const replyBody = () => {
	if (state.part === 'headers') return `<div style="padding:4px 6px">${pairs([]).replace(/<tbody>[\s\S]*/u, '')}<tbody>${each([['content-type', 'application/json; charset=utf-8'], ['cache-control', 'no-store'], ['x-request-id', 'req_7f31'], ['date', 'Fri, 25 Dec 2026 21:14:02 GMT']], ([name, value]) => `<tr><td></td><td class="name">${name}</td><td class="value" colspan="2">${value}</td></tr>`)}</tbody></table></div>`;
	if (state.part === 'cookies') return `<div style="padding:4px 6px">${pairs([]).replace(/<tbody>[\s\S]*/u, '')}<tbody><tr><td></td><td class="name">region</td><td class="value">sur</td><td class="faint">Hasta cerrar la sesión</td></tr></tbody></table></div>`;
	if (state.part === 'tests') return `<div style="padding:8px 14px">${tests()}</div>`;

	return state.reply === 'table' && state.at === 'cupos' ? table() : json(bodyOf(state.at));
};
const TESTS = { cupos: [['El estado es 200', 1], ['Tarda menos de 500 ms', 1], ['Hay al menos un cupo libre', 1]], reservar: [['El estado es 201', 0, 'Llegó 409'], ['Tarda menos de 500 ms', 1]] };
const tests = () => each(!REQUESTS[state.at].code ? [['El estado es 200'], ['Tarda menos de 500 ms']] : TESTS[state.at] ?? TESTS.cupos.slice(0, 2), ([name, isOk, why]) => `<div style="display:flex;align-items:center;gap:8px;height:30px;--c:var(--${isOk === undefined ? 'faint' : isOk ? 'ok' : 'bad'})"><span style="color:var(--c);display:flex">${icon(isOk === undefined ? 'minus' : isOk ? 'check' : 'close')}</span>${name}${why ? `<span style="color:var(--c)">${why}</span>` : ''}</div>`);

/* a connection that stays */
const live = () => {
	const { draft, messages, name, open, send } = LIVE[state.at];
	const sent = messages.filter(([kind]) => kind === 'out').length;

	return `<div class="live"><div class="livebar"><span class="state code-ok"><span class="dot pulse" style="--c:var(--ok)"></span>${open}</span><span class="fact kind cut">${name}</span><span class="fact num" title="Recibidos">${icon('in')}${messages.filter(([kind]) => kind === 'in').length}</span><span class="fact num" title="Enviados">${icon('out')}${sent}</span><span class="grow"></span>
		<label class="look" style="margin:0;flex:0 1 190px;min-width:110px">${icon('filter')}<input data-filter placeholder="Filtrar mensajes" aria-label="Filtrar mensajes"></label><button class="icon" aria-label="Pausar la lista" title="Pausar la lista">${icon('pause')}</button><button class="icon" aria-label="Exportar los mensajes" title="Exportar los mensajes">${icon('download')}</button></div>
		<div class="msgs">${each(messages, ([kind, at, text, size], index) => `<button class="mg ${kind} ${index === state.message ? 'on' : ''}" data-message="${index}">${icon({ in: 'in', out: 'out', sys: 'plug' }[kind])}<time>${at}</time><code>${text.replaceAll('<', '&lt;')}</code><small>${size}</small></button>`)}</div>
		<div class="write"><pre>${withVars(draft)}</pre><footer><button class="fact">${icon('star')}Mensajes guardados<span class="faint num">3</span></button><button class="fact">JSON${icon('chevron-down')}</button><span class="grow"></span><button class="btn main">${icon('send')}${send}</button></footer></div></div>`;
};

/** Draws the page again, and answers what is pressed. */
const start = (page) => {
	const draw = () => {
		const kept = [...document.querySelectorAll('[data-keep]')].map((one) => [one.dataset.keep, one.scrollTop]);

		document.querySelector('#app').innerHTML = `<div class="app">${titleBar()}<div class="body">${rail()}<div class="shell">${side()}${page()}</div></div>${statusBar()}</div>`;
		for (const [name, top] of kept) {
			const one = document.querySelector(`[data-keep="${name}"]`);

			if (one) one.scrollTop = top;
		}
		if (kept.length > 0) document.querySelector('.step.now')?.scrollIntoView({ block: 'nearest' });
	};
	const flip = (set, item) => (set.has(item) ? set.delete(item) : set.add(item));

	draw();
	document.addEventListener('click', (event) => {
		const on = (name) => event.target.closest(`[data-${name}]`)?.getAttribute(`data-${name}`);
		const wasOpen = state.pop;

		if (!event.target.closest('.pop')) state.pop = null;
		if (on('close')) {
			state.tabs = state.tabs.filter((id) => id !== on('close'));
			if (state.at === on('close')) state.at = state.tabs[0] ?? 'cupos';
		} else if (on('go')) {
			state.at = on('go');
			state.part = 'body';
			state.message = 3;
			if (!state.tabs.includes(state.at)) state.tabs.push(state.at);
		} else if (on('env')) { state.env = on('env'); state.pop = null; }
		else if (on('pop')) state.pop = wasOpen === on('pop') ? null : on('pop');
		else if (on('fold')) flip(state.open, on('fold'));
		else if (on('json')) flip(state.folded, on('json'));
		else if (on('off')) flip(state.off, on('off'));
		else if (on('side')) state.side = on('side');
		else if (on('section')) state.section = on('section');
		else if (on('reply')) state.reply = on('reply');
		else if (on('part')) state.part = on('part');
		else if (on('message')) state.message = Number(on('message'));
		else if (on('do') === 'theme') root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
		else if (on('do') === 'place') state.response = state.response === 'bottom' ? 'side' : 'bottom';
		else if (on('do') === 'auto') state.auto = !state.auto;
		else if (!wasOpen) return;
		draw();
	});
	const narrow = (text, rows, of) => { for (const row of document.querySelectorAll(rows)) row.hidden = !of(row).includes(text.toLowerCase()); };

	document.addEventListener('input', ({ target }) => {
		if ('search' in target.dataset) narrow(target.value, '.side [data-go]', (row) => row.dataset.find);
		if ('filter' in target.dataset) narrow(target.value, '.mg', (row) => row.textContent.toLowerCase());
	});
};
