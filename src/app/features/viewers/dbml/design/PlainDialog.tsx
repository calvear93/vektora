import { Button, Dialog, SegmentedControl } from '#libs/ui-core';
import { useState } from 'react';
import {
	countOwn,
	type PlainMode,
	readVdbml,
	toPlainDbml,
} from '../vdbml.model.ts';
import { type DesignTexts } from './design-texts.ts';
import styles from './Design.module.css';

export interface PlainDialogProps {
	/** The name of the file it makes. */
	name: string;
	text: string;
	texts: DesignTexts;
	onClose: () => void;
	onPlain: (text: string) => void;
}

/**
 * The way out to a DBML any program reads: what is done with what it has no words for, what
 * is lost, and how it is left.
 *
 * @param props - plain dialog props
 *
 * @returns plain dialog
 */
export const PlainDialog = ({
	name,
	onClose,
	onPlain,
	text,
	texts: { plain: texts },
}: PlainDialogProps) => {
	const [mode, setMode] = useState<PlainMode>('comment');
	const { animated, boxes, tagged } = countOwn(readVdbml(text, true));
	const written = toPlainDbml(text, mode);
	const lost = [
		boxes > 0 ? texts.boxes(boxes) : '',
		tagged > 0 ? texts.tagged(tagged) : '',
		animated > 0 ? texts.animated(animated) : '',
	].filter((one) => one !== '');

	return (
		<Dialog
			description={texts.description}
			footer={
				<Button
					onClick={() => {
						onPlain(written);
						onClose();
					}}
				>
					{texts.open(name)}
				</Button>
			}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			open
			size='lg'
			title={texts.title}
		>
			<div className={styles.plain}>
				<SegmentedControl
					aria-label={texts.how}
					onValueChange={setMode}
					options={[
						{ label: texts.comment, value: 'comment' },
						{ label: texts.drop, value: 'drop' },
					]}
					size='sm'
					value={mode}
				/>
				<p role='status'>
					{lost.length === 0
						? texts.nothing
						: mode === 'comment'
							? texts.commentHint
							: texts.lost(lost.join(', '))}
				</p>
				{/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long text is scrolled from the keyboard */}
				<pre tabIndex={0}>{written}</pre>
			</div>
		</Dialog>
	);
};
