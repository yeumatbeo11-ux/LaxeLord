export interface Endpoints {
  login: string;
  game: string;
}

export function endpoints(base: string): Endpoints {
  const ws = base.replace(/^http/i, "ws").replace(/\/+$/, "");
  return { login: `${ws}/login`, game: `${ws}/game` };
}
