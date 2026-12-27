# Devella identity

- Revision: 1, approved by Jacob on December 27, 2026, at commit `6ebe01a`. The README uses both marks.
- Scope: two separate marks, the Notch symbol and the Orbit wordmark, each in a positive and a reversed version. There is no combined logo file, palette, app icon, or favicon.
- Master: `assets/design/logos/devella.sketch`, document ID `CC54EC8F-2C83-46DD-8BF1-5D3CBF11A0DB`. The Approved page has one frame for each version. The Construction page has the same paths over their guide lines.

## The marks

![The Notch symbol in charcoal on white, inside its clear space](assets/symbol-positive@2x.png)

Notch is a D with a V cut into its round side, for the first and third letters of the name. A separate triangular stem balances the curve. The mark is 100 units square.

![The Orbit wordmark in charcoal on white, inside its clear space](assets/wordmark-positive@2x.png)

Orbit spells the name with round e's, a sharp v, and a single-story a. It is drawn, not set in a font. The mark is 469 units wide and 102 high.

## Files

Each version is an SVG and a transparent PNG in `assets/images/logos/`. The symbol's PNG is 200 × 200 pixels and the wordmark's is 938 × 204.

| Variant            | File name                   | Ink       | Use on                                 | Smallest height |
| ------------------ | --------------------------- | --------- | -------------------------------------- | --------------- |
| Symbol, positive   | `devella-symbol-positive`   | `#16181D` | White and light backgrounds            | 16 px           |
| Symbol, reversed   | `devella-symbol-reversed`   | `#FFFFFF` | Charcoal `#16181D` or dark backgrounds | 16 px           |
| Wordmark, positive | `devella-wordmark-positive` | `#16181D` | White and light backgrounds            | 24 px           |
| Wordmark, reversed | `devella-wordmark-reversed` | `#FFFFFF` | Charcoal `#16181D` or dark backgrounds | 24 px           |

## Using them

- **Which mark:** use the wordmark where the name isn't already written, such as a page header. Use the symbol beside the name in text, or where the wordmark would be under 24 px high.
- **Clear space:** a quarter of the mark's height on every side. At 24 px high, that is 6 px. In a list row, 8 px between the symbol and its label is enough.
- **Color:** one flat color, charcoal or white.
- **Side by side:** where both marks appear, as in the README heading, put the symbol on the left and center the two on one line. Make the symbol 1.28 times the wordmark's height and leave a gap of about 0.39 times that height. In the README the symbol is 62 px high, the wordmark is 48 px, and the gap is about 20 px on GitHub. The gap is made of spaces, so it varies with the font.
- **README files:** the README uses its own PNGs, `devella-readme-symbol-*@2x.png` and `devella-readme-wordmark-*@2x.png`. Browsers draw an SVG's curves roughly on standard-density screens, and the PNGs stay smooth. They are made for heights of 62 px and 48 px, so don't use them at other sizes.
- **README addresses:** the reversed files use a full web address, because Orca's preview can't find a dark-mode image by its path in the project. The address names commit `2a1aca7`, since the files aren't on `main` yet. Point it to `main` after v3 is merged.
- **Accessible name:** Devella. Where the name or the wordmark is beside the symbol, hide the symbol from screen readers so the name is read once.
- **In text:** write Devella with a capital D. The command is `devella`.

![The symbol in a project list, the wordmark in a documentation header, and both in the README heading, in light and dark](assets/placements@2x.png)

## Don't

- Stretch, crop, rotate, or mirror a mark.
- Fill the notch, or the gap beside the stem.
- Type the name in a font in place of the wordmark, or change its letter spacing.
- Merge the symbol and wordmark into one file, or stack them. Only the side-by-side arrangement is in use.
- Add an outline, a gradient, a shadow, or a second color.
