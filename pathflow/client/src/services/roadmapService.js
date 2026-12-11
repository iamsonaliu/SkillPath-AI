import authService from './authService';

const API_BASE_URL = process.env.REACT_APP_API_URL || '';

/** Error that carries the HTTP status so screens can react (401 -> sign in, 409 -> reload...). */
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Unwraps the server's { success, data?, error? } envelope. */
async function request(method, path, body) {
  const token = authService.getToken();
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON body: handled below */
  }
  if (!res.ok || !payload || payload.success === false) {
    const message = payload?.error || payload?.message || `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return payload.data;
}

export const getTopics = (domain = 'dsa') => request('GET', `/topics?domain=${encodeURIComponent(domain)}`);
export const createRoadmap = (input) => request('POST', '/roadmaps', input);
export const listRoadmaps = () => request('GET', '/roadmaps');
export const getRoadmap = (id) => request('GET', `/roadmaps/${id}`);
export const setNodeStatus = (id, nodeId, status) =>
  request('PATCH', `/roadmaps/${id}/nodes/${encodeURIComponent(nodeId)}`, { status });
export const deleteRoadmap = (id) => request('DELETE', `/roadmaps/${id}`);
export const refineRoadmap = (id, { useLlmForWording = false } = {}) =>
  request('POST', `/roadmaps/${id}/refine`, { useLlmForWording });
export const listVersions = (id) => request('GET', `/roadmaps/${id}/versions`);
export const getVersion = (id, version) => request('GET', `/roadmaps/${id}/versions/${version}`);
export const exportRoadmap = (id, version) =>
  request('GET', `/roadmaps/${id}/export${version ? `?version=${version}` : ''}`);
