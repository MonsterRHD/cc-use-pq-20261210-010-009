async function result(response) {
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message), { code: data.code, details: data.details });
  return data;
}

export async function load(path, signal) {
  return result(await fetch('/api/' + path, { signal }));
}

export async function write(path, payload) {
  const endpoint = '/api/write/' + path;
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stage-Operation': crypto.randomUUID() },
    body: JSON.stringify(payload),
  };
  let response;
  try { response = await fetch(endpoint, options); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    response = await fetch(endpoint, options);
  }
  return result(response);
}
