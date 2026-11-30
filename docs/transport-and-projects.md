# Transport and project management

## Transport

The transport header provides:

- **Record**: starts a session recording. Press it again to stop and download the selected format.
- **Play/Pause**: starts or pauses the shared transport clock.
- **BPM**: opens project settings for tempo changes.
- **Metronome**: enables the four-beat indicator and metronome output.

Playback and recording are independent: recording captures the audio output, while playback controls the musical clock used by loops and synced controls.

## Project settings

Project settings contain:

- Project name
- BPM
- Control update interval
- Scrolling information text
- Information scroll speed

Changes are saved automatically to local project storage.

## App settings

Open **Menu → Settings** for preferences stored in this browser, independently of projects:

- Sequencer preview line thickness scales note and automation lines.
- Max control update interval defaults to Auto, which follows the project setting. Choosing an interval overrides the project setting.
- Audio context latency hint and sample rate take effect after reloading. Leave sample rate blank to use the device default; supported rates vary by browser and device.
- Session recording format defaults to WAV. Choose a format supported by your browser.

## New, load, and save

Use the menu to:

- **New project**: replace the current project with the default template after confirmation.
- **Load project**: import a `.zip` or `.gpz` project and replace the current workspace after confirmation.
- **Save project**: download the current project as a ZIP named after the project. Spaces and characters unsuitable for filenames are replaced with underscores. An empty name uses `groovepad-project.zip`.

Loading and saving errors are shown in the workspace so a failed operation does not silently replace data.
If the default template cannot be fetched, **New project** starts an empty project in edit mode instead. **Menu → About → Load demo project** replaces the current project with the welcome demo after confirmation.

## Persistence

GroovePad debounces local saves and also saves when the page is hidden or unloaded. Invalid or unavailable storage is reported with a recovery action rather than overwriting the saved project.

[← Previous: Getting started](./getting-started.md) · [Next: Banks and grid editing →](./banks-and-grid.md)

