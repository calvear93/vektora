import { atom } from 'jotai';
import { type SecretInfo } from '../../ipc/ipc.model.ts';

/** A value to add, as much as is known of it. */
export interface NewVariable {
	name: string;
	hosts?: string;
	isSecret?: boolean;
	value?: string;
}

/** What the form of the variables is asked to show. */
export interface VariablesAsk {
	/**
	 * The environment whose values are edited: its name, empty for the values of every
	 * one, or nothing to make a new one.
	 */
	environment: string | null;
	/** A value to start with, after the ones there are. */
	add?: NewVariable;
}

/** The form of the variables; nothing while it is closed. */
export const variablesAskAtom = atom<VariablesAsk | null>(null);

/** The secret in its form; nothing while it is closed. */
export const secretAskAtom = atom<{
	isNew: boolean;
	secret: SecretInfo;
} | null>(null);

export const NEW_SECRET: SecretInfo = {
	allowedHosts: [],
	allowRun: false,
	hasValue: false,
	name: '',
	note: '',
};
