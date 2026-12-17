# ADR 1360 — Allow for observed Tahoe Safari startup time

Status: Accepted

## Context

On the [macOS 26 ARM64 explicit launch run](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847), approximately 16 minutes elapsed between the simulator finishing startup and MobileSafari returning its process identifier. That run later failed at Launch Services URL navigation. The [bounded launch trial](https://github.com/ersinkoc/WrongForm/actions/runs/49984027522/job/154071722499) stopped after three minutes and never reached SafariDriver.

## Decision

Give the explicitly selected macOS 26 run up to 18 minutes for the MobileSafari command and 50 minutes for the overall job. Retain the eight-minute simulator boot limit. Start the driver only after MobileSafari returns successfully and navigate to the health URL through the driver session.

## Consequences

The manual trial can accommodate the launch duration already seen on this hosted platform. The macOS 15 job limits and the native form evidence criteria are unchanged.
