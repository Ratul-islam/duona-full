/** A message a person can act on, from an API error, a network failure or a plain Error. */
export function getErrorMessage(e: any) {
  const serverMessage = e?.response?.data?.message;
  if (typeof serverMessage === "string" && serverMessage) return serverMessage;

  // The request never got an answer: offline, wrong address, or the server is down.
  if (e?.isAxiosError && !e.response) {
    if (e.code === "ECONNABORTED" || e.code === "ETIMEDOUT") return "The server took too long to answer. Please try again.";
    return "Can't reach the server. Check your internet connection and try again.";
  }
  if (e?.response?.status >= 500) return "Something went wrong on our side. Please try again shortly.";

  return e?.message || "Something went wrong";
}
