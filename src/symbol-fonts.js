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
