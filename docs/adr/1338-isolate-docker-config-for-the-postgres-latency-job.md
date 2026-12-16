# ADR 1338 — Isolate Docker configuration for the PostgreSQL latency job

Status: Accepted

## Context

Two GitHub Actions attempts could not pull the public PostgreSQL image. Docker Hub returned authentication errors before the latency tests ran. The same image manifest was reachable locally with an empty Docker client configuration. [First attempt](https://github.com/ersinkoc/WrongForm/actions/runs/49895958400/job/153769184148) · [Second attempt](https://github.com/ersinkoc/WrongForm/actions/runs/49895958400/job/153779902236)

## Decision

Run the PostgreSQL latency job's Compose startup step with a new empty Docker client configuration under the runner's temporary directory. Docker Hub serves the existing public image. The step must start a healthy PostgreSQL service before the measurements begin. [Docker client configuration](https://docs.docker.com/reference/cli/docker/#change-the-docker-directory)

## Consequences

GitHub Actions will show whether the public pull succeeds with the isolated client. Registry responses and the existing latency thresholds still determine the result. The configuration is scoped to the startup step.
