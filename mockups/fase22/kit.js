/* What the mockups share: made-up data, and the parts of the window drawn from it. */
const icon = (name) =>
	`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${window.ICONS[name] ?? ''}</svg>`;
const html = (strings, ...values) =>
	strings.reduce((all, text, at) => {
		const value = values[at - 1];

		return all + (Array.isArray(value) ? value.join('') : (value ?? '')) + text;
	});

const TABS = [
	{ id: 'a1', group: 'agenda', icon: 'sparkles', name: 'Corregir cupos duplicados', sub: 'Claude, trabajando', beat: 'work', cpu: 14, ram: 412, procs: 6, branch: 'fix/cupos', changes: 5, ctx: 38 },
	{ id: 'a2', group: 'agenda', icon: 'terminal', name: 'api', sub: 'bun run dev', cpu: 3, ram: 188, procs: 3, branch: 'fix/cupos', changes: 5 },
	{ id: 'a3', group: 'agenda', icon: 'file-code', name: 'slots.service.ts', sub: 'src/slots', color: 'orange' },
	{ id: 'p1', group: 'portal', icon: 'sparkles', name: 'Formulario de ingreso', sub: 'Claude, espera tu respuesta', beat: 'wait', cpu: 0, ram: 356, procs: 5, branch: 'feat/ingreso', changes: 12, ctx: 71 },
	{ id: 'p2', group: 'portal', icon: 'globe', name: 'vite', sub: 'localhost:5173', cpu: 1, ram: 240, procs: 2, branch: 'feat/ingreso', changes: 12 },
	{ id: 'l1', icon: 'terminal', name: 'PowerShell', sub: '~/notas', color: 'graphite', cpu: 0, ram: 74, procs: 1 },
	{ id: 'l2', icon: 'database', name: 'consulta.sql', sub: '~/notas', color: 'green' },
];
const GROUPS = { agenda: { name: 'agenda-api', short: 'AG', color: 'blue' }, portal: { name: 'portal-web', short: 'PW', color: 'purple' } };
const TOOLS = [
	{ id: 'files', icon: 'folder', name: 'Archivos' },
	{ id: 'git', icon: 'git-branch', name: 'Git', n: 5 },
	{ id: 'agents', icon: 'bot', name: 'Agentes', n: 1 },
	{ id: 'http', icon: 'send', name: 'Peticiones' },
];
const FILES = [
	['M', 'slots.service.ts', 'src/slots', 24, 9],
	['M', 'slots.repository.ts', 'src/slots', 6, 6],
	['A', 'overlap.ts', 'src/slots', 41, 0],
	['A', 'overlap.spec.ts', 'src/slots', 58, 0],
	['D', 'legacy-check.ts', 'src/util', 0, 37],
];

const state = { tab: 'a1', tool: 'git', shut: new Set(), pinned: false };
const variant = document.body.dataset.variant;

