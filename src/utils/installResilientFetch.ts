// Resilient same-origin /api/* fetch wrapper to protect web panels from transient mobile VPN / NAT / keepalive resets

let installed = false;

function isTransientNetworkError(err: any): boolean {
  if (!err) return false;
  if (err.name === 'AbortError') return false;
  const msg = String(err.message || err || '').toLowerCase();
  return (
    err instanceof TypeError ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_connection') ||
    msg.includes('fetch')
  );
}

function isSameOriginApiRequest(input: RequestInfo | URL): boolean {
  try {
    const rawUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : (input && typeof (input as Request).url === 'string' ? (input as Request).url : '');
    if (!rawUrl) return false;
    if (rawUrl.startsWith('/api/')) return true;
    if (typeof window !== 'undefined') {
      const parsed = new URL(rawUrl, window.location.origin);
      return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
    }
  } catch {
    return false;
  }
  return false;
}

export function installResilientFetch(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Only wrap plain string/URL calls (or non-stream requests) targeting /api/*
    const isApi = isSameOriginApiRequest(input);
    const hasStreamBody = typeof ReadableStream !== 'undefined' && init?.body instanceof ReadableStream;
    const isRequestObj = typeof Request !== 'undefined' && input instanceof Request;

    if (!isApi || hasStreamBody || isRequestObj) {
      return nativeFetch(input as any, init);
    }

    const requestInit: RequestInit = {
      cache: 'no-store',
      ...init,
    };

    const maxRetries = 2;
    let lastError: any = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (requestInit.signal?.aborted) {
        return nativeFetch(input as any, requestInit);
      }

      try {
        const res = await nativeFetch(input as any, requestInit);
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          await nativeFetch('/api/health', { cache: 'no-store' }).catch(() => {});
          continue;
        }
        return res;
      } catch (err: any) {
        lastError = err;
        if (!isTransientNetworkError(err) || attempt >= maxRetries || requestInit.signal?.aborted) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        // Quick warmup call on fresh socket before retrying user's mutation/query
        await nativeFetch('/api/health', { cache: 'no-store' }).catch(() => {});
      }
    }

    throw lastError;
  };
}
