/** Original, locally rendered book-cover directions curated for Cover Studio. */

export type CoverStudioFamilyId =
  | "classic-literary"
  | "dark-academia"
  | "romantic-fantasy"
  | "epic-fantasy"
  | "science-fiction"
  | "contemporary";

export interface CoverStudioFamily {
  id: CoverStudioFamilyId;
  name: string;
}

export interface CoverStudioPalette {
  id: string;
  name: string;
  background: string;
  primary: string;
  accent: string;
}

export interface CoverStudioBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CoverStudioTemplate {
  id: string;
  family: CoverStudioFamilyId;
  name: string;
  description: string;
  palettes: readonly CoverStudioPalette[];
  fontPair: { title: string; secondary: string };
  textPlacement: { title: CoverStudioBox; top: CoverStudioBox; bottom: CoverStudioBox };
  imageBox?: CoverStudioBox;
  titleWeight?: number;
  secondaryWeight?: number;
  alignment: "left" | "center" | "right";
  titleStyle?: "italic";
  exampleTitle: string;
  artStyle: CoverStudioArtStyle;
}

export type CoverStudioArtStyle =
  | "gilded-botanical"
  | "clothbound-archival"
  | "astral-archive"
  | "pressed-garden"
  | "moonflower"
  | "celestial-tide"
  | "sunspire"
  | "relic-heraldry"
  | "orbital-atlas"
  | "signal-lattice"
  | "editorial-orbit"
  | "ribbon-arch";

export interface CoverStudioDesignSettings {
  background: string;
  primary: string;
  accent: string;
  showDecorations: boolean;
  showFrame: boolean;
}

export const COVER_STUDIO_FAMILIES: readonly CoverStudioFamily[] = [
  { id: "classic-literary", name: "Classic literary" },
  { id: "dark-academia", name: "Dark academia" },
  { id: "romantic-fantasy", name: "Romantic fantasy" },
  { id: "epic-fantasy", name: "Epic fantasy" },
  { id: "science-fiction", name: "Science fiction" },
  { id: "contemporary", name: "Contemporary & minimalist" },
];

const serif = '"Baskerville", "Palatino Linotype", "Book Antiqua", Georgia, serif';
const displaySerif = '"Bodoni MT", Didot, "Times New Roman", serif';
const sans = '"Avenir Next", Avenir, "Segoe UI", sans-serif';
const mono = '"Courier New", Courier, monospace';

const paletteSet = (items: Array<[string, string, string, string, string]>): readonly CoverStudioPalette[] => items.map(([id, name, background, primary, accent]) => ({
  id, name, background, primary, accent,
}));

