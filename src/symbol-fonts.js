// The characters of Word's symbol fonts, which a Word document stores by
// their place in the font (`<w:sym w:font="Wingdings" w:char="F0AB"/>`),
// not as text. Each entry is the first code of a run and the characters
// there, in order. Only codes whose glyph is plainly the Unicode character
// are here: story import names any other in a note.
const FONTS = new Map([
  // Symbol, as the Adobe Symbol encoding sets it, without the pieces of
  // tall brackets and roots.
  ["symbol", fontCharacters([
    [0x20, " !∀#∃%&∋()∗+,−./0123456789:;<=>?"],
    [0x40, "≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_"],
    [0x61, "αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼"],
    [0xa0, "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…"],
    [0xbf, "↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊⟨®©™∑"],
    [0xf1, "⟩∫"]
  ])],
  ["wingdings", fontCharacters([
    [0x20, " "],
    [0x22, "✂"],
    [0x41, "✌"],
    [0x43, "👍👎☜☞☝☟"],
    [0x4a, "☺😐☹💣☠"],
    [0x52, "☼"],
    [0x54, "❄"],
    [0x56, "✞"],
    [0x58, "✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓"],
    [0x6c, "●"],
    [0x6e, "■□"],
    [0x71, "❑❒"],
    [0x75, "◆❖"],
    [0x80, "⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿"],
    [0x96, "🙢🙠🙡🙣🙞🙜🙝🙟·•"],
    [0xa7, "▪"],
    [0xaa, "✦★✶✴✹✵"],
    [0xdf, "←→↑↓↖↗↙↘"],
    [0xe8, "➔"],
    [0xfb, "✘✔☒☑"]
  ])]
]);

function fontCharacters(runs) {
  return new Map(runs.flatMap(([first, text]) => [...text].map((character, index) => [first + index, character])));
}

// The signs books print alone between scenes: stars, asterisks, florets,
// bullets, squares, and diamonds. A paragraph of any other sign (a reply of
// ☺, a lone … or →) is text, so it is kept as written.
const ORNAMENT = /^[*\u2217\u00b7\u2022\u22c5\u25a0-\u25a3\u25aa\u25ab\u25c6-\u25cc\u25cf\u25e6\u25ca\u204e\u2042\u2051\u2605\u2606\u2619\u2720\u2722-\u274b\u2751\u2752\u2756\u2766\u2767\u{1f650}-\u{1f67f}]$/u;

export function isOrnament(character) {
  return ORNAMENT.test(character);
}

// Extended symbols carry a Unicode scalar, even for a character such as
// an emoji that needs more than four hexadecimal digits.
export function wordSymbol(name, attributes) {
  if (name === "w:sym") {
    return symbolCharacter(attributes["w:font"] ?? "", attributes["w:char"] ?? "");
  }
  const hex = attributes["w16se:char"] ?? "";
  if (!/^[0-9a-f]{1,8}$/i.test(hex)) return null;
  const code = Number.parseInt(hex, 16);
  if (code > 0x10ffff) return null;
  const character = String.fromCodePoint(code);
  return /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]/u.test(character) ? character : null;
}

// The character of a `w:sym`, or null for one this has no character for.
// `char` is the code in hexadecimal, which Word writes in the private use
// area for a symbol font (F0AB for AB). A higher code outside that area is
// a Unicode character in any font.
export function symbolCharacter(font, char) {
  const code = /^[0-9a-f]{1,4}$/i.test(char) ? Number.parseInt(char, 16) : 0;
  const place = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
  if (place > 0xff) {
    const character = String.fromCharCode(place);
    return /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]/u.test(character) ? character : null;
  }
  return FONTS.get(font.toLowerCase())?.get(place) ?? null;
}
