const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const VISITS = [20, 34, 28, 51, 46, 12];

const BARS = VISITS.map((value, index) => {
	const left = 48 + index * 108;
	const tall = value * 5;

	return `<rect x="${left}" y="${360 - tall}" width="72" height="${tall}" rx="6" fill="#3a63d8"/><text x="${left + 36}" y="386" text-anchor="middle" fill="#5a6172">${DAYS[index]}</text>`;
}).join('');

/** A picture for the preview, with clear parts: the visits of a week. */
export const DEMO_FIGURE = `data:image/svg+xml,${encodeURIComponent(
	`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="420" viewBox="0 0 720 420" font-family="system-ui" font-size="15">
	<text x="40" y="44" font-size="22" font-weight="600" fill="#1f2430">Visits by day</text>
	${BARS}
	<path d="M40 360h640" stroke="#9aa2b4"/>
</svg>`,
)}`;

const PARTS = [
	['Opening hours', 'The clinic opens at eight and closes at six.'],
	['Visits', 'There were 191 visits this week, most of them on Thursday.'],
	['Waiting time', 'Nobody waited for more than twenty minutes.'],
	['Next steps', 'One more room will open on Thursdays from March.'],
];

/**
 * A document for the preview: a cover with links to its parts, one to a page, with an
 * index.
 *
 * @returns the document, as a `data:` address
 */
export const demoDocument = () => {
	const pages = PARTS.length + 1;
	const pageOf = (index: number) => 5 + index * 2;
	const outlineOf = (index: number) => 5 + pages * 2 + index;
	const root = 4;
	const stream = (text: string) =>
		`<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
	const words = (size: number, x: number, y: number, text: string) =>
		`BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`;
	const links = PARTS.map(
		(_, index) =>
			`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [72 ${590 - index * 30} 400 ${612 - index * 30}] /Dest [${pageOf(index + 1)} 0 R /XYZ 0 792 0] >>`,
	).join(' ');
	const annots = ` /Annots [${links}]`;
	const refTo = (name: string, index: number) =>
		` /${name} ${outlineOf(index)} 0 R`;
	const kids = Array.from(
		{ length: pages },
		(_, index) => `${pageOf(index)} 0 R`,
	).join(' ');
	const columns = [
		'0.23 0.39 0.85 rg\n',
		...VISITS.map(
			(value, at) => `${72 + at * 72} 420 48 ${value * 3} re f\n`,
		),
	].join('');
	const objects = [
		`<< /Type /Catalog /Pages 2 0 R /Outlines ${root} 0 R >>`,
		`<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
		`<< /Type /Outlines /Count ${PARTS.length} /First ${outlineOf(0)} 0 R /Last ${outlineOf(PARTS.length - 1)} 0 R >>`,
		...Array.from({ length: pages }, (_, index) => {
			const [title, line] = PARTS[index - 1] ?? [];

			return [
				`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageOf(index) + 1} 0 R /Resources << /Font << /F1 3 0 R >> >>${index === 0 ? annots : ''} >>`,
				stream(
					index === 0
						? words(28, 72, 690, 'Weekly report') +
								words(
									12,
									72,
									664,
									'What happened at the clinic',
								) +
								PARTS.map(([part], at) =>
									words(
										13,
										72,
										597 - at * 30,
										`${at + 1}.  ${part}`,
									),
								).join('')
						: words(22, 72, 690, title) +
								words(12, 72, 656, line) +
								columns,
				),
			];
		}).flat(),
		...PARTS.map(
			([title], index) =>
				`<< /Title (${title}) /Parent ${root} 0 R /Dest [${pageOf(index + 1)} 0 R /XYZ 0 792 0]${index > 0 ? refTo('Prev', index - 1) : ''}${index < PARTS.length - 1 ? refTo('Next', index + 1) : ''} >>`,
		),
	];
	let text = '%PDF-1.4\n';
	const places = objects.map((object, index) => {
		const place = text.length;

		text += `${index + 1} 0 obj\n${object}\nendobj\n`;

		return place;
	});
	const table = text.length;

	text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places
		.map((place) => `${String(place).padStart(10, '0')} 00000 n \n`)
		.join(
			'',
		)}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;

	return `data:application/pdf;base64,${btoa(text)}`;
};
