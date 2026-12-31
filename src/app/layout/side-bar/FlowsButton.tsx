import { Button, Icon, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { asking } from '../../features/flows/flow-run.model.ts';
import { flowRunsAtom, flowsAtom } from '../../features/flows/flows.store.ts';
import { useAppActions } from '../../features/shortcuts/actions.hook.ts';
import { type ToolHandle } from '../../features/tool-order/tool-order.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import rail from '../../features/workspace/tabs/rail.module.css';

export interface FlowsButtonProps {
	/** Whether its name is in sight, so no hint has to say it. */
	isNamed?: boolean;
	/** In the rail of icons: with its name, which shows once the rail opens. */
	isTool?: boolean;
	/** What lets the person take it to another place among the tools of the rail. */
	tool?: ToolHandle;
}

/**
 * What opens the window of the flows, with how many of them wait for the person.
 *
 * @param props - flows button props
 *
 * @returns flows button
 */
export const FlowsButton = ({
	isNamed = false,
	isTool = false,
	tool,
}: FlowsButtonProps) => {
	const texts = useAppTexts();
	const actions = useAppActions();
	const flows = useAtomValue(flowsAtom);
	const runs = useAtomValue(flowRunsAtom);
	const waiting = flows.filter(
		(flow) => asking(flow, runs[flow.id]).length > 0,
	).length;
	const name =
		waiting > 0
			? texts.layout.waiting(texts.flows.title, waiting)
			: texts.flows.title;

	return (
		<Tooltip
			content={name}
			describes={false}
			disabled={isNamed}
			side={isTool ? 'right' : 'bottom'}
		>
			{isTool ? (
				<button
					aria-label={name}
					className={rail.tool}
					onClick={actions.flows}
					type='button'
					{...tool}
				>
					<span className={rail.toolIcon}>
						<Icon name='workflow' />
						{waiting > 0 && (
							<span
								aria-hidden
								className={rail.count}
								data-view='agents'
							>
								{waiting}
							</span>
						)}
					</span>
					<span className={rail.toolName}>{texts.flows.title}</span>
				</button>
			) : (
				<Button
					icon='workflow'
					iconOnly
					onClick={actions.flows}
					size='sm'
					variant='ghost'
				>
					{name}
				</Button>
			)}
		</Tooltip>
	);
};
