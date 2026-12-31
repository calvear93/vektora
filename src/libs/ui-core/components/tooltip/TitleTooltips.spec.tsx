import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HoverCard } from '../hover-card/HoverCard.tsx';
import { TitleTooltips } from './TitleTooltips.tsx';
import { Tooltip } from './Tooltip.tsx';

// it has no role: it is only for the eyes
const hint = () =>
	// eslint-disable-next-line testing-library/no-node-access -- as above
	document.querySelector('[data-title-hint]:not([data-leaving])');

const rest = () => act(() => vi.advanceTimersByTime(1000));

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('TitleTooltips', () => {
	test('a title is a hint of the kit, and not of the system', () => {
		render(
			<>
				<button title='Says more' type='button'>
					<b>one</b>
				</button>
				<TitleTooltips />
			</>,
		);

		const button = screen.getByRole('button');

		fireEvent.pointerOver(screen.getByText('one'));
		expect(button).not.toHaveAttribute('title');
		expect(hint()).toBeNull();
		rest();
		expect(hint()).toHaveTextContent('Says more');

		// it is given back when the pointer leaves
		fireEvent.pointerOver(document.body);
		expect(button).toHaveAttribute('title', 'Says more');
		expect(hint()).toBeNull();
	});

	test('the bubble says it is all there is to back, and not the room around it', () => {
		render(
			<>
				<button title='One' type='button' />
				<TitleTooltips />
			</>,
		);
		fireEvent.pointerOver(screen.getByRole('button'));
		rest();
		// where the window lets the desktop through, the page is made solid under what
		// says so: without it, a dark frame showed around the bubble
		expect(
			// eslint-disable-next-line testing-library/no-node-access -- as above
			hint()?.querySelector(':scope > [data-glass]'),
		).toHaveTextContent('One');
	});

	test('going straight to another control, its hint is a new bubble', () => {
		render(
			<>
				<button title='One' type='button' />
				<button title='Two' type='button' />
				<TitleTooltips />
			</>,
		);

		const [one, two] = screen.getAllByRole('button');

		fireEvent.pointerOver(one!);
		rest();

		const first = hint();

		// both at once, as when the page is busy: it is never seen closed in between
		act(() => {
			two!.dispatchEvent(new Event('pointerover', { bubbles: true }));
			vi.advanceTimersByTime(1);
		});

		expect(hint()).toHaveTextContent('Two');
		expect(hint()).not.toBe(first);
	});

	test('nor when its control is deeper, or has a card', () => {
		render(
			<>
				<Tooltip content='Go back (Alt+←)'>
					<span>
						<button title='Go back' type='button' />
					</span>
				</Tooltip>
				<HoverCard content={<i title='Of the card'>card</i>}>
					<a href='/one' title='One'>
						one
					</a>
				</HoverCard>
				<TitleTooltips />
			</>,
		);

		for (const element of [
			screen.getByRole('button'),
			screen.getByRole('link'),
		]) {
			fireEvent.pointerOver(element);
			rest();
			expect(hint()).toBeNull();
			expect(element).not.toHaveAttribute('title');
		}
	});

	test('what has a tooltip of its own shows that one alone', () => {
		render(
			<>
				<Tooltip content='Ends it and closes its terminal'>
					<button title='End' type='button' />
				</Tooltip>
				<TitleTooltips />
			</>,
		);

		const button = screen.getByRole('button');

		fireEvent.pointerOver(button);
		rest();
		expect(hint()).toBeNull();
		// nor does the system draw it
		expect(button).not.toHaveAttribute('title');
		fireEvent.pointerOver(document.body);
		expect(button).toHaveAttribute('title', 'End');
	});

	test('a tooltip that is off leaves the title to say it', () => {
		render(
			<>
				<Tooltip content='More' disabled>
					<button title='End' type='button' />
				</Tooltip>
				<TitleTooltips />
			</>,
		);

		fireEvent.pointerOver(screen.getByRole('button'));
		rest();
		expect(hint()).toHaveTextContent('End');
	});

	test('a press and a scroll take it away', () => {
		render(
			<>
				<button title='Says more' type='button' />
				<TitleTooltips />
			</>,
		);

		const button = screen.getByRole('button');

		for (const leave of [fireEvent.pointerDown, fireEvent.scroll]) {
			fireEvent.pointerOver(button);
			rest();
			expect(hint()).not.toBeNull();
			leave(button);
			expect(hint()).toBeNull();
			expect(button).toHaveAttribute('title', 'Says more');
			fireEvent.pointerOver(document.body);
		}
	});

	test('a title that changes meanwhile is the one that stays', () => {
		const { rerender } = render(
			<>
				<p title='before'>text</p>
				<TitleTooltips />
			</>,
		);

		fireEvent.pointerOver(screen.getByText('text'));
		rest();
		rerender(
			<>
				<p title='after'>text</p>
				<TitleTooltips />
			</>,
		);
		fireEvent.pointerOver(screen.getByText('text'));
		expect(hint()).toHaveTextContent('after');
		fireEvent.pointerOver(document.body);
		expect(screen.getByText('text')).toHaveAttribute('title', 'after');
	});
});
