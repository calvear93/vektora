import { type UiTexts } from '#libs/ui-core';
import { type AppTexts } from '../../i18n/en.ts';
import { KEY_GROUPS, type KeyGroup } from './keys.model.ts';
import { type SectionId } from './sections.model.ts';

/** An option of the settings, as a search finds it. */
export interface SettingEntry {
	/** Its name, as its row says it: what the settings go to. */
	label: string;
	/** The category it is in. */
	section: SectionId;
	/** The part of its category it is in, when it has parts. */
	tab?: string;
	/**
	 * Where the settings keep it (`window.tabs`), or one of the theme of the kit
	 * (`@accent`): with it, whether it is as it came is known, and it can be put back.
	 */
	keys?: string[];
	/**
	 * Where the settings keep it, for what a person makes (a console, an environment): a
	 * change of it is told by its name, and it has no value to go back to.
	 */
	places?: string[];
	/** Other words for it, in every language of the app. */
	keywords?: string[];
}

/**
 * Every option of the settings, by category. The rows are drawn only while the
 * settings are open, so a search reads this list; a test compares it with the rows.
 *
 * @param texts - the texts of the app
 * @param kit - the texts of the settings of the kit
 *
 * @returns the options
 */
export const settingEntries = (
	texts: AppTexts,
	kit: UiTexts['settings'],
): SettingEntry[] => {
	const {
		about,
		access,
		browser,
		accounts,
		agentBar: bar,
		agentSettings: agents,
		claude,
		claudeOptions,
		data: { exports: { settings: exporting }, jdbc, settings: data },
		explorer,
		editorSettings: editor,
		fileSettings: files,
		fonts,
		httpSettings: http,
		integration,
		interface: look,
		keyboard,
		notices,
		ownTools,
		layout: bars,
		profiles,
		secrets,
		spelling,
		suggest,
		settings: terminal,
		completion,
		vault,
		vscodeImport,
		tasks,
		themes,
		explorerLook,
	} = texts;
	const of = (
		section: SectionId,
		tab: string | undefined,
		options: ReadonlyArray<
			readonly [label: string, keywords?: string, keys?: string]
		>,
	): SettingEntry[] =>
		options.map(([label, keywords, keys]) => ({
			keys: keys?.split(' '),
			keywords: keywords?.split(' '),
			label,
			section,
			tab,
		}));

	/** What the person makes, by the name it goes by in its category. */
	const made: Readonly<Record<string, string[]>> = {
		[`agents:${agents.providers}`]: ['providers'],
		[`agents:${agents.roots}`]: ['harnessRoots', 'pinnedHarnesses'],
		[`appearance:${kit.language}`]: ['ui.locale'],
		[`claude:${claude.ownServers}`]: ['agents.servers'],
		[`claude:${claude.rules}`]: ['agents.access'],
		[`files:${texts.toolPlaces.title}`]: ['window.toolOrders'],
		[`git:${look.trusted}`]: ['git.trustedRepositories'],
		[`network:${access.proxy}`]: ['http.network'],
		[`panels:${bars.group}`]: ['window.layout'],
		[`shells:${profiles.title}`]: ['shellOrder', 'shells'],
		[`spelling:${spelling.spanish}`]: ['spelling.languages'],
		[`tabs:${look.folderLooks}`]: ['agents.starts', 'folderLooks'],
		[`tasks:${tasks.title}`]: ['tasks'],
		[`variables:${http.title}`]: [
			'http.activeEnvironment',
			'http.environments',
			'http.variables',
		],
	};
	const entries = [
		...of('appearance', 'theme', [
			[kit.theme, 'dark light oscuro claro theme tema', '@theme'],
			[
				themes.title,
				'theme tema color import importar vscode dracula darcula nord',
				'window.themeLight window.themeDark',
			],
			[kit.pureBlack, 'oled dark oscuro', '@pureBlack'],
			[kit.accent, 'color', '@accent'],
		]),
		...of('appearance', 'text', [
			[kit.textSize, 'zoom letra', '@textSize'],
			[kit.language, 'idioma language english español'],
			[
				fonts.interfaceFont,
				'typography tipografía font',
				'window.fontFamily',
			],
			[fonts.contentZoom, 'zoom', 'window.contentZoom'],
			[fonts.zoom, 'zoom scale escala', 'window.zoom'],
		]),
		...of('appearance', 'window', [
			[
				look.controls,
				'minimize maximize close botones',
				'window.controls',
			],
			[
				look.backdrop,
				'mica acrylic glass vidrio transparency',
				'window.backdrop',
			],
			[
				look.style,
				'flat plano relieve gradient degradado shadow sombra button boton',
				'window.style',
			],
			[
				look.backdropContent,
				'mica acrylic transparency',
				'window.backdropContent',
			],
			[
				look.backdropTransparency,
				'opacity opacidad',
				'window.backdropTransparency',
			],
			[
				look.menuTransparency,
				'opacity opacidad context menu contextual tooltip dialog dialogo tarjeta card',
				'window.menuTransparency',
			],
			[
				look.menuIcons,
				'color colour iconos context menu contextual',
				'window.menuIcons',
			],
			[
				look.contentPadding,
				'padding margin margen borde space',
				'window.contentPadding',
			],
			[
				look.surface,
				'islands islas frame marco borders bordes',
				'window.surface',
			],
			[
				look.scrollbars,
				'scroll bars barras desplazamiento hide ocultar',
				'window.scrollbars',
			],
			[
				look.smoothScroll,
				'wheel rueda fluido suave animation',
				'window.smoothScroll',
			],
		]),
		...of('accessibility', undefined, [
			[kit.contrast, 'contrast', '@contrast'],
			[kit.underlineLinks, 'links', '@underlineLinks'],
			[
				kit.reduceTransparency,
				'glass vidrio blur',
				'@reducedTransparency',
			],
			[kit.animations, 'motion movimiento', '@motion'],
			[kit.density, 'compact compacto', '@density'],
		]),
		...(Object.keys(KEY_GROUPS) as KeyGroup[]).flatMap((group) =>
			of(
				'keyboard',
				group,
				KEY_GROUPS[group].map(
					(action) =>
						[
							keyboard.actions[action],
							'shortcut key atajo tecla',
							`keybindings.${action}`,
						] as const,
				),
			),
		),
		...of('keyboard', 'find', [
			[
				keyboard.recentKey,
				'ctrl r recent recientes history historial shell terminal',
				'terminal.recentKey',
			],
			[keyboard.reset, 'shortcuts atajos'],
		]),
		...of('notifications', undefined, [
			[notices.quiet, 'silence silencio mute quiet'],
			...(
				[
					'flash',
					'notify',
					'sound',
					'subagentSound',
					'terminals',
				] as const
			).map(
				(way) =>
					[
						look.alerts[way],
						'notification notificación alert aviso',
						`agents.alerts.${way}`,
					] as const,
			),
			[
				look.subagents,
				'subagent subagente worker notification notificación aviso',
				'agents.alerts.subagents',
			],
			[
				terminal.longCommand,
				'notify aviso seconds segundos',
				'terminal.longCommandSeconds',
			],
			[
				look.tabNudge,
				'tab pestaña alerta shake tambaleo animation',
				'window.tabNudge',
			],
		]),
		...of('startup', undefined, [
			[look.restore, 'session sesión', 'window.restoreTabs'],
			[look.confirmClose, 'close cerrar', 'window.confirmClose'],
			[tasks.tray, 'background bandeja', 'schedule.keepInTray'],
			[tasks.autostart, 'boot startup inicio', 'schedule.autostart'],
			[look.saver, 'ram memory memoria gpu', 'window.sharedGpuProcess'],
		]),
		...of('vault', undefined, [
			[
				vault.folder,
				'vault obsidian carpeta folder config configuración sync',
			],
			[vault.git.repository, 'git commit push pull fetch repositorio'],
			[vault.secrets.seal, 'secret passphrase cifrar encrypt export'],
			[vault.secrets.open, 'secret passphrase import descifrar'],
			[terminal.configFile, 'json config'],
		]),
		...of('about', undefined, [
			[
				about.details,
				'about acerca versión version build commit problema bug',
			],
			[about.license, 'license licencia mit'],
			[about.folder, 'config configuración carpeta folder'],
		]),
		...of('tabs', 'layout', [
			[
				look.tabs,
				'side top layout rail icons iconos barra',
				'window.tabs',
			],
			[look.railHover, 'expand expandir hover', 'window.railHover'],
			[
				look.railViews,
				'rail views hide fold collapse vistas ocultar plegar',
				'window.rail.autoHide window.rail.collapsed',
			],
			[look.folderLooks, 'path ruta color icon icono name nombre'],
			[
				look.keepTabLook,
				'tab pestaña color icon icono name nombre avatar save guardar auto',
				'window.keepTabLook',
			],
		]),
		...of('tabs', 'icons', [
			[
				look.terminalTabIcon,
				'tab pestaña shell',
				'window.terminalTabIcon',
			],
			[look.agentTabIcon, 'tab pestaña claude', 'window.agentTabIcon'],
			[
				look.claudeTabIcon,
				'tab pestaña avatar imagen agente icono icon',
				'window.claudeTabIcon',
			],
		]),
		...of('tabs', 'switcher', [
			[
				look.switcherLook.style,
				'ctrl tab switcher selector pestañas',
				'window.switcher.style',
			],
			[
				look.switcherLook.icon,
				'ctrl tab switcher selector size',
				'window.switcher.icon',
			],
			[
				look.switcherLook.doing,
				'ctrl tab switcher selector',
				'window.switcher.doing',
			],
			[
				look.switcherLook.folder,
				'ctrl tab switcher selector',
				'window.switcher.folder',
			],
		]),
		...of('panels', 'bars', [
			[bars.views.files, 'panel layout'],
			[bars.views.agents, 'panel layout'],
			[bars.views.git, 'panel layout'],
			[bars.group, 'layout panel'],
			[bars.reset, 'panel'],
		]),
		...of('panels', 'status', [
			[
				look.statusLook.memory,
				'status bar barra estado ram memory memoria',
				'window.statusBar.memory',
			],
			[
				look.statusLook.zoom,
				'status bar barra estado',
				'window.statusBar.zoom',
			],
			[
				look.statusLook.claude,
				'status bar barra estado link enlace',
				'window.statusBar.claude',
			],
			[
				look.statusLook.folder,
				'status bar barra estado path ruta',
				'window.statusBar.folder',
			],
		]),
		...of('links', undefined, [
			[
				browser.openIn,
				'links enlaces browser navegador web url',
				'window.openLinks',
			],
			[browser.clear, 'cookies browser navegador history historial'],
		]),
		...of('explorer', undefined, [
			[
				explorer.classic,
				'explorer explorador windows context menu menú folder carpeta',
			],
			[
				explorer.modern,
				'explorer explorador windows 11 context menu menú',
			],
		]),
		...of('terminal', 'behavior', [
			[
				terminal.scrollback,
				'history historial lines líneas',
				'terminal.scrollback',
			],
			[
				terminal.scrollSpeed,
				'wheel mouse rueda ratón scroll',
				'terminal.scrollSpeed',
			],
			[terminal.renderer, 'webgl gpu', 'terminal.renderer'],
			[
				terminal.readableColors,
				'contrast contraste color',
				'terminal.readableColors',
			],
		]),
		...of('completion', 'look', [
			[
				suggest.style,
				'autocomplete autocompletar autocompletado jetbrains intellisense list lista estilo compact tarjeta',
				'suggest.style',
			],
			[suggest.color, 'autocomplete autocompletar icon iconos', 'suggest.color'],
			[suggest.origin, 'autocomplete autocompletar origen', 'suggest.origin'],
			[
				suggest.panel,
				'autocomplete autocompletar documentation documentación detail detalle',
				'suggest.panel',
			],
		]),
		...of('completion', 'editor', [
			[
				suggest.editor,
				'autocomplete autocompletar intellisense sql query consulta code código',
				'suggest.editor',
			],
			[suggest.words, 'autocomplete autocompletar buffer', 'suggest.words'],
			[
				suggest.snippets,
				'autocomplete autocompletar snippet template plantilla',
				'suggest.snippets',
			],
		]),
		...of('completion', 'mentions', [
			[
				suggest.mentions,
				'at arroba mention mencionar nombrar files archivos plan pregunta question claude',
				'suggest.mentions',
			],
			[suggest.mentionOpen, 'at arroba tabs pestañas terminal', 'suggest.mentionOpen'],
			[suggest.mentionGit, 'at arroba branch rama commit', 'suggest.mentionGit'],
			[suggest.mentionTables, 'at arroba database datos sql', 'suggest.mentionTables'],
		]),
		...of('completion', 'terminal', [
			[
				completion.enabled,
				'autocomplete autocompletar autocompletado suggest sugerir sugerencias tab intellisense completion',
				'terminal.completion.enabled',
			],
			[
				completion.list,
				'menu menú autocomplete autocompletar',
				'terminal.completion.list',
			],
			[
				completion.ghost,
				'inline ghost prediction gris predicción autocomplete autocompletar',
				'terminal.completion.ghost',
			],
			[
				completion.when,
				'autocomplete autocompletar typing escribir',
				'terminal.completion.whileTyping',
			],
			[
				completion.openKey,
				'shortcut atajo ctrl space espacio autocomplete autocompletar',
				'keybindings.complete',
			],
			[
				completion.acceptKey,
				'tab right derecha flecha arrow autocomplete autocompletar',
				'terminal.completion.acceptTab terminal.completion.acceptRight',
			],
			[
				completion.paths,
				'folder carpeta ruta path warp tab autocomplete autocompletar',
				'terminal.completion.paths',
			],
			[
				completion.remember,
				'history historial commands comandos',
				'terminal.completion.remember',
			],
			[completion.forget, 'delete borrar clear history historial'],
			[
				completion.turnOnInstalled,
				'modules módulos git npm pnpm python docker azure',
				'terminal.completion.modules',
			],
			...Object.entries(completion.moduleNames).map(
				([id, name]) =>
					[
						name,
						`autocomplete autocompletar ${completion.moduleHints[id as 'git']}`,
					] as const,
			),
			[completion.ownFolder, 'json scripts propios own'],
		]),
		...of('terminal', 'output', [
			[
				terminal.linkPaths,
				'links enlaces files archivos paths rutas ctrl click line línea open abrir',
				'terminal.linkPaths',
			],
			[
				terminal.linkOnClick,
				'links enlaces ctrl click clic url direcciones rutas paths',
				'terminal.linkOnClick',
			],
			[
				terminal.commandTools,
				'output salida copy copiar repeat repetir rerun table tabla json csv grid',
				'terminal.commandTools',
			],
		]),
		...of('terminal', 'clipboard', [
			[
				terminal.copyOnSelect,
				'clipboard portapapeles copy copiar',
				'terminal.copyOnSelect',
			],
			[
				terminal.pasteImages,
				'clipboard portapapeles',
				'terminal.pasteImages',
			],
			[
				terminal.programCopies,
				'clipboard portapapeles copy copiar osc 52 security seguridad',
				'terminal.programCopies',
			],
			[
				terminal.pasted,
				'cache caché clipboard portapapeles delete borrar',
			],
			[
				terminal.claudeField,
				'claude cut cortar select seleccionar drag arrastrar undo deshacer',
				'terminal.claudeField',
			],
			[
				terminal.claudeOffers,
				'claude @ / files archivos commands comandos autocomplete autocompletar menu menú',
				'terminal.claudeOffers',
			],
		]),
		...of('terminalFont', 'font', [
			[
				fonts.font,
				'typography tipografía letra font terminal',
				'terminal.fontFamily',
			],
			[fonts.fontList, 'fallback typography tipografía'],
			[fonts.useVscode, 'vscode font'],
			[fonts.fontSize, 'size tamaño letra', 'terminal.fontSize'],
			[fonts.fontWeight, 'bold grosor negrita', 'terminal.fontWeight'],
			[fonts.fontWeightBold, 'bold negrita', 'terminal.fontWeightBold'],
			[fonts.ligatures, 'ligatures', 'terminal.fontLigatures'],
			[fonts.lineHeight, 'spacing interlineado', 'terminal.lineHeight'],
			[fonts.letterSpacing, 'spacing', 'terminal.letterSpacing'],
		]),
		...of('terminalFont', 'cursor', [
			[terminal.cursorStyle, 'cursor', 'terminal.cursorStyle'],
			[terminal.cursorBlink, 'cursor', 'terminal.cursorBlink'],
		]),
		...of('shells', undefined, [
			[
				terminal.defaultShell,
				'shell default powershell bash',
				'terminal.defaultShell',
			],
			[terminal.shellIntegration, 'prompt', 'terminal.shellIntegration'],
			[profiles.title, 'shell powershell bash wsl cmd terminal'],
		]),
		...of('editor', 'type', [
			[
				editor.font,
				'typography tipografía letra font code código',
				'editor.fontFamily',
			],
			[
				editor.fontSize,
				'size tamaño letra code código',
				'editor.fontSize',
			],
			[
				editor.lineHeight,
				'line height interlineado spacing',
				'editor.lineHeight',
			],
			[
				editor.letterSpacing,
				'letter spacing espaciado',
				'editor.letterSpacing',
			],
			[editor.fontWeight, 'bold grosor negrita', 'editor.fontWeight'],
			[editor.ligatures, 'ligatures', 'editor.fontLigatures'],
			[editor.reset, 'default defecto fábrica'],
			[vscodeImport.open, 'vscode visual studio code importar import'],
		]),
		...of('editor', 'view', [
			[editor.cursorStyle, 'cursor caret', 'editor.cursorStyle'],
			[editor.cursorWidth, 'cursor caret', 'editor.cursorWidth'],
			[editor.cursorBlink, 'cursor caret', 'editor.cursorBlink'],
			[
				editor.activeLine,
				'current line línea actual highlight',
				'editor.activeLine',
			],
			[editor.wrap, 'editor lines líneas word', 'editor.wrap'],
			[
				editor.wrapIndent,
				'editor indent sangría wrap',
				'editor.wrapIndent',
			],
			[editor.lineNumbers, 'editor gutter', 'editor.lineNumbers'],
			[editor.tabSize, 'editor indent sangría spaces', 'editor.tabSize'],
			[
				editor.rainbowBrackets,
				'editor rainbow arcoíris parentheses paréntesis braces llaves corchetes colours colores syntax',
				'editor.rainbowBrackets',
			],
			[
				editor.rainbowColumns,
				'csv tsv table tabla rainbow arcoíris colours colores',
				'editor.rainbowColumns',
			],
			[
				editor.indentGuides,
				'editor indent sangría indentation indentación lines líneas guías',
				'editor.indentGuides',
			],
			[editor.paddingTop, 'padding margen', 'editor.paddingTop'],
		]),
		...of('editor', 'aids', [
			[
				editor.colorSwatches,
				'color highlight colour hex rgb css muestra',
				'editor.colorSwatches',
			],
			[
				editor.anchors,
				'todo fixme comment anchors comentarios highlight',
				'editor.anchors',
			],
			[
				editor.anchorWords,
				'todo fixme note hack anchor',
				'editor.anchorWords',
			],
			[editor.inlineChanges, 'git diff cambios', 'editor.inlineChanges'],
			[
				editor.foldRemoved,
				'git diff cambios borrado eliminado colapsar plegar fold deleted',
				'editor.foldRemoved',
			],
			[
				editor.authorInLine,
				'git blame gitlens autor',
				'editor.authorInLine',
			],
			[
				editor.authorColumn,
				'git blame annotate autor',
				'editor.authorColumn',
			],
		]),
		...of('editor', 'saving', [
			[
				editor.trimTrailingWhitespace,
				'save guardar spaces format',
				'editor.trimTrailingWhitespace',
			],
			[
				editor.trimFinalNewlines,
				'save guardar format',
				'editor.trimFinalNewlines',
			],
			[
				editor.insertFinalNewline,
				'save guardar newline format',
				'editor.insertFinalNewline',
			],
		]),
		...of('files', undefined, [
			[
				files.nesting,
				'files tree árbol nest nesting anidar anidado vscode explorer spec',
				'editor.nesting',
			],
			[
				explorerLook.style,
				'files explorer look preset vscode explorador estilo aspecto',
				'window.explorer',
			],
			[
				explorerLook.icons,
				'files folders tree pack material catppuccin vscode symbols archivos carpetas árbol iconos paquete',
				'window.explorer.icons',
			],
			[
				explorerLook.folders,
				'folder color outline carpeta contorno iconos',
				'window.explorer.folders',
			],
			[
				explorerLook.arrows,
				'chevron triangle twistie flechas triángulo expand',
				'window.explorer.arrows',
			],
			[
				explorerLook.status,
				'git badge letter modified insignia letra modificado estado',
				'window.explorer.status',
			],
			[
				explorerLook.tint,
				'git color name nombre estado',
				'window.explorer.tint',
			],
			[
				explorerLook.guides,
				'indent lines tree branches sangría líneas ramas',
				'window.explorer.guides',
			],
			[
				explorerLook.rows,
				'files explorer compact normal height size explorador compacto filas altura tamaño',
				'window.explorer.rows',
			],
			[
				explorerLook.selection,
				'selected row round card fila elegida redondeada borde',
				'window.explorer.selection',
			],
			[
				files.tools,
				'files explorer buttons hover always explorador botones ocultos visibles',
				'window.filesTools',
			],
			[
				texts.toolPlaces.title,
				'files explorer toolbar menu dots drag explorador botones menú tres puntos arrastrar',
			],
		]),
		...of('history', undefined, [
			[
				files.history,
				'versions versiones undo recover recuperar',
				'history.enabled',
			],
			[files.versions, 'history historial', 'history.versions'],
			[files.days, 'history historial', 'history.days'],
			[
				files.timeline,
				'timeline línea tiempo history historial compact',
				'history.timeline',
			],
			[files.historyClear, 'history historial delete borrar'],
		]),
		...of('spelling', undefined, [
			[
				spelling.enabled,
				'spell checker corrector ortografía ortográfico typo',
				'spelling.enabled',
			],
			[spelling.prose, 'spelling ortografía md txt', 'spelling.prose'],
			[spelling.commit, 'spelling ortografía git', 'spelling.commit'],
			[
				spelling.code,
				'spelling ortografía comments comentarios',
				'spelling.code',
			],
			[spelling.agents, 'spelling ortografía claude', 'spelling.agents'],
			[spelling.spanish, 'spelling ortografía language idioma'],
			[spelling.english, 'spelling ortografía language idioma'],
			[spelling.words, 'spelling ortografía dictionary diccionario'],
		]),
		...of('git', 'commits', [
			[look.commitStyle, 'git gitmoji conventional', 'git.commitStyle'],
			[look.commitPrompt, 'git message mensaje', 'git.commitPrompt'],
		]),
		...of('git', 'branches', [
			[
				look.sensitiveBranches,
				'main master develop release protected protegida prohibida warning alerta',
				'git.sensitiveBranches',
			],
			[
				look.gitLook,
				'branch rama sync sincronizar status bar barra estado compact compacta',
				'git.look',
			],
		]),
		...of('git', 'conflicts', [
			[
				look.mergeProposals,
				'git merge conflict conflicto claude ia ai',
				'git.mergeProposals',
			],
		]),
		...of('git', 'trust', [[look.trusted, 'git security seguridad']]),
		...of('agents', 'folders', [
			[
				agents.pinned,
				'harness order ordenar orden pin fijar drag arrastrar',
				'pinnedHarnesses',
			],
			[agents.roots, 'harness folder carpeta'],
			[agents.scaffold, 'harness template plantilla', 'scaffoldPath'],
		]),
		...of('agents', 'tools', [[agents.providers, 'claude tool']]),
		...of('agentWork', undefined, [
			[
				agents.openWith,
				'claude terminal shell start iniciar',
				'agents.openWith',
			],
			[
				bar.startModel,
				'model modelo opus sonnet haiku default',
				'agents.startWith',
			],
			[
				bar.startEffort,
				'effort esfuerzo reasoning thinking default',
				'agents.startWith',
			],
			[
				agents.typeThrough,
				'keyboard focus foco teclado',
				'agents.typeThrough',
			],
			[
				agents.shellAfterExit,
				'close exit cerrar salir tab pestaña shell terminal powershell',
				'agents.shellAfterExit',
			],
			[
				agents.usageMinutes,
				'limits límites usage uso quota',
				'agents.usageMinutes',
			],
			[look.avatar, 'avatar', 'agents.avatarInTerminal'],
			[
				look.avatarInClaude,
				'avatar terminal bot',
				'agents.avatarInClaude',
			],
			[
				agents.avatarMotion,
				'avatar animation animación motion movimiento fps cuadros 60 rendimiento performance',
				'agents.avatarMotion',
			],
		]),
		...of('agentMessages', undefined, [
			[
				agents.cardsPadding,
				'plan question pregunta card tarjeta width ancho padding margin margen',
				'agents.cardsPadding',
			],
			[
				agents.cardsMargin,
				'card tarjeta width ancho margin margen',
				'agents.cardsMargin',
			],
			[
				agents.surveys,
				'survey encuesta feedback privacy privacidad share compartir',
				'agents.surveys',
			],
			[
				agents.pinPrompt,
				'sticky message mensaje prompt',
				'agents.pinPrompt',
			],
			[
				agents.keepPrompts,
				'history historial messages prompts',
				'agents.keepPrompts',
			],
			[agents.seePrompts, 'history historial messages prompts'],
		]),
		...of('claude', 'options', [
			...Object.values(claudeOptions.names).map(
				(name) => [name, 'claude settings.json'] as const,
			),
			[claudeOptions.file, 'settings.json json'],
		]),
		...of('claude', 'accounts', [
			[
				accounts.another,
				// with no key: a section that is put back as it was keeps the accounts
				'account cuenta login sign in sesión CLAUDE_CONFIG_DIR',
			],
		]),
		...of('claude', 'look', [
			[
				agents.lookColors,
				'claude theme tema colors colores light dark claro oscuro',
				'agents.look.followTheme agents.look.themeColors',
			],
			...(['clearGround', 'hideTips', 'hideFolder', 'calm'] as const).map(
				(name) =>
					[
						agents.looks[name],
						'claude theme tema mica',
						`agents.look.${name}`,
					] as const,
			),
		]),
		...of('claude', 'integration', [
			[
				integration.enabled,
				'plugin integration integración connect conectar cards tarjetas editor ide mcp warp',
			],
		]),
		...of('claude', 'access', [
			[claude.place, 'harness claude project proyecto'],
			[claude.servers, 'mcp server servidor tools herramientas'],
			[claude.ownServers, 'mcp server servidor harness'],
			[ownTools.title, 'mcp tools herramientas javascript js api'],
			[
				claude.rules,
				'permissions permisos rules reglas allow deny permitir prohibir',
			],
			[claude.mode, 'permissions permisos plan'],
			[claude.folders, 'folders carpetas directories access acceso'],
		]),
		...of('tasks', undefined, [[tasks.title, 'schedule cron programar']]),
		...of('variables', 'environments', [
			[http.title, 'http environment ambiente variable'],
			[http.active, 'http environment ambiente'],
			[http.every, 'http variable global ambiente'],
		]),
		...of('variables', 'secrets', [
			[secrets.title, 'password token credencial clave key'],
		]),
		...of('data', 'connections', [
			[data.connect, 'database timeout conexión base espera', 'data.connectSeconds'],
			[data.statement, 'database timeout query consulta sql', 'data.statementSeconds'],
			[data.idle, 'database idle inactividad sesión', 'data.idleMinutes'],
			[data.reconnect, 'database reconnect reconexión', 'data.reconnect'],
			[data.readOnly, 'database read only escribir', 'data.readOnly'],
			[
				data.confirmProduction,
				'database production preguntar confirmar',
				'data.confirmProduction',
			],
		]),
		...of('data', 'drivers', [
			[jdbc.title, 'database jdbc driver jar maven nativo native', 'data.jdbc.engines'],
			[jdbc.driver, 'database jdbc version download descargar oracle db2 snowflake', 'data.jdbc.drivers'],
			[jdbc.sources, 'database jdbc maven nexus artifactory origen', 'data.jdbc.sources'],
			[jdbc.java, 'database jdbc jre jdk java', 'data.jdbc.java'],
			[jdbc.memory, 'database jdbc java heap memoria', 'data.jdbc.memoryMegabytes'],
		]),
		...of('data', 'objects', [
			[
				data.hideSystem,
				'database system catalog sistema esquema schema',
				'data.hideSystem',
			],
			[data.groupByKind, 'database group table view agrupar', 'data.groupByKind'],
			[data.defaultFilter, 'database filter filtro objetos', 'data.defaultFilter'],
		]),
		...of('data', 'results', [
			[data.pageRows, 'database page rows pagina paginacion grilla', 'data.pageRows'],
			[data.dates, 'database date fecha formato', 'data.dates'],
			[data.nullText, 'database null nulo vacio', 'data.nullText'],
			[data.cell, 'database long text texto kb', 'data.cellKilobytes'],
		]),
		...of('data', 'exports', [
			[exporting.strategy, 'database export exportar csv json', 'data.export.strategy'],
			[exporting.pageRows, 'database export exportar pagina', 'data.export.pageRows'],
			[exporting.pageSeconds, 'database export exportar timeout', 'data.export.pageSeconds'],
			[exporting.retries, 'database export exportar retry', 'data.export.retries'],
			[exporting.format, 'database export exportar csv tsv json', 'data.export.format'],
			[exporting.folder, 'database export exportar downloads descargas', 'data.export.folder'],
			[exporting.atOnce, 'database export exportar parallel paralelo', 'data.export.atOnce'],
		]),
		...of('network', 'sessions', [
			[access.tokens.title, 'oauth oauth2 login token sesión'],
			[access.cookiesOn, 'cookie jar', 'http.cookies.enabled'],
			[access.cookiesKeep, 'cookie session sesión', 'http.cookies.keep'],
		]),
		...of('network', 'proxy', [
			[access.proxy, 'http socks red network corporate empresa'],
		]),
		...of('network', 'certificates', [
			[
				access.certificates.authorities,
				'certificate tls ssl ca certificado autoridad',
			],
			[
				access.certificates.client,
				'mtls certificate certificado cliente',
			],
			[
				access.certificates.insecure,
				'tls ssl self-signed insecure autofirmado inseguro',
			],
		]),
	];

	return entries.map((entry) => {
		const places = made[`${entry.section}:${entry.label}`];

		return places ? { ...entry, places } : entry;
	});
};
