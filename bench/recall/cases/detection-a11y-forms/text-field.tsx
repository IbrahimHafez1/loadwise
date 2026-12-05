// A design-system field that ties its label to the input through a generated id.
import { useId } from 'react';

export function TextField({ label, name }: { label: string; name: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} /> {/* clean: a11y-missing-form-label */}
    </div>
  );
}
