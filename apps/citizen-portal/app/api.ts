export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function post(payload: object): RequestInit {
  return { method: "POST", body: JSON.stringify(payload) };
}

export async function api<T>(path: string, token = "", options: RequestInit = {}): Promise<T> {
  const response = await fetch("/backend" + path, {
    ...options,
    cache: "no-store",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const fallback = response.status === 503 ? "The grievance service is unavailable." : "The request failed. Please try again.";
    throw new ApiError(response.status, error?.detail ?? fallback);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const label = (value: string) => value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
