/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { checkVersion, rememberOffer } from '../../../shared/source-acquisition/bundleVersionOffers.js';
import express from 'express';
import { meadowBundleImportStatus, startMeadowBundleImport } from '../../../shared/source-acquisition/meadowBundleAcquisition.js';

const router = express.Router();

/** Starts acquiring a Meadow bundle into managed storage; poll its status for progress. */
router.post('/bundles/meadow-bundle-imports', (req, res, next) => {
  const input = (req.body as { input?: unknown } | undefined)?.input;
  if (typeof input !== 'string' || !input.trim()) {
    res.status(400).json({ error: 'Enter a Meadow bundle URL or path.' });
    return;
  }
  const { versionChoices } = req.body as { versionChoices?: unknown };
  void checkVersion(input.trim(), versionChoices).then(checked => {
    if (checked.needsChoice) { res.json({ versionOffers: [checked.offer] }); return; }
    res.status(202).json(startMeadowBundleImport(checked.input, id => rememberOffer(id, checked.offer)));
  }).catch(next);
});

router.get('/bundles/meadow-bundle-imports/:importId', (req, res) => {
  const status = meadowBundleImportStatus(req.params.importId);
  if (!status) res.status(404).json({ error: 'This Meadow bundle import is no longer available. Import it again.' });
  else res.json(status);
});

export default router;
