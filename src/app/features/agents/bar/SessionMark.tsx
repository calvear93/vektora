import { Icon, type IconName } from '#libs/ui-core';
import styles from './SessionMark.module.css';

type Hue = 'blue' | 'graphite' | 'green' | 'orange' | 'pink' | 'purple' | 'red';

interface Look {
	hue: Hue;
	icon: IconName;
}

/** What is not known is drawn plain. */
const PLAIN: Look = { hue: 'graphite', icon: 'bot' };

/** How each family of models is drawn, by the word that names it. */
const MODELS: ReadonlyArray<[string, Look]> = [
	['haiku', { hue: 'green', icon: 'zap' }],
	['sonnet', { hue: 'blue', icon: 'gauge' }],
	['opus', { hue: 'purple', icon: 'brain' }],
	['fable', { hue: 'orange', icon: 'sparkles' }],
];

/** How each mode of permissions is drawn: the more it does unasked, the warmer. */
const MODES: Record<string, Look | undefined> = {
	acceptEdits: { hue: 'green', icon: 'edit' },
	auto: { hue: 'orange', icon: 'zap' },
	bypassPermissions: { hue: 'red', icon: 'alert-triangle' },
	dontAsk: { hue: 'graphite', icon: 'lock' },
	plan: { hue: 'blue', icon: 'map' },
};

/** The hues of the levels of reasoning, from the least to the most. */
const LEVELS: readonly Hue[] = ['green', 'blue', 'purple', 'orange', 'red'];

const Mark = ({ hue, icon }: Look) => (
	<span aria-hidden className={styles.mark} data-hue={hue}>
		<Icon name={icon} size='sm' />
	</span>
);

/**
 * The mark of a model: an icon and a colour for each family.
 *
 * @param props - the name of the model
 *
 * @returns model mark
 */
export const ModelMark = ({ model }: { model: string }) => (
	<Mark
		{...(MODELS.find(([word]) => model.toLowerCase().includes(word))?.[1] ??
			PLAIN)}
	/>
);

/**
 * The mark of a mode of permissions.
 *
 * @param props - the mode
 *
 * @returns mode mark
 */
export const ModeMark = ({ mode }: { mode: string }) => (
	<Mark {...(MODES[mode] ?? { ...PLAIN, icon: 'shield' })} />
);

interface EffortMarkProps {
	effort: string;
	/** Every level there is, from the least to the most. */
	efforts: readonly string[];
}

/**
 * The mark of a level of reasoning: as many bars as its place among them all.
 *
 * @param props - effort mark props
 *
 * @returns effort mark
 */
export const EffortMark = ({ effort, efforts }: EffortMarkProps) => {
	const level = efforts.indexOf(effort);
	const hue =
		LEVELS[
			Math.round(
				(Math.max(level, 0) / Math.max(efforts.length - 1, 1)) *
					(LEVELS.length - 1),
			)
		];

	return (
		<span
			aria-hidden
			className={styles.bars}
			data-hue={level === -1 ? 'graphite' : hue}
		>
			{efforts.map((name, index) => (
				<span
					className={styles.step}
					data-on={index <= level || undefined}
					key={name}
					style={{
						blockSize: `${((index + 1) / efforts.length) * 100}%`,
					}}
				/>
			))}
		</span>
	);
};
