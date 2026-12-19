# Gaten final icon and wordmark assets: flat background revision

The approved **G and its two dakuten strokes are unchanged**. Only the icon background treatment changed: **no rounded tile, no border, no drop shadow, and no gray surround**.

## Icons

- `gaten-icon-light.svg`: solid **#FFFFFF** full square background, black **#000000** approved G.
- `gaten-icon-dark.svg`: solid **#101114** full square background, light **#F5F5F6** approved G.
- `gaten-icon-themeable.svg`: the same artwork. It switches with CSS `prefers-color-scheme` in compatible SVG viewers. React Native must use `useTheme().dark` to choose the explicit light or dark SVG instead.
- `gaten-icon-monochrome-transparent.svg`: the same artwork with a WHITE foreground and transparent background. It is an optional Android monochrome or adaptive foreground resource. The system controls the tint and background.

## Wordmarks (unchanged)

- `gaten-wordmark-light.svg`
- `gaten-wordmark-dark.svg`
- `gaten-wordmark-themeable.svg`

All wordmark backgrounds are transparent. Wordmark path data is unchanged from the previously approved ZIP.

## Agent instructions

1. Work on the `dev` branch of https://github.com/Anurag-Raut/Gaten.
2. Replace only the branding assets and references that are necessary. Keep the G and dakuten geometry identical to these files.
3. The launcher icon background must be a FULL, FLAT solid background. **Do not introduce a card, rounded rect, stroke, bevel, shadow, gradient, or gray backdrop** in the icon art or Android layers. Android may apply its own adaptive icon mask at the launcher level. Do not pre-mask the artwork.
4. For the in-app wordmark, select light or dark assets with existing `useTheme().dark`. Keep the existing layout and transition behavior. Do not use selectable accent colors.
5. For Android adaptive icons, use the monochrome foreground asset if needed, paired with a flat background color. Do not rasterize a shadowed or card-style icon. Check standard, round, light, dark, and system-themed launcher icons on a device.
6. The app theme can be independent from the OS launcher theme. A CSS `prefers-color-scheme` rule does not automatically respond to app-specific `useTheme()` in React Native or Android launcher resources.
7. Verify that the light icon is exactly #FFFFFF at every background pixel and has no border radius. Verify that the dark icon is exactly #101114 outside the G.
