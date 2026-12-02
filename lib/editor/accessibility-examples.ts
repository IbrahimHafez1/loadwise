// Generic fix examples for the accessibility rules. Markup differs between JSX (`onClick`, `tabIndex`) and HTML, Vue,
// Svelte and Angular templates, so a rule lists both spellings.
import type { FixExample } from './types/fix-example.js';

interface MarkupChange {
  before: string;
  code: string;
}

interface AccessibilityExample {
  jsx: MarkupChange;
  html: MarkupChange;
  note: string;
}

// Keep sorted by rule id; test/shared/registry-order.test.ts checks it.
const examples: Record<string, AccessibilityExample> = {
  'a11y-aria-hidden-focus': {
    jsx: { before: '<button aria-hidden="true">Close</button>', code: '<button>Close</button>' },
    html: { before: '<button aria-hidden="true">Close</button>', code: '<button>Close</button>' },
    note: 'Expose the control if it is interactive. If the entire region is inactive, consider making it inert.',
  },
  'a11y-button-missing-type': {
    jsx: {
      before: '<button onClick={save}>Save</button>',
      code: '<button type="button" onClick={save}>Save</button>',
    },
    html: {
      before: '<button onclick="save()">Save</button>',
      code: '<button type="button" onclick="save()">Save</button>',
    },
    note: 'Use type="submit" if the button should submit its form.',
  },
  'a11y-clickable-non-interactive': {
    jsx: {
      before: '<div onClick={open}>Open</div>',
      code: '<button type="button" onClick={open}>Open</button>',
    },
    html: {
      before: '<div onclick="open()">Open</div>',
      code: '<button type="button" onclick="open()">Open</button>',
    },
    note: 'A button works with the keyboard and screen readers without extra attributes.',
  },
  'a11y-heading-level-skipped': {
    jsx: { before: '<h2>Plans</h2><h4>Pro</h4>', code: '<h2>Plans</h2><h3>Pro</h3>' },
    html: { before: '<h2>Plans</h2><h4>Pro</h4>', code: '<h2>Plans</h2><h3>Pro</h3>' },
    note: 'Use the next heading level and style it with CSS.',
  },
  'a11y-html-invalid-lang': {
    jsx: { before: '<html lang="en_US">', code: '<html lang="en-US">' },
    html: { before: '<html lang="en_US">', code: '<html lang="en-US">' },
    note: 'Use a well-formed language tag for the actual page content.',
  },
  'a11y-html-missing-lang': {
    jsx: { before: '<html>', code: '<html lang="en">' },
    html: { before: '<html>', code: '<html lang="en">' },
    note: 'Set the language of the page content.',
  },
  'a11y-iframe-missing-title': {
    jsx: { before: '<iframe src={mapUrl} />', code: '<iframe src={mapUrl} title="Store location map" />' },
    html: {
      before: '<iframe src="/map"></iframe>',
      code: '<iframe src="/map" title="Store location map"></iframe>',
    },
    note: 'The title is what screen readers announce for the frame.',
  },
  'a11y-img-missing-alt': {
    jsx: { before: '<img src={logo} />', code: '<img src={logo} alt="Company logo" />' },
    html: { before: '<img src="logo.png">', code: '<img src="logo.png" alt="Company logo">' },
    note: 'For an image submit button, describe its action, for example alt="Search". Reserve empty alt text for decorative images.',
  },
  'a11y-input-missing-autocomplete': {
    jsx: { before: '<input type="email" />', code: '<input type="email" autoComplete="email" />' },
    html: { before: '<input type="email">', code: '<input type="email" autocomplete="email">' },
    note: 'Use the autocomplete token that matches the field, such as email, tel or postal-code.',
  },
  'a11y-invalid-aria': {
    jsx: { before: '<div aria-lable="Close" />', code: '<div aria-label="Close" />' },
    html: { before: '<div aria-lable="Close"></div>', code: '<div aria-label="Close"></div>' },
    note: 'Assistive technology ignores names that are not WAI-ARIA attributes.',
  },
  'a11y-link-text-not-descriptive': {
    jsx: { before: '<a href="/pricing">Click here</a>', code: '<a href="/pricing">See our pricing</a>' },
    html: { before: '<a href="/pricing">Click here</a>', code: '<a href="/pricing">See our pricing</a>' },
    note: 'Name the destination so the link makes sense out of context.',
  },
  'a11y-media-autoplay': {
    jsx: { before: '<video src={clip} autoPlay />', code: '<video src={clip} autoPlay muted controls />' },
    html: {
      before: '<video src="clip.mp4" autoplay></video>',
      code: '<video src="clip.mp4" autoplay muted controls></video>',
    },
    note: 'Mute the media and show controls, or drop autoplay.',
  },
  'a11y-missing-form-label': {
    jsx: {
      before: '<input type="email" placeholder="Email" />',
      code: '<label>Email <input type="email" /></label>',
    },
    html: {
      before: '<input type="email" placeholder="Email">',
      code: '<label>Email <input type="email"></label>',
    },
    note: 'A placeholder is not a label; wrap the input, or use label for, or aria-label.',
  },
  'a11y-positive-tabindex': {
    jsx: { before: '<div tabIndex={2} />', code: '<div tabIndex={0} />' },
    html: { before: '<div tabindex="2"></div>', code: '<div tabindex="0"></div>' },
    note: 'Use 0 to join the natural order, or -1 for programmatic focus only.',
  },
  'a11y-viewport-zoom-disabled': {
    jsx: {
      before: '<meta name="viewport" content="width=device-width, user-scalable=no" />',
      code: '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    },
    html: {
      before: '<meta name="viewport" content="width=device-width, user-scalable=no">',
      code: '<meta name="viewport" content="width=device-width, initial-scale=1">',
    },
    note: 'Let users pinch-zoom.',
  },
};

const reactLanguages = ['javascriptreact', 'typescriptreact'];
const markupLanguages = ['html', 'vue', 'svelte', 'angular', 'angular-html'];

function exampleFor(ruleId: string, languageId: string): FixExample | undefined {
  if (!Object.hasOwn(examples, ruleId)) return;
  const { jsx, html, note } = examples[ruleId];
  if (reactLanguages.includes(languageId)) {
    return { language: languageId.startsWith('typescript') ? 'typescript' : 'javascript', ...jsx, note };
  }
  if (!markupLanguages.includes(languageId)) return;
  return { language: 'html', ...html, note };
}

export { exampleFor };
