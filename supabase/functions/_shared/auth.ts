import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  errors as joseErrors,
  jwtVerify,
} from "npm:jose@5";

export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

export function handleCors(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  return null;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      ...(extraHeaders ?? {}),
    },
  });
}

export function errorResponse(
  message: string,
  status = 400,
  extra?: Record<string, unknown>,
): Response {
  return jsonResponse({ error: message, ...(extra ?? {}) }, status);
}

export type AuthSuccess = {
  ok: true;
  userId: string;
  jwt: string;
  email?: string;
};

export type AuthFailure = {
  ok: false;
  response: Response;
};

export type AuthResult = AuthSuccess | AuthFailure;

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(supabaseUrl: string) {
  const normalized = supabaseUrl.replace(/\/+$/, "");
  let jwks = jwksCache.get(normalized);
  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(`${normalized}/auth/v1/.well-known/jwks.json`),
    );
    jwksCache.set(normalized, jwks);
  }
  return jwks;
}

function isDefinitiveJwtFailure(err: unknown): boolean {
  return (
    err instanceof joseErrors.JWTExpired ||
    err instanceof joseErrors.JWTClaimValidationFailed ||
    err instanceof joseErrors.JWSSignatureVerificationFailed ||
    err instanceof joseErrors.JWSInvalid ||
    err instanceof joseErrors.JWTInvalid
  );
}

/**
 * Verifies a Supabase Bearer JWT locally via HS256 (`SUPABASE_JWT_SECRET`) or
 * asymmetric JWKS (`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`).
 * Falls back to `/auth/v1/user` ONLY when local verification cannot run
 * (for example, an HS256 token when `SUPABASE_JWT_SECRET` is not injected).
 */
