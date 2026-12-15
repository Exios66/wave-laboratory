#!/usr/bin/env node
/**
 * Check a pull request description against the repository's rules
 * (`.github/pull_request_template.md`):
 *
 * - The Summary, Why, What changed, Evidence and How it was verified sections are filled in.
 * - Evidence holds at least one screenshot, and every image there says what it shows.
 * - Every checklist item is ticked.
 * - No links to AI assistant sessions or chats, and no footers added by AI tools.
 *
 *   PR_BODY="$(cat body.md)" node scripts/check-pr-body.mjs
 *
 * The pull-request workflow runs this on every opened or edited pull request.
 */
import { pathToFileURL } from 'node:url';

const REQUIRED = ['Summary', 'Why', 'What changed', 'Evidence', 'How it was verified'];

const SESSION_LINKS = [
  /claude\.ai\/code\/session/i,
  /claude\.ai\/chat\//i,
  /\bsession_[0-9A-Za-z]{16,}/,
];

const FOOTERS = [
  /generated (with|by) \[?claude code/i,
  /co-authored-by:\s*claude/i,
  /^\s*claude-session:/im,
];

const stripComments = (text) => text.replace(/<!--[\s\S]*?-->/g, '');

/** The sections of a Markdown body, keyed by their `## ` heading. */
function sections(body) {
  const out = new Map();
  let name = null;
  for (const line of body.split('\n')) {
    const h = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (h) {
      name = h[1].trim().toLowerCase();
      out.set(name, '');
    } else if (name !== null) {
      out.set(name, out.get(name) + line + '\n');
    }
  }
  return out;
}

/** Images in Markdown or HTML, with their description (alt text). */
function images(text) {
  const found = [];
  for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*[^)\s]+[^)]*\)/g)) found.push(m[1].trim());
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const alt = m[0].match(/\balt\s*=\s*("([^"]*)"|'([^']*)')/i);
    found.push((alt?.[2] ?? alt?.[3] ?? '').trim());
  }
  return found;
}

/**
 * Problems with a pull request description; empty when it follows every rule.
 * @param {string | null | undefined} raw
 * @returns {string[]}
 */
export function checkPrBody(raw) {
  const body = (raw ?? '').replace(/\r\n?/g, '\n');
  if (body.trim() === '') return ['The description is empty: fill in the pull request template.'];
  const problems = [];

  for (const re of SESSION_LINKS) {
    if (re.test(body)) {
      problems.push('Remove the AI assistant session link: descriptions must stand on their own.');
      break;
    }
  }
  for (const re of FOOTERS) {
    if (re.test(body)) {
      problems.push('Remove the AI tool footer or sign-off (for example "Generated with …").');
      break;
    }
  }

  const parts = sections(body);
  for (const name of REQUIRED) {
    const text = parts.get(name.toLowerCase());
    if (text === undefined) problems.push(`Add the "## ${name}" section.`);
    else if (stripComments(text).trim() === '') problems.push(`Fill in the "${name}" section.`);
  }

  const evidence = parts.get('evidence');
  if (evidence !== undefined) {
    const shots = images(stripComments(evidence));
    if (shots.length === 0) {
      problems.push(
        'Add at least one screenshot under Evidence showing what changed (before and after, test output or measurements).',
      );
    } else if (shots.some((alt) => alt === '')) {
      problems.push('Give every Evidence screenshot a caption (alt text) saying what it shows.');
    }
  }

  const checklist = parts.get('checklist');
  if (checklist !== undefined && /^\s*[-*]\s+\[ \]/m.test(stripComments(checklist))) {
    problems.push('Tick every item in the Checklist, or fix what it asks for first.');
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = checkPrBody(process.env.PR_BODY);
  if (problems.length > 0) {
    console.error('The pull request description does not follow the template:');
    for (const p of problems) console.error(`- ${p}`);
    process.exit(1);
  }
  console.info('The pull request description follows the template.');
}
