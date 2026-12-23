/** Dùng chung cho các Edge Function của Super Admin; phản hồi 204/304 tuyệt đối không có body. */
export const PLATFORM_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function platformJson(status: number, body: unknown, cors: Record<string, string> = PLATFORM_CORS): Response {
  // Fetch Response forbids a body for 204/304; JSON.stringify({}) causes Edge Runtime 546.
  const responseBody = status === 204 || status === 304 ? null : JSON.stringify(body);
  return new Response(responseBody, {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}
