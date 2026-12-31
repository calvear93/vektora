import { UiProvider } from '#libs/ui-core';
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CsvView } from './CsvView.tsx';

const cellsOf = (row: HTMLElement) =>
	within(row)
		.getAllByRole('gridcell')
		.map((cell) => cell.textContent);

const rows = () => screen.getAllByRole('row').slice(1).map(cellsOf);

const firstCells = () => rows().map(([first]) => first);

const cell = (text: string) => screen.getByRole('gridcell', { name: text });

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');

const write = vi.fn<(text: string) => void>();

/** A table over a text that changes with it, as a pane has it. */
const Written = ({
	text,
	...props
}: Partial<ComponentProps<typeof CsvView>> & { text: string }) => {
	const [now, setNow] = useState(text);

	return (
		<UiProvider>
			<CsvView
				label='Table'
				onChange={(next) => {
					write(next);
					setNow(next);
				}}
				path='a.csv'
				text={now}
				{...props}
			/>
		</UiProvider>
	);
};

/** Presses a cell: nothing is measured here, so the place is told by the columns. */
const press = (text: string) => {
	const target = cell(text);
	const table = screen.getByRole('grid').style;
	const number = Number.parseFloat(table.getPropertyValue('--number'));
	// the columns after the one of the numbers and the gap
	const left = table
		.getPropertyValue('--columns')
		.split(' ')
		.slice(2, 2 + Number(target.dataset.place))
		.reduce((sum, width) => sum + Number.parseFloat(width), 0);
	const row = screen
		.getAllByRole('row')
		.findIndex((one) => within(one).queryByText(text) === target);

	fireEvent.pointerDown(target, {
		button: 0,
		clientX: number + left + 5,
		clientY: row * 30 + 5,
	});
};

