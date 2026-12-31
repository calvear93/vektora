import { useAtomValue } from 'jotai';
import { shellLink } from '../../features/claude/link-health.model.ts';
import { shellTurnsAtom } from '../../features/terminal/shell-turn.store.ts';
import { type Pane } from '../../features/workspace/tabs.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';

/**
 * Whether the shell of a terminal is joined to the app, or why it is not: a fact of a
 * list of them.
 *
 * @param props - shell link props
 * @param props.pane - the terminal
 *
 * @returns shell link
 */
export const ShellLinkFact = ({ pane }: { pane: Pane }) => {
	const texts = useAppTexts().link;
	const isOn =
		useAtomValue(configOf('terminal'))?.terminal.shellIntegration ?? false;
	const tellsPrompt =
		useAtomValue(shellTurnsAtom)[pane.id]?.tellsPrompt ?? false;
	const link = shellLink(pane.launch, { isOn, tellsPrompt });

	return (
		<div data-shell-link={link}>
			<dt>{texts.shell}</dt>
			<dd>{texts.shells[link]}</dd>
		</div>
	);
};
