import { Button, Tooltip } from '#libs/ui-core';
import { type KeyboardEvent, type Ref } from 'react';
import { type BpmnLabels } from './bpmn.labels.ts';
import { type BpmnEdge, type BpmnNode } from './bpmn.types.ts';
import styles from './BpmnPanel.module.css';

/** A flow of the node that is looked at, and what is at its other end. */
export interface PanelFlow {
	id: string;
	/** Its name, and the name of its other end. */
	text: string;
}

export interface BpmnPanelProps {
	/** What is looked at. */
	item: BpmnEdge | BpmnNode;
	/** What it is, in the words of the person. */
	kind: string;
	labels: BpmnLabels['detail'];
	incoming?: PanelFlow[];
	outgoing?: PanelFlow[];
	/** The panel: it takes the keyboard when what it tells of changes from inside of it. */
	ref?: Ref<HTMLElement>;
	/** Goes to one of its flows, or to an end of the flow. */
	onChoose: (id: string) => void;
	onClose: () => void;
	/** Shows what is inside of it, when the file draws it. */
	onOpen?: () => void;
	/** Goes to a line of the file. */
	onShow?: (line: number) => void;
}

const Flows = ({
	flows,
	onChoose,
	title,
}: {
	flows: PanelFlow[];
	title: string;
	onChoose: (id: string) => void;
}) =>
	flows.length > 0 && (
		<section>
			<h4 className={styles.heading}>{title}</h4>
			<ul className={styles.flows}>
				{flows.map(({ id, text }) => (
					<li key={id}>
						<button
							className={styles.flow}
							onClick={() => onChoose(id)}
							type='button'
						>
							{text}
						</button>
					</li>
				))}
			</ul>
		</section>
	);

/**
 * What is told of the node or the flow that was chosen: everything the file says of it, as
 * plain text, and where to go from it.
 *
 * @param props - bpmn panel props
 *
 * @returns bpmn panel
 */
export const BpmnPanel = ({
	incoming = [],
	item: { id, detail, name },
	kind,
	labels,
	onChoose,
	onClose,
	onOpen,
	onShow,
	outgoing = [],
	ref,
}: BpmnPanelProps) => {
	const { documentation, line, properties } = detail;
	const keys = {
		onKeyDown: (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;

			event.preventDefault();
			onClose();
		},
	};

	return (
		<aside
			aria-label={labels.title}
			className={styles.panel}
			ref={ref}
			tabIndex={-1}
			{...keys}
		>
			<header className={styles.head}>
				<div className={styles.names}>
					<p className={styles.kind}>{kind}</p>
					<h3 className={styles.name}>{name || labels.unnamed}</h3>
				</div>
				<Tooltip content={labels.close} describes={false}>
					<Button
						icon='close'
						iconOnly
						onClick={onClose}
						size='sm'
						variant='ghost'
					>
						{labels.close}
					</Button>
				</Tooltip>
			</header>
			<div className={styles.content}>
				<dl className={styles.properties}>
					<div>
						<dt>{labels.id}</dt>
						<dd>{id}</dd>
					</div>
				</dl>
				{documentation !== undefined && (
					<section>
						<h4 className={styles.heading}>
							{labels.documentation}
						</h4>
						<p className={styles.text}>{documentation}</p>
					</section>
				)}
				{properties.length > 0 && (
					<section>
						<h4 className={styles.heading}>{labels.properties}</h4>
						<dl className={styles.properties}>
							{properties.map((property, index) => (
								// two may have the same name: they are told as they are written

								<div key={index}>
									<dt>{property.name}</dt>
									<dd>{property.value}</dd>
								</div>
							))}
						</dl>
					</section>
				)}
				<Flows
					flows={incoming}
					onChoose={onChoose}
					title={labels.incoming}
				/>
				<Flows
					flows={outgoing}
					onChoose={onChoose}
					title={labels.outgoing}
				/>
			</div>
			{(onOpen !== undefined ||
				(onShow !== undefined && line !== undefined)) && (
				<footer className={styles.foot}>
					{onOpen && (
						<Button
							icon='maximize'
							onClick={onOpen}
							size='sm'
							variant='outlined'
						>
							{labels.open}
						</Button>
					)}
					{onShow && line !== undefined && (
						<Button
							icon='code'
							onClick={() => onShow(line)}
							size='sm'
							variant='ghost'
						>
							{labels.showSource}
						</Button>
					)}
				</footer>
			)}
		</aside>
	);
};
