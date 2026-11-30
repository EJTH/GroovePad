# Loops and sequencing

## Loop Sequencer

A Loop Sequencer stores multiple clips of notes and automation. Its compact widget can expose:

- Play/pause
- Arm recording
- Clear the current clip
- Clone a clip
- Move to the next or previous clip
- Open the editor
- Cycle quantisation

The visible buttons are configurable in loop settings. The clip preview scales its note display to the pitches present in the current clip, with grid lines for bars and octaves.
Preview notes and automation curves update at most five times per second and pause off-screen; playback timing is unaffected.

## Recording a clip

1. Add an Instrument Pad or other note source.
2. Add a Loop Sequencer.
3. Choose a clip and arm recording.
4. Set metronome, sync mode, quantisation, and recording scope as needed.
5. Play the source control while transport is running.
6. Disarm or stop recording, then play the clip.

Recording scope controls whether events from the current bank or all banks are captured. The current bank includes controls inside its SubGrids, including surface controls. Loop notes may target instruments in another bank, so complete-project loading is required to preserve those references.

MIDI IN notes and learned pad outputs can be recorded as notes; learned CC movements are recorded as automation. Playback uses the original MIDI IN output and its current wires.

## Sequenced Loop Editor

The editor represents note rows and automation rows over the clip timeline. Notes store source, pitch, velocity, position, duration, and optional pitch bend and source output. Automation stores source, parameter, value, position, and active state.

Drag a note's start or end handle across multiple grid cells in one gesture to resize it. Resizing snaps to the configured quantisation; moving the start preserves the note's end.

Opening the editor fullscreen from control settings temporarily hides the settings dialog without saving or discarding changes. Exiting fullscreen restores the settings dialog.

Clips are bounded by bar length and the supported clip range. The editor's **Q** button cycles the loop quantisation through 1/4, 1/8, 1/16, and 1/32. The grid and edit snapping update immediately without changing existing recorded timing.

![Loop sequencer and editor](./images/loop-sequencer.png)

[← Previous: Sampler](./sampler.md) · [Next: Sample assets →](./assets.md)

