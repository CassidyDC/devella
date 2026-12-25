# Recognizing Devella

## Question

What should a developer recognize when the symbol and the name appear separately?

## Method

On 2026-12-25 I compared the project description and naming history with public descriptions of two alternatives and the environment Devella uses. This was a text study. Image permissions were unknown, so I excluded all reference artwork. No customer interviews, visual similarity search or trademark clearance took place.

## Evidence

| Key and text source                                                                      | Platform and technology                     | What the source says                                                                        | Design implication                                                                                          |
| ---------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A · CassidyDC [README](../../../README.md) and [package metadata](../../../package.json) | Node.js CLI with DDEV                       | The wizard records project choices. A later run can reuse them and preserve existing files. | Explore a shape that suggests pieces fitting back together. Avoid a reset arrow that suggests erasing work. |
| B · WP Engine [Local](https://localwp.com/)                                              | Desktop app, stack unknown                  | Local emphasizes automatic WordPress installation.                                          | A single click signals ease but misses the choices Devella lets developers keep.                            |
| C · [WordPress Studio CLI](https://wordpress.studio/docs/cli/)                           | macOS, Windows and Linux CLI, stack unknown | Studio includes terminal commands for creating sites and sharing previews.                  | A prompt would identify the category but could fit either tool.                                             |
| D · [DDEV](https://ddev.com/)                                                            | Docker on macOS, Windows and Linux          | DDEV supplies project environments across multiple stacks.                                  | Keep the two names easy to distinguish. Avoid an all-capitals abbreviation or a container badge.            |

## Findings

Devella used to be called DDEV Local WP Setup. The [rename](https://github.com/CassidyDC/devella/commit/146e66817ba7d12140ead0cf5eccb81d2709045b) gave it a name that can stand on its own. The initial D still overlaps with DDEV. A distinctive opening or join could make the silhouette recognizable without relying on the initial alone (A, D).

The proposed audience is a developer returning to a project after the first install. The working hypothesis is that a precise fit between parts conveys the reassurance of finding the project as they left it (A–C). Test that reading against a simpler silhouette. In the name, the repeated e and double l give the lettering a natural rhythm. Check whether the two l strokes merge when reduced.

## Sources

The [evidence table](#evidence) links the first-party descriptions. The project baseline is `30eb6ce`. The design implications are proposals for the [brief](../../../management/explorations/in-progress/logo-devella/logo-devella.md).
