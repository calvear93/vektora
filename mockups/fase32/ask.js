// The card as it would work. The page says which proposal it is; the address, the rest:
// ?theme=dark&n=3&many=1&term=1
const q = new URLSearchParams(location.search);
const root = document.documentElement;
root.dataset.theme = q.get('theme') ?? 'dark';
const many = q.get('many') === '1';
const count = Number(q.get('n') ?? 3);
const term = ['1', '2', '3'].includes(q.get('term')) ? q.get('term') : '1';
const i = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
const ALL = [
	['Esperar la nueva revisión (Recomendado)', 'Usted vuelve a correr la revisión automática sobre 2ffc236. Yo no toco el resumen; si aparecen hallazgos, los corrijo.'],
	['Cerrarlo ahora', 'Respondo en el resumen con el detalle de lo corregido y lo dejo resuelto. El control «pr-review» seguirá mostrando FAILED hasta la próxima revisión.'],
	['Vi otros issues', 'Usted ve hallazgos que no están publicados en el PR. Pegue el texto o indique dónde están.'],
	['Dejarlo como está', 'No hago nada con el resumen y sigo con lo demás.'],
];
const QS = [
	{ h: 'Resumen', q: 'En el PR 95771 no hay hallazgos nuevos: los 14 están respondidos y cerrados. Lo único abierto es el comentario resumen de la revisión anterior (iteración 11, hecha antes de las correcciones), y Azure DevOps bloquea el PR mientras siga abierto. ¿Qué hago con él?', o: ALL.slice(0, count) },
	{ h: 'Work item', q: '¿A qué work item asocio el PR?', o: [['La HT existente', 'La que ya tiene la rama.'], ['Una HT nueva', 'La creo bajo la misma Feature.']] },
];
const said = QS.map(() => ({ on: [], own: '', isOwn: false }));
let at = 0;
const answer = (s) => [...s.on, ...(s.isOwn && s.own.trim() ? [s.own.trim()] : [])].join(', ');
const esc = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

// how the card lives with the terminal: ?mix=now | cover | float | full | side
const mix = q.get('mix') ?? 'cover';
const before = `● Los 14 hallazgos ya están respondidos y cerrados.

  Revisé el PR 95771 completo. Queda abierto solo el comentario
  resumen de la iteración 11.

  ⎿  Leí 6 archivos, 2 comandos

✻ Crunched for 6m 12s`;
const same = `
${'─'.repeat(150)}
<b>Ask</b> · Resumen

│ ${QS[0].q}

❯ 1. ${QS[0].o[0][0]}
     ${QS[0].o[0][1]}
  2. ${QS[0].o[1][0]}
     ${QS[0].o[1][1]}
  3. Type something.

Enter to select · ↑/↓ to navigate · Esc to cancel`;
document.body.dataset.mix = mix;
document.body.innerHTML = `<div class="room"><pre class="term"><span>${before}${mix === 'now' ? `\n${same}` : ''}</span></pre></div><section class="ask"><div class="in"></div></section>${mix === 'full' ? `<button class="btn peek">${i('eye')}Ver la terminal</button>` : ''}`;
const peek = document.querySelector('.peek');
if (peek) peek.onclick = () => { const is = document.body.classList.toggle('peeking'); peek.lastChild.textContent = is ? 'Volver a la pregunta' : 'Ver la terminal'; };
document.body.classList.toggle('many', many);
const box = document.querySelector('.in');