/** A line of the last two minutes, that always looks the same for the same tab. */
const series = (seed, level, spread) => {
	let at = seed.charCodeAt(0) * 7 + seed.charCodeAt(1);

	return Array.from({ length: 40 }, (_, index) => {
		at = (at * 9301 + 49297) % 233280;

		return Math.max(0, level + (at / 233280 - 0.5) * spread + Math.sin(index / 5) * spread * 0.25);
	});
};
const spark = (values, color) => {
	const top = Math.max(...values) * 1.15 || 1;
	const points = values.map((value, index) => `${(index / (values.length - 1)) * 130},${29 - (value / top) * 26}`);

	return `<svg viewBox="0 0 130 30" preserveAspectRatio="none" aria-hidden="true"><path d="M0,30 L${points.join(' L')} L130,30Z" fill="${color}" opacity=".13"/><path d="M${points.join(' L')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
};

const beat = (tab) =>
	tab.beat ? `<span class="beat ${tab.beat}">${tab.beat === 'work' ? '<i></i><i></i><i></i>' : '<i></i>'}</span>` : '';
const tabButton = (tab) => {
	const color = tab.color ?? GROUPS[tab.group]?.color ?? 'graphite';

	return html`<button class="tab ${tab.id === state.tab ? 'on' : ''} ${tab.color ? 'own' : ''}" data-tab="${tab.id}" style="--c:var(--${color})" aria-label="${tab.name}">
		<span class="tile">${icon(tab.icon)}${beat(tab)}</span>
		<span class="lbl"><b class="cut">${tab.name}</b><small class="cut">${tab.sub}</small></span></button>`;
};
const groupsOf = (only) =>
	Object.entries(GROUPS)
		.filter(([id]) => !only || only === id)
		.map(([id, group]) => html`<div class="group ${state.shut.has(id) ? 'shut' : ''}" style="--c:var(--${group.color})">
			<button class="ghead" data-group="${id}" aria-expanded="${!state.shut.has(id)}"><span class="g">${group.short}</span><span class="lbl cut">${group.name}</span>${icon('chevron-down')}</button>
			${TABS.filter((tab) => tab.group === id).map(tabButton)}</div>`)
		.join('');
const toolButton = (tool) => html`<button class="tool" data-tool="${tool.id}" aria-pressed="${tool.id === state.tool}" aria-label="${tool.name}"><span class="g">${icon(tool.icon)}</span>${tool.n ? `<span class="n num">${tool.n}</span>` : ''}<span class="lbl">${tool.name}</span></button>`;

const rail = () => {
	if (variant === 'project')
		return html`<nav class="rail"><div class="scroll"><div class="loose">${Object.entries(GROUPS).map(([id, group]) => {
			const isOn = TABS.find((tab) => tab.id === state.tab)?.group === id;
			const agent = TABS.find((tab) => tab.group === id && tab.beat);

			return html`<button class="tab own ${isOn ? 'on' : ''}" data-tab="${TABS.find((tab) => tab.group === id).id}" style="--c:var(--${group.color})"><span class="tile"><b>${group.short}</b>${beat(agent ?? {})}</span><span class="lbl"><b class="cut">${group.name}</b><small class="cut">${agent?.sub ?? ''}</small></span></button>`;
		})}<button class="tab" style="--c:var(--graphite)"><span class="tile">${icon('plus')}</span><span class="lbl">Agregar un harness</span></button></div></div>
		<div class="tools">${TOOLS.map(toolButton)}</div></nav>`;

	return html`<nav class="rail"><div class="scroll">${groupsOf()}<div class="loose">${TABS.filter((tab) => !tab.group).map(tabButton)}
		<button class="tab" style="--c:var(--graphite)"><span class="tile">${icon('plus')}</span><span class="lbl">Nueva pestaña</span></button></div></div>
		${variant === 'two' ? '' : `<div class="tools">${TOOLS.map(toolButton).join('')}</div>`}</nav>`;
};

const gitView = () => html`<div class="in">
	<div style="display:flex;gap:6px;margin:2px 0 10px"><button class="btn grow">${icon('git-branch')}<span class="grow cut" style="text-align:left">fix/cupos</span>${icon('chevron-down')}</button><button class="btn">${icon('arrow-up')}<span class="num">2</span></button></div>
	<textarea class="msg" placeholder="Qué cambió, y por qué"></textarea>
	<div style="display:flex;gap:6px;margin:6px 0 4px"><button class="btn" aria-label="Escribir el mensaje con Claude">${icon('wand-sparkles')}</button><button class="btn main grow" style="justify-content:center">Confirmar 2 archivos</button></div>
	<div class="sec">Preparados<span class="faint num">2</span></div>${FILES.slice(0, 2).map(fileRow)}
	<div class="sec">Cambios<span class="faint num">3</span></div>${FILES.slice(2).map(fileRow)}
	<div class="sec">Últimos commits</div><button class="row"><span class="cut grow">feat(slots): agrupar por box</span><small class="faint">2 h</small></button><button class="row"><span class="cut grow">test(slots): bordes de media hora</span><small class="faint">ayer</small></button></div>`;
const fileRow = ([kind, name, folder, add, del]) => html`<button class="row">${icon('file-code')}<span class="cut">${name}</span><small class="faint cut">${folder}</small><span class="st stat">${add ? `<span class="a">+${add}</span> ` : ''}${del ? `<span class="d">−${del}</span>` : ''}</span></button>`;
const filesView = () => html`<div class="in">${[['folder-open', 'src', 0], ['folder-open', 'slots', 1], ['file-code', 'overlap.ts', 2, 'A'], ['file-code', 'slots.repository.ts', 2, 'M'], ['file-code', 'slots.service.ts', 2, 'M'], ['folder', 'util', 1], ['folder', 'test', 0], ['file', 'package.json', 0], ['book-open', 'README.md', 0]].map(([glyph, name, depth, kind]) => html`<button class="row" style="padding-left:${8 + depth * 16}px">${icon(glyph)}<span class="cut">${name}</span>${kind ? `<span class="st ${kind}">${kind}</span>` : ''}</button>`)}</div>`;
const agentsView = () => html`<div class="in"><div class="sec">Te esperan</div><button class="row" style="height:44px"><span class="beat wait" style="position:static;background:none"><i></i></span><span class="grow"><b style="font-weight:500">Formulario de ingreso</b><br><small class="faint">¿Aplico la migración?</small></span></button><div class="sec">Trabajando</div><button class="row" style="height:44px"><span class="beat work" style="position:static;background:none"><i></i><i></i><i></i></span><span class="grow"><b style="font-weight:500">Corregir cupos duplicados</b><br><small class="faint">Editando overlap.ts, 5 archivos</small></span></button></div>`;
const VIEWS = { agents: agentsView, files: filesView, git: gitView, http: filesView };

const side = () => {
	if (!state.tool) return '';
	const tool = TOOLS.find((one) => one.id === state.tool);
	const project = GROUPS[TABS.find((tab) => tab.id === state.tab)?.group];

	if (variant === 'project')
		return html`<aside class="side"><header>${project?.name ?? 'Sin proyecto'}<span class="grow"></span><button class="icon">${icon('plus')}</button><button class="icon">${icon('more')}</button></header>
			<div class="in"><div class="sec" style="margin:0">${icon('git-branch')} fix/cupos</div>${TABS.filter((tab) => GROUPS[tab.group] === project).map((tab) => html`<button class="row ${tab.id === state.tab ? 'on' : ''}" data-tab="${tab.id}">${icon(tab.icon)}<span class="cut grow">${tab.name}</span>${tab.beat ? `<span class="beat ${tab.beat}" style="position:static;background:none">${tab.beat === 'work' ? '<i></i><i></i><i></i>' : '<i></i>'}</span>` : ''}</button>`)}</div>
			<header style="border-top:1px solid var(--edge)">${tool.name}</header>${VIEWS[state.tool]()}</aside>`;

	return html`<aside class="side"><header>${variant === 'two' ? TOOLS.map((one) => `<button class="icon" data-tool="${one.id}" aria-pressed="${one.id === state.tool}" aria-label="${one.name}">${icon(one.icon)}</button>`).join('') + '<span class="grow"></span>' : `<span class="grow">${tool.name}</span>`}<button class="icon">${icon('refresh')}</button><button class="icon" data-tool="${state.tool}" aria-label="Ocultar">${icon('panel-left')}</button></header>${variant === 'two' ? `<div class="sec" style="margin:0;padding-left:14px;color:var(--ink);font-size:13px">${tool.name}</div>` : ''}${VIEWS[state.tool]()}</aside>`;
};

const main = () => {
	const tab = TABS.find((one) => one.id === state.tab);

	return html`<div class="main"><section class="pane"><header><span class="cut">${tab.name}</span><small class="faint cut" style="margin-left:6px">${tab.sub}</small><span class="grow"></span><button class="icon">${icon('columns')}</button><button class="icon">${icon('more')}</button></header>
	<pre class="term"><span class="m">&gt;</span> Los cupos se duplican cuando dos boxes comparten horario

<span class="o">●</span> Encontré la causa: la consulta agrupa por hora, no por hora y box.
  El segundo box pisa al primero y el cupo queda dos veces.

<span class="g">●</span> <b>Editar</b> src/slots/overlap.ts
  <span class="g">+ export const overlaps = (a: Slot, b: Slot) =&gt;</span>
  <span class="g">+   a.box === b.box &amp;&amp; a.from &lt; b.to &amp;&amp; b.from &lt; a.to;</span>

<span class="g">●</span> <b>Probar</b> bun test slots
  <span class="g">18 pasan</span>, 0 fallan <span class="m">(1,2 s)</span>

<span class="o">✳</span> Revisando los bordes de media hora…</pre>
	<div class="agent"><span class="beat work" style="position:static;background:none"><i></i><i></i><i></i></span>Trabajando<span class="grow"></span><span>Opus</span><span>Esfuerzo alto</span><span class="num">Contexto 38 %</span><button class="btn">${icon('eye')}Revisar 5 cambios</button></div></section></div>`;
};

const card = document.createElement('div');
card.className = 'card';
const showCard = (tab, box) => {
	const hasProcess = tab.ram !== undefined;

	card.innerHTML = html`<h3>${tab.name}</h3><span class="faint">${tab.sub}</span>
		${tab.branch ? `<dl><dt>Rama</dt><dd>${tab.branch}, ${tab.changes} cambios</dd>${tab.ctx ? `<dt>Contexto</dt><dd class="num">${tab.ctx} % usado</dd>` : ''}<dt>Procesos</dt><dd class="num">${tab.procs}</dd></dl>` : '<div style="height:10px"></div>'}
		${hasProcess ? `<div class="meters"><div class="meter"><span>CPU</span><b class="num">${tab.cpu} %</b>${spark(series(tab.id, tab.cpu + 2, tab.cpu + 4), 'var(--chart-cpu)')}</div><div class="meter"><span>Memoria</span><b class="num">${tab.ram} MB</b>${spark(series(tab.id + 'r', tab.ram, tab.ram * 0.1), 'var(--chart-ram)')}</div></div>` : ''}`;
	const top = Math.min(box.top - 6, innerHeight - card.offsetHeight - 12);

	card.style.left = `${box.right + 12}px`;
	card.style.top = `${top}px`;
	card.classList.add('show');
};

const chrome = () => {
	const project = GROUPS[TABS.find((tab) => tab.id === state.tab)?.group];

	return html`<div class="top"><button class="icon" data-pin aria-pressed="${state.pinned}" aria-label="Fijar la barra abierta">${icon('panel-left')}</button><div class="crumb">${project?.name ?? 'notas'}<span class="branch">${icon('git-branch')}fix/cupos</span></div><span class="grow"></span><div class="find">${icon('search')}Buscar o ejecutar<kbd>Ctrl+Shift+K</kbd></div><span class="grow"></span><button class="icon" data-density aria-label="Densidad">${icon('list')}</button><button class="icon" data-theme-toggle aria-label="Tema">${icon('moon')}</button><button class="icon" aria-label="Ajustes">${icon('settings')}</button><span style="width:8px"></span>${icon('minus')}<span style="width:10px"></span>${icon('square')}<span style="width:10px"></span>${icon('close')}</div>`;
};
const status = () => html`<div class="status"><span>${icon('git-branch')}fix/cupos</span><span>${icon('arrow-up')}2</span><span class="grow"></span><span>${icon('gauge')}Uso 42 %</span><span class="num">${icon('cpu')}18 %</span><span class="num">Memoria 1,3 GB</span><span>${icon('bell')}</span></div>`;

const draw = () => {
	const isOpen = document.querySelector('.railbox')?.hasAttribute('data-open');

	document.querySelector('#app').innerHTML = html`<div class="app ${variant === 'islands' ? 'islands' : ''} ${state.pinned ? 'pinned' : ''}">${chrome()}<div class="body"><div class="railbox" ${isOpen ? 'data-open' : ''}>${rail()}</div><div class="shell">${side()}${main()}</div></div>${status()}</div>`;
};
let opening;
let telling;

if (variant) {
	draw();
	document.body.append(card);
	document.addEventListener('click', (event) => {
		const on = (name) => event.target.closest(`[data-${name}]`)?.getAttribute(`data-${name}`);
		const root = document.documentElement;

		if (on('tab')) state.tab = on('tab');
		else if (on('group')) state.shut.has(on('group')) ? state.shut.delete(on('group')) : state.shut.add(on('group'));
		else if (on('tool')) state.tool = state.tool === on('tool') ? null : on('tool');
		else if (on('pin') !== undefined) state.pinned = !state.pinned;
		else if (on('theme-toggle') !== undefined) root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
		else if (on('density') !== undefined) root.dataset.density = root.dataset.density ? '' : 'compact';
		else return;
		card.classList.remove('show');
		draw();
	});
	document.addEventListener('mouseover', (event) => {
		const box = event.target.closest('.railbox');
		const tab = event.target.closest('.rail [data-tab]');

		clearTimeout(opening);
		clearTimeout(telling);
		opening = setTimeout(() => {
			document.querySelector('.railbox').toggleAttribute('data-open', Boolean(box));
		}, box ? 260 : 200);
		if (!tab) card.classList.remove('show');
		else telling = setTimeout(() => {
			const box = document.querySelector('.rail').getBoundingClientRect();
			const at = document.querySelector(`.rail [data-tab="${tab.dataset.tab}"]`)?.getBoundingClientRect();

			if (at) showCard(TABS.find((one) => one.id === tab.dataset.tab), { right: box.right, top: at.top });
		}, 700);
	});
}
const wanted = new URLSearchParams(location.search);
if (wanted.get('theme')) document.documentElement.dataset.theme = wanted.get('theme');
if (wanted.get('density')) document.documentElement.dataset.density = wanted.get('density');
