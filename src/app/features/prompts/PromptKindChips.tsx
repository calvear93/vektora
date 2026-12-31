import { Icon, type IconName } from '#libs/ui-core';
import { useAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { PROMPT_KINDS, type PromptKind } from './prompt-kind.model.ts';
import { promptKindsAtom } from './prompts.store.ts';
import styles from './PromptsBoard.module.css';

const ICONS: Record<PromptKind, IconName> = {
	agent: 'bot',
	claude: 'sparkles',
	command: 'terminal',
	person: 'user',
	system: 'settings',
};

/**
 * What a message is, drawn: its icon on the colour of its kind.
 *
 * @param props - the kind
 *
 * @returns mark of a message
 */
export const PromptMark = ({ kind }: { kind: PromptKind }) => (
	<span className={styles.mark} data-kind={kind}>
		<Icon
			label={useAppTexts().prompts.kinds[kind]}
			name={ICONS[kind]}
			size='sm'
		/>
	</span>
);

export interface PromptKindChipsProps {
	/** How many there are of each. */
	counts: Readonly<Record<PromptKind, number>>;
}

/**
 * Which kinds of message are listed: any of them together. One at least is.
 *
 * @param props - how many there are of each
 *
 * @returns chips of the kinds
 */
export const PromptKindChips = ({ counts }: PromptKindChipsProps) => {
	const texts = useAppTexts().prompts;
	const [kinds, setKinds] = useAtom(promptKindsAtom);

	return (
		<div
			aria-label={texts.kindsLabel}
			className={styles.kinds}
			role='group'
		>
			{PROMPT_KINDS.map((kind) => {
				const isOn = kinds.includes(kind);

				return (
					<button
						aria-pressed={isOn}
						className={styles.kind}
						key={kind}
						onClick={() => {
							const next = PROMPT_KINDS.filter((one) =>
								one === kind ? !isOn : kinds.includes(one),
							);

							if (next.length > 0) setKinds(next);
						}}
						title={texts.kinds[kind]}
						type='button'
					>
						<Icon name={ICONS[kind]} size='sm' />
						<span className={styles.kindName}>
							{texts.kinds[kind]}
						</span>
						<span className={styles.count}>{counts[kind]}</span>
					</button>
				);
			})}
		</div>
	);
};
