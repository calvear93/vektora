import { fold, hasWords, type IconName, searchWords } from '#libs/ui-core';

/** An icon that can be chosen: what it is, in each language, its name first. */
type CatalogIcon = readonly [name: IconName, en: string, es: string];

/**
 * The icons a person can give to a tab, a profile or a harness, by what they are about.
 * What each one is called is also what it is searched by, in either language.
 */
export const ICON_CATALOG = {
	cloud: [
		['cloud', 'Cloud', 'Nube'],
		['cloud-upload', 'Upload to cloud', 'Subir a la nube'],
		['cloud-download', 'Download from cloud', 'Bajar de la nube'],
		['server', 'Server', 'Servidor'],
		['network', 'Network', 'Red'],
		['router', 'Router', 'Router enrutador'],
		['wifi', 'Wi-Fi', 'Wifi'],
		['globe', 'Web', 'Web mundo'],
		['container', 'Container', 'Contenedor docker'],
		['boxes', 'Cluster', 'Clúster cajas'],
		['cable', 'Integration cable', 'Cable integración'],
		['plug', 'Connector', 'Conector enchufe'],
		['power', 'Power', 'Encendido'],
		['satellite', 'Satellite', 'Satélite'],
		['radio-tower', 'Antenna', 'Antena'],
		['monitor-check', 'Monitoring', 'Monitoreo'],
	],
	communication: [
		['message-circle', 'Message', 'Mensaje'],
		['messages-square', 'Conversation', 'Conversación chat'],
		['mail', 'Mail', 'Correo'],
		['send', 'Send', 'Enviar'],
		['phone', 'Phone', 'Teléfono'],
		['megaphone', 'Announcement', 'Anuncio megáfono'],
		['bell', 'Notification', 'Notificación campana'],
		['at-sign', 'Mention', 'Mención arroba'],
		['rss', 'Feed', 'Suscripción rss'],
		['video', 'Video call', 'Videollamada'],
		['mic', 'Microphone', 'Micrófono'],
		['headphones', 'Headphones', 'Audífonos'],
	],
	data: [
		['database', 'Database', 'Base de datos'],
		['table', 'Table', 'Tabla'],
		['sheet', 'Spreadsheet', 'Planilla'],
		['chart-column', 'Bar chart', 'Gráfico de barras'],
		['chart-line', 'Line chart', 'Gráfico de líneas'],
		['chart-pie', 'Pie chart', 'Gráfico circular'],
		['trending-up', 'Trend', 'Tendencia'],
		['gauge', 'Gauge', 'Medidor indicador'],
		['sigma', 'Sum', 'Suma sigma'],
		['filter', 'Filter', 'Filtro'],
		['layers', 'Layers', 'Capas'],
		['hard-drive', 'Disk', 'Disco'],
		['archive', 'Archive', 'Archivo histórico'],
		['list-checks', 'Checklist', 'Lista de control'],
	],
	development: [
		['terminal', 'Terminal', 'Terminal consola'],
		['code', 'Code', 'Código'],
		['braces', 'Braces JSON', 'Llaves JSON'],
		['binary', 'Binary', 'Binario'],
		['bug', 'Bug', 'Error bicho'],
		['bot', 'Bot', 'Bot agente robot'],
		['cpu', 'Processor', 'Procesador'],
		['git-branch', 'Branch', 'Rama git'],
		['git-commit', 'Commit', 'Commit git'],
		['git-merge', 'Merge', 'Fusión git'],
		['git-pull-request', 'Pull request', 'Pull request git'],
		['git-fork', 'Fork', 'Bifurcación git'],
		['package', 'Package', 'Paquete'],
		['puzzle', 'Extension', 'Extensión pieza'],
		['blocks', 'Blocks', 'Bloques módulos'],
		['component', 'Component', 'Componente'],
		['regex', 'Regular expression', 'Expresión regular'],
		['variable', 'Variable', 'Variable'],
		['webhook', 'Webhook', 'Webhook'],
		['wrench', 'Wrench', 'Llave herramienta'],
		['hammer', 'Hammer build', 'Martillo compilar'],
		['rocket', 'Launch', 'Cohete despliegue'],
		['file-code', 'Source file', 'Archivo de código'],
		['keyboard', 'Keyboard', 'Teclado'],
		['command', 'Command', 'Comando'],
		['toggle-left', 'Switch', 'Interruptor'],
	],
	health: [
		['stethoscope', 'Stethoscope', 'Estetoscopio médico doctor'],
		['health', 'Health', 'Salud'],
		['hospital', 'Hospital', 'Hospital clínica'],
		['ambulance', 'Ambulance emergency', 'Ambulancia urgencia'],
		['briefcase-medical', 'First aid kit', 'Botiquín primeros auxilios'],
		['syringe', 'Syringe vaccine', 'Jeringa vacuna inyección'],
		['pill', 'Pill medicine', 'Píldora medicamento'],
		[
			'pill-bottle',
			'Pill bottle pharmacy',
			'Frasco de medicamentos farmacia',
		],
		['tablets', 'Tablets', 'Comprimidos'],
		['heart', 'Heart', 'Corazón'],
		['heart-pulse', 'Heart rate', 'Pulso cardiología'],
		['activity', 'Vital signs', 'Signos vitales actividad'],
		['brain', 'Brain neurology', 'Cerebro neurología'],
		['bone', 'Bone orthopedics', 'Hueso traumatología'],
		['tooth', 'Tooth dentist', 'Diente odontología'],
		['eye', 'Eye', 'Ojo oftalmología'],
		['ear', 'Ear', 'Oído otorrino'],
		['hand', 'Hand', 'Mano dermatología'],
		['baby', 'Baby pediatrics', 'Bebé pediatría maternidad'],
		['person-standing', 'Body', 'Cuerpo persona de pie'],
		['footprints', 'Footprints', 'Huellas podología'],
		[
			'accessibility',
			'Accessibility rehabilitation',
			'Accesibilidad rehabilitación',
		],
		['bed-single', 'Bed', 'Cama'],
		['bed', 'Ward bed', 'Camilla hospitalización'],
		['dna', 'DNA genetics', 'ADN genética'],
		['microscope', 'Microscope', 'Microscopio'],
		['test-tube', 'Test tube lab', 'Tubo de ensayo laboratorio'],
		[
			'test-tubes',
			'Test tubes lab',
			'Tubos de ensayo laboratorio exámenes',
		],
		['flask-conical', 'Flask', 'Matraz laboratorio'],
		['flask-round', 'Round flask', 'Balón de laboratorio'],
		['thermometer', 'Thermometer fever', 'Termómetro fiebre'],
		['bandage', 'Bandage', 'Vendaje parche curación'],
		['droplet', 'Drop of blood', 'Gota sangre'],
		['droplets', 'Fluids', 'Fluidos gotas'],
		['radiation', 'Radiation x-ray', 'Radiación rayos imagenología'],
		['biohazard', 'Biohazard', 'Riesgo biológico'],
		['scan-heart', 'Heart scan', 'Ecografía cardíaca'],
		['scan-eye', 'Eye scan', 'Examen de ojo'],
		['scan-face', 'Face scan', 'Examen de rostro'],
		['scan-line', 'Scanner', 'Escáner tomografía'],
		['clipboard-plus', 'Medical record', 'Ficha clínica'],
		['clipboard-check', 'Checkup', 'Control pauta'],
		['clipboard-list', 'Exam order', 'Orden indicaciones'],
		['file-heart', 'Health record', 'Informe de salud'],
		[
			'shield-plus',
			'Health insurance prevention',
			'Seguro prevención mutual',
		],
		['cross', 'Cross', 'Cruz'],
		['hand-heart', 'Care', 'Cuidado'],
		['heart-handshake', 'Support', 'Acompañamiento apoyo'],
		['apple', 'Nutrition', 'Manzana nutrición'],
		['salad', 'Diet', 'Ensalada dieta'],
		['dumbbell', 'Exercise', 'Ejercicio kinesiología'],
		['speech', 'Speech', 'Habla fonoaudiología'],
		['smile', 'Mood mental health', 'Ánimo salud mental'],
		['wind', 'Breathing lungs', 'Respiración pulmón'],
		['cigarette-off', 'No smoking', 'No fumar'],
		['house-plus', 'Home care', 'Atención domiciliaria'],
		['hard-hat', 'Work safety', 'Seguridad laboral casco'],
		['siren', 'Emergency', 'Sirena emergencia'],
		['life-buoy', 'Rescue', 'Salvavidas rescate ayuda'],
	],
	office: [
		['briefcase', 'Briefcase', 'Maletín trabajo'],
		['company', 'Company', 'Empresa edificio'],
		['folder', 'Folder', 'Carpeta'],
		['folder-open', 'Open folder', 'Carpeta abierta'],
		['file-text', 'Document', 'Documento'],
		['file-pen-line', 'Edit document', 'Redactar documento'],
		['book', 'Book', 'Libro'],
		['book-open', 'Reading', 'Lectura manual'],
		['bookmark', 'Bookmark', 'Marcador'],
		['notebook-pen', 'Notebook', 'Cuaderno notas'],
		['newspaper', 'News', 'Noticias diario'],
		['presentation', 'Presentation', 'Presentación'],
		['calendar', 'Calendar', 'Calendario'],
		['calendar-check', 'Appointment', 'Cita agenda'],
		['clock', 'Clock', 'Reloj hora'],
		['receipt', 'Receipt', 'Boleta factura'],
		['credit-card', 'Card', 'Tarjeta'],
		['coins', 'Money', 'Dinero monedas'],
		['wallet', 'Wallet', 'Billetera'],
		['landmark', 'Bank government', 'Banco gobierno'],
		['scale', 'Legal', 'Legal balanza'],
		['signature', 'Signature', 'Firma'],
		['stamp', 'Stamp', 'Timbre'],
		['paperclip', 'Attachment', 'Adjunto clip'],
		['printer', 'Printer', 'Impresora'],
	],
	devices: [
		['hourglass', 'Hourglass', 'Reloj de arena espera'],
		['timer', 'Timer', 'Temporizador'],
	],
	food: [['coffee', 'Coffee', 'Café']],
	home: [
		['umbrella', 'Umbrella', 'Paraguas'],
		['shopping-cart', 'Cart', 'Carro compra'],
		['wand-sparkles', 'Magic wand', 'Varita mágica'],
		['lightbulb', 'Idea', 'Idea ampolleta'],
	],
	leisure: [
		['camera', 'Camera', 'Cámara'],
		['image', 'Picture', 'Imagen'],
		['music', 'Music', 'Música'],
		['palette', 'Palette design', 'Paleta diseño'],
		['gamepad-2', 'Game', 'Juego'],
		['gift', 'Gift', 'Regalo'],
		['ticket', 'Ticket', 'Ticket entrada'],
	],
	nature: [
		['flame', 'Flame', 'Llama fuego'],
		['sun', 'Sun', 'Sol'],
		['moon', 'Moon', 'Luna'],
		['snowflake', 'Snowflake', 'Copo de nieve'],
		['mountain', 'Mountain', 'Montaña'],
		['leaf', 'Leaf', 'Hoja'],
		['sprout', 'Sprout', 'Brote planta'],
		['tree-pine', 'Tree', 'Árbol pino'],
		['recycle', 'Recycle', 'Reciclaje'],
		['cat', 'Cat', 'Gato'],
		['dog', 'Dog', 'Perro'],
		['bird', 'Bird', 'Pájaro'],
		['fish', 'Fish', 'Pez'],
		['turtle', 'Turtle', 'Tortuga'],
		['rabbit', 'Rabbit', 'Conejo'],
		['atom', 'Atom', 'Átomo ciencia'],
	],
	shapes: [
		['star', 'Star', 'Estrella'],
		['zap', 'Lightning', 'Rayo'],
		['sparkles', 'Sparkles', 'Destellos'],
		['flag', 'Flag', 'Bandera'],
		['target', 'Target', 'Objetivo meta'],
		['infinity', 'Infinity', 'Infinito'],
	],
	transport: [
		['compass', 'Compass', 'Brújula'],
		['map', 'Map', 'Mapa'],
		['map-pin', 'Place', 'Lugar ubicación'],
		['anchor', 'Anchor', 'Ancla'],
		['truck', 'Truck', 'Camión despacho'],
		['plane', 'Plane', 'Avión viaje'],
	],
	people: [
		['user', 'Person', 'Persona'],
		['users', 'People', 'Personas equipo'],
		['user-check', 'Approved person', 'Persona aprobada'],
		['contact', 'Contact', 'Contacto'],
		['id-card', 'ID card', 'Credencial identificación'],
		['handshake', 'Agreement', 'Acuerdo'],
		['graduation-cap', 'Education', 'Educación capacitación'],
		['crown', 'Crown leader', 'Corona jefatura'],
		['trophy', 'Trophy', 'Trofeo logro'],
		['award', 'Award', 'Premio'],
	],
	security: [
		['shield', 'Shield', 'Escudo'],
		['shield-check', 'Protected', 'Protegido'],
		['shield-alert', 'Security alert', 'Alerta de seguridad'],
		['key', 'Key', 'Llave clave'],
		['key-round', 'Credential', 'Credencial'],
		['lock', 'Lock', 'Candado'],
		['lock-open', 'Unlocked', 'Candado abierto'],
		['user-lock', 'Access', 'Acceso de usuario'],
		['scan-search', 'Audit', 'Auditoría inspección'],
		['badge-check', 'Verified', 'Verificado'],
	],
} as const satisfies Record<string, readonly CatalogIcon[]>;

