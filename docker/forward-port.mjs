import { connect, createServer } from "node:net";

export async function forwardPort(port, host, targetPort) {
  const server = createServer((local) => {
    const remote = connect(targetPort, host);
    remote.on("error", () => local.destroy());
    local.on("error", () => remote.destroy());
    local.on("close", () => remote.destroy());
    local.pipe(remote).pipe(local);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(port), "127.0.0.1", resolve);
  });
  return server;
}
