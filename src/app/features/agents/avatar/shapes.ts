import { createElement, Fragment, type ReactNode } from 'react';
import styles from './AgentAvatar.module.css';

/* the parts a figure is made of, each in one line: a figure is read as its list of parts */

const EDGE = { stroke: 'var(--avatar-edge)', strokeWidth: 1.6 };
/** What a part is painted with: a class of the avatar, or a colour of its own (`#…`). */
const paint = (ink: string) =>
	ink.startsWith('#') ? { fill: ink, ...EDGE } : { className: styles[ink] };

/** A path. */
export const path = (ink: string, d: string) =>
	createElement('path', { ...paint(ink), d });

/** A line of a colour, with nothing inside. */
export const line = (stroke: string, strokeWidth: number, d: string) =>
	createElement('path', {
		d,
		fill: 'none',
		stroke,
		strokeLinecap: 'round',
		strokeLinejoin: 'round',
		strokeWidth,
	});

/** A box, from its corner. */
export const box = (
	ink: string,
	x: number,
	y: number,
	width: number,
	height: number,
	rx = 0,
) => createElement('rect', { ...paint(ink), height, rx, width, x, y });

/** A disc, or an oval. */
export const disc = (
	ink: string,
	cx: number,
	cy: number,
	rx: number,
	ry: number = rx,
) => createElement('ellipse', { ...paint(ink), cx, cy, rx, ry });

/** The parts of a figure, from the one behind to the one in front. */
export const draw = (...parts: ReactNode[]) =>
	createElement(Fragment, null, ...parts);
