/*
 * The icons drawn for the app: what a clinic and the safety at work need and lucide has
 * not. On its grid of 24, and with its line.
 */

const path = (d) => ['path', { d }];
const circle = (cx, cy, r) => [
	'circle',
	{ cx: `${cx}`, cy: `${cy}`, r: `${r}` },
];
const rect = (x, y, width, height, rx) => [
	'rect',
	{
		height: `${height}`,
		rx: `${rx}`,
		width: `${width}`,
		x: `${x}`,
		y: `${y}`,
	},
];
const icon = (es, tags, ...shapes) => ({ es, shapes, tags });

export const OWN = {
	lungs: icon(
		'Pulmones',
		'respiración broncopulmonar breathing',
		path('M12 3v8'),
		path('M12 9l-2 2'),
		path('M12 9l2 2'),
		path('M10 8c-3 0-6 5-6 10 0 2 1.2 3 3 3 2 0 3-1.2 3-3Z'),
		path('M14 8c3 0 6 5 6 10 0 2-1.2 3-3 3-2 0-3-1.2-3-3Z'),
	),
	kidney: icon(
		'Riñón',
		'nefrología diálisis urología renal',
		path(
			'M9 3C5.5 3 3.5 7 3.5 12s2 9 5.5 9c2.5 0 3.5-1.7 3.5-3.4 0-1.8-1.3-2.6-1.3-5.6s1.3-3.8 1.3-5.6C12.5 4.7 11.5 3 9 3Z',
		),
		path('M11.2 12H15a3 3 0 0 1 3 3v6'),
	),
	stomach: icon(
		'Estómago',
		'gastroenterología digestivo guata',
		path(
			'M9 3v4c0 3-5 3-5 8a6 6 0 0 0 6 6c6 0 10-5 10-10 0-3-1.6-5-4-5-1.3 0-2.3.5-3 1.4',
		),
		path('M13 3v4.4'),
	),
	liver: icon(
		'Hígado',
		'hepatología',
		path('M3 8c5-4 12-4 18-2 0 5-3 8-8 9-1 3-4 5-6 4-3-1.5-4-6-4-11Z'),
		path('M13 5.3c-1 3-1 6 0 9.7'),
	),
	uterus: icon(
		'Útero',
		'ginecología obstetricia matrona',
		path('M8 8h8c0 4-2 5-2 9v4h-4v-4c0-4-2-5-2-9Z'),
		path('M8.5 8C8 5.5 6.5 4 4 4'),
		path('M15.5 8C16 5.5 17.5 4 20 4'),
		circle(3.5, 7.5, 1.5),
		circle(20.5, 7.5, 1.5),
	),
	pregnancy: icon(
		'Embarazo',
		'embarazada maternidad matrona obstetricia',
		circle(11, 4, 2),
		path('M10 21v-6H8l1-6a2.5 2.5 0 0 1 4 .5c3 1.5 4 5 1 7V21'),
	),
	spine: icon(
		'Columna',
		'vértebras espalda lumbago traumatología',
		rect(9, 2, 6, 4, 1),
		rect(9, 10, 6, 4, 1),
		rect(9, 18, 6, 4, 1),
		path('M5 4h4M15 4h4M5 12h4M15 12h4M5 20h4M15 20h4M12 6v4M12 14v4'),
	),
	joint: icon(
		'Articulación',
		'rodilla codo traumatología kinesiología',
		path('M8 2v5a4 4 0 0 0 8 0V2'),
		path('M8 22v-5a4 4 0 0 1 8 0v5'),
		path('M5 12h2M17 12h2'),
	),
	virus: icon(
		'Virus',
		'covid infección bacteria microbio',
		circle(12, 12, 5),
		path(
			'M12 7V3M12 21v-4M7 12H3M21 12h-4M8.5 8.5 5.6 5.6M18.4 18.4l-2.9-2.9M15.5 8.5l2.9-2.9M5.6 18.4l2.9-2.9',
		),
		path('M11 3h2M11 21h2M3 11v2M21 11v2'),
	),
	'blood-bag': icon(
		'Bolsa de sangre',
		'transfusión donación banco de sangre',
		path('M10 2h4'),
		path(
			'M7 5h10a2 2 0 0 1 2 2v7a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5V7a2 2 0 0 1 2-2Z',
		),
		path('M12 2v3M12 19v3'),
		path('M12 8.5c1.6 2 2.3 3 2.3 4a2.3 2.3 0 0 1-4.6 0c0-1 .7-2 2.3-4Z'),
	),
	'iv-drip': icon(
		'Suero',
		'gotero infusión hidratación',
		path('M8 2h8v7a4 4 0 0 1-8 0Z'),
		path('M8 6h8'),
		path('M12 13v3a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v2'),
	),
	'x-ray': icon(
		'Radiografía',
		'rayos x imagenología tórax',
		rect(3, 3, 18, 18, 2),
		path('M12 6v12'),
		path('M8 8.5c2-1 6-1 8 0M7.5 12c2.5-1 6.5-1 9 0M8 15.5c2-1 6-1 8 0'),
	),
	ultrasound: icon(
		'Ecografía',
		'ecógrafo ecotomografía imagenología',
		path('M9 2h6v6l3 4H6l3-4Z'),
		path('M7 16c3 1.5 7 1.5 10 0M5 20c4.5 2 9.5 2 14 0'),
	),
	'vital-monitor': icon(
		'Monitor de signos vitales',
		'uci upc electrocardiograma',
		rect(2, 3, 20, 14, 2),
		path('M6 10.5h2.5L10 7.5l3 6 1.5-3H18'),
		path('M8 21h8M12 17v4'),
	),
	stretcher: icon(
		'Camilla',
		'traslado urgencia',
		path('M2 9h20'),
		path('M5 9V6h5a3 3 0 0 1 3 3'),
		path('m7 9 8 8M17 9l-8 8'),
		circle(8, 19, 2),
		circle(16, 19, 2),
	),
	wheelchair: icon(
		'Silla de ruedas',
		'discapacidad movilidad',
		circle(9, 3.5, 1.5),
		path('M9 7v7h6l2.5 5H20'),
		path('M9 10h5'),
		path('M6 11.5a5 5 0 1 0 8 6'),
	),
	crutches: icon(
		'Muletas',
		'bastones rehabilitación licencia',
		path('M4 3h5M15 3h5'),
		path('M4.5 3l2 11v7M8.5 3l-2 11'),
		path('M15.5 3l2 11v7M19.5 3l-2 11'),
		path('M5.5 9h2M16.5 9h2'),
	),
	'plaster-cast': icon(
		'Yeso',
		'fractura pierna bota traumatología',
		path('M8 2h7v10l5 4a2.2 2.2 0 0 1-1.4 4H8Z'),
		path('M8 6.5h7M8 11h7M8 15.5h7'),
	),
	scalpel: icon(
		'Bisturí',
		'cirugía pabellón operación',
		path('m3 21 10.5-10.5'),
		path('M11.5 8.5 20 3c1.5 4 0 9-5.5 9.5Z'),
	),
	inhaler: icon(
		'Inhalador',
		'asma puf respiratorio',
		path('M7 9V3h6v6'),
		path('M6 9h8v5l6 2v5H10a4 4 0 0 1-4-4Z'),
	),
	'nurse-cap': icon(
		'Enfermería',
		'enfermera cofia tens',
		path('M4.5 18 3 8c6-3.5 12-3.5 18 0l-1.5 10c-5-2-10-2-15 0Z'),
		path('M12 8v5M9.5 10.5h5'),
	),
	'face-mask': icon(
		'Mascarilla',
		'cubrebocas protección epp',
		path('M5 9c4 0 5-2 7-2s3 2 7 2v4c0 4-4 6-7 6s-7-2-7-6Z'),
		path('M5 10H4a2 2 0 0 0 0 5h1.3M19 10h1a2 2 0 0 1 0 5h-1.3'),
		path('M9 12h6M9 15h6'),
	),
	'medical-glove': icon(
		'Guante',
		'guantes protección epp',
		path(
			'M7 21v-6l-2.6-3.6a1.5 1.5 0 0 1 2.4-1.8L8 11V5.5a1.5 1.5 0 0 1 3 0V10 4a1.5 1.5 0 0 1 3 0v6-4.5a1.5 1.5 0 0 1 3 0V14c0 1.5-1 2.5-1 4v3Z',
		),
		path('M7 18h9'),
	),
	'hearing-aid': icon(
		'Audífono',
		'audición oído otorrino sordera',
		path('M6 9a5 5 0 0 1 10 0c0 4-4 4-4 8a3 3 0 0 1-5.5 1.6'),
		path('M9 9a2 2 0 0 1 4 0'),
		path('M19.5 5c1 2.5 1 5.5 0 8'),
	),
	'eye-chart': icon(
		'Examen de la vista',
		'oftalmología agudeza visual letras',
		rect(4, 2, 16, 20, 2),
		path('M14 6h-4v4h4M10 8h3'),
		path('M8 14h2M14 14h2M8 18h1M11.5 18h1M15 18h1'),
	),
	'safety-goggles': icon(
		'Antiparras',
		'lentes de seguridad protección epp',
		path('M3 8h18v4a4.5 4.5 0 0 1-9 0 4.5 4.5 0 0 1-9 0Z'),
		path('M3 8 1.5 6M21 8l1.5-2'),
	),
	'safety-boot': icon(
		'Zapato de seguridad',
		'bota calzado protección epp',
		path('M5 3h8v8c4 .5 8 2 8 6v1H5Z'),
		path('M5 18v3h16v-3'),
		path('M10 7h3'),
	),
	'safety-vest': icon(
		'Chaleco reflectante',
		'geólogo protección epp obra',
		path('M8 3 5 6v15h14V6l-3-3'),
		path('m8 3 4 7 4-7'),
		path('M12 10v11M5 14h14M5 17.5h14'),
	),
	lifting: icon(
		'Levantar carga',
		'ergonomía manejo manual peso lumbago',
		circle(7, 4, 2),
		path('M7 8.5 5 14l3.5 2.5L8 22'),
		path('M7 8.5l3 4h3.5'),
		rect(14, 9, 7, 7, 1),
	),
	fall: icon(
		'Caída',
		'accidente resbalón riesgo trabajo',
		circle(16, 4, 2),
		path('m14 8-5 3.5 4 2.5-2.5 4.5'),
		path('m14 8 4.5 3'),
		path('M9 11.5 5 9'),
		path('M3 21h18'),
	),
};
