// The Site has no GitHub credentials. Only serve explicitly packaged public paths.
const repo = "b4zbnyhvzj-arch/gsat-vocabulary";
const types = {js:"text/javascript",html:"text/html",css:"text/css",json:"application/json",
  webmanifest:"application/manifest+json",png:"image/png",wav:"audio/wav"};
let until = 0, current;
async function gitHead() {
  // Read Git's public reference advertisement without a REST API quota.
  const response = await fetch("https://github.com/" + repo + ".git/info/refs?service=git-upload-pack",
    {redirect:"error",signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw Error("Git " + response.status);
  const sha = (await response.text()).match(/[0-9a-f]{4}([0-9a-f]{40}) refs\/heads\/develop(?:\x00|\n|$)/)?.[1];
  if (!sha) throw Error("No develop ref");
  return sha;
}
async function restHead() {
  const res = await fetch("https://api.github.com/repos/" + repo + "/git/ref/heads/develop", {
    headers:{"User-Agent":"gsat-vocabulary-dev"}, redirect:"error", signal:AbortSignal.timeout(5000)
  });
  if (!res.ok) throw Error("GitHub " + res.status);
  const ref = await res.json();
  if (ref.ref !== "refs/heads/develop" || !/^[0-9a-f]{40}$/.test(ref.object?.sha)) throw Error("Invalid ref");
  return ref.object.sha;
}
let connected = false;
async function head() {
  if (Date.now() < until) return current;
  // Worker I/O belongs to one request. Never share an in-flight promise.
  try {
    const sha = await gitHead().catch(restHead);
    if (Date.now() >= until || !connected) {
      current = sha;
      connected = true;
      until = Date.now() + 90000;
    }
  } catch (error) {
    if (Date.now() >= until) {
      connected = false;
      until = Date.now() + 30000;
    }
    console.warn("DEV ref unavailable", error.message);
  }
  return current;
}

export default {
  async fetch(request) {
    if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
    const path = new URL(request.url).pathname.slice(1) || "index.html";
    if (!Object.hasOwn(files,path) && path !== "dev-version.json") return new Response(null,{status:404});
    const sha = await head();
    const headers = {"Cache-Control":"no-store","X-DEV-Commit":sha || baseline,
      "Content-Type":types[path.split(".").pop()],"X-Content-Type-Options":"nosniff"};
    if (path === "dev-version.json") return Response.json({commit:sha || baseline,connected},{headers});
    let body;
    // Never proxy a private bank or injected environment. Static assets are bundled.
    if (sha && sha !== baseline && (/\.(js|html|css|webmanifest)$/.test(path) || ["data/study-content.json","data/meaning-answers.json"].includes(path))
        && path !== "environment.js") {
      try {
        const response = await fetch("https://raw.githubusercontent.com/" + repo + "/" + sha + "/" + path,
          {redirect:"error",signal:AbortSignal.timeout(10000)});
        if (!response.ok) throw Error("Missing asset");
        body = await response.text();
      } catch {
        return new Response("DEV asset unavailable",{status:503,headers:{"Cache-Control":"no-store"}});
      }
    } else body = Uint8Array.from(atob(files[path]),c=>c.charCodeAt(0));
    if (path === "sw.js") {
      const source = typeof body === "string" ? body : new TextDecoder().decode(body);
      body = source.replace("cachePrefix + VERSION", 'cachePrefix + "' + (sha || baseline) + ':" + VERSION');
    }
    return new Response(request.method === "HEAD" ? null : body,{headers});
  }
};
