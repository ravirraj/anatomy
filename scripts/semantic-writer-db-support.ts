// Opt-in disposable database utilities. Never reads credentials from .env.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

export function disposableWriterDb(workdir: string) {
  assert(workdir, "explicit --workdir required");
  const config = readFileSync(path.join(workdir, "supabase/config.toml"), "utf8");
  const project = /^project_id = "(anatomy-b453-[0-9a-f]{8})"/m.exec(config)?.[1];
  assert(project && path.basename(workdir) === `batch453-local-${project.slice(-8)}`, "not a task-owned disposable project");
  function command(binary: string, args: string[], input?: string) {
    const r = spawnSync(binary, args, { encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024 });
    if (r.status !== 0) throw Error(`${binary}: ${(r.stderr || r.error?.message || "failure").slice(-3000)}`);
    return r.stdout;
  }
  const cli = (args: string[]) => process.platform === "win32"
    ? command(process.execPath, [path.join(process.env.APPDATA!, "npm/node_modules/supabase/dist/supabase.js"), ...args]) : command("supabase", args);
  const container = `supabase_db_${project}`;
  const inspected = JSON.parse(command("docker", ["inspect", container]))[0];
  assert.equal(inspected.Name, `/${container}`);
  assert.equal(inspected.Config.Labels["com.supabase.cli.project"], project);
  assert(inspected.State.Running && inspected.Mounts.every((m: { Name?: string }) => !m.Name || m.Name.endsWith(project)));
  assert.equal(inspected.NetworkSettings.Ports["5432/tcp"][0].HostPort, "58322");
  const raw = cli(["status", "--workdir", workdir, "-o", "json"]);
  const status = JSON.parse(raw.slice(raw.indexOf("{")));
  assert.equal(status.DB_URL, "postgresql://postgres:postgres@127.0.0.1:58322/postgres");
  assert.equal(status.API_URL, "http://127.0.0.1:58321");
  const args = ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"];
  const query = (sql: string) => command("docker", args, sql).trim();
  assert.equal(query("select current_database()||':'||current_setting('port');"), "postgres:5432");
  console.log(`ISOLATED ${project} ${inspected.Id.slice(0, 12)} DB 127.0.0.1:58322 API 127.0.0.1:58321`);
  function concurrent(sql: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const p = spawn("docker", args, { stdio: "pipe" }); let out = "", err = "";
      p.stdout.on("data", s => { out += s; }); p.stderr.on("data", s => { err += s; });
      p.on("error", reject); p.on("close", code => code === 0 ? resolve(out.trim()) : reject(Error(err))); p.stdin.end(sql);
    });
  }
  return { query, concurrent, command, cli, project, status, container };
}
export const sqlLiteral = (s: string) => `'${s.replaceAll("'", "''")}'`;