export async function requireAuth(req: Request): Promise<AuthResult> {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";

  if (!jwt || (anonKey && jwt === anonKey)) {
    return { ok: false, response: errorResponse("Unauthorized", 401) };
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const jwtSecret = Deno.env.get("SUPABASE_JWT_SECRET") || "";

  let canFallbackToAuthApi = false;

  try {
    const header = decodeProtectedHeader(jwt);
    const alg = header.alg || "";

    if (alg.startsWith("HS")) {
      if (jwtSecret) {
        const key = new TextEncoder().encode(jwtSecret);
        const { payload } = await jwtVerify(jwt, key, {
          algorithms: ["HS256", "HS384", "HS512"],
        });
        const sub = typeof payload.sub === "string" ? payload.sub : "";
        if (!sub || payload.role === "anon") {
          return { ok: false, response: errorResponse("Unauthorized", 401) };
        }
        return {
          ok: true,
          userId: sub,
          jwt,
          email: typeof payload.email === "string" ? payload.email : undefined,
        };
      }
      canFallbackToAuthApi = true;
    } else if (alg && supabaseUrl) {
      const jwks = getJwks(supabaseUrl);
      const { payload } = await jwtVerify(jwt, jwks);
      const sub = typeof payload.sub === "string" ? payload.sub : "";
      if (!sub || payload.role === "anon") {
        return { ok: false, response: errorResponse("Unauthorized", 401) };
      }
      return {
        ok: true,
        userId: sub,
        jwt,
        email: typeof payload.email === "string" ? payload.email : undefined,
      };
    } else {
      canFallbackToAuthApi = true;
    }
  } catch (err) {
    if (isDefinitiveJwtFailure(err)) {
      return { ok: false, response: errorResponse("Unauthorized", 401) };
    }
    // Network/JWKS lookup or unsupported local config — fall back to Auth API.
    canFallbackToAuthApi = true;
  }

  if (!canFallbackToAuthApi || !supabaseUrl || !anonKey) {
    return { ok: false, response: errorResponse("Unauthorized", 401) };
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${jwt}`, apikey: anonKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!userRes.ok) {
      return { ok: false, response: errorResponse("Unauthorized", 401) };
    }
    const userData = await userRes.json();
    const userId = typeof userData?.id === "string" ? userData.id : "";
    if (!userId) {
      return { ok: false, response: errorResponse("Unauthorized", 401) };
    }
    return {
      ok: true,
      userId,
      jwt,
      email: typeof userData?.email === "string" ? userData.email : undefined,
    };
  } catch {
    return { ok: false, response: errorResponse("Unauthorized", 401) };
  }
}

/**
 * Resolves an RLS-bypassing key for the admin client.
 * Prefers the new `sb_secret_` keys, falling back to `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function resolveSecretKey(): string | null {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const parsed = JSON.parse(secretKeys);
      if (parsed?.default) return parsed.default;
    } catch {
      // Malformed JSON falls through to the legacy key.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || null;
}

export type AdminClient = ReturnType<typeof createAdminClient>;

/** Minimal PostgREST + Storage client bound to the service role, bypassing RLS. */
export function createAdminClient(
  supabaseUrl = Deno.env.get("SUPABASE_URL") || "",
  secretKey = resolveSecretKey() || "",
) {
  if (!supabaseUrl || !secretKey) {
    throw new Error("Supabase URL or service-role key not configured");
  }

  const baseUrl = supabaseUrl.replace(/\/+$/, "");
  const headers = {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    "Content-Type": "application/json",
  };

  const get = async <T = unknown>(path: string): Promise<T> => {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, { headers });
    if (!res.ok) {
      throw new Error(
        `GET ${path} failed: ${res.status} ${await res.text().catch(() => "")}`,
      );
    }
    return (await res.json()) as T;
  };

  const post = async <T = unknown>(
    path: string,
    body: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ ok: boolean; status: number; data: T | null; errorText: string }> => {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "POST",
      headers: { ...headers, ...(extraHeaders ?? {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        errorText: await res.text().catch(() => ""),
      };
    }
    const text = await res.text().catch(() => "");
    let data: T | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = null;
      }
    }
    return { ok: true, status: res.status, data, errorText: "" };
  };

  const upsert = async <T = unknown>(
    path: string,
    body: unknown,
    returnRepresentation = false,
  ): Promise<T | null> => {
    const prefer = returnRepresentation
      ? "resolution=merge-duplicates,return=representation"
      : "resolution=merge-duplicates,return=minimal";
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "POST",
      headers: { ...headers, Prefer: prefer },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(
        `UPSERT ${path} failed: ${res.status} ${await res.text().catch(() => "")}`,
      );
    }
    if (!returnRepresentation) return null;
    return (await res.json()) as T;
  };

  const patch = async (
    path: string,
    body: Record<string, unknown>,
  ): Promise<boolean> => {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(
        `PATCH ${path} failed: ${res.status} ${await res.text().catch(() => "")}`,
      );
    }
    return true;
  };

  const patchIfUnchanged = async (
    path: string,
    body: Record<string, unknown>,
  ): Promise<boolean> => {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(
        `PATCH ${path} failed: ${res.status} ${await res.text().catch(() => "")}`,
      );
    }
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) && rows.length > 0;
  };

  const remove = async (path: string): Promise<boolean> => {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "DELETE",
      headers,
    });
    if (!res.ok) {
      throw new Error(
        `DELETE ${path} failed: ${res.status} ${await res.text().catch(() => "")}`,
      );
    }
    return true;
  };

  const uploadStorage = async (
    bucket: string,
    path: string,
    bytes: ArrayBuffer | Uint8Array<ArrayBuffer>,
    contentType: string,
  ): Promise<boolean> => {
    const res = await fetch(`${baseUrl}/storage/v1/object/${bucket}/${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": contentType, "x-upsert": "true" },
      body: bytes,
    });
    if (!res.ok) {
      console.warn(
        `[storage] Upload failed for ${bucket}/${path}: ${res.status} ${await res.text().catch(() => "")}`,
      );
      return false;
    }
    return true;
  };

  return {
    baseUrl,
    headers,
    get,
    post,
    upsert,
    patch,
    patchIfUnchanged,
    remove,
    uploadStorage,
  };
}
