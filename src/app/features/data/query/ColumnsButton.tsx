import { Button, Checkbox, Input, Popover } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type DbColumn } from '../../../ipc/ipc.model.ts';
import {
	type ColumnsLayout,
	isPlain,
	plainLayout,
	toggleColumn,
} from './columns.model.ts';
import styles from './ResultGrid.module.css';

/** From how many columns on it is worth looking for one by its name. */
const MANY = 8;

export interface ColumnsButtonProps {
	columns: readonly DbColumn[];
	layout: ColumnsLayout;
	onLayout: (layout: ColumnsLayout) => void;
}

/**
 * Which columns of a result are seen.
 *
 * @param props - columns button props
 *
 * @returns columns button
 */
export const ColumnsButton = ({
	columns,
	layout,
	onLayout,
}: ColumnsButtonProps) => {
	const texts = useAppTexts().data.grid;
	const [search, setSearch] = useState('');
	const hidden = columns.length - layout.order.length;
	const sought = search.trim().toLowerCase();

	return (
		<Popover
			align='end'
			className={styles.columns}
			label={texts.columns}
			renderTrigger={(props) => (
				<Button
					{...props}
					aria-label={
						hidden === 0
							? texts.columns
							: `${texts.columns}: ${texts.hidden(hidden)}`
					}
					icon='columns'
					iconOnly={hidden === 0}
					size='sm'
					title={texts.columns}
					variant='ghost'
				>
					{hidden === 0 ? texts.columns : texts.hidden(hidden)}
				</Button>
			)}
		>
			{columns.length > MANY && (
				<Input
					aria-label={texts.findColumn}
					onChange={({ target }) => setSearch(target.value)}
					placeholder={texts.findColumn}
					size='sm'
					type='search'
					value={search}
				/>
			)}
			<ul>
				{columns.map(({ name }, column) => {
					const isShown = layout.order.includes(column);

					return name.toLowerCase().includes(sought) ? (
						// two columns of a result may have the same name
						<li key={column}>
							<Checkbox
								checked={isShown}
								disabled={isShown && layout.order.length === 1}
								onChange={() =>
									onLayout(toggleColumn(layout, column))
								}
							>
								{name}
							</Checkbox>
						</li>
					) : null;
				})}
			</ul>
			<Button
				disabled={isPlain(layout, columns.length)}
				onClick={() => onLayout(plainLayout(columns.length))}
				size='sm'
				variant='outlined'
			>
				{texts.resetColumns}
			</Button>
		</Popover>
	);
};
