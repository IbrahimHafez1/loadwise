export interface Profile {
  id: string;
  name: string;
}

export interface Settings {
  theme: 'light' | 'dark';
  locale: string;
}

export async function fetchProfile(id: string): Promise<any> {
  // expect: explicit-any
  const response = await fetch(`https://api.internal/profiles/${id}`);
  return response.json();
}

export async function fetchProfileTyped(id: string): Promise<Profile> {
  // clean: explicit-any
  const response = await fetch(`https://api.internal/profiles/${id}`);
  return (await response.json()) as Profile;
}

export function parseWebhook(body: string): Profile {
  const payload = JSON.parse(body) as unknown as Profile; // expect: double-type-assertion
  return payload;
}

export function parseWebhookChecked(body: string): Profile {
  const payload: unknown = JSON.parse(body); // clean: double-type-assertion
  if (typeof payload !== 'object' || payload === null || !('id' in payload)) throw new Error('bad payload');
  return payload as Profile;
}

export function mergeSettings(base: Settings, patch: Record<string, any>): Settings {
  // expect: explicit-any
  return { ...base, ...patch };
}

export function toEntity<Row extends object>(row: Row): Partial<Row> {
  return row as unknown as Partial<Row>; // clean: double-type-assertion
}

export type Handler = (...args: any[]) => unknown; // expect: explicit-any

type AnyFunction<T extends (...args: any[]) => any> = ReturnType<T>; // clean: explicit-any
export type HandlerResult = AnyFunction<Handler>;
