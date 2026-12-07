# Layout

The page follows the order a user works in: the form, then its button, then the chart as context. Each section reserves its height, so feedback never moves the controls. Accent color marks what a user can act on, not inert balances. The reason for each size and alignment sits in a comment at the markup or style that sets it.

The app loads in one piece: the landing quote already needs the SDK, so a lazy shell would add a serial load without a useful boundary.

## Snapshots

Markup snapshots pin the look itself (the classes, inline positions, connector theme) of:

- the chart;
- the action section;
- the form states;
- the network tabs;
- the connector props.

Without them no test checked those strings, as a mutation run showed. Asserting each class would restate the markup in the tests. A deliberate design change updates the snapshots with `vitest -u`, then reviews their diff.
