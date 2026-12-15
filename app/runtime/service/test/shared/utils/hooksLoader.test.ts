/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { HooksLoader } from '../../../src/shared/utils/hooksLoader.js';
import { AppConfigPaths } from '../../../../../shared_code/paths/appConfigPaths.js';
import { HookType } from '../../../../../contracts/types/shared/hooks/hooks.js';
import type { BundleConfig } from '../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { BundleConfigPaths } from '../../../../../shared_code/paths/bundleConfigPaths.js';
import { saveBundleConfig } from '../../../src/shared/utils/bundleConfigUtils.js';

function runFolderHook(slug: string, directory: string, config?: BundleConfig): string {
  return HooksLoader.placementHooks(slug, 'mapFolderPath', config)
    .reduce((value, hook) => hook.mapFolderPath(slug, { path: value }), directory);
}

describe('HooksLoader', () => {
  const testConfigDir = path.join(os.tmpdir(), 'meadow-test-config');
  const testHooksDir = AppConfigPaths.getGlobalHooksDir(testConfigDir);
  const testFolderPathHookPath = AppConfigPaths.getGlobalHookFile(testConfigDir, 'mapFolderPath');
  const testMarkdownHookPath = AppConfigPaths.getGlobalHookFile(testConfigDir, 'markdownProcessing');
  const testHtmlPostProcessingHookPath = AppConfigPaths.getGlobalHookFile(testConfigDir, 'htmlPostProcessing');
  
  beforeEach(() => {
    // Create test directories
    if (fs.existsSync(testConfigDir)) {
      fs.rmSync(testConfigDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testHooksDir, { recursive: true });
    
    // Clear hooks cache
    HooksLoader.clearCache();
    
    // Set environment variable to use test config directory
    process.env.MEADOW_HOME_DIRECTORY_OVERRIDE = testConfigDir;
  });
  
  afterEach(() => {
    vi.restoreAllMocks();
    // Clean up
    if (fs.existsSync(testConfigDir)) {
      fs.rmSync(testConfigDir, { recursive: true, force: true });
    }
    
    // Clear environment variable
    delete process.env.MEADOW_HOME_DIRECTORY_OVERRIDE;
    
    // Clear hooks cache
    HooksLoader.clearCache();
  });

  describe.each([
    {
      name: 'folder paths', hookType: 'mapFolderPath' as const,
      functions: ['mapFolderPath'],
      execute: (config?: BundleConfig) => runFolderHook('test-bundle', 'page', config),
    },
    {
      name: 'page markdown', hookType: 'markdownProcessing' as const,
      functions: ['markdownProcessingPage', 'markdownProcessingBacklinks'],
      execute: (config?: BundleConfig) => HooksLoader.tryExecuteMarkdownProcessingPage('test-bundle', 'page', config),
    },
    {
      name: 'backlink markdown', hookType: 'markdownProcessing' as const,
      functions: ['markdownProcessingPage', 'markdownProcessingBacklinks'],
      execute: (config?: BundleConfig) => HooksLoader.tryExecuteMarkdownProcessingBacklinks('test-bundle', 'page', config),
    },
    {
      name: 'HTML', hookType: 'htmlPostProcessing' as const,
      functions: ['htmlPostProcessing'],
      execute: (config?: BundleConfig) => HooksLoader.tryExecuteHtmlPostProcessing(
        'test-bundle', '<html><body><p>page</p></body></html>', 'page', config,
      ),
    },
  ])('loaded configuration for $name', ({ hookType, functions, execute }) => {
    const bundleDirectory = path.join(testConfigDir, 'bundles', 'test-bundle');

    function writeHook(scope: 'global' | 'bundle'): void {
      const hookPath = scope === 'global'
        ? AppConfigPaths.getGlobalHookFile(testConfigDir, hookType)
        : BundleConfigPaths.getBundleHookFile(bundleDirectory, hookType);
      fs.mkdirSync(path.dirname(hookPath), { recursive: true });
      const body = hookType === 'htmlPostProcessing'
        ? `content.querySelector('p').textContent += ' ${scope}' + ++calls;`
        : `return ${hookType === 'mapFolderPath' ? 'content.path' : 'content'} + ' ${scope}' + ++calls;`;
      fs.writeFileSync(hookPath, `let calls = 0;\n${functions.map(name =>
        `function ${name}(bundleSlug, content) { ${body} }`).join('\n')}`);
      HooksLoader.clearCache();
    }

    it('honors disabled settings without caching execution results or rereading configuration', () => {
      writeHook('global');
      saveBundleConfig(bundleDirectory, { disabledGlobalHooks: [hookType] });
      HooksLoader.loadHook('global', hookType);
      const reads = vi.spyOn(fs, 'readFileSync');

      expect(execute({})).toContain('page global1');
      expect(execute({})).toContain('page global2');
      expect(execute({ disabledGlobalHooks: [hookType] })).not.toContain('global');
      expect(reads.mock.calls.filter(([file]) => file === BundleConfigPaths.getBundleConfigFile(bundleDirectory))).toHaveLength(0);
    });

    it('preserves bundle override and global-then-bundle append order', () => {
      writeHook('global');
      writeHook('bundle');

      expect(execute({ hookAppendMode: { [hookType]: true } })).toContain('page global1 bundle1');
      expect(execute({})).toContain('page bundle2');
      expect(execute({ disabledGlobalHooks: [hookType] })).toContain('page bundle3');
      expect(execute({ hookAppendMode: { [hookType]: true } })).toContain('page global2 bundle4');
    });

    it('reads updated settings when no configuration is supplied', () => {
      writeHook('global');
      saveBundleConfig(bundleDirectory, { disabledGlobalHooks: [hookType] });
      expect(execute()).not.toContain('global');
      saveBundleConfig(bundleDirectory, {});
      expect(execute()).toContain('page global1');

      writeHook('bundle');
      saveBundleConfig(bundleDirectory, { hookAppendMode: { [hookType]: true } });
      expect(execute()).toContain('page global1 bundle1');
      saveBundleConfig(bundleDirectory, {});
      expect(execute()).toContain('page bundle2');
    });
  });
  
  describe('Folder Path Mapping', () => {
    it('should return original folder path when no hook exists', () => {
      const result = runFolderHook('test-bundle', 'test page');
      expect(result).toBe('test page');
    });

    it('should execute hook and return transformed folder path', () => {
      // Create a test hook file
      const hookContent = `
function mapFolderPath(bundleSlug, folder) {
  const directory = folder.path;
  if (bundleSlug === 'test-bundle') {
    return directory.toUpperCase();
  }
  return directory;
}
`;

      fs.writeFileSync(testFolderPathHookPath, hookContent, 'utf-8');

      const result = runFolderHook('test-bundle', 'test page');
      expect(result).toBe('TEST PAGE');
    });

    it('should handle bundle-specific transformations', () => {
      // Create a test hook file with bundle-specific logic
      const hookContent = `
function mapFolderPath(bundleSlug, folder) {
  const directory = folder.path;
  if (bundleSlug === 'personal') {
    return 'Personal: ' + directory;
  }
  if (bundleSlug === 'work') {
    return 'Work: ' + directory;
  }
  return directory;
}
`;

      fs.writeFileSync(testFolderPathHookPath, hookContent, 'utf-8');

      const personalResult = runFolderHook('personal', 'note');
      expect(personalResult).toBe('Personal: note');

      const workResult = runFolderHook('work', 'note');
      expect(workResult).toBe('Work: note');

      const defaultResult = runFolderHook('other', 'note');
      expect(defaultResult).toBe('note');
    });

    it('caches the parsed hook and executes it for every call', () => {
      // Create a test hook file
      const hookContent = `
let callCount = 0;
function mapFolderPath(bundleSlug, folder) {
  const directory = folder.path;
  callCount++;
  return directory + '_' + callCount;
}
`;

      fs.writeFileSync(testFolderPathHookPath, hookContent, 'utf-8');

      // First call should load the hook
      const result1 = runFolderHook('test-bundle', 'test');
      expect(result1).toBe('test_1');

      // Second call should use cached hook, but the function should still increment
      const result2 = runFolderHook('test-bundle', 'test');
      expect(result2).toBe('test_2');
    });

    it('propagates mapping errors before writing output', () => {
      // A mapping failure must stop placement.
      const hookContent = `
function mapFolderPath(bundleSlug, folder) {
  const directory = folder.path;
  throw new Error('Test error');
}
`;

      fs.writeFileSync(testFolderPathHookPath, hookContent, 'utf-8');

      expect(() => runFolderHook('test-bundle', 'test page')).toThrow('Test error');
    });

    it('should handle missing export and find function automatically', () => {
      // Create a test hook file without explicit export
      const hookContent = `
function mapFolderPath(bundleSlug, folder) {
  const directory = folder.path;
  return 'transformed: ' + directory;
}
`;

      fs.writeFileSync(testFolderPathHookPath, hookContent, 'utf-8');

      const result = runFolderHook('test-bundle', 'test page');
      expect(result).toBe('transformed: test page');
    });
  });

  describe('Markdown Processing', () => {
    it('should return original markdown when no hook exists', () => {
      const mdContent = 'Some markdown content';
      const pageResult = HooksLoader.tryExecuteMarkdownProcessingPage('test-bundle', mdContent);
      expect(pageResult).toBe(mdContent);
      
      const backlinksResult = HooksLoader.tryExecuteMarkdownProcessingBacklinks('test-bundle', mdContent);
      expect(backlinksResult).toBe(mdContent);
    });
    
    it('should execute markdown processing hooks', () => {
      // Create a test markdown processing hook file
      const hookContent = `
function markdownProcessingPage(bundleSlug, mdContent) {
  return 'PAGE: ' + mdContent;
}

function markdownProcessingBacklinks(bundleSlug, mdContent) {
  return 'BACKLINKS: ' + mdContent;
}
`;
      
      fs.writeFileSync(testMarkdownHookPath, hookContent, 'utf-8');
      
      const pageResult = HooksLoader.tryExecuteMarkdownProcessingPage('test-bundle', 'test content');
      expect(pageResult).toBe('PAGE: test content');
      
      const backlinksResult = HooksLoader.tryExecuteMarkdownProcessingBacklinks('test-bundle', 'test content');
      expect(backlinksResult).toBe('BACKLINKS: test content');
    });
    
    it('should handle simple markdown transformations', () => {
      // Create a hook that does simple transformations
      const hookContent = `
function markdownProcessingPage(bundleSlug, mdContent) {
  return mdContent.replace(/TRANSFORM/g, 'TRANSFORMED');
}

function markdownProcessingBacklinks(bundleSlug, mdContent) {
  return mdContent.replace(/TRANSFORM/g, 'BACKLINK_TRANSFORMED');
}
`;
      
      fs.writeFileSync(testMarkdownHookPath, hookContent, 'utf-8');
      
      const testContent = 'This should TRANSFORM the content';
      const pageResult = HooksLoader.tryExecuteMarkdownProcessingPage('test-bundle', testContent);
      expect(pageResult).toBe('This should TRANSFORMED the content');
      
      const backlinksResult = HooksLoader.tryExecuteMarkdownProcessingBacklinks('test-bundle', testContent);
      expect(backlinksResult).toBe('This should BACKLINK_TRANSFORMED the content');
    });
    
    it('should handle errors gracefully and return original markdown', () => {
      // A mapping failure must stop placement.
      const hookContent = `
function markdownProcessingPage(bundleSlug, mdContent) {
  throw new Error('Test error');
}

function markdownProcessingBacklinks(bundleSlug, mdContent) {
  throw new Error('Test error');
}
`;
      
      fs.writeFileSync(testMarkdownHookPath, hookContent, 'utf-8');
      
      const testContent = 'test content';
      const pageResult = HooksLoader.tryExecuteMarkdownProcessingPage('test-bundle', testContent);
      expect(pageResult).toBe(testContent);
      
      const backlinksResult = HooksLoader.tryExecuteMarkdownProcessingBacklinks('test-bundle', testContent);
      expect(backlinksResult).toBe(testContent);
    });
  });

  describe('HTML Post-Processing', () => {
    it('should return original HTML when no hook exists', () => {
      const htmlContent = '<html><body><h1>Test</h1></body></html>';
      const result = HooksLoader.tryExecuteHtmlPostProcessing('test-bundle', htmlContent, 'test page');
      expect(result).toBe(htmlContent);
    });

    it('should execute hook that modifies DOM', () => {
      const hookContent = `
function htmlPostProcessing(bundleSlug, document, pageName) {
  const h1 = document.querySelector('h1');
  if (h1) {
    const greeting = document.createElement('h3');
    greeting.textContent = 'Hello from ' + bundleSlug;
    h1.after(greeting);
  }
}
`;
      fs.writeFileSync(testHtmlPostProcessingHookPath, hookContent, 'utf-8');

      const htmlContent = '<html><body><h1>Test</h1></body></html>';
      const result = HooksLoader.tryExecuteHtmlPostProcessing('test-bundle', htmlContent, 'test page');
      expect(result).toContain('<h3>Hello from test-bundle</h3>');
      expect(result).toContain('<h1>Test</h1>');
    });

    it('should execute hook that uses querySelector and setAttribute', () => {
      const hookContent = `
function htmlPostProcessing(bundleSlug, document, pageName) {
  const body = document.querySelector('body');
  if (body) {
    body.setAttribute('data-bundle', bundleSlug);
    body.setAttribute('data-page', pageName);
  }
}
`;
      fs.writeFileSync(testHtmlPostProcessingHookPath, hookContent, 'utf-8');

      const htmlContent = '<html><body><h1>Test</h1></body></html>';
      const result = HooksLoader.tryExecuteHtmlPostProcessing('test-bundle', htmlContent, 'my page');
      expect(result).toContain('data-bundle="test-bundle"');
      expect(result).toContain('data-page="my page"');
    });

    it('should handle errors gracefully and return original HTML', () => {
      const hookContent = `
function htmlPostProcessing(bundleSlug, document, pageName) {
  throw new Error('Test error');
}
`;
      fs.writeFileSync(testHtmlPostProcessingHookPath, hookContent, 'utf-8');

      const htmlContent = '<html><body><h1>Test</h1></body></html>';
      const result = HooksLoader.tryExecuteHtmlPostProcessing('test-bundle', htmlContent, 'test page');
      expect(result).toBe(htmlContent);
    });

    it('should validate htmlPostProcessing hook code', () => {
      const validCode = `function htmlPostProcessing(bundleSlug: string, document: Document, pageName: string): void {
  const h1 = document.querySelector('h1');
}`;
      const result = HooksLoader.validateHookCode('htmlPostProcessing' as HookType, validCode);
      expect(result.success).toBe(true);
    });
  });
});
