import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { loadRest, onDemand } from './on-demand.tsx';

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;

/** Draws, and lets what it waits for come: React only goes on when it is awaited. */
const settled = (draw: () => unknown) =>
	act(async () => {
		draw();
		await Promise.resolve();
	});

describe('onDemand', () => {
	test('reads the part the first time it is shown', async () => {
		const load = vi.fn(() => Promise.resolve(Hello));
		const Part = onDemand(load);

		expect(load).not.toHaveBeenCalled();
		await settled(() => render(<Part name='one' />));
		expect(screen.getByText('Hello one')).toBeVisible();

		render(<Part name='two' />);
		// it is there already: at once
		expect(screen.getByText('Hello two')).toBeVisible();
		expect(load).toHaveBeenCalledTimes(1);
	});

	test('what waited for it does not start over when it is drawn again', async () => {
		const Counter = () => {
			const [count, setCount] = useState(0);

			return (
				<button onClick={() => setCount(count + 1)} type='button'>
					{count}
				</button>
			);
		};
		const Part = onDemand(() => Promise.resolve(Counter));
		const view = render(<div />);

		await settled(() => view.rerender(<Part />));
		fireEvent.click(screen.getByRole('button'));
		view.rerender(<Part />);
		expect(screen.getByRole('button')).toHaveTextContent('1');
	});

	test('reads the others while the app rests', async () => {
		const load = vi.fn(() => Promise.resolve(Hello));
		const Part = onDemand(load);

		await loadRest();
		expect(load).toHaveBeenCalledTimes(1);
		render(<Part name='three' />);
		expect(screen.getByText('Hello three')).toBeVisible();
	});

	test('reads the parts of a part that was read, too', async () => {
		const inner = vi.fn(() => Promise.resolve(Hello));

		// its code declares another part when it is read
		onDemand(() => {
			onDemand(inner);

			return Promise.resolve(Hello);
		});
		await loadRest();
		expect(inner).toHaveBeenCalledTimes(1);
	});
});