const refresh = () => {
	const s = said[at];
	box.querySelectorAll('.opts .opt').forEach((el, k) => {
		const isOn = s.on.includes(QS[at].o[k][0]);
		el.classList.toggle('on', isOn); el.setAttribute('aria-checked', isOn);
	});
	const own = box.querySelector('.own');
	own?.classList.toggle('on', s.isOwn && s.own.trim() !== '');
	own?.classList.toggle('kept', !s.isOwn && s.own !== '');
	box.querySelectorAll('.step').forEach((el, k) => {
		const ok = k < QS.length && answer(said[k]) !== '';
		el.classList.toggle('ok', ok);
		if (k < QS.length) el.innerHTML = i(ok ? 'check' : 'message-circle') + QS[k].h;
	});
	box.querySelector('.main').disabled = at < QS.length ? !answer(s) : !said.every(answer);
};
const go = (to) => { at = Math.max(0, Math.min(to, QS.length)); draw(); };
const pick = (k) => {
	const s = said[at]; const name = QS[at].o[k][0];
	if (many) s.on = s.on.includes(name) ? s.on.filter((x) => x !== name) : [...s.on, name];
	else { s.on = [name]; s.isOwn = false; }
	refresh();
};
const next = () => { if (!box.querySelector('.main').disabled && at < QS.length) go(at + 1); };

function draw() {
	const isEnd = at === QS.length; const one = QS[at];
	const head = `<div class="head"><span class="title">${i('message-circle')}Claude tiene 2 preguntas</span><nav class="steps">${QS.map((x, k) => `<button class="step" ${k === at ? 'aria-current="step"' : ''}></button>`).join('')}<button class="step" ${isEnd ? 'aria-current="step"' : ''}>${i('list-checks')}Repaso</button></nav><button class="icon" title="Plegar" aria-label="Plegar">${i('chevron-down')}</button></div>`;
	const body = isEnd
		? `<h2>Esto vas a responder</h2><div class="recap">${QS.map((x, k) => `<button class="opt"><span class="n">${k + 1}</span><span><small>${x.h}</small><b class="${answer(said[k]) ? '' : 'no'}">${esc(answer(said[k])) || 'Sin responder'}</b></span></button>`).join('')}</div>`
		: `<h2>${one.q}</h2><p class="hint">${many ? 'Elige una o más con su número' : 'Elige una con su número'}, o escribe otra respuesta. Enter para seguir.</p>
		<div class="opts" style="--cols:${one.o.length === 3 ? 3 : 2}">${one.o.map(([b, d], k) => `<button class="opt" role="${many ? 'checkbox' : 'radio'}"><span class="n">${k + 1}</span><span><b>${b}</b><small>${d}</small></span></button>`).join('')}</div>
		<label class="own"><span class="n">${one.o.length + 1}</span><textarea rows="1" aria-label="Otra respuesta" placeholder="Otra respuesta: escríbela aquí…">${esc(said[at].own)}</textarea></label>`;
	box.innerHTML = `${head}${body}<div class="foot">${at ? `<button class="btn back">Anterior</button>` : ''}<button class="btn main">${isEnd ? 'Responder' : 'Siguiente'} <kbd>↵</kbd></button><button class="tb t${term}" title="Responder en la terminal" aria-label="Responder en la terminal"><span class="plate">${i('terminal')}</span><span>Responder en la terminal</span></button></div>`;
	box.querySelectorAll('.step').forEach((el, k) => { el.onclick = () => go(k); });
	box.querySelectorAll('.opts .opt').forEach((el, k) => { el.onclick = () => pick(k); });
	box.querySelectorAll('.recap .opt').forEach((el, k) => { el.onclick = () => go(k); });
	box.querySelector('.main').onclick = next;
	const back = box.querySelector('.back'); if (back) back.onclick = () => go(at - 1);
	const field = box.querySelector('textarea');
	if (field) field.oninput = () => {
		const s = said[at]; s.own = field.value; s.isOwn = field.value.trim() !== '';
		if (!many && s.isOwn) s.on = [];
		refresh();
	};
	refresh();
}
addEventListener('keydown', (e) => {
	if (e.ctrlKey || e.metaKey || e.altKey) return;
	if (e.key === 'Enter' && !e.shiftKey && !(e.target.matches?.('button') && !e.target.matches('.opt'))) { e.preventDefault(); return next(); }
	if (e.target.matches?.('textarea') || at === QS.length || !/^[1-9]$/.test(e.key)) return;
	const k = Number(e.key) - 1;
	if (k < QS[at].o.length) pick(k);
	else if (k === QS[at].o.length) { e.preventDefault(); box.querySelector('textarea').focus(); }
});
draw();
