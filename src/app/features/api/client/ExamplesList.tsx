import { Button, Icon } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { nameOf } from '../../files/files.model.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { exampleAt } from './examples.model.ts';
import styles from './ApiClient.module.css';

export interface ExamplesListProps {
	/** The file of the request. */
	file: string;
	/** Their paths, as written. */
	paths: readonly string[];
	readOnly: boolean;
	onChange: (paths: string[]) => void;
}

/**
 * The answers of a request that were kept: each is a file beside its own, that is opened
 * from here. Taking one away leaves its file where it is.
 *
 * @param props - examples list props
 *
 * @returns examples list
 */
export const ExamplesList = ({
	file,
	onChange,
	paths,
	readOnly,
}: ExamplesListProps) => {
	const texts = useAppTexts().api.examples;
	const open = useSetAtom(openDocumentAtom);

	return (
		<div className={styles.examples}>
			<ul aria-label={texts.title}>
				{paths.map((path, at) => (
					<li key={path}>
						<button
							onClick={() =>
								open({
									isBeside: true,
									path: exampleAt(file, path),
								})
							}
							title={path}
							type='button'
						>
							<Icon name='bookmark' size='sm' />
							<span>{nameOf(path)}</span>
						</button>
						{!readOnly && (
							<Button
								icon='close'
								iconOnly
								onClick={() => onChange(paths.toSpliced(at, 1))}
								size='sm'
								variant='ghost'
							>
								{texts.remove(nameOf(path))}
							</Button>
						)}
					</li>
				))}
			</ul>
			<p>{texts.hint}</p>
		</div>
	);
};
