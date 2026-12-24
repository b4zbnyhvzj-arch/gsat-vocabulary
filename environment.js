// The deployment step supplies the verified source. Never commit private IDs.
export const defaultSheet = "";
export const production = globalThis.location?.origin === "https://b4zbnyhvzj-arch.github.io"
  && new URL(".", import.meta.url).pathname === "/gsat-vocabulary/";
