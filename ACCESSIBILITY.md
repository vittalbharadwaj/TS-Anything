# Accessibility

The documentation uses a skip link, semantic headings, named navigation, visible focus indicators and text labels for each proof status. Wide tables and code examples have focusable scroll regions. The page works with JavaScript disabled.

## Check a change

1. Run `python3 -m http.server 8100 --directory website` and open http://localhost:8100.
2. Press Tab, then Enter on “Skip to content”. Navigate the headings and the results links with the keyboard. Check that focused controls remain visible.
3. At 200% zoom and a 320 CSS pixel viewport, confirm that prose reflows. Use arrow keys inside wide code and table regions.
4. In a screen reader, read a recorded-match cell with its column header, open a run log and return to the same result.
5. In a terminal, run `pnpm ts-anything --help` and `pnpm ts-anything doctor`. Check the messages with color disabled.

Report an accessibility problem through the behavior issue template. Include the command or page section, browser or terminal version, assistive technology, and the action that was difficult. Remove confidential fixture data. Manual checks are tracked in docs/STATUS.md.
