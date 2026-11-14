# Layout

Views keep the order form, action, chart. Putting the chart between the form and its button pushed the action below the fold. Reserved section heights keep feedback from moving the controls. Accent color marks actionable elements, not inert balances.

The title block takes its content's height, not a section's: a full section left half of it empty and put the button at the fold of a short wide window. Its header slot reserves the taller of the landing tabs and the connected header, so the title holds still between the two at every width. Below the sm breakpoint the sections grow, since a phone wraps the action's status into several lines and the page scrolls there anyway.

The action section anchors the button at its top and the preview rows (Ready, Fee, Cell space) at its bottom; the status takes the height between them, so a status of any length moves neither. Every row is always there, "..." until a preview exists. Each row's value sits on one right edge, so the units line up.

From the sm breakpoint, each balance and unit rate splits at its column's centre: the figure ends there and its word starts there, so the figures stacked in a column line up whatever their word or unit. Centred groups put "100.19 in wallet" and "0.00 in wallet" at different edges. A phone stacks each figure over its word, centred, since its column can't hold both side by side.

The app loads in one piece: the landing quote already needs the SDK, so a lazy shell would add a serial load without a useful boundary.

## Snapshots

Markup snapshots pin the look itself (the classes, inline positions, connector theme) of:

- the chart;
- the action section;
- the form states;
- the network tabs;
- the connector props.

A mutation test showed each of those strings unchecked. A snapshot fails on any of them with one assertion. Asserting each class would restate the markup in the tests. Marking the strings as untestable would be false.

A deliberate design change accepts the cost: update the snapshots with `vitest -u`, then review their diff.
