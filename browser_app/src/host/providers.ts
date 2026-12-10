// The browser prototype installs no publishing providers. Discovery belongs to
// the host: the desktop scans installed modules, this static host has none.
export const getAllBackendProviders = () => [];
export const getActiveBackendProviders = () => [];
export const registerAllProviderRoutes = () => {};
export const ensureAllProviderResourcesInitialized = () => {};
export const getAllFrontendProviders = () => new Map();
export const getFrontendProvider = () => null;
export const fetchActiveProviderId = async () => null;
export const getActiveFrontendProvider = async () => null;
export const resetActiveProviderCache = () => {};
