import { atom } from 'jotai';
import { type AlertKind } from './attention.model.ts';

/** Why each tab wants the person, by tab id: its tab blinks until it is looked at. */
export const attentionAtom = atom<Record<string, AlertKind>>({});

/** What a plain terminal said that may be worth telling, until it is told. */
export interface RaisedAlert {
	paneId: string;
	kind: AlertKind;
	message?: string;
}

/** The alerts of plain terminals that wait to be told. */
export const raisedAlertsAtom = atom<RaisedAlert[]>([]);

/** Raises the alert of a plain terminal: it is told when its tab is not looked at. */
export const raiseAlertAtom = atom(null, (get, set, alert: RaisedAlert) =>
	set(raisedAlertsAtom, [...get(raisedAlertsAtom), alert]),
);
