// Inbox screen. Positives use index-derived keys on a dynamic list, pass fresh objects, arrays or
// callbacks to memoised children, or declare a component inside another; negatives use stable ids,
// static lists, hoisted or memoised values, and plain (non-memo) children.
import { memo, useCallback, useMemo, useState } from 'react';

interface Message {
  id: string;
  subject: string;
  labels: string[];
}

const MessageRow = memo(function MessageRow(props: {
  message: Message;
  style?: { padding: number };
  tags?: string[];
  onOpen?: (id: string) => void;
}) {
  return (
    <li style={props.style} onClick={() => props.onOpen?.(props.message.id)}>
      {props.message.subject} {props.tags?.join(', ')}
    </li>
  );
});

function PlainRow(props: { message: Message; style?: { padding: number } }) {
  return <li style={props.style}>{props.message.subject}</li>;
}

const ROW_STYLE = { padding: 8 };
const TABS = ['Inbox', 'Sent', 'Archive'];

export function Inbox({ messages, onOpen }: { messages: Message[]; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState('');
  const visible = messages.filter((message) => message.subject.includes(filter));
  const open = useCallback((id: string) => onOpen(id), [onOpen]);
  const tags = useMemo(() => ['unread'], []);
  return (
    <section>
      <nav>
        {TABS.map((tab, index) => (
          <button key={index} onClick={() => setFilter(tab)}>
            {tab}
          </button>
        ))}
      </nav>
      <ul>
        {visible.map((message, index) => (
          <MessageRow key={index} message={message} /> // expect: react-index-as-key
        ))}
      </ul>
      <ul>
        {visible.map((message, position) => (
          <MessageRow key={`row-${position}`} message={message} /> // expect: react-index-as-key
        ))}
      </ul>
      <ul>
        {visible.map((message, i) => (
          <MessageRow key={String(i)} message={message} /> // expect: react-index-as-key
        ))}
      </ul>
      <ul>
        {visible.map((message, index) => (
          <MessageRow key={message.id} message={message} tags={index === 0 ? tags : undefined} /> // clean: react-index-as-key
        ))}
      </ul>
      <ul>
        {visible.map((message) => (
          <MessageRow key={`${message.id}`} message={message} style={ROW_STYLE} onOpen={open} /> // clean: react-inline-object-in-jsx-prop
        ))}
      </ul>
      <ul>
        {visible.map((message) => (
          <MessageRow key={message.id} message={message} style={{ padding: 4 }} /> // expect: react-inline-object-in-jsx-prop
        ))}
      </ul>
      <ul>
        {visible.map((message) => (
          <MessageRow key={message.id} message={message} tags={['inbox', ...message.labels]} /> // expect: react-inline-object-in-jsx-prop
        ))}
      </ul>
      <ul>
        {visible.map((message) => (
          <MessageRow key={message.id} message={message} onOpen={(id) => onOpen(id)} /> // expect: react-inline-object-in-jsx-prop
        ))}
      </ul>
      <ul>
        {visible.map((message) => (
          <PlainRow key={message.id} message={message} style={{ padding: 4 }} /> // clean: react-inline-object-in-jsx-prop
        ))}
      </ul>
    </section>
  );
}

export function Thread({ messages }: { messages: Message[] }) {
  // expect-next: react-component-defined-in-component
  function Reply({ message }: { message: Message }) {
    return <p>{message.subject}</p>;
  }
  const renderSummary = (message: Message) => <em>{message.subject}</em>;
  return (
    <div>
      {messages.map((message) => (
        <div key={message.id}>
          <Reply message={message} />
          {renderSummary(message)}
        </div>
      ))}
    </div>
  );
}

// clean-next: react-component-defined-in-component
function Attachment({ name }: { name: string }) {
  return <span>{name}</span>;
}

export function AttachmentList({ names }: { names: string[] }) {
  return (
    <div>
      {names.map((name) => (
        <Attachment key={name} name={name} />
      ))}
    </div>
  );
}
