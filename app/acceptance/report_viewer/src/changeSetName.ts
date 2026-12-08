/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/** A Change Set can be saved before its author knows what to call it; looking at it often decides that. */
export const UNTITLED_CHANGE_SET = 'Untitled change set';
export const changeSetName = (changeSet: { label: string }): string => changeSet.label || UNTITLED_CHANGE_SET;