const palettes = {
  vellum: paletteSet([
    ["oxblood-gilt", "Oxblood & gilt", "#3b1721", "#f0dfbd", "#c9a56d"],
    ["ink-and-ivory", "Ink & ivory", "#e9e0cc", "#282a2b", "#9a7044"],
    ["pine-and-brass", "Pine & brass", "#19342e", "#efe4c8", "#c7a768"],
  ]),
  cloth: paletteSet([
    ["midnight-cloth", "Midnight cloth", "#20232d", "#e5d8b8", "#a89976"],
    ["terracotta-cloth", "Terracotta cloth", "#a84f39", "#fff0d5", "#f2c27c"],
    ["sea-glass-cloth", "Sea glass cloth", "#4e7975", "#fff8e9", "#d6bc81"],
  ]),
  academy: paletteSet([
    ["library-green", "Library green", "#172c25", "#e2d7b7", "#b49b64"],
    ["smoke-and-rust", "Smoke & rust", "#292421", "#ead9c1", "#b66d4d"],
    ["ink-blue", "Ink blue", "#202c3b", "#e4e0d0", "#a88d62"],
  ]),
  herbarium: paletteSet([
    ["night-garden", "Night garden", "#252b26", "#eee1cb", "#c48a83"],
    ["rosewater", "Rosewater", "#f0e2dc", "#4c343a", "#a85f68"],
    ["blue-hour", "Blue hour", "#283447", "#f1dfcf", "#d69b8a"],
  ]),
  moon: paletteSet([
    ["amethyst-sky", "Amethyst sky", "#28213c", "#f0e6d5", "#d7ad9e"],
    ["pale-moon", "Pale moon", "#e9e6dc", "#303343", "#8a7094"],
    ["deep-teal-moon", "Deep teal", "#173b3c", "#f2e6cb", "#d4a77d"],
  ]),
  celestial: paletteSet([
    ["wine-cosmos", "Wine cosmos", "#381c33", "#f2e2cf", "#dfa66e"],
    ["dusk-lilac", "Dusk lilac", "#665876", "#fff0dc", "#e8c284"],
    ["solar-rose", "Solar rose", "#853d4a", "#fff0d9", "#e7bd83"],
  ]),
  sunspire: paletteSet([
    ["ember-kingdom", "Ember kingdom", "#311d20", "#f3e0bd", "#d39a57"],
    ["mountain-ash", "Mountain ash", "#29332f", "#efe5ca", "#c2aa73"],
    ["storm-citadel", "Storm citadel", "#273746", "#e7e0d2", "#c19a69"],
  ]),
  heraldry: paletteSet([
    ["royal-indigo", "Royal indigo", "#29263e", "#f0e0bc", "#c7a46a"],
    ["forest-banner", "Forest banner", "#213b33", "#eee5ca", "#d2aa68"],
    ["garnet-banner", "Garnet banner", "#5c2630", "#f6e4c7", "#d6b276"],
  ]),
  orbit: paletteSet([
    ["ion-blue", "Ion blue", "#101e32", "#e7edf2", "#70d4d0"],
    ["violet-nebula", "Violet nebula", "#251d3c", "#f0eaf2", "#f0a9c7"],
    ["copper-signal", "Copper signal", "#282321", "#f0e6d9", "#df966d"],
  ]),
  signal: paletteSet([
    ["phosphor", "Phosphor", "#101b1b", "#e4efe3", "#a5df8e"],
    ["ultraviolet", "Ultraviolet", "#201b30", "#eee9f4", "#dc9cff"],
    ["arctic-terminal", "Arctic terminal", "#102a38", "#e1eff0", "#7fdae3"],
  ]),
  editorial: paletteSet([
    ["chalk-and-carmine", "Chalk & carmine", "#f1eadb", "#252328", "#b84335"],
    ["cobalt-paper", "Cobalt paper", "#e9e4d8", "#172d54", "#416bb1"],
    ["black-fig", "Black fig", "#2e282d", "#f3e8d8", "#bb817a"],
  ]),
  ribbon: paletteSet([
    ["apricot-ink", "Apricot & ink", "#e8a77e", "#30262b", "#f2d8aa"],
    ["lilac-stone", "Lilac stone", "#d5c7dc", "#343044", "#8b6d92"],
    ["citrus-paper", "Citrus paper", "#d7dcaa", "#29362e", "#7e885a"],
  ]),
} satisfies Record<string, readonly CoverStudioPalette[]>;

const top: CoverStudioBox = { x: 116, y: 72, width: 568, height: 96 };
const bottom: CoverStudioBox = { x: 116, y: 1008, width: 568, height: 128 };
const titleBox = (y: number, height: number, x = 92, width = 616): CoverStudioBox => ({ x, y, width, height });
const imageBox = (x: number, y: number, width: number, height: number): CoverStudioBox => ({ x, y, width, height });

function template(
  id: string,
  family: CoverStudioFamilyId,
  name: string,
  description: string,
  paletteOptions: readonly CoverStudioPalette[],
  title: string,
  secondary: string,
  alignment: CoverStudioTemplate["alignment"],
  placement: { y: number; height: number },
  artStyle: CoverStudioArtStyle,
  exampleTitle: string,
  options: Partial<Pick<CoverStudioTemplate, "imageBox" | "titleWeight" | "secondaryWeight" | "titleStyle">> = {},
): CoverStudioTemplate {
  const upperTitle = placement.y < top.y + top.height;
  const titleY = upperTitle ? 118 : placement.y;
  return {
    id, family, name, description, palettes: paletteOptions,
    fontPair: { title, secondary },
    textPlacement: {
      title: titleBox(titleY, placement.y + placement.height - titleY),
      top: upperTitle ? { ...top, y: 51, height: 53 } : top,
      bottom,
    },
    alignment, artStyle, exampleTitle, ...options,
  };
}

