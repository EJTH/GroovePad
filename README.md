# Getting started

GroovePad is a highly customizable, modular, flexible and open-source music groovebox application that runs in your browser, smartphone, tablet or desktop. It is designed and intended for jamming and performing and as such doesnt feature an "arrangement" timeline, instead a session record feature lets you capture your jams directly to an audio file.

[Try GrooveBox.io now!](https://groovebox.io)

[Try GrooveBox.io Beta!](https://groovebox.io/beta)

## Brief list of features

- 303, 808, 909 Synths (More and better synth models are planned)
  - Unmodulated 808/909 drums cache recently used sound variants. Repeated noise and overlapping hits may sound slightly different from live synthesis.

- A feature rich sampler:
  - supports toggleable loops and hits.
  - polyphonic, as much as your device can handle
  - sustain (loop or back and forth if the sample is not long enough)
  - ADSR Envelope
  - Cuts: randomize cuts, play a specific cut - Automate or modulate selection
  - Editor with zoom for precise placement of start/stop/cut markers.
- A fully modular grid where everything can be rearranged and resized with the following elements currently implemented and many more planned:
  - Instruments
  - Knobs, Faders and modwheel
  - LFOs and Envelopes. LFO control updates, waveform movement, and manual knob and mod-wheel input follow the project control update interval (default: 32nd notes), including when playback is stopped. The app Settings can override this interval. Sequenced knob and mod-wheel values follow the same interval; audio-rate modulation remains continuous.
  - Arppegiator (More "MIDI" stuff will be added)
  - Pads, pad grids, piano rolls.
  - MIDI IN and MIDI OUT controls route note on/off and velocity over grid wires. Enable MIDI in a control, select a device and channel in its settings, and allow browser permission. In MIDI IN settings, use Learn outputs and move knobs or press pads to add wireable CC and individual note outputs; each pad's output note can be changed. Learned pads are excluded from the main Notes output, and learned outputs retain the channel they were learned on. MIDI IN defaults to all channels; MIDI OUT defaults to channel 1. Web MIDI requires a supported browser and HTTPS or localhost. Device selections are saved but MIDI must be enabled again after reload.
  - A loop sequencer that can record notes and automation on any other compoenent!
    - Intuitive loop sequence clip editor.
  - A simple to use grid system with an optional but powerful wire system that lets you route any value, note or signal for advanced synth modulation or even workflows.
  - SubGrid components that can be used to built reusable patches and workflows.
  - Tone.js exposed as building blocks.
  - App local preset bank and downloadable factory presets.

## Planned features (Soon)
Within 14 day I hope to have implemented the following features:
- More and more refined synth models.
- FX (Punch in, global send channels, wireing etc - ~70% done now!)
- Planned FX: Beat repeat, Stutter, Reverb, Echo, Filters, EQ, Limiter, Bitcrush, Flanger, Pitch shift, spectral freeze, gain, tube amp and more!
- More presets.


# Installing for offline use
The official GroovePad.io app cannot be found on any "app store". The app is an HTML5 Progressive Web Application - So it has to be installed on your device through the browser. How to do this depends on the platform, see below.

## iOS

1. Open GroovePad.io in Safari while online.
2. Tap **Share**, then **Add to Home Screen**.
3. Confirm, then open GroovePad from its Home Screen icon.

## Android

1. Open GroovePad.io in Chrome while online.
2. Open the browser menu and tap **Install app** or **Add to Home screen**.
3. Confirm, then open GroovePad from its app icon.

## Chrome

1. Open GroovePad.io in Chrome while online.
2. Select the install icon in the address bar, or open the menu and choose **Install app**.
3. Confirm the installation and launch GroovePad from the installed app.

# Release Notes

## 1.1.0
- New sequence editor features: Drag start/end of notes to readjust, change quantization from editor.
- Preset and factory preset system in place.
- Lots of performance improvements, UX improvements.


# Build & Development

See the [developer guide](docs/developer-guide.md).

# License

GroovePad.io is licensed under the GNU Affero General Public License v3.0 or later. See [LICENSE](LICENSE).