import { openLink } from '../../browser/browser.store.ts';
import { inlineOf } from './inline-text.model.ts';
import styles from './InlineText.module.css';

const TAGS = { code: 'code', emphasis: 'em', strong: 'strong' } as const;

/**
 * A line a model wrote, with its strong words, its code and its links. A link says where
 * it goes, and is opened where the settings say.
 *
 * @param props - the line
 *
 * @returns inline text
 */
export const InlineText = ({ text }: { text: string }) => (
	<>
		{inlineOf(text).map((piece, at) => {
			if (piece.kind === 'text') return piece.text;
			if (piece.kind === 'link')
				return (
					<a
						className={styles.link}
						href={piece.url}
						key={at}
						onClick={(event) => {
							// it is not the option it is written in
							event.preventDefault();
							event.stopPropagation();
							openLink(piece.url);
						}}
						title={piece.url}
					>
						{piece.text}
					</a>
				);

			const Tag = TAGS[piece.kind];

			return (
				<Tag className={styles[piece.kind]} key={at}>
					{piece.text}
				</Tag>
			);
		})}
	</>
);
