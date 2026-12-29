interface Tables {
  toText: Map<number, string>;
  toPair: Map<string, number>;
}

const cache = new Map<string, Tables>();

function getTables(name: string): Tables {
  let tables = cache.get(name);
  if (!tables) cache.set(name, (tables = buildTables(name)));
  return tables;
}

function buildTables(name: string): Tables {
  const toText = new Map<number, string>();
  const toPair = new Map<string, number>();
  const add = (hi: number, lo: number, ch: string): void => {
    toText.set((hi << 8) | lo, ch);
    if (!toPair.has(ch)) toPair.set(ch, (hi << 8) | lo);
  };

  const decoder = new TextDecoder(name);
  const [hiStart, loStart] = name === "gbk" ? [129, 64] : [161, 161];

  for (let hi = hiStart; hi <= 254; hi++) {
    for (let lo = loStart; lo <= 254; lo++) {
      const ch = decoder.decode(Uint8Array.of(hi, lo));
      if ([...ch].length === 1 && ch !== "\uFFFD") add(hi, lo, ch);
    }
  }
  if (name === "gbk") return { toText, toPair };

  add(162, 230, "€");
  add(162, 231, "®");
  let hangul = 44032;
  for (let hi = 129; hi <= 198; hi++) {
    for (let lo = 65; lo <= (hi <= 160 ? 254 : 160); lo++) {
      if (!((lo > 90 && lo < 97) || (lo > 122 && lo < 129))) {
        while (hangul <= 55203 && toPair.has(String.fromCharCode(hangul))) hangul++;
        if (hangul > 55203) break;
        add(hi, lo, String.fromCharCode(hangul));
      }
    }
  }
  return { toText, toPair };
}

export class TextCodec {
  readonly name: string;

  constructor(name = "euc-kr") {
    this.name = name;
  }

  decode(bytes: Uint8Array): string {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      if (b < 128) out += String.fromCharCode(b);
      else if (i + 1 === bytes.length) out += "\uFFFD";
      else out += getTables(this.name).toText.get((b << 8) | bytes[++i]!) ?? "\uFFFD";
    }
    return out;
  }

  encode(text: string): Uint8Array {
    return this.encodeUpTo(text, Infinity);
  }

  encodeUpTo(text: string, maxBytes: number): Uint8Array {
    const out: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      const pair = cp < 128 ? cp : (getTables(this.name).toPair.get(ch) ?? 63);
      if (out.length + (pair > 255 ? 2 : 1) > maxBytes) break;
      if (pair > 255) out.push(pair >> 8);
      out.push(pair & 255);
    }
    return Uint8Array.from(out);
  }
}

export const defaultCodec = new TextCodec();
