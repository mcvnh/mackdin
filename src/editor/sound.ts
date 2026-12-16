import { useEffect, useRef } from "react";

interface Tone {
  id: string;
  freq: number;
}

let audio: AudioContext | null = null;

/**
 * Plays a quiet square-wave tone for each sounding buzzer whose Sound is on, and stops it when
 * the buzzer goes quiet, is switched to Sound off, or leaves the schematic. Browsers only allow
 * audio after a user gesture; turning Sound on in the inspector is one.
 */
export function useBuzzerSound(tones: Tone[]) {
  const playing = useRef(new Map<string, { osc: OscillatorNode; gain: GainNode; freq: number }>());
  const key = tones.map((t) => `${t.id}:${t.freq}`).join(",");

  useEffect(() => {
    const now = new Map(tones.map((t) => [t.id, t.freq]));
    for (const [id, v] of playing.current)
      if (now.get(id) !== v.freq) {
        v.gain.gain.setTargetAtTime(0, v.osc.context.currentTime, 0.01);
        v.osc.stop(v.osc.context.currentTime + 0.1);
        playing.current.delete(id);
      }
    for (const [id, freq] of now) {
      if (playing.current.has(id)) continue;
      audio ??= new AudioContext();
      if (audio.state === "suspended") void audio.resume();
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "square";
      osc.frequency.value = Math.max(20, Math.min(12000, freq));
      // shared between buzzers so several at once do not get louder than one
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(0.04 / Math.max(1, now.size), audio.currentTime, 0.01);
      osc.connect(gain).connect(audio.destination);
      osc.start();
      playing.current.set(id, { osc, gain, freq });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(
    () => () => {
      for (const v of playing.current.values()) v.osc.stop();
      playing.current.clear();
    },
    [],
  );
}
