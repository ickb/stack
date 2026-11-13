# Layout

Views keep the order form, action, chart. Putting the chart between the form and its button pushed the action below the fold. Reserved section heights keep feedback from moving the controls. Accent color marks actionable elements, not inert balances.

From the sm breakpoint, each balance and unit rate splits at its column's centre: the figure ends there and its word starts there, so the figures stacked in a column line up whatever their word or unit. Centred groups put "100.19 in wallet" and "0.00 in wallet" at different edges. A phone stacks each figure over its word, centred, since its column can't hold both side by side.

The app loads in one piece: the landing quote already needs the SDK, so a lazy shell would add a serial load without a useful boundary.

## Snapshots

Markup snapshots pin the look itself (the classes, inline positions, connector theme) of:

- the chart;
- the action section;
- the form states;
- the testnet hint;
- the network tabs;
- the connector props.

A mutation test showed each of those strings unchecked. A snapshot fails on any of them with one assertion. Asserting each class would restate the markup in the tests. Marking the strings as untestable would be false.

A deliberate design change accepts the cost: update the snapshots with `vitest -u`, then review their diff.
