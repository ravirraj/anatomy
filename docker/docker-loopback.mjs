#!/usr/bin/env node
import { execve } from "node:process";

// Docker Desktop can ignore a bridge's default host-binding address. Give
// Supabase CLI's explicit port publications a loopback address on every host.
const args = process.argv.slice(2);
if (args.includes("create") || args.includes("run")) {
  const binding = (value) => /^\d+:\d+(?:\/tcp)?$/.test(value) ? `127.0.0.1:${value}` : value;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "-p" || args[index] === "--publish") {
      args[index + 1] = binding(args[index + 1]);
      index++;
    } else if (args[index].startsWith("--publish=")) {
      args[index] = `--publish=${binding(args[index].slice(10))}`;
    }
  }
}
const docker = "/usr/local/bin/docker";
execve(docker, [docker, ...args], process.env);
