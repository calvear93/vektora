import styles from './HtmlView.module.css';

export interface HtmlViewProps {
	/** The HTML text the page is made of. */
	text: string;
	labels: {
		/** The name of the page, for who cannot see it. */
		preview: string;
	};
}

/**
 * What goes before the text of a page: nothing of it is fetched from another machine,
 * no program of it runs, and its links open nothing in place of the page.
 */
const GUARD = [
	'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:">',
	'<base target="_blank">',
].join('');

/**
 * The page an HTML text makes, as a browser would lay it out, kept apart from the
 * app: its scripts do not run, its forms send nothing, and it reaches no network.
 *
 * @param props - html view props
 *
 * @returns html view
 */
export const HtmlView = ({ labels, text }: HtmlViewProps) => (
	<iframe
		className={styles.page}
		data-html-preview
		referrerPolicy='no-referrer'
		// with nothing allowed: no script, no form, no window of its own
		sandbox=''
		srcDoc={GUARD + text}
		title={labels.preview}
	/>
);
