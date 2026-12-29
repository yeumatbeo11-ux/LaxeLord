const NAME_IN_PASSWORD = 4;
const MIN_PASSWORD = 8;
const RESERVED = ["admin", "gamemaster", "moderator", "support", "system", "laxelore"];

export type NameProblem = "name_invalid" | "name_reserved";
export type PasswordProblem = "password_length" | "password_characters" | "password_contains_name" | "password_common";

export function nameProblem(name: string): NameProblem | null {
  if (!/^[A-Za-z][A-Za-z0-9_-]{3,14}$/.test(name)) return "name_invalid";
  const lower = name.toLowerCase();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(lower) || RESERVED.some((r) => lower.startsWith(r)) ? "name_reserved" : null;
}

export function passwordProblems(password: string, name: string): PasswordProblem[] {
  const lower = password.toLowerCase();
  const problems: PasswordProblem[] = [];
  if (password.length < MIN_PASSWORD || password.length > 15) problems.push("password_length");
  if (!/^[!-~]*$/.test(password)) problems.push("password_characters");
  if (name.length >= NAME_IN_PASSWORD && lower.includes(name.toLowerCase())) problems.push("password_contains_name");
  if (isCommon(lower)) problems.push("password_common");
  return problems;
}

function isCommon(lower: string): boolean {
  return new Set(lower).size < 4 ||
    /^\d+$/.test(lower) ||
    SEQUENCES.some((s) => s.includes(lower) || [...s].reverse().join("").includes(lower))
    ? true
    : [lower, trimmed(lower), plain(trimmed(lower)), trimmed(plain(lower))].some((p) => COMMON.has(p));
}

const LEET: Record<string, string> = { "@": "a", $: "s", 0: "o", 3: "e", 1: "i", "!": "i" };
const plain = (s: string): string => s.replace(/[@$031!]/g, (c) => LEET[c]!);
const trimmed = (s: string): string => s.replace(/^[^a-z]+|[^a-z]+$/g, "");

const SEQUENCES = [
  "01234567890123456789",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertyuiopasdfghjklzxcvbnm",
  "qwertzuiopasdfghjklyxcvbnm",
  "azertyuiopqsdfghjklmwxcvbn",
  "1qaz2wsx3edc4rfv5tgb6yhn7ujm",
  "1q2w3e4r5t6y7u8i9o0p",
  "q1w2e3r4t5y6u7i8o9p0",
  "!@#$%^&*()",
  "qazwsxedcrfvtgbyhnujm",
  "zaq12wsxcde34rfv",
  "147258369",
  "987654321",
  "123123123123123",
  "abcabcabcabcabc",
  "abc123abc123abc",
  "12341234123412341",
  "11223344556677889900",
  "123321123321123",
];

const COMMON = new Set(
  `password passwort wachtwoord motdepasse contrasena passwd pass passpass passw letmein letmeinnow
welcome welkom willkommen qwerty qwertyui qwertyuiop qwertz azerty asdf asdfgh asdfghjk asdfghjkl
zxcvbn zxcvbnm qwer qwerasdf asdfasdf qweasd qweasdzxc qwe asd zxc abc abcd abcde abcdef abcdefg
abcdefgh test testtest testing tester demo guest login loginlogin changeme changeit secret default
master superman batman spiderman iloveyou iloveu loveyou lovely lover love princess sunshine
sunflower shadow shadowhunter monkey dragon dragonball football voetbal baseball basketball hockey
soccer liverpool arsenal chelsea barcelona realmadrid juventus ajax feyenoord starwars pokemon
pikachu naruto minecraft fortnite roblox warcraft starcraft counterstrike runescape metin lineage
priston pristontale laxelore michael jordan jennifer jessica michelle daniel andrew
charlie thomas robert matthew anthony joshua ashley nicole hannah trustno trustnoi whatever computer
internet samsung google facebook nintendo playstation xbox killer hunter ranger freedom cheese
cookie chocolate butterfly flower summer winter spring autumn zomer lente herfst january february
december november october september administrator admin root user access hello hellohello hallo
hallohallo blink mustang corvette ferrari porsche mercedes yamaha maverick phoenix tigger ginger
pepper buster access matrix nothing nopassword mypassword yourpassword newpassword amsterdam
rotterdam nederland holland london america canada germany korea fuckyou fuckyouu fuckoff asshole
bitch pussy`.split(/\s+/),
);
