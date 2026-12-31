import {
	Button,
	fold,
	hasWords,
	Input,
	searchWords,
	Select,
} from '#libs/ui-core';
import { Fragment, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import {
	FIGURE_FAMILIES,
	type FigureFamily,
	isFigure,
} from '../agents/avatar/avatar.model.ts';
import { ChoiceGrid } from './ChoiceGrid.tsx';
import styles from './look.module.css';

const FAMILIES = Object.keys(FIGURE_FAMILIES) as FigureFamily[];

export interface AvatarPickerProps {
	/** The figure chosen; empty for the automatic one. */
	value: string;
	onChoose: (avatar: string) => void;
	/** How many to a row. */
	columns?: number;
}

/**
 * The avatars of the catalogue by family, found by their name or by the one of theirs.
 *
 * @param props - avatar picker props
 *
 * @returns avatar picker
 */
export const AvatarPicker = ({
	columns = 4,
	onChoose,
	value,
}: AvatarPickerProps) => {
	const { avatars: texts, look: lookTexts } = useAppTexts();
	const [search, setSearch] = useState('');
	const [family, setFamily] = useState<FigureFamily | ''>('');
	const words = searchWords(search);
	const found = FAMILIES.filter((name) => !family || name === family)
		.map((name) => ({
			name,
			figures: FIGURE_FAMILIES[name].filter((figure) =>
				hasWords(
					fold(
						`${figure} ${texts.names[figure]} ${texts.families[name]}`,
					),
					words,
				),
			),
		}))
		.filter(({ figures }) => figures.length > 0);

	return (
		<div className={styles.panel}>
			<div className={styles.filters}>
				<Input
					aria-label={lookTexts.search}
					onChange={(event) => setSearch(event.target.value)}
					placeholder={lookTexts.search}
					size='sm'
					type='search'
					value={search}
				/>
				<Select
					aria-label={lookTexts.category}
					onChange={(event) =>
						setFamily(event.target.value as FigureFamily | '')
					}
					options={[
						{ label: lookTexts.all, value: '' },
						...FAMILIES.map((name) => ({
							label: texts.families[name],
							value: name,
						})),
					]}
					size='sm'
					value={family}
				/>
			</div>
			{found.length > 0 ? (
				<div className={styles.families}>
					{found.map(({ figures, name }) => (
						<Fragment key={name}>
							<p aria-hidden className={styles.family}>
								{texts.families[name]}
							</p>
							<ChoiceGrid
								choices={figures.map((figure) => ({
									id: figure,
									drawing: (
										<AgentAvatar
											figure={figure}
											mood='running'
											size={32}
										/>
									),
									label: texts.names[figure],
								}))}
								columns={columns}
								isWhole
								label={texts.families[name]}
								onChoose={onChoose}
								value={value}
							/>
						</Fragment>
					))}
				</div>
			) : (
				<p className={styles.empty}>{lookTexts.noMatches}</p>
			)}
			{isFigure(value) && (
				<Button
					icon='refresh'
					onClick={() => onChoose('')}
					size='sm'
					variant='ghost'
				>
					{texts.auto}
				</Button>
			)}
		</div>
	);
};
