import { AnyIcon, Icon, Input, Select, useLocale } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ChoiceGrid } from './ChoiceGrid.tsx';
import {
	findIcons,
	ICON_CATEGORIES,
	type IconCategory,
} from './icon-catalog.ts';
import { useIconWords } from './icon-words.hook.ts';
import styles from './look.module.css';

export interface IconPickerProps {
	/** The icon chosen; empty for the automatic one. */
	value: string;
	onChoose: (name: string) => void;
	/** The name of the automatic one, when it can be chosen. */
	automatic?: string;
}

/**
 * The icons of the catalogue, by category and by what they are called.
 *
 * @param props - icon picker props
 *
 * @returns icon picker
 */
export const IconPicker = ({ automatic, onChoose, value }: IconPickerProps) => {
	const texts = useAppTexts().look;
	const isSpanish = useLocale().locale.startsWith('es');
	const [search, setSearch] = useState('');
	const [category, setCategory] = useState<IconCategory | ''>('');
	const words = useIconWords();
	const found = findIcons(category || undefined, search, isSpanish, words);
	const offersAutomatic = automatic && !search && !category;

	return (
		<div className={styles.panel}>
			<div className={styles.filters}>
				<Input
					aria-label={texts.search}
					onChange={(event) => setSearch(event.target.value)}
					placeholder={texts.search}
					size='sm'
					type='search'
					value={search}
				/>
				<Select
					aria-label={texts.category}
					onChange={(event) =>
						setCategory(event.target.value as IconCategory | '')
					}
					options={[
						{ label: texts.all, value: '' },
						...ICON_CATEGORIES.map((name) => ({
							label: texts.categories[name],
							value: name,
						})),
					]}
					size='sm'
					value={category}
				/>
			</div>
			<p aria-live='polite' className={styles.note}>
				{texts.found(found.length)}
			</p>
			{found.length > 0 ? (
				<ChoiceGrid
					choices={[
						...(offersAutomatic
							? [
									{
										id: '',
										drawing: <Icon name='refresh' />,
										label: automatic,
									},
								]
							: []),
						...found.map(({ label, name }) => ({
							id: name,
							drawing: <AnyIcon name={name} usual='terminal' />,
							label,
						})),
					]}
					columns={7}
					// another search is another list: it starts at its top
					key={`${category} ${search}`}
					label={texts.icons}
					onChoose={onChoose}
					value={value}
				/>
			) : (
				<p className={styles.empty}>{texts.noMatches}</p>
			)}
		</div>
	);
};
