/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { coreConceptIds as id } from '../ids.js';
import { conceptLink as link, conceptText as text, defineMeadowConcept as define } from '../language.js';

const areas = [id.bundles, id.bundleSourcing, id.bundleCuration, id.bundleGeneration] as const;

export const fileNode = define({
  id: id.fileNode, name: 'File Node', kind: 'bundle-node-kind', searchFacet: true, appAreaIds: areas,
  implementationRoles: ['node', 'configuration', 'file-types'] as const,
  definition: text`A bundle graph node representing one source file. Its file type identifies how Meadow reads and presents the content.`,
  mechanics: [
    text`A file can be a ${link(id.markdownPage, "Markdown page")}, an ${link(id.htmlNode, "HTML document")}, an ${link(id.excalidraw, "Excalidraw drawing")}, an ${link(id.images, "image")}, a ${link(id.pdf, "PDF")}, an ${link(id.audioFile, "audio file")} or a ${link(id.videoFile, "video file")}. HTML can also reference ${link(id.webAssets, "CSS and JavaScript")} and ${link(id.dataFiles, "JSON and plain text files")}.`,
    text`A file can enter the graph as a starting selection, as a child of a ${link(id.folderNode, "Folder Node")} or through a link. These routes can lead to the same file.`,
  ],
  interplay: text`The ${link(id.bundleNodeKey, "Bundle Node Key")} identifies the file in the current graph. ${link(id.tracking, "Tracking")} records evidence about its content and sensitivity.`,
});

export const folderNode = define({
  id: id.folderNode, name: 'Folder Node', kind: 'bundle-node-kind', searchFacet: true, appAreaIds: areas,
  implementationRoles: ['node', 'configuration'] as const,
  definition: text`A bundle graph node representing a directory in a source. Its direct children are files and subfolders.`,
  mechanics: [
    text`A folder can be a starting selection, an ordered member of a ${link(id.collectionNode, "Collection Node")} or a descendant of another folder. Recursive discovery follows the directory structure even when no page links to a child.`,
    text`${link(id.blacklist, "Blacklisting")} a member folder keeps the folder visible and excludes its subtree. Pages outside the folder can also leave the graph if their only route passed through it. Removing the exclusion lets Meadow follow those routes again.`,
  ],
  interplay: text`A ${link(id.folderBundles, "Folder-Derived Bundle")} has at least one folder among its starting selections. Each folder has its own ${link(id.bundleNodeKey, "Bundle Node Key")} and can contain ${link(id.fileNode, "File Nodes")}.`,
});

export const markdownPage = define({
  id: id.markdownPage, name: 'Markdown Page', kind: 'entity', parentId: id.fileNode, searchFacet: true, appAreaIds: areas,
  definition: text`A ${link(id.fileNode, "File Node")} whose source is a Markdown note.`,
  mechanics: [text`Meadow follows links from the note to other pages and resolves embedded assets such as ${link(id.images, "images")}. The Markdown type filter selects these notes by their file type.`],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} renders tracked notes as pages. A drawing stored in an .excalidraw.md file has the ${link(id.excalidraw, "Excalidraw")} type.`,
});

export const audioFile = define({
  id: id.audioFile, name: 'Audio File', kind: 'artifact', parentId: id.fileNode, searchFacet: true, appAreaIds: [id.bundleCuration, id.bundleGeneration],
  definition: text`A ${link(id.fileNode, "File Node")} that a reader can play as audio in a generated page.`,
  mechanics: [text`The embedded player provides playback controls. Its action menu opens the audio file’s own page with backlinks and a download action.`],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} preserves the link between the embedding page and the audio file.`,
});

export const videoFile = define({
  id: id.videoFile, name: 'Video File', kind: 'artifact', parentId: id.fileNode, searchFacet: true, appAreaIds: [id.bundleCuration, id.bundleGeneration],
  definition: text`A ${link(id.fileNode, "File Node")} that a reader can watch in an embedded player or on its own page.`,
  mechanics: [text`Hovering over the video icon in the graph previews a frame. The generated player offers playback controls and a route to the video’s own page.`],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} connects the video page to the pages that embed it through backlinks.`,
});

export const webAssets = define({
  id: id.webAssets, name: 'Stylesheets and Scripts', aliases: ['CSS', 'JavaScript'], kind: 'artifact', parentId: id.fileNode,
  appAreaIds: [id.bundleCuration, id.bundleGeneration],
  definition: text`CSS and JavaScript files referenced by an ${link(id.htmlNode, "HTML Node")} for styling and behavior.`,
  mechanics: [text`The Types filter distinguishes stylesheets from scripts. A page can use both, and several pages can refer to the same file.`],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} carries these assets alongside the HTML that references them.`,
});

export const dataFiles = define({
  id: id.dataFiles, name: 'JSON and Plain Text Files', aliases: ['JSON', 'TXT'], kind: 'artifact', parentId: id.fileNode,
  appAreaIds: [id.bundleCuration, id.bundleGeneration],
  definition: text`Data files that a generated page can read at their original relative paths.`,
  mechanics: [text`A JSON or plain text file ends traversal along that route. Text resembling a link in its contents does not bring another page into the graph.`],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} preserves the original bytes so scripts can load the data.`,
});

export const nodeKindConcepts = [fileNode, folderNode, markdownPage, audioFile, videoFile, webAssets, dataFiles] as const;
