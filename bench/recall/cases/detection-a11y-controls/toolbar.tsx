// Editor toolbar and dialogs. Positives are icon-only buttons with no name, click handlers on elements a keyboard
// cannot reach, misspelled ARIA, positive tabindex and focusable content hidden by aria-hidden; negatives name the
// button with aria-label, visually hidden text or a title, use a native button or a full custom-button pattern.
import { Icon } from './icon';

interface Tool {
  id: string;
  label: string;
  run: () => void;
}

const CloseIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 2l12 12M14 2L2 14" />
  </svg>
);

export function Toolbar({ tools, onClose, onUndo }: { tools: Tool[]; onClose: () => void; onUndo: () => void }) {
  return (
    <div role="toolbar" aria-label="Formatting">
      {/* expect-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2l12 12M14 2L2 14" />
        </svg>
      </button>
      <button type="button" onClick={onUndo} /> {/* expect: a11y-button-missing-name */}
      {/* expect-next: a11y-button-missing-name */}
      <button type="button" onClick={onUndo}>
        <img src="/icons/undo.svg" alt="" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onUndo} aria-label="Undo">
        <img src="/icons/undo.svg" alt="" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onUndo}>
        <img src="/icons/undo.svg" alt="Undo" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose} aria-label="Close">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2l12 12M14 2L2 14" />
        </svg>
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2l12 12M14 2L2 14" />
        </svg>
        <span className="sr-only">Close</span>
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose} title="Close">
        <CloseIcon />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <Icon name="close" />
      </button>
      {/* expect-next: a11y-button-missing-name */}
      <button type="button" className="danger" onClick={onClose}>
        <i className="fa fa-trash" />
      </button>
      {/* expect-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <span className="icon icon-close"></span>
      </button>
      {/* expect-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose} aria-label="">
        <i className="fa fa-times" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" className="danger" onClick={onClose} aria-label="Delete">
        <i className="fa fa-trash" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" className="danger" onClick={onClose}>
        <i className="fa fa-trash" aria-hidden="true" />
        <span className="visually-hidden">Delete</span>
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" className="danger" onClick={onClose} title="Delete">
        <i className="fa fa-trash" />
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <i className="fa fa-trash" /> Delete
      </button>
      {/* clean-next: a11y-button-missing-name */}
      <button type="button" onClick={onClose}>
        <span className="material-icons">delete</span>
      </button>
      {tools.map((tool) => (
        // expect-next: a11y-button-missing-name
        <button key={tool.id} type="button" onClick={tool.run}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
          </svg>
        </button>
      ))}
      {tools.map((tool) => (
        // clean-next: a11y-button-missing-name
        <button key={tool.id} type="button" onClick={tool.run} aria-label={tool.label}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
          </svg>
        </button>
      ))}
      {tools.map((tool) => (
        // clean-next: a11y-button-missing-name
        <button key={tool.id} type="button" onClick={tool.run}>
          {tool.label}
        </button>
      ))}
    </div>
  );
}

export function FileList({ files, open }: { files: string[]; open: (file: string) => void }) {
  return (
    <ul>
      {files.map((file) => (
        // expect-next: a11y-clickable-non-interactive
        <li key={file} onClick={() => open(file)}>
          {file}
        </li>
      ))}
      {files.map((file) => (
        <li key={file}>
          {/* clean-next: a11y-clickable-non-interactive */}
          <button type="button" onClick={() => open(file)}>
            {file}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Card({ title, onSelect }: { title: string; onSelect: () => void }) {
  const handleKey = (event: { key: string }) => {
    if (event.key === 'Enter' || event.key === ' ') onSelect();
  };
  return (
    <>
      {/* expect-next: a11y-clickable-non-interactive */}
      <div className="card" onClick={onSelect}>
        {title}
      </div>
      {/* expect-next: a11y-clickable-non-interactive */}
      <div className="card" role="button" onClick={onSelect}>
        {title}
      </div>
      {/* clean-next: a11y-clickable-non-interactive */}
      <div className="card" role="button" tabIndex={0} onClick={onSelect} onKeyDown={handleKey}>
        {title}
      </div>
      {/* expect-next: a11y-clickable-non-interactive */}
      <span className="chip" onClick={onSelect}>
        {title}
      </span>
      <img src="/thumb.png" alt={title} onClick={onSelect} /> {/* expect: a11y-clickable-non-interactive */}
      {/* clean-next: a11y-clickable-non-interactive */}
      <div className="panel" onClick={(event) => event.stopPropagation()}>
        {title}
      </div>
      <div className="scrim" aria-hidden="true" onClick={onSelect} /> {/* clean: a11y-clickable-non-interactive */}
      {/* clean-next: a11y-clickable-non-interactive */}
      <a href="#details" onClick={onSelect}>
        {title}
      </a>
    </>
  );
}

export function Labels({ id, describedBy }: { id: string; describedBy: string }) {
  return (
    <section>
      {/* expect-next: a11y-invalid-aria */}
      <div role="dialog" aria-labelled-by={id}>
        <h2 id={id}>Settings</h2>
      </div>
      {/* clean-next: a11y-invalid-aria */}
      <div role="dialog" aria-labelledby={id}>
        <h2 id={id}>Settings</h2>
      </div>
      {/* expect-next: a11y-invalid-aria */}
      <div role="buton" tabIndex={0}>
        Save
      </div>
      {/* clean-next: a11y-invalid-aria */}
      <div role="switch" aria-checked="false" tabIndex={0}>
        Notifications
      </div>
      <input aria-label="Email" aria-describe-by={describedBy} /> {/* expect: a11y-invalid-aria */}
      <input aria-label="Email" aria-describedby={describedBy} /> {/* clean: a11y-invalid-aria */}
      <nav aria-current="page" aria-label="Breadcrumb" /> {/* clean: a11y-invalid-aria */}
      <div data-aria-state="open" /> {/* clean: a11y-invalid-aria */}
    </section>
  );
}

export function TabOrder({ order }: { order: number }) {
  return (
    <form>
      <input aria-label="First name" tabIndex={2} /> {/* expect: a11y-positive-tabindex */}
      <input aria-label="Last name" tabIndex="1" /> {/* expect: a11y-positive-tabindex */}
      <input aria-label="Nickname" tabIndex={0} /> {/* clean: a11y-positive-tabindex */}
      <div tabIndex={-1}>Skip target</div> {/* clean: a11y-positive-tabindex */}
      <input aria-label="Company" tabIndex={order} /> {/* clean: a11y-positive-tabindex */}
    </form>
  );
}

export function HiddenPanels({ collapsed }: { collapsed: boolean }) {
  return (
    <>
      <div aria-hidden="true">
        <a href="/help">Help</a> {/* expect: a11y-aria-hidden-focus */}
      </div>
      <div aria-hidden="true">
        <a href="/help" tabIndex={-1}>
          Help
        </a>{' '}
        {/* clean: a11y-aria-hidden-focus */}
      </div>
      {/* expect-next: a11y-aria-hidden-focus */}
      <button type="button" aria-hidden="true">
        Dismiss
      </button>
      <div aria-hidden="true" inert>
        <button type="button">Dismiss</button> {/* clean: a11y-aria-hidden-focus */}
      </div>
      <div aria-hidden={collapsed}>
        <button type="button">Expand</button> {/* clean: a11y-aria-hidden-focus */}
      </div>
    </>
  );
}