/** The categories, in the order they are offered. */
export const ICON_CATEGORIES = [
	'health',
	'development',
	'data',
	'cloud',
	'security',
	'communication',
	'office',
	'people',
	'devices',
	'home',
	'food',
	'nature',
	'transport',
	'leisure',
	'text',
	'shapes',
	'brands',
] as const;

export type IconCategory = (typeof ICON_CATEGORIES)[number];

/**
 * What the rest of the icons are called, and more words to find the ones above by: its
 * category is empty when it is one of them. `scripts/icons.mjs` writes them.
 */
export type IconWords = readonly [
	name: string,
	category: IconCategory | '',
	en: string,
	es: string,
	also: string,
];

/** An icon as a list shows it. */
export interface IconChoice {
	label: string;
	name: string;
}

interface Entry {
	category: IconCategory;
	en: string;
	es: string;
	name: string;
	/** What it is found by, folded: how it is called, and then anything else. */
	called: string;
	words: string;
}

const NO_WORDS: readonly IconWords[] = [];

const readEntries = (rest: readonly IconWords[]): Entry[] => {
	const also = new Map(rest.map((icon) => [icon[0], icon[4]]));
	const entry = (
		category: IconCategory,
		name: string,
		en: string,
		es: string,
	): Entry => {
		const called = fold(`${name} ${en} ${es}`);

		return {
			called,
			category,
			en,
			es,
			name,
			words: `${called} ${fold(also.get(name) ?? '')}`,
		};
	};

	return ICON_CATEGORIES.flatMap((category) => [
		...(
			(ICON_CATALOG as Partial<Record<string, readonly CatalogIcon[]>>)[
				category
			] ?? []
		).map(([name, en, es]) => entry(category, name, en, es)),
		...rest
			.filter(([, of]) => of === category)
			.map(([name, , en, es]) => entry(category, name, en, es)),
	]);
};

