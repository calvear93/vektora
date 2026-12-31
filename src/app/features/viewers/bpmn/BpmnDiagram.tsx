import { Button, Select, Tooltip } from '#libs/ui-core';
import { useEffect, useRef, useState } from 'react';
import { BarTools } from '../shell/BarTools.tsx';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { type BpmnLabels } from './bpmn.labels.ts';
import { readBpmn } from './bpmn.model.ts';
import { type BpmnFile } from './bpmn.types.ts';
import { type BpmnProblem } from './bpmn.xml.ts';
import { BpmnCanvas } from './BpmnCanvas.tsx';
import styles from './BpmnDiagram.module.css';

/** How long the text rests before it is read again: a person is still writing it. */
const PARSE_DELAY = 200;

const sayProblem = (problem: BpmnProblem, labels: BpmnLabels['problems']) => {
	switch (problem.kind) {
		case 'doctype':
			return labels.doctype(problem.line);
		case 'syntax':
			return labels.syntax(problem.message, problem.line);
		case 'tooLarge':
			return labels.tooLarge(problem.limit);
		case 'tooMany':
			return labels.tooMany(problem.limit);
		default:
			return labels.notBpmn;
	}
};

export interface BpmnDiagramProps {
	labels: BpmnLabels;
	/** The BPMN 2.0 XML the diagram is drawn from. */
	text: string;
	/** Goes to a line of the text, from 1; without it, nothing offers to. */
	onShow?: (line: number) => void;
}

/**
 * The diagrams of a BPMN 2.0 file, one at a time: they can be dragged and zoomed, their
 * nodes looked for by name, and each tells what the file says of it. While the text cannot
 * be read the last diagram stays, with what is wrong.
 *
 * @param props - bpmn diagram props
 *
 * @returns bpmn diagram
 */
export const BpmnDiagram = ({ labels, onShow, text }: BpmnDiagramProps) => {
	const isFirst = useRef(true);
	const [file, setFile] = useState<BpmnFile>();
	const [problem, setProblem] = useState<BpmnProblem>();
	const [chosen, setChosen] = useState<string>();
	const diagrams = file?.diagrams ?? [];
	const diagram = diagrams.find(({ id }) => id === chosen) ?? diagrams.at(0);
	const parent = diagrams.find(({ id }) => id === diagram?.parent);

	useEffect(() => {
		// the first text is read at once, the next ones when the writing rests
		const timer = setTimeout(
			() => {
				const read = readBpmn(text);

				if ('problem' in read) setProblem(read.problem);
				else {
					setFile(read);
					setProblem(undefined);
				}
			},
			isFirst.current ? 0 : PARSE_DELAY,
		);

		isFirst.current = false;

		return () => clearTimeout(timer);
	}, [text]);

	return (
		<div className={styles.viewer}>
			{diagrams.length > 1 && diagram && (
				<BarTools>
					{parent && (
						<Tooltip
							content={labels.back(parent.name)}
							describes={false}
						>
							<Button
								icon='arrow-up'
								iconOnly
								onClick={() => setChosen(parent.id)}
								size='sm'
								variant='ghost'
							>
								{labels.back(parent.name)}
							</Button>
						</Tooltip>
					)}
					<Select
						aria-label={labels.choose}
						className={styles.choose}
						onChange={(event) => setChosen(event.target.value)}
						options={diagrams.map(({ id, name }) => ({
							label: name.replaceAll('\n', ' '),
							value: id,
						}))}
						size='sm'
						truncate
						value={diagram.id}
					/>
				</BarTools>
			)}
			{diagram && (
				<BpmnCanvas
					diagram={diagram}
					// another diagram is looked at from its own place
					key={diagram.id}
					labels={labels}
					onOpen={setChosen}
					onShow={onShow}
				/>
			)}
			{file && !diagram && problem === undefined && (
				<div className={styles.empty}>
					<ViewerNote icon='share'>{labels.empty}</ViewerNote>
				</div>
			)}
			{problem !== undefined && (
				<p className={styles.problem} role='alert'>
					{labels.invalid(sayProblem(problem, labels.problems))}
				</p>
			)}
		</div>
	);
};
