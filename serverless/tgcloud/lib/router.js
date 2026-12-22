// The part of Express that src/web/routes.js uses, for calls that come through one
// endpoint instead of HTTP.

const MAX_PATH = 200;

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The checked request, or null when it is malformed. The user is the verified one. */
export function parseRequest(input, user) {
  if (!isObject(input) || !user?.id) return null;
  const { method, path, query = {}, body = {} } = input;
  if (!['GET', 'POST'].includes(method) || typeof path !== 'string' || path.length > MAX_PATH) return null;
  if (!isObject(query) || !isObject(body)) return null;
  // Whoever the page says it is, the request belongs to the signed user.
  const userId = String(user.id);
  return { method, path, query: { ...query, userId }, body: { ...body, userId } };
}

function matchPath(pattern, path) {
  const wanted = pattern.split('/');
  const parts = path.split('/');
  if (wanted.length !== parts.length) return null;
  const params = {};
  for (const [i, part] of wanted.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = parts[i];
    else if (part !== parts[i]) return null;
  }
  return params;
}

export function createRouter() {
  const routes = [];
  const register = method => (path, ...handlers) => { routes.push({ method, path, handlers }); };

  /** Resolves with { status, body } of the first route that fits. */
  function handle(request) {
    return new Promise((resolve, reject) => {
      let status = 200;
      const res = {
        set: () => res,
        type: () => res,
        status(code) { status = code; return res; },
        json: body => resolve({ status, body }),
        send: body => resolve({ status, body })
      };
      const found = routes
        .map(route => ({ route, params: route.method === request.method ? matchPath(route.path, request.path) : null }))
        .find(item => item.params);
      if (!found) return res.status(404).json({ ok: false, error: 'Not found' });
      const req = { ...request, params: found.params, headers: {}, get: () => undefined };
      const next = index => error => {
        if (error) return reject(error);
        try {
          Promise.resolve(found.route.handlers[index](req, res, next(index + 1))).catch(reject);
        } catch (thrown) {
          reject(thrown);
        }
      };
      return next(0)();
    });
  }

  return { app: { get: register('GET'), post: register('POST') }, handle };
}
