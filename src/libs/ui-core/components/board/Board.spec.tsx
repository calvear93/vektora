import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Board } from './Board.tsx';

afterEach(cleanup);

describe('Board', () => {
	test('is a window with its name, its side and what is chosen', () => {
		render(
			<Board
				foot={<button type='button'>Use it</button>}
				onOpenChange={vi.fn()}
				open
				side={<p>All of them</p>}
				sideLabel='Versions'
				title='Local history'
				tools={<input aria-label='Find' />}
			>
				<p>The chosen one</p>
			</Board>,
		);

		expect(
			screen.getByRole('dialog', { name: 'Local history' }),
		).toBeInTheDocument();
		expect(
			screen.getByRole('region', { name: 'Versions' }),
		).toHaveTextContent('All of them');
		expect(screen.getByText('The chosen one')).toBeInTheDocument();
		// the search is ready to be written in
		expect(screen.getByLabelText('Find')).toHaveFocus();
	});

	test('asks to close with its button, and has no side without one', () => {
		const onOpenChange = vi.fn();

		render(<Board onOpenChange={onOpenChange} open title='Agents' />);
		fireEvent.click(screen.getByRole('button', { name: 'Close' }));

		expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
		expect(screen.queryByRole('region')).not.toBeInTheDocument();
	});
});
