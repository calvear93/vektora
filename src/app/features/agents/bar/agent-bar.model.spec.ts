import { describe, expect, test } from 'vitest';
import { type ProviderProfile } from '../../../ipc/ipc.model.ts';
import {
	changed,
	liveControls,
	liveLine,
	modelOf,
	toTake,
} from './agent-bar.model.ts';

const profile = (more: Partial<ProviderProfile>) =>
	({
		efforts: [],
		liveActions: [],
		liveEffort: '',
		liveFast: '',
		liveModeKeys: '',
		liveModel: '',
		models: [],
		...more,
	}) as ProviderProfile;

describe('agent bar model', () => {
	test('a tool that takes nothing while it is open has no bar', () => {
		expect(liveControls(undefined)).toBeNull();
		expect(liveControls(profile({}))).toBeNull();
		// a way to change the model is of no use with no model to offer
		expect(
			liveControls(profile({ liveModel: '/model {model}' })),
		).toBeNull();
	});

	test('the controls are the ones its tool takes', () => {
		const controls = liveControls(
			profile({
				efforts: ['low', 'high'],
				liveActions: ['/compact', ' '],
				liveEffort: '/effort {effort}',
				liveModeKeys: '\u001B[Z',
				liveModel: '/model {model}',
				models: ['sonnet'],
			}),
		);

		expect(controls).toMatchObject({
			actions: ['/compact'],
			hasEffort: true,
			hasFast: false,
			hasMode: true,
			hasModel: true,
		});
	});

	test('only a plain word is typed in a line', () => {
		expect(liveLine('/model {model}', '{model}', 'opus')).toBe(
			'/model opus',
		);
		expect(liveLine('/model {model}', '{model}', 'opus[1m]')).toBe(
			'/model opus[1m]',
		);
		expect(liveLine('/fast {fast}', '{fast}', 'on')).toBe('/fast on');
		expect(
			liveLine('/model {model}', '{model}', 'x\r/clear'),
		).toBeUndefined();
		expect(liveLine('/model {model}', '{model}', 'a b')).toBeUndefined();
		expect(liveLine('/model {model}', '{model}', '')).toBeUndefined();
		expect(liveLine('/model', '{model}', 'opus')).toBeUndefined();
	});

	test('the model a tool tells is the one of the list', () => {
		const models = ['haiku', 'sonnet', 'opus', 'opus[1m]'];

		expect(modelOf(models, 'claude-sonnet-5-6')).toBe('sonnet');
		expect(modelOf(models, 'Opus')).toBe('opus');
		expect(modelOf(models, 'OPUS[1M]')).toBe('opus[1m]');
		expect(modelOf(models, 'gpt-x')).toBeUndefined();
		expect(modelOf(models, undefined)).toBeUndefined();
	});

	test('what was typed is known until the tool tells it again', () => {
		expect(changed(undefined, 'a1', { model: 'opus' })).toStrictEqual({
			id: 'a1',
			effort: '',
			mode: '',
			model: 'opus',
		});
		expect(
			changed(
				{ id: 'a1', effort: 'low', mode: 'plan', model: 'sonnet' },
				'a1',
				{ mode: '' },
			),
		).toMatchObject({ effort: 'low', mode: '', model: 'sonnet' });
	});
});

describe('the model the screen says', () => {
	const seen = { said: 'switched to Opus 4.8', value: 'opus' };

	test('is taken when it is new and another than the known one', () => {
		expect(toTake('fable', seen, undefined)).toBe('opus');
		expect(toTake(undefined, seen, undefined)).toBe('opus');
		expect(toTake('fable', seen, 'switched to Sonnet 5.6')).toBe('opus');
	});

	test('is not taken twice: what the person chose after it stays', () => {
		// the words are still on the screen, and the person went back to another model
		expect(toTake('fable', seen, seen.said)).toBeUndefined();
	});

	test('says nothing when it is the one known, or when nothing is said', () => {
		expect(toTake('Opus', seen, undefined)).toBeUndefined();
		expect(toTake('claude-opus-5-6', seen, undefined)).toBeUndefined();
		expect(toTake('fable', undefined, undefined)).toBeUndefined();
	});

	test('what is so now is taken whenever it is another', () => {
		expect(toTake('low', { value: 'high' }, 'x')).toBe('high');
		expect(toTake('high', { value: 'high' }, 'x')).toBeUndefined();
	});
});
