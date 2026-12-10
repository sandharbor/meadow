import { Router, dispatch } from './host/express';
import fs from './host/fs';
import { appShellRouterBundleConfigRoutes, appShellRouterCustomFiltersRoutes, appShellRouterBundleCurationRoutes, appShellRouterBundleOperationRoutes } from '../../app/runtime/service/src/areas/bundle/curation/exported';
import { appShellRouterHooksRoutes, appShellRouterCustomAssetsRoutes, appShellRouterBundleGenerationRoutes, appShellRouterStylePresetsRoutes } from '../../app/runtime/service/src/areas/bundle/generation/exported';
import { appShellRouterReviewRoutes } from '../../app/runtime/service/src/areas/bundle/review/exported';
import { appShellRouterBundleListingRoutes, appShellQueryHasPendingBundleRename, appShellCommandUndoPendingBundleRename } from '../../app/runtime/service/src/areas/bundles/exported';
import { appShellCommandCreateSourcingRoutes } from '../../app/runtime/service/src/areas/bundle/sourcing/exported';
import { sourceCurationWorkflow } from '../../app/runtime/service/src/shared/app-shell/sourceCurationWorkflow';
import appConfigRoutes from '../../app/runtime/service/src/shared/routes/appConfigRoutes';
import { createPlaceRoutes } from '../../app/runtime/service/src/shared/routes/placeRoutes';
import { ensureAppConfigInitialized, loadAppConfig, saveAppConfig } from '../../app/shared_code/utils/appConfigUtils';
import { ensureDefaultGlobalFiltersInitialized } from '../../app/shared_code/utils/defaultGlobalFiltersUtils';
import { initializeSourcing } from '../../app/runtime/service/src/shared/source-snapshot/sourceSnapshots';
import { appShellRouterProviderDiscoveryRoutes } from '../../app/runtime/service/src/areas/bundle/sharing/exported';
import { configureBundleRenameWorkflowOperations } from '../../app/runtime/service/src/shared/bundle-management/bundleRenameWorkflowHost';

configureBundleRenameWorkflowOperations({
  hasPendingRename: appShellQueryHasPendingBundleRename,
  undoPendingRename: appShellCommandUndoPendingBundleRename,
});

const router = new Router();
for (const routes of [appShellRouterBundleConfigRoutes, appShellRouterCustomFiltersRoutes,
  appShellRouterBundleCurationRoutes, appShellRouterBundleOperationRoutes,
  appShellRouterHooksRoutes, appShellRouterCustomAssetsRoutes, appShellRouterBundleGenerationRoutes,
  appShellRouterStylePresetsRoutes, appShellRouterReviewRoutes, appShellRouterBundleListingRoutes,
  appShellCommandCreateSourcingRoutes(sourceCurationWorkflow), appConfigRoutes, createPlaceRoutes(), appShellRouterProviderDiscoveryRoutes]) {
  router.use('/api', routes as unknown as Router);
}

export async function initializeApplication(home: string, isCheckpoint = false) {
  ensureAppConfigInitialized(home);
  saveAppConfig({ ...loadAppConfig(home), manageGitAutomatically: false }, home);
  ensureDefaultGlobalFiltersInitialized(home);
  if (!isCheckpoint && initialApplicationPath(home) !== '/') await initializeSourcing(`${home}/bundles/example-bundle`);
}
export const initialApplicationPath = (home: string, overridePath?: string) =>
  overridePath || (fs.existsSync(`${home}/bundles/example-bundle/config/bundle_config.yaml`) ? '/bundle/example-bundle' : '/');
export const handleApplicationRequest = (request: Request) => dispatch(router, request);
