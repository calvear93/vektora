/** The notes of the sound, in hertz: two for news, a lower pair for an agent that wants an answer. */
const NOTES = { calm: [660, 880], urgent: [880, 660] } as const;
/** How long each note lasts, in seconds. */
const NOTE_SECONDS = 0.14;
/** How loud the sound is, of 1. */
const VOLUME = 0.12;

let audio: AudioContext | undefined;

/**
 * Plays the short sound of an alert. It is made here, from two notes: the app ships
 * no sound file. Nothing happens where sound cannot be played.
 *
 * @param isUrgent - whether the agent wants an answer
 */
export const playChime = (isUrgent: boolean) => {
	try {
		audio ??= new AudioContext();

		const start = audio.currentTime;

		for (const [index, frequency] of NOTES[
			isUrgent ? 'urgent' : 'calm'
		].entries()) {
			const at = start + index * NOTE_SECONDS;
			const tone = audio.createOscillator();
			const gain = audio.createGain();

			tone.type = 'sine';
			tone.frequency.value = frequency;
			gain.gain.setValueAtTime(0, at);
			gain.gain.linearRampToValueAtTime(VOLUME, at + 0.01);
			gain.gain.linearRampToValueAtTime(0, at + NOTE_SECONDS);
			tone.connect(gain).connect(audio.destination);
			tone.start(at);
			tone.stop(at + NOTE_SECONDS);
		}
	} catch {
		// a machine with no sound has no sound to play
	}
};