const read = new WeakMap<readonly IconWords[], Entry[]>();

/** Every icon, its words folded once for each list of the rest: it is asked at every key. */
const entriesOf = (rest: readonly IconWords[]) => {
	const entries = read.get(rest) ?? readEntries(rest);

	read.set(rest, entries);

	return entries;
};

/**
 * The icons of a category that match what was typed.
 *
 * @param category - the category; all of them without one
 * @param search - what was typed, in English or in Spanish
 * @param isSpanish - the language they are named in
 * @param rest - the icons beyond the catalogue, once they are read
 *
 * @returns the icons, first the ones that are called that way and then the ones that have
 * to do with it
 */
export const findIcons = (
	category: IconCategory | undefined,
	search: string,
	isSpanish: boolean,
	rest: readonly IconWords[] = NO_WORDS,
): IconChoice[] => {
	const words = searchWords(search);
	const found = entriesOf(rest).filter(
		(icon) =>
			(!category || icon.category === category) &&
			hasWords(icon.words, words),
	);
	const isCalled = ({ called }: Entry) => hasWords(called, words);

	return [
		...found.filter(isCalled),
		...found.filter((icon) => !isCalled(icon)),
	].map(({ en, es, name }) => ({ label: isSpanish ? es : en, name }));
};

/**
 * What an icon is called.
 *
 * @param name - the icon
 * @param isSpanish - the language it is named in
 * @param rest - the icons beyond the catalogue, once they are read
 *
 * @returns its name; the one it was given by, when it is not known
 */
export const iconLabel = (
	name: string,
	isSpanish: boolean,
	rest: readonly IconWords[] = NO_WORDS,
) => {
	const icon = entriesOf(rest).find((other) => other.name === name);

	return icon ? (isSpanish ? icon.es : icon.en) : name;
};
