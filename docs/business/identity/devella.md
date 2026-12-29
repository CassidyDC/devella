# Devella identity

- Revision: 2, approved by Jacob on December 28, 2026, at commit `17148ff`. It adds the stacked logo, which Jacob asked for as the README header. Revision 1, the two separate marks, was approved by Jacob on December 27, 2026, at commit `223027c`.
- Scope: the Notch symbol, the Orbit wordmark, and a stacked logo that combines them, each in a positive and a reversed version. There is no palette, app icon, or favicon.
- Master: `assets/design/logos/devella.sketch`, document ID `CC54EC8F-2C83-46DD-8BF1-5D3CBF11A0DB`. The Approved page has one frame for each version. The Construction page has the same paths over their guide lines. The stacked logo is built from the SVG files and has no frame in the master.

## The marks

![The Notch symbol in charcoal on white, inside its clear space](assets/symbol-positive@2x.png)

Notch is a D with a V cut into its round side, for the first and third letters of the name. A separate triangular stem balances the curve. The mark is 100 units square.

![The Orbit wordmark in charcoal on white, inside its clear space](assets/wordmark-positive@2x.png)

Orbit spells the name with round e's, a sharp v, and a single-story a. It is drawn, not set in a font. The mark is 469 units wide and 102 high.

![The stacked logo in charcoal, with the Notch symbol centered above the Orbit wordmark](../../../assets/images/logos/devella-stacked-positive@2x.png)

The stacked logo centers Notch above Orbit, with both shapes unchanged. The symbol is 1.98 times the wordmark's height and the gap is 0.57 times that height. The logo is 469 units wide and 362 high.

## Files

Each version is an SVG and a transparent PNG in `assets/images/logos/`. The symbol's PNG is 200 × 200 pixels, the wordmark's is 938 × 204, and the stacked logo's is 938 × 724.

| Variant            | File name                   | Ink       | Use on                                 | Smallest height |
| ------------------ | --------------------------- | --------- | -------------------------------------- | --------------- |
| Symbol, positive   | `devella-symbol-positive`   | `#16181D` | White and light backgrounds            | 16 px           |
| Symbol, reversed   | `devella-symbol-reversed`   | `#FFFFFF` | Charcoal `#16181D` or dark backgrounds | 16 px           |
| Wordmark, positive | `devella-wordmark-positive` | `#16181D` | White and light backgrounds            | 24 px           |
| Wordmark, reversed | `devella-wordmark-reversed` | `#FFFFFF` | Charcoal `#16181D` or dark backgrounds | 24 px           |
| Stacked, positive  | `devella-stacked-positive`  | `#16181D` | White and light backgrounds            | 86 px           |
| Stacked, reversed  | `devella-stacked-reversed`  | `#FFFFFF` | Charcoal `#16181D` or dark backgrounds | 86 px           |

## Using them

- **Which mark:** use the wordmark where the name isn't already written, such as a page header. Use the symbol beside the name in text, or where the wordmark would be under 24 px high. Use the stacked logo at the top of a page that introduces Devella, as in the README. At its smallest height, its wordmark is 24 px high.
- **Clear space:** a quarter of the mark's height on every side. At 24 px high, that is 6 px. In a list row, 8 px between the symbol and its label is enough. Around the stacked logo, leave a quarter of its wordmark's height.
- **Color:** one flat color, charcoal or white.
- **Side by side:** where both marks appear on one line, put the symbol on the left and center the two vertically. Make the symbol 1.28 times the wordmark's height and leave a gap of about 0.39 times that height.
- **README files:** the README uses its own PNGs, `devella-readme-stacked-*@2x.png`. Browsers draw an SVG's curves roughly on standard-density screens, and the PNGs stay smooth. They are made for a height of 170 px, with a 95 px symbol, a 27 px gap, and a 48 px wordmark, so don't use them at other sizes. The separate `devella-readme-symbol-*` and `devella-readme-wordmark-*` PNGs are from the earlier side-by-side heading, at 62 px and 48 px.
- **README address:** the reversed file uses a full web address, because Orca's preview can't find a dark-mode image by its path in the project. The address names commit `1dc448f`, since the file isn't on `main` yet. Point it to `main` after v3 is merged.
- **Accessible name:** Devella. Where the name or the wordmark is beside the symbol, hide the symbol from screen readers so the name is read once.
- **In text:** write Devella with a capital D. The command is `devella`.

![The symbol in a project list, the wordmark in a documentation header, and the earlier side-by-side README heading, in light and dark](assets/placements@2x.png)

## Don't

- Stretch, crop, rotate, or mirror a mark.
- Fill the notch, or the gap beside the stem.
- Type the name in a font in place of the wordmark, or change its letter spacing.
- Combine the symbol and wordmark in any arrangement other than the stacked logo or side by side, or change the stacked logo's proportions.
- Add an outline, a gradient, a shadow, or a second color.
