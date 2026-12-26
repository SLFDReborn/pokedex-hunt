# Data attribution

English card metadata is imported from [TCGdex](https://www.tcgdex.net/), using its [cards-database](https://github.com/tcgdex/cards-database). Pokémon species names are supplied by [PokéAPI](https://pokeapi.co/). Images are linked from their source URLs, not distributed in this repository. Pokémon names and artwork belong to their respective owners; this is an unofficial collector tool.

## TCGdex database MIT notice

Source: https://github.com/tcgdex/cards-database/blob/master/LICENSE

MIT License

Copyright (c) 2021 TCGdex

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## PTCG-database

Older Japanese (and Traditional Chinese) Pokémon sets that TCGdex does not carry can be added from the open [PTCG-database](https://github.com/type-null/PTCG-database) project through a catalogue pack (see docs/SHARED_CATALOGUE.md). Its card data is derived from pokemon-card.com; the project's own work is under the MIT licence (Copyright (c) type-null). Card names, artwork and images remain the property of The Pokémon Company and their respective owners; images are linked, not copied. The pack and its data are for personal, non-commercial use.

## TCGCSV

The optional `--tcgcsv` mode of `scripts/build-dextcg-pack.mjs` reads product listings from [TCGCSV](https://tcgcsv.com), a public daily export of TCGplayer's catalogue, to complete catalogue packs (see docs/SHARED_CATALOGUE.md). Data and images belong to TCGplayer and The Pokémon Company; images are linked, not copied. The script identifies itself with a custom User-Agent and spaces its requests. Packs are for personal, non-commercial use.

## LorcanaJSON

English Lorcana metadata in `data/lorcana-en.json` is normalized from [LorcanaJSON](https://lorcanajson.org/), using its [English catalogue](https://lorcanajson.org/files/current/en/allCards.json). Names and artwork remain the property of Disney and their respective owners; this is an unofficial collector tool. Images are linked using upstream URLs, not distributed in this repository. Dreamborn.ink is an independent service; CSV exchange does not imply affiliation.

Source license: [LorcanaJSON MIT license](https://github.com/LorcanaJSON/LorcanaJSON/blob/main/LICENSE).

MIT License

Copyright (c) 2023 LorcanaJSON

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Official type symbols and product decks

The Pokémon energy symbols in `assets/types/pokemon-sprite.png` come from the [official Pokémon Card website sprite](https://www.pokemon-card.com/assets/images/sprite-2x.png), using the coordinates in its [card search stylesheet](https://www.pokemon-card.com/assets/css/card-search/index.css). Pokémon artwork and marks belong to their respective owners.

The six Lorcana ink SVGs in `assets/types/` are the original symbols from the [official Disney Lorcana card gallery](https://cards.disneylorcana.com/en-US/), with the gallery's ink colours. © Disney. This unofficial tool is not affiliated with either publisher.

`deck-data.js` contains published product contents from [LorcanaJSON](https://lorcanajson.org/), under its MIT license above. Each deck records its source URL. Refresh with `node scripts/update-decks.mjs` after updating the card catalogue. These lists describe fixed contents, including foil finishes, and do not represent current retailer stock or random booster contents.

## Development-only database testing tools

The isolated SQL harness uses `embedded-postgres` 17.12.0-beta.19 and `pg` 8.23.1, both distributed under the MIT license. Their full notices are included in the installed packages. The PostgreSQL distribution and its bundled components retain the license notices shipped with that distribution. These development dependencies are pinned in `package-lock.json`; their binaries and `node_modules` are not included in the static app or this repository.
