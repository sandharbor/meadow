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

export const FILE_TYPES = [
  'md',
  'html',
  'css',
  'js',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'svg',
  'webp',
  'bmp',
  'avif',
  'pdf',
  'txt',
  'json',
  'excalidraw',
  'mp3',
  'wav',
  'm4a',
  '3gp',
  'flac',
  'ogg',
  'oga',
  'opus',
  'mp4',
  'webm',
  'ogv',
  'mov',
  'mkv',
  'other',
] as const;
export type FileType = (typeof FILE_TYPES)[number];

import type { fileNode, ParticipatesIn } from '../../../../concepts/index.js';
export type FileTypeMeadowConceptParticipations = [
  ParticipatesIn<typeof fileNode, 'file-types', typeof FILE_TYPES>,
];
