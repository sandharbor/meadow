/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/**
 * The simplified Test Code representation that reviewers read. The ordinary
 * scenario viewer and Change Set comparisons both consume this projection, so
 * a comparison never drifts from what a reviewer normally sees.
 *
 * Bump the schema whenever a change alters what is displayed; cached
 * comparisons are keyed by it.
 */
export const REVIEW_PROJECTION_SCHEMA = 2;

/**
 * A Change Set's comparison: a pure, deterministic calculation over two
 * captured runs. No current checkout, clock, or model participates, so the
 * same inputs always produce the same changes, ordering, and anchors.
 *
 * Bump the schema whenever matching, classification, or row content changes.
 */
export const COMPARISON_SCHEMA = 1;
