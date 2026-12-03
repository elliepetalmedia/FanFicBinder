export interface ExportOptions {
  font?: string;
  spacing?: string;
  dropCaps?: boolean;
}

const LINE_SPACING_VALUES = new Set(["1.2", "1.6", "1.8"]);

export function generateCustomCSS(options: ExportOptions): string {
  const spacing = options.spacing && LINE_SPACING_VALUES.has(options.spacing) ? options.spacing : "1.6";
  let css = `
    body {
      font-family: ${options.font === "sans" ? "sans-serif" : options.font === "dyslexic" ? "OpenDyslexic, sans-serif" : "serif"};
      line-height: ${spacing};
      padding: 1em;
      max-width: 100%;
    }
    h1 { text-align: center; margin-bottom: 2em; page-break-after: avoid; }
    p { margin-bottom: 1em; text-indent: 1.5em; margin-top: 0; }
    img { max-width: 100%; height: auto; }
    pre { white-space: pre-wrap; word-wrap: break-word; }
  `;

  if (options.dropCaps) {
    css += `
      p:first-of-type::first-letter {
        font-size: 3em;
        float: left;
        line-height: 0.8;
        padding-right: 0.1em;
      }
    `;
  }

  return css;
}
