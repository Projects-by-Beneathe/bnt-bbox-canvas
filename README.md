# bnt-bbox-canvas
[ComfyUI Custom Node] BNT BBox Canvas

Yet another solution for bboxes to be used with the MOSS image model.

Only one node, with combined bbox canvas and prompt. Just plug the elements output into a text encode node to get started!

<img width="889" height="668" alt="image" src="https://github.com/user-attachments/assets/569dd621-ef74-4dd7-9b31-c3769f4de2a7" />


## Features and Controls:

### Node Outputs
- bboxes, elements, preview, width, height
- The elements output is the primary output you need to use the bboxes. Width and Height can plug into empty latent image node inputs for consistency.

### Boxes Menu
- New BBox, Duplicate, Clear All, Unhide All, Corner Shape (Square/Rounded), Scale slider with orientation dropdown.

### Grid Menu
- Snapping controls, Grid style and size

### Templates Menu
- Save/Load BBox templates, accessed via a dropdown list.
- New templates can be forced to obj or text types, and a margin slider determines how much space in between template placed bboxes.

### Data Menu
- Save, Load, Copy and Paste JSON for easily sharing BBox templates

### BBox Layer Panel
- Manage BBox layers via Layer control panel.
- Hierarchy adjustment, hide/unhide
- Description and text entries with expanded text entry modes. (double click on a bbox to open prominent expanded text entry, description for standard obj bboxes and text for text bboxes)
- Color Palette with customizable swatches and swatch preset management. (Right click on a color swatch to modify it)

- Undo and Redo buttons (with CTRL-Z and CTRL-Y shortcuts while node is selected)
