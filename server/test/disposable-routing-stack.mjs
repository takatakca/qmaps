import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

export function verifyDisposableRoutingStack(apiContainer, dbContainer) {
  const containerId = /^[a-f0-9]{64}$/;
  assert.ok(containerId.test(apiContainer ?? "") && containerId.test(dbContainer ?? ""),
    "Deux conteneurs de recette Docker sont requis.");

  const docker = (args, input) => execFileSync("docker", args, {
    encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  const inspect = (id, field) => JSON.parse(docker(["inspect", "--type", "container", "--format", field, id]));
  const apiLabels = inspect(apiContainer, "{{json .Config.Labels}}");
  const dbLabels = inspect(dbContainer, "{{json .Config.Labels}}");
  const testLabel = "ca.qmaps.qa.disposable";
  assert.ok(apiLabels?.[testLabel] === "authenticated-routing" &&
    dbLabels?.[testLabel] === "authenticated-routing" &&
    apiLabels["com.docker.compose.service"] === "qmaps-api" &&
    dbLabels["com.docker.compose.service"] === "qmaps-db" &&
    apiLabels["com.docker.compose.project"] &&
    apiLabels["com.docker.compose.project"] === dbLabels["com.docker.compose.project"],
    "Les conteneurs doivent appartenir à la même pile Compose jetable.");
  const bindings = inspect(apiContainer, '{{json (index .NetworkSettings.Ports "3000/tcp")}}');
  assert.ok(bindings?.length === 1 && bindings[0].HostIp === "127.0.0.1" &&
    /^[1-9]\d{0,4}$/.test(bindings[0].HostPort), "L’API de recette doit être liée à 127.0.0.1.");
  const localApi = new URL("http://127.0.0.1:" + bindings[0].HostPort).origin;
  return { localApi, docker };
}
