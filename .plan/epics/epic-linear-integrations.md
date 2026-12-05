<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: foreign task-management registries (Linear first)

**Status:** Not Started
**Priority:** low
**Effort:** Medium
**Type:** epic
**Tags:** linear, tickets, sync, integrations
**Overview:** Prepare for one-way Linear provenance and adapter seams while keeping .plan markdown and git issues canonical.

## Overview

`.tmp/research/linear-and-agentic-task-management.md` (2026-12-05) verified Linear's GraphQL/auth surface, webhooks, rate limits and agent primitives, and mapped them onto giwt's existing sync/extid/intercom substrate. No integration is implemented: this epic files only the small, locally verifiable groundwork (provenance field, feasibility spike, seam design, token threat model). The 1.0.0 epic explicitly skipped the A2A adapter, PDF/DOCX ingestion and dependency-graph queries; those remain skipped.

## Linked Tasks

- [ ] FEAT-linearid-provenance-in-ticket-index-and-sync-report.md — record a foreign issue id locally, no network
- [ ] TASK-spike-one-way-linear-link-and-status-push.md — feasibility of dry-run link + one-way status push via extid
- [ ] FEAT-foreign-ticket-registry-backend-seam-design.md — design-only seam and giwt→Linear mapping table
- [ ] TASK-linear-token-storage-and-scope-threat-model.md — credential storage, scope and revocation decisions before any write path

## Explicitly skipped (2026-12-05)

- Webhook receiver → intercom event-stream bridge: a hosted HTTPS service, not a CLI flag; no public endpoint or consumer demand yet.
- Generated-projection freshness gate: no Linear projection exists, so the gate would test nothing; file when a generated artifact actually ships.
- Jira/Plane webhook reliability comparison: no second adapter is planned; Plane's webhook model is unverified in the dossier, so revisit only on a real Jira/Plane request.
- Carried skips from the 1.0.0 epic: A2A adapter (spec churn), PDF/DOCX ingestion (native libs), dependency-graph queries (knip covers it).

git issue: c90566e

## Boundaries

`.plan/*.md` stays authoritative and git-native; git issues remain the ticket substrate. No Linear as source of truth, no two-way auto-sync, no network calls in `plan validate`/doctor, and no tokens in the repo or config.
