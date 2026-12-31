import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	VirtualList,
	type VirtualListHandle,
	type VirtualListProps,
} from './VirtualList.tsx';

const ROW = 20;
const VIEW = 200;

interface Item {
	id: string;
	name: string;
}

const itemsOf = (count: number): Item[] =>
	Array.from({ length: count }, (_, index) => ({
		id: `id-${index}`,
		name: `Row ${index}`,
	}));

const MANY = itemsOf(5000);

const Rows = (props: Partial<VirtualListProps<Item>>) => (
	<VirtualList
		aria-label='Rows'
		itemKey={({ id }) => id}
		items={MANY}
		renderRow={({ name }, row) => (
			<li {...row}>
				<button type='button'>{name}</button>
			</li>
		)}
		style={{ overflowY: 'auto' }}
		{...props}
	/>
);

const button = (row: number) =>
	screen.queryByRole('button', { name: `Row ${row}` });

/** The item of the list a row is in. */
const itemOf = (row: number) =>
	screen
		.getAllByRole('listitem')
		.find((item) =>
			within(item).queryByRole('button', { name: `Row ${row}` }),
		);

const drawn = () => screen.getAllByRole('button').length;

describe(VirtualList, () => {
	// hooks
	beforeEach(() => {
		// happy-dom lays nothing out: each row where it would be, by its place
		vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(
			VIEW,
		);
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
			function rect(this: Element) {
				const { row } = (this as HTMLElement).dataset;
				// eslint-disable-next-line testing-library/no-node-access -- the list of whatever is measured
				const list = this.closest('ul');
				const isInside = list && list !== this;
				const top =
					Number(row ?? 0) * ROW - (isInside ? list.scrollTop : 0);

				return {
					height: row === undefined ? VIEW : ROW,
					top: isInside ? top : 0,
				} as DOMRect;
			},
		);
	});
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	const scrollTo = async (row: number) => {
		const list = screen.getByRole('list', { name: 'Rows' });

		list.scrollTop = row * ROW;
		fireEvent.scroll(list);
		await vi.waitFor(() => expect(button(row)).toBeInTheDocument());
	};

	// tests
	test('draws a short list whole', () => {
		render(<Rows items={itemsOf(60)} />);

		expect(drawn()).toBe(60);
	});

	test('draws a few rows of a long one, each told by its place in the whole', async () => {
		render(<Rows />);

		expect(drawn()).toBeLessThan(40);

		await scrollTo(3000);

		expect(drawn()).toBeLessThan(40);
		expect(button(0)).not.toBeInTheDocument();

		const row = itemOf(3000);

		expect(row).toHaveAttribute('aria-posinset', '3001');
		expect(row).toHaveAttribute('aria-setsize', '5000');
	});

	test('one that grows keeps what it listens with, and counts its new rows', () => {
		const made = vi.fn();

		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor() {
					made();
				}

				disconnect() {}

				observe() {}
			},
		);

		const view = render(<Rows />);
		const before = made.mock.calls.length;

		view.rerender(<Rows items={itemsOf(5001)} />);
		vi.unstubAllGlobals();

		expect(before).toBeGreaterThan(0);
		expect(made).toHaveBeenCalledTimes(before);
		expect(screen.getAllByRole('listitem')[0]).toHaveAttribute(
			'aria-setsize',
			'5001',
		);
	});

	test('the row with the keyboard stays, and keeps it, wherever the scroll goes', async () => {
		render(<Rows />);
		await userEvent.click(button(4)!);

		const held = button(4);

		await scrollTo(3000);
		expect(held).toHaveFocus();
		await scrollTo(0);
		expect(held).toHaveFocus();
		expect(button(4)).toBe(held);
	});

	test('the arrows go through its rows, from one end to the other', async () => {
		const onArrow = vi.fn();

		render(<Rows arrows onArrow={onArrow} />);
		await userEvent.click(button(0)!);
		await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');
		expect(button(1)).toHaveFocus();

		await userEvent.keyboard('{End}');
		expect(button(4999)).toHaveFocus();
		expect(onArrow).toHaveBeenLastCalledWith(MANY[4999], 4999);

		await userEvent.keyboard('{Home}');
		expect(button(0)).toHaveFocus();
		await userEvent.keyboard('{PageDown}');
		expect(button(9)).toHaveFocus();
	});

	test('measures a row as it is laid out, also while a popup grows with it', () => {
		// what the row is on the window is the 20 px of the mock
		render(
			<Rows
				renderRow={({ name }, row) => (
					<li
						{...row}
						style={{ blockSize: '25px', boxSizing: 'border-box' }}
					>
						<button type='button'>{name}</button>
					</li>
				)}
			/>,
		);

		// a window of 200 px has 8 of 25 px, and as many as are kept past them
		// eslint-disable-next-line testing-library/no-node-access -- the room of what is not drawn has no name nor role
		const gap = screen.getByRole('list').lastElementChild as HTMLElement;

		expect(Number.parseFloat(gap.style.blockSize)).toBe(
			(MANY.length - drawn()) * 25,
		);
	});

	test('the arrows are not its own unless it is told', async () => {
		render(<Rows />);
		await userEvent.click(button(0)!);
		await userEvent.keyboard('{ArrowDown}');

		expect(button(0)).toHaveFocus();
	});

	test('is told from outside to go to a row that is not drawn', () => {
		const handle = createRef<VirtualListHandle>();

		render(<Rows handle={handle} />);
		expect(button(2500)).not.toBeInTheDocument();

		act(() => handle.current!.focus(2500));
		expect(button(2500)).toHaveFocus();

		act(() => handle.current!.reveal(100));
		expect(screen.getByRole('list').scrollTop).toBe(100 * ROW);
		// one that is not there moves nothing
		act(() => handle.current!.focus(9000));
		expect(button(2500)).toHaveFocus();
	});

	test('keeps the pinned rows, and starts where it was', async () => {
		render(<Rows pinned={[2]} scrollStart={1000 * ROW} />);

		await vi.waitFor(() =>
			expect(screen.getByRole('list').scrollTop).toBe(1000 * ROW),
		);
		fireEvent.scroll(screen.getByRole('list'));
		await vi.waitFor(() => expect(button(1000)).toBeInTheDocument());
		expect(button(2)).toBeInTheDocument();
		expect(button(0)).not.toBeInTheDocument();
	});

	test('the keyboard stays on its item when the list changes', async () => {
		const { rerender } = render(<Rows />);

		await userEvent.click(button(4)!);
		await scrollTo(3000);
		rerender(<Rows items={MANY.slice(2)} />);

		expect(button(4)).toHaveFocus();
		expect(itemOf(4)).toHaveAttribute('data-row', '2');
	});

	test('has a place for what goes after its rows', () => {
		render(
			<Rows>
				<li>That is all</li>
			</Rows>,
		);

		expect(screen.getAllByRole('listitem').at(-1)).toHaveTextContent(
			'That is all',
		);
	});
});
