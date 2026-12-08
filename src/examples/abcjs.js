/** The {compose} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `X:1
T:Morning on the Lake
C:An example tune
M:3/4
L:1/8
Q:1/4=96
K:D
%%score {1 2}
V:1 clef=treble name="Melody"
V:2 clef=bass name="Bass"
% Two voices, written with the @ shorthand: @1 is [V:1].
% Press play; click a note to hear it and find it in the text.
@1 !mf! A2 | d3 e f2 | e2 d2 B2 | A4 F2 | A6 |
@2 z2 | D,6 | G,,6 | A,,6 | D,6 |
@1 !<(! f2 g2 a2 | b3 a g2 !<)! | !f! a2 f2 d2 | e6 |
@2 D,6 | G,,6 | D,6 | A,,6 |
@1 !p! d3 e f2 | !>! g2 f2 e2 | (d2 c2) B2 | A6 |
@2 D,6 | E,6 | G,,2 A,,4 | D,6 |]
`;
