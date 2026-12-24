import {
  LIMITS,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  checkLimits,
  defaultSettings,
  parseProjectFile,
  serializeProject,
  type Project,
} from '@screen-compiler/shared';
import { reportError } from '../sentry.ts';
import type { Persistence } from './persistence.ts';
import { projectFileName } from './storage.ts';

/** A project with no files and no screens: what "new project" starts from. */
export function newProject(): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Untitled',
    settings: defaultSettings(),
    files: [],
    screens: [],
  };
}

/**
 * Starts a new project: forgets when the old one was downloaded, then replaces the browser's
 * copy with a fresh project, which it returns. The time goes first so that a run cut short
 * between the two says "Not downloaded yet" rather than claiming a backup of a project that
 * isn't there. Every way of starting a new project goes through this.
 */
export async function startNewProject(persistence: Persistence): Promise<Project> {
  const project = newProject();
  await persistence.meta.writeLastDownloadedAt(null);
  await persistence.storage.startNew(project);
  return project;
}

export interface ProjectDownload {
  /** `<slug of project name>.screens.json`. */
  fileName: string;
  /** `serializeProject(project)`. */
  text: string;
}

export function projectDownload(project: Project): ProjectDownload {
  return { fileName: projectFileName(project), text: serializeProject(project) };
}

/** Hands the browser the text as a file to save, through a link that is clicked and removed. */
export function saveTextFile(fileName: string, text: string, type = 'application/json'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has started the download by the time the click returns; the URL isn't needed.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export type OpenResult = { ok: true; project: Project } | { ok: false; messages: string[] };

/** Reads the text of a project file: the parser, then the limits. Never throws. */
export function openProjectText(text: string): OpenResult {
  const parsed = parseProjectFile(text);
  if (!parsed.ok) return { ok: false, messages: [parsed.message] };
  const problems = checkLimits(parsed.project);
  if (problems.length > 0) return { ok: false, messages: problems.map((p) => p.message) };
  return { ok: true, project: parsed.project };
}

/** Reads a chosen file as text, refusing one that is bigger than a project can be. */
export async function openProjectFile(file: Blob): Promise<OpenResult> {
  if (file.size > LIMITS.maxProjectBytes) {
    const mb = +(LIMITS.maxProjectBytes / (1024 * 1024)).toFixed(1);
    return { ok: false, messages: [`This file is larger than the ${mb} MB a project can be.`] };
  }
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    reportError('A chosen project file could not be read.', error);
    return { ok: false, messages: ['This file could not be read.'] };
  }
  return openProjectText(text);
}
