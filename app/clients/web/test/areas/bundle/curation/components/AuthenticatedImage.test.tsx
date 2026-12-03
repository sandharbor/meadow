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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { apiRequest, requireApiSuccess } from '../../../../../src/shared/utils/apiClient';
import { AuthenticatedImage } from '../../../../../src/shared/components/AuthenticatedImage';

vi.mock('../../../../../src/shared/utils/apiClient', () => ({
  apiRequest: vi.fn(),
  requireApiSuccess: vi.fn(),
}));

vi.mock('../../../../../src/shared/utils/logger', () => ({
  logger: { warn: vi.fn() },
}));

const mockedApiRequest = vi.mocked(apiRequest);
const mockedRequireApiSuccess = vi.mocked(requireApiSuccess);

/** jsdom never reads blob URLs, so mark the image read the way a browser would. */
function finishReading(image: Parameters<typeof fireEvent.load>[0]) {
  Object.defineProperty(image, 'complete', { configurable: true, value: true });
  fireEvent.load(image);
}

describe('AuthenticatedImage', () => {
  beforeEach(() => {
    mockedRequireApiSuccess.mockImplementation(async (response) => response);
    Object.defineProperty(globalThis.URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:authenticated-thumbnail'),
    });
    Object.defineProperty(globalThis.URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis.URL, 'createObjectURL');
    Reflect.deleteProperty(globalThis.URL, 'revokeObjectURL');
    vi.restoreAllMocks();
  });

  it('loads protected media through apiRequest before assigning an image source', async () => {
    mockedApiRequest.mockResolvedValue(new globalThis.Response(
      new globalThis.Blob(['image bytes'], { type: 'image/png' }),
      { status: 200 },
    ));

    const { unmount } = render(
      <AuthenticatedImage
        sourcePath="bundles/example/generation/source-file/flower.png"
        alt="flower"
      />,
    );

    expect(screen.getByRole('status', { name: 'Loading flower' })).toBeInTheDocument();
    const image = await screen.findByRole('img', { name: 'flower' });
    expect(image).toHaveAttribute('src', 'blob:authenticated-thumbnail');
    expect(mockedApiRequest).toHaveBeenCalledWith(
      'bundles/example/generation/source-file/flower.png',
      expect.objectContaining({
        headers: { Accept: 'image/*' },
        signal: expect.any(globalThis.AbortSignal),
      }),
    );

    finishReading(image);
    unmount();
    expect(globalThis.URL.revokeObjectURL).toHaveBeenCalledWith('blob:authenticated-thumbnail');
  });

  it('keeps the URL until an image that left the page has finished reading it', async () => {
    mockedApiRequest.mockResolvedValue(new globalThis.Response(
      new globalThis.Blob(['image bytes'], { type: 'image/png' }),
      { status: 200 },
    ));
    const { unmount } = render(
      <AuthenticatedImage sourcePath="bundles/example/generation/source-file/flower.png" alt="flower" />,
    );
    const image = await screen.findByRole('img', { name: 'flower' });

    // The surrounding view can be replaced before the browser starts reading
    // the blob. Revoking it then makes the detached image fail to load.
    unmount();
    expect(globalThis.URL.revokeObjectURL).not.toHaveBeenCalled();

    finishReading(image);
    expect(globalThis.URL.revokeObjectURL).toHaveBeenCalledWith('blob:authenticated-thumbnail');
  });

  it('shows a visible failure state instead of removing the thumbnail', async () => {
    mockedApiRequest.mockResolvedValue(new globalThis.Response('{}', { status: 401 }));
    mockedRequireApiSuccess.mockRejectedValue(new Error('Unauthorized'));

    render(
      <AuthenticatedImage
        sourcePath="bundles/example/generation/source-file/flower.gif"
        alt="flower animation"
      />,
    );

    expect(await screen.findByRole('img', { name: 'Failed to load flower animation' })).toHaveAttribute(
      'data-thumbnail-state',
      'error',
    );
  });

  it('removes the old image before revoking its URL when the source view changes', async () => {
    mockedApiRequest.mockResolvedValueOnce(new globalThis.Response(
      new globalThis.Blob(['captured image'], { type: 'image/png' }),
      { status: 200 },
    )).mockImplementation(() => new Promise(() => {}));
    const stillRenderedWhenRevoked: boolean[] = [];
    vi.mocked(globalThis.URL.revokeObjectURL).mockImplementation(url => {
      stillRenderedWhenRevoked.push(Array.from(document.images).some(image => image.src === url));
    });
    const sourcePath = 'bundles/example/generation/source-file/flower.png';
    const { rerender, unmount } = render(<AuthenticatedImage sourcePath={sourcePath} alt="flower" />);
    finishReading(await screen.findByRole('img', { name: 'flower' }));

    rerender(<AuthenticatedImage sourcePath={`${sourcePath}?sourceView=live`} alt="flower" />);

    expect(stillRenderedWhenRevoked).toEqual([false]);
    expect(screen.getByRole('status', { name: 'Loading flower' })).toBeInTheDocument();
    unmount();
  });
});
