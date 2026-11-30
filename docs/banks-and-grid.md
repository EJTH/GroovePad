# Banks and grid editing

## Banks

A bank is a named, coloured workspace containing its own grid layout and controls. Select a bank by clicking its tab. Bank settings can change its title, icon, colour, row count, and column count.

The bank selector uses the available width for its buttons, with up to eight per row at every screen size.

Long-press or right-click a bank tab to open its settings. Choose **Add Bank** from the menu, or the **+** button beside the bank tabs in Edit mode, to create a blank bank, add a personal or factory bank preset, or import a bank from a file. Remove a bank from its settings or remove the current bank from the menu. Removing the last bank leaves an empty workspace in Edit mode, where you can add a new bank.

![Bank tabs and grid workspace](./images/bank-workspace.png)

## Grid editing

Choose **Edit** in the toolbar. In edit mode:

1. Click an empty cell to add a control.
2. Click a control to open its settings.
3. Drag a control to move it, or use its resize handle to resize it. Dropping onto another control offers to swap them.
4. Remove a control from its settings and confirm the removal. Its contents and connections are also removed.

The Add control picker scrolls when its contents do not fit; presets and commonly used controls appear first.

Choose **Duplicate controls** in the toolbar and drag a control to an empty space to duplicate it. The copy must fit without overlapping another control and does not include its external wires. Duplicated Sequenced Loop controls are disarmed. The tool also works inside SubGrids.

Edit, Duplicate, and Wire mode instructions appear as dismissible notifications at the bottom of the workspace. Grid errors and app-wide notices also appear there. Tap a dismissible notification anywhere to close it.

The grid supports up to eight columns and ten rows. Resizing is constrained so existing controls remain inside the grid and do not overlap.

## SubGrids

In edit mode, add **Sub Grid** to an empty cell and use its **Open** button or choose **Open SubGrid** in its settings. In play mode, use its separate **Open** button. Use the normal Edit and Wire toolbar buttons inside it, the grid settings icon in edit mode to resize it, and **Back** to return to its parent. SubGrids can contain other SubGrids.

To put a control on the SubGrid's surface, open the SubGrid in edit mode, select the patch cable icon, select the control, and enable **Show on surface**. Return to the parent and leave Edit or Wire mode to play it. Surfaced controls stretch to fill the available surface while retaining their relative grid positions. The separate Open button enters the grid without triggering its surfaced controls.

In the same configuration dialog, expose and name note, numeric or audio inputs and outputs to wire them from the parent grid. Ports can target controls in another nested SubGrid. Exposed selector outputs participate in its normal destination selection. Remove parent wires and parent exposures before removing a port, and remove a control's exposed ports before deleting it.

To copy a bank, open its bank settings and choose **Copy as SubGrid**. In edit mode, select an empty cell and choose **Paste SubGrid** from Add control. Each paste is an independent snapshot, including nested grids, controls, wires and samples. Copied loops are disarmed. The clipboard lasts until the project is replaced or the page is reloaded.

Loop references to other banks remain connected to those banks and are reported when copying. Main-bus audio routes are converted to the enclosing SubGrid's bank routes; if that would create feedback, copying is rejected. Audio can cross a SubGrid through its component input and output or through its exposed audio ports.

## Control settings

Every control has common identity and layout settings:

- Label
- Colour where supported
- Horizontal or vertical orientation
- Grid position and size

The rest of the settings depend on the control type. Changes are applied through the control settings dialog and then persisted with the project.

For an envelope Tone.js element, the visualizer and knobs can be shown or hidden independently in control settings. If both are hidden, select the envelope widget in play mode to reopen its settings.

Tap a Tone.js widget with no visible controls in play mode to mute or unmute its audio output. This applies to filters, gain, delay and reverb, and to oscillator and noise modes without a Start/Stop button. Effect settings and note playback remain unchanged.

For filter, gain, delay and reverb, choose **Bypass effect** under **Tap action** to switch between the processed and unprocessed input instead of muting. Envelope and mixer settings can optionally show a bypass button; mixer bypass passes inputs through without channel or master processing.

In Volume mode, delay and reverb sliders adjust the wet level from fully dry (0%) to fully wet (100%). Their buttons bypass or enable the effect without changing the wet level.

For delay, enable **Sync to tempo** and choose a note division to follow the project tempo, even when the transport is stopped. Delay-time wires add an offset of up to five seconds in either direction; the resulting delay cannot be negative. Disable sync to return to the saved delay time in seconds.

## Importing banks

Banks can be imported from JSON, ZIP, or GPZ files. A project archive may contain multiple banks, in which case GroovePad asks which bank to import. A bank with loop or automation references to other banks must be imported as part of the complete project so those references are preserved.

## Presets

Save a bank from its bank settings, or open a SubGrid in edit mode and choose the **Save preset** icon. Choose a name when saving; an existing personal preset with the same name is replaced, regardless of type or letter case. Presets include nested grids, wiring, exposed ports, and referenced samples; loops are disarmed. A preset cannot contain loop references outside the saved grid.

Open **Preset library** from the menu to add a preset to the project, export or import a preset ZIP, delete a personal preset, or save a factory preset to the library. Adding a factory preset to a project also saves it to your personal library. Existing personal presets are not overwritten; if a name is already in use, the factory copy gets a numbered suffix. Personal presets are stored in this browser independently of projects. To insert a personal or factory SubGrid preset, select an empty cell in edit mode and choose **Add preset**. It needs enough free space for its saved size.

Use the search, category and sort controls to find presets. Names beginning with `FX-` are Effects, names beginning with `INST-` are Instruments, and all others are Other. Imported and factory presets use the ZIP filename; presets saved in the app use their preset name. Prefixes are case-insensitive.

Factory presets are ZIP files supplied in the repository's `presets` directory at build time; adding one to your library may require an internet connection. Recorded loop notes and automation are omitted when a factory preset is loaded, while loop controls are kept. Importing a preset ZIP as a personal preset preserves its recorded sequences.

[← Previous: Transport and project management](./transport-and-projects.md) · [Next: Controls and modulation →](./controls-and-modulation.md)

