# Controls and modulation

## Control types

The grid control picker provides these control families:

| Control | Purpose |
| --- | --- |
| Pad | Trigger a connected control |
| Instrument Pad | Play an instrument |
| Knob | Produce a numeric value |
| LFO | Produce a periodic modulation signal |
| Mod Wheel | Produce manual modulation |
| Piano Roll | Play pitched notes |
| MIDI IN | Receive notes and learned controller outputs |
| MIDI OUT | Send notes to a MIDI device |
| Arpeggiator | Transform held notes into a sequence |
| Output Selector | Select among output destinations |
| Loop Sequencer | Record and play clips |

Each control exposes outputs and/or inputs appropriate to its role. The settings dialog previews the live control while parameters are edited.
The LFO waveform preview updates at most 12 times per second and pauses off-screen; modulation continues at its normal rate.
LFO waveforms are sine, saw and square. Older projects using random LFOs are converted to sine when loaded.
LFO hold is no longer available; previously recorded hold automation has no effect.

For a Pad, position-based velocity and pressure reach their maximum in the bottom 20% of the pad. When rotated, this region is on the left. Pressure-sensitive input uses the reported pressure instead.

Knob dragging uses at least 100 pixels for the full range, or one pixel per step when that requires more travel.

For MIDI IN, select a device and choose **Learn outputs**, then move knobs or press pads. Learned CC controls provide numeric outputs; learned pads provide separate note outputs with editable output notes and are excluded from the main Notes output. Learned mappings retain their MIDI channel. Remove their wires and exposed ports before deleting them.

## Wiring controls

Choose **Wire**, then drag from a source to a destination control, or select each in order. Each existing cable has a socket at both ends. Drag either socket to another control to reconnect that end, or select a socket and then a control; select **Remove selected wire** in the notification to disconnect it. Select **Cancel** or dismiss the notification to cancel the selection without removing the wire. Invalid drops leave the original connection in place. GroovePad filters the available parameters to compatible connections. When moving the destination, configure its mapping again. A connection can use:

- **Absolute mapping**: map the source range into a target range.
- **Modulation**: apply a relative offset, with a configurable amount or range.

Audio wires are solid green, Tone.js modulation paths are light green, note wires alternate green and white dashes, and other numeric wires are white. Note input plugs are dashed as well. A new wire stays white until its connection type is selected.

![Wiring controls](./images/wire-mode.png)

Connections are validated before they are saved. Existing wires can be edited or removed from control settings. Cycles and duplicate source/target mappings are rejected.

An unconfigured local knob-to-Tone-processor connection defaults to absolute mapping across the parameter's range. Choose **MOD** to apply an offset to its saved value instead. Supported processor parameters and the 303 filter frequency combine their numeric sources in a Tone signal graph, including LFOs routed through knobs and mod-wheel depth. When all LFO paths lead to supported audio-rate parameters, with or without intermediate knobs, the knob displays are sampled directly from the audio graph rather than updating the grid each frame. Mixed routes still update the grid where needed.

Selectors, SubGrid boundaries, other instrument settings, oscillator and noise settings, smoothed LFOs, and parameters without a Tone audio input continue to use control-rate updates. Reverb decay changes regenerate the impulse asynchronously and may take time to become audible.

## Automation

Knobs, mod wheels, LFOs, piano rolls, MIDI IN controls, arpeggiators, instrument pads, and loop sequencers expose parameters that can be used by modulation and loop automation. When a loop records automation, the source and parameter are stored alongside note events and replayed with the selected clip.

## Note repeat

Activate **Note repeat** and choose 1/4, 1/8, 1/16, or 1/32. Pad and note controls then repeat input at the selected transport division while playback is running.

[← Previous: Banks and grid editing](./banks-and-grid.md) · [Next: Synth instruments →](./instruments-and-sound.md)

