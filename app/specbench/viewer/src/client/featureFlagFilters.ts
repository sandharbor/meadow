/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { FEATURE_FLAGS, isFeatureFlag } from '../../../../contracts/types/shared/app-shell/featureFlags.ts'

export function featureFlagStates(flags: Record<string, boolean> = {}): string[] {
  return Object.entries(flags).flatMap(([id, enabled]) =>
    typeof enabled === 'boolean' ? [`${id}.${enabled ? 'on' : 'off'}`] : [])
}

/** A declaration matches the parent pill and exactly one state. Absence matches neither. */
export function featureFlagTerms(flags?: Record<string, boolean>): string[] {
  return featureFlagStates(flags).flatMap(term => [flagId(term), term])
}

export function flagId(term: string): string {
  return term.replace(/\.(on|off)$/, '')
}

export function flagLabel(term: string): string {
  const id = flagId(term)
  const name = isFeatureFlag(id) ? FEATURE_FLAGS[id].label : id
  return term === id ? name : `${name} (${term.endsWith('.on') ? 'On' : 'Off'})`
}

export function scenarioFlagLabel(term: string, defaults?: Record<string, boolean>): string {
  const id = flagId(term)
  const current = isFeatureFlag(id) ? FEATURE_FLAGS[id] : undefined
  const defaultEnabled = defaults?.[id] ?? current?.defaultEnabled
  if (typeof defaultEnabled !== 'boolean') return flagLabel(term)
  const enabled = term.endsWith('.on')
  return `${current?.label ?? id} (${enabled ? 'On' : 'Off'} · ${enabled === defaultEnabled ? 'default' : 'override'})`
}

/** Each flag has its own All/On/Off choice within the row of alternatives. */
export function selectFlagState(terms: string[], term: string): string[] {
  return [...terms.filter(other => flagId(other) !== flagId(term)), term]
}
