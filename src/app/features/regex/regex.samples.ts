import { type RegexWork } from './regex.model.ts';

/** An expression to begin with. */
export interface RegexSample extends Pick<
	RegexWork,
	'flags' | 'pattern' | 'text'
> {
	id: 'cie10' | 'date' | 'email' | 'hl7' | 'phone' | 'rut' | 'url' | 'uuid';
}

/** The examples: each is right in both engines, and has a text to look at. */
export const REGEX_SAMPLES: readonly RegexSample[] = [
	{
		id: 'rut',
		flags: 'gm',
		pattern: String.raw`^(?<number>\d{1,2}(?:\.\d{3}){2}|\d{7,8})-(?<digit>[\dkK])$`,
		text: '12.345.678-5\n7654321-k\n12345678\n1.234.567-8',
	},
	{
		id: 'date',
		flags: 'g',
		pattern: String.raw`\b(?<day>0?[1-9]|[12]\d|3[01])[/\-](?<month>0?[1-9]|1[0-2])[/\-](?<year>\d{4})\b`,
		text: '03/04/2026, 31-12-2025 y 45/01/2026',
	},
	{
		id: 'hl7',
		flags: 'gm',
		pattern: String.raw`^(?<segment>[A-Z][A-Z\d]{2})\|(?<fields>.*)$`,
		text: 'MSH|^~\\&|LAB|CLINICA|HIS|CLINICA|20260403101500||ORU^R01|1|P|2.5\nPID|1||12345678-5^^^RUT||Pérez^Ana\nOBX|1|NM|718-7^Hemoglobina^LN||13.5|g/dL',
	},
	{
		id: 'cie10',
		flags: 'g',
		pattern: String.raw`\b(?<category>[A-Z]\d{2})(?:\.(?<detail>[\dX]\d?))?\b`,
		text: 'S52.5, M54.4 y J45; no S5.2',
	},
	{
		id: 'phone',
		flags: 'g',
		pattern: String.raw`(?:\+?56\s?)?9\s?\d{4}\s?\d{4}\b`,
		text: '+56 9 1234 5678, 912345678',
	},
	{
		id: 'email',
		flags: 'g',
		pattern: String.raw`[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+`,
		text: 'ana.ruiz@example.com, luis+hl7@mail.example.cl',
	},
	{
		id: 'url',
		flags: 'g',
		pattern: String.raw`https?://[^\s"<>]+`,
		text: 'https://example.com/a?b=1 http://localhost:52773/csp',
	},
	{
		id: 'uuid',
		flags: 'gi',
		pattern: String.raw`\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b`,
		text: '123e4567-e89b-12d3-a456-426614174000',
	},
];
