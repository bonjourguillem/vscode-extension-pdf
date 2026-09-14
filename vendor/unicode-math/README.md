# Unicode math symbol data

The unmodified `unicode-math-table.tex` is from unicode-math 0.8r (2023-08-13),
as distributed by TeX Live 2026. The complete original work is available at
https://github.com/latex3/unicode-math/tree/v0.8r.

Copyright 2006–2018 Will Robertson, 2010–2017 Philipp Stephani,
2011–2017 Joseph Wright, and 2012–2015 Khaled Hosny.
Licensed under LPPL 1.3c or later; see LICENSE.

The extension's generated `src/unicodeMathSymbols.ts` is a modified representation
of this data, maintained with the extension. It separates standalone symbols,
combining accents, and layout decorations. It is not an upstream unicode-math file.
The bundled original table, license, provenance hash, and generator make the data
reviewable and reproducible. No TeX installation or network request is needed at runtime.

To regenerate, run `node scripts/generate-math-symbols.mjs`, then format the generated
TypeScript with the repository's Prettier command. A catalog version update requires
reviewing the expected entry count in the generator and running the coverage tests.
