# The terminal's font

FiraMono Nerd Font Mono 3.3.0: [Fira Mono](https://github.com/mozilla/Fira)
with the icons of [Nerd Fonts](https://www.nerdfonts.com), which shell
prompts and programs such as `btop` draw with.

| File | What is in it |
| --- | --- |
| `FiraMonoNerdFontMono-Text-Regular.woff2` | The letters, regular. |
| `FiraMonoNerdFontMono-Text-Bold.woff2` | The letters, bold. |
| `FiraMonoNerdFontMono-Icons.woff2` | Every icon. A browser fetches it only when an icon is on screen. |

They are made from the font's `.otf` files by
[`scripts/terminal-font.py`](../../../scripts/terminal-font.py), which says
why it is split this way. Nothing is taken out: the three files together
have every character of the font.

## License

Fira Mono is under the SIL Open Font License 1.1, in [LICENSE.txt](LICENSE.txt),
and so is the patched font. The icons come from several projects, each under
its own license, which Nerd Fonts lists in its
[license audit](https://github.com/ryanoasis/nerd-fonts/blob/-/license-audit.md).