describe(CsvView, () => {
	// hooks
	beforeEach(() => {
		localStorage.clear();
		write.mockClear();
	});
	afterEach(cleanup);

	// tests
	test('draws the rows in sight alone, and says how many there are', () => {
		const lines = Array.from({ length: 5000 }, (_, index) => `n${index},1`);

		render(<Written text={['name,age', ...lines].join('\n')} />);

		expect(screen.getAllByRole('row').length).toBeLessThan(80);
		expect(screen.getByRole('grid')).toHaveAttribute(
			'aria-rowcount',
			'5001',
		);
		expect(screen.getByText(/5,000 rows/u)).toBeInTheDocument();
	});

	test('draws the columns in sight alone', () => {
		const line = Array.from({ length: 400 }, (_, index) => `c${index}`);

		render(<Written text={`${line.join(',')}\n${line.join(',')}`} />);

		expect(screen.getAllByRole('columnheader').length).toBeLessThan(60);
	});

	test('a press on a title sorts by it, and says so', async () => {
		render(<Written text={'name,age\nb,10\na,9'} />);

		const age = screen.getByRole('columnheader', { name: 'age' });

		await userEvent.click(within(age).getByRole('button'));

		expect(age).toHaveAttribute('aria-sort', 'ascending');
		expect(firstCells()).toStrictEqual(['a', 'b']);
	});

	test('the edge of a title sets the width of its column, without sorting', async () => {
		render(<Written text={'name,age\nb,10\na,9'} />);

		const edge = screen.getByRole('separator', { name: 'Width of age' });
		const usual = Number(edge.getAttribute('aria-valuenow'));

		fireEvent.keyDown(edge, { key: 'ArrowRight' });
		expect(edge).toHaveAttribute('aria-valuenow', String(usual + 16));

		await userEvent.dblClick(edge);
		expect(edge).toHaveAttribute('aria-valuenow', String(usual));
		expect(firstCells()).toStrictEqual(['b', 'a']);
	});

	test('a search leaves the rows that match, or says there is none', async () => {
		render(<Written text={'name\nana\nluis'} />);

		await userEvent.type(screen.getByRole('searchbox'), 'LU');
		await waitFor(() => expect(firstCells()).toStrictEqual(['luis']));

		await userEvent.type(screen.getByRole('searchbox'), 'x');
		expect(await screen.findByText(/No row matches/u)).toBeInTheDocument();
	});

	test('one that leaves and comes back is as it was left; another is not', async () => {
		const text = 'name\nana\nluis';
		const first = render(<Written keepAs='pane a' text={text} />);

		await userEvent.type(screen.getByRole('searchbox'), 'lu');
		await waitFor(() => expect(firstCells()).toStrictEqual(['luis']));
		first.unmount();

		const back = render(<Written keepAs='pane a' text={text} />);

		expect(screen.getByRole('searchbox')).toHaveValue('lu');
		expect(firstCells()).toStrictEqual(['luis']);
		back.unmount();

		render(<Written keepAs='pane b' text={text} />);

		expect(firstCells()).toStrictEqual(['ana', 'luis']);
	});

	test('an empty file says it holds nothing', () => {
		render(<Written text='' />);

		expect(screen.getByText(/no rows yet/u)).toBeInTheDocument();
	});

	test('what is typed over a cell is written in it, and nothing else changes', async () => {
		render(<Written text={'\n"n",v\r\na, 1 \r\n"b",2'} />);

		press('a');
		await userEvent.type(field(), 'x;"y{Enter}', { skipClick: true });

		expect(write).toHaveBeenLastCalledWith(
			'\n"n",v\r\n"x;""y", 1 \r\n"b",2',
		);

		// it went down, and the keys take it back
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(write).toHaveBeenLastCalledWith('\n"n",v\r\na, 1 \r\n"b",2');
		await userEvent.keyboard('{Control>}y{/Control}');
		expect(firstCells()).toStrictEqual(['x;"y', 'b']);
	});

	test('Escape leaves the cell as it was', async () => {
		render(<Written text={'n\na'} />);

		press('a');
		await userEvent.keyboard('{F2}');
		expect(field()).toHaveValue('a');
		await userEvent.keyboard('bc{Escape}');

		expect(write).not.toHaveBeenCalled();
		expect(firstCells()).toStrictEqual(['a']);
	});

	test('a row that is written stays where it is until it is sorted again', async () => {
		render(<Written text={'n\n3\n1\n2'} />);

		const title = within(
			screen.getByRole('columnheader', { name: 'n' }),
		).getByRole('button');

		await userEvent.click(title);
		expect(firstCells()).toStrictEqual(['1', '2', '3']);

		press('1');
		await userEvent.keyboard('9{Enter}');

		expect(write).toHaveBeenLastCalledWith('n\n3\n9\n2');
		expect(firstCells()).toStrictEqual(['9', '2', '3']);

		await userEvent.click(title);
		expect(firstCells()).toStrictEqual(['9', '3', '2']);
	});

	test('what is pasted goes from the cell on', () => {
		render(<Written text={'a,b\n1,2\n3,4'} />);

		press('2');
		fireEvent.paste(field(), {
			clipboardData: { getData: () => 'x\r\ny\r\n' },
		});

		expect(write).toHaveBeenLastCalledWith('a,b\n1,x\n3,y');
	});

	test('one that can only be read is not written', async () => {
		render(<Written onChange={undefined} text={'n\na'} />);

		press('a');
		await userEvent.keyboard('b{Enter}{Delete}');

		expect(firstCells()).toStrictEqual(['a']);
		expect(screen.getByRole('grid')).toHaveAttribute(
			'aria-readonly',
			'true',
		);
	});

	test('a quote that is never closed is told, and nothing is written', async () => {
		const show = vi.fn<(line: number) => void>();

		render(<Written onShowLine={show} text={'n,m\n1,2\n"a,3\n4,5'} />);

		expect(screen.getByText(/line 3 is never closed/u)).toBeInTheDocument();
		await userEvent.click(
			screen.getByRole('button', { name: 'Go to that line' }),
		);
		expect(show).toHaveBeenCalledWith(3);
		expect(screen.getByRole('grid')).toHaveAttribute(
			'aria-readonly',
			'true',
		);
	});
});
