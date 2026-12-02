// coroca's default accent: the logo purple.
//
// Structured exactly like the "purple" accent (which matches modern Scratch: menu bar, buttons and tabs share
// one color), but with coroca's logo color #704DFF = hsl(252, 100%, 65%) instead of Scratch's #855CD6.
// Everything not listed here falls back to the light/dark GUI theme (see Theme#getGuiColors).
//
// To tweak the look, only this file needs to change. For example, to keep Scratch's classic blue buttons and
// use the purple only for the menu bar, delete the three 'motion-*' lines (like accent/blue.js does).
const guiColors = {
    'motion-primary': '#704dff',
    'motion-primary-transparent': 'hsla(252, 100%, 65%, 0.9)',
    'motion-tertiary': 'hsla(252, 60%, 52%, 1)', /* #593BCE */

    'looks-secondary': '#704dff', /* menu bar */
    'looks-transparent': 'hsla(252, 100%, 65%, 0.35)',
    'looks-light-transparent': 'hsla(252, 100%, 65%, 0.15)',
    'looks-secondary-dark': 'hsla(252, 60%, 52%, 1)' /* #593BCE */
};

const blockColors = {};

export {
    guiColors,
    blockColors
};
