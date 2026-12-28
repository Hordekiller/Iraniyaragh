# Bounded runtime resource preview

Use this read-only, opt-in command only in an approved stable operating window
on the deployment host, from the repository root. Pass the verified Compose
project name; do not guess a project or use a remote Docker context.

~~~bash
node scripts/deploy/runtime-resource-preview.mjs "$COMPOSE_PROJECT_NAME"
~~~

The script checks the default local Unix socket and captures the running
containers matching the Compose project, with a maximum of 64 containers and a
timeout for every Docker CLI query. It checks resource configuration before and
after one non-streaming Docker stats sample. A changed inventory, restart,
paused container, invalid output or unavailable measurement means **no report** rather than
plausible-looking partial figures. The sample does not read logs, environment
variables, files in containers, database rows, network endpoints, or customer
data; it does not change services, volumes, daemon settings, or host limits.

Interpretation:

- CPU percent is the Docker CLI observation; more than 100% can represent
  multiple cores. It is not a peak, trend or recommended CPU limit.
- Docker reports Linux memory after subtracting certain cache usage. The
  displayed usage/limit is not the same as RSS; configured memory bytes are
  the separate Docker HostConfig setting. A configured value of zero means
  that setting is not specified, not that no other host/cgroup limit can apply.
- Block I/O is the Docker-reported cumulative read/write pair, not an I/O rate
  or disk latency. PID count includes threads.
- Configured CPU and PID fields are raw Docker HostConfig values. This preview
  does not calculate effective cpuset, cgroup or host limits. Zero, negative
  or null values must not be treated as evidence that a service is safe to cap.
- Restarts are reported as the engine's counter, not cause or OOM diagnosis.
- Stopped services do not appear. Replicas can appear as separate rows for one
  service. A single sample does not establish workload or uptime stability.

Collect representative samples under approved normal and busy workloads, plus
host RAM, swap activity, CPU and storage pressure, application health, queue
backlog and service-specific evidence. Compare like-for-like configuration and
workload before proposing limits for the API, storefront, PDF worker, scanner,
PostgreSQL, Redis or other workers. Do not impose arbitrary caps. Rehearse
candidate limits and rollback independently in staging, covering payment,
checkout, invoice rendering, attachment scanning and database/Redis integrity.
Do not run preview repeatedly on a degraded production host. This diagnostic
does not replace the existing deployment preflight and health gates.

Reference: Docker's official [container stats documentation](https://docs.docker.com/reference/cli/docker/container/stats/).