export const COVER_TEMPLATES: readonly CoverStudioTemplate[] = [
  template("gilded-herbarium", "classic-literary", "Gilded herbarium", "A formal botanical wreath and fine gilt rules frame a calm title field.", palettes.vellum, displaySerif, serif, "center", { y: 368, height: 460 }, "gilded-botanical", "The Orchard of Glass"),
  template("library-cloth", "classic-literary", "Library cloth", "A quiet, debossed clothbound composition with a small central cartouche.", palettes.cloth, serif, sans, "center", { y: 394, height: 410 }, "clothbound-archival", "A Map of Small Hours", { titleWeight: 400 }),
  template("observatory-ledger", "dark-academia", "Observatory ledger", "An antique star chart with measured rings, tiny registration marks, and dark paper.", palettes.academy, displaySerif, mono, "center", { y: 770, height: 220 }, "astral-archive", "The Meridian Society"),
  template("pressed-specimens", "dark-academia", "Pressed specimens", "A naturalist's specimen sheet, arranged around a centered archival label.", palettes.herbarium, serif, mono, "left", { y: 748, height: 238 }, "pressed-garden", "The Fern Keeper's Almanac", { imageBox: imageBox(180, 196, 440, 470) }),
  template("moonflower", "romantic-fantasy", "Moonflower", "A luminous, hand-drawn night bloom opens behind an airy title field.", palettes.moon, displaySerif, serif, "center", { y: 74, height: 264 }, "moonflower", "Where the Moonflowers Grow", { imageBox: imageBox(204, 370, 392, 426), titleStyle: "italic", titleWeight: 400 }),
  template("celestial-tide", "romantic-fantasy", "Celestial tide", "A sequence of lunar phases and soft sweeping orbits gives the cover a sense of motion.", palettes.celestial, displaySerif, sans, "center", { y: 382, height: 410 }, "celestial-tide", "A Promise Written in Starlight", { imageBox: imageBox(230, 176, 340, 188), titleStyle: "italic", titleWeight: 400 }),
  template("sunspire", "epic-fantasy", "Sunspire", "A distant monumental spire rises into a halo of engraved sun rays.", palettes.sunspire, displaySerif, serif, "center", { y: 74, height: 260 }, "sunspire", "The Last Sun of Avarra", { imageBox: imageBox(225, 350, 350, 450) }),
  template("relic-standard", "epic-fantasy", "Relic standard", "An invented shield sigil, angular border, and banner-like lower composition.", palettes.heraldry, serif, sans, "center", { y: 736, height: 256 }, "relic-heraldry", "The Crown Beneath the Mountain", { imageBox: imageBox(250, 276, 300, 420), titleWeight: 500 }),
  template("orbital-atlas", "science-fiction", "Orbital atlas", "A precise planetary diagram with elliptical paths and a small bright world.", palettes.orbit, sans, mono, "left", { y: 756, height: 236 }, "orbital-atlas", "Europa Station, Winter", { imageBox: imageBox(192, 180, 416, 476), titleWeight: 500 }),
  template("signal-lattice", "science-fiction", "Signal lattice", "A restrained technical grid, signal bands, and nested geometric aperture.", palettes.signal, sans, mono, "left", { y: 382, height: 412 }, "signal-lattice", "A Catalogue of Lost Signals", { titleWeight: 500 }),
  template("modern-orbit", "contemporary", "Modern orbit", "A bold editorial disc and spare vertical rule leave room for a compact title.", palettes.editorial, sans, sans, "left", { y: 104, height: 340 }, "editorial-orbit", "Ordinary Light", { imageBox: imageBox(416, 464, 300, 300), titleWeight: 500 }),
  template("soft-arch", "contemporary", "Soft arch", "Layered, sculptural arches and a sweeping ribbon create a warm romantic edition.", palettes.ribbon, displaySerif, sans, "center", { y: 734, height: 258 }, "ribbon-arch", "The Shape of Returning", { imageBox: imageBox(210, 204, 380, 450), titleStyle: "italic", titleWeight: 400 }),
];

